import test from "node:test";
import assert from "node:assert/strict";
import { MemoryStore } from "../../src/pipeline/store/memoryStore.js";
import { PipelineScheduler } from "../../src/pipeline/scheduler.js";
import {
	computeIssueNotificationFingerprint,
	renderAdminDigestEmail,
} from "../../src/pipeline/core/reviewNotifications.js";
import {
	dispatchAdminDigest,
	dispatchPendingAdminDigests,
	recordAdminReviewEvents,
	resolveAdminRecipients,
} from "../../src/services/adminReviewNotificationService.js";

function createMemoryDigestModel() {
	const docs = new Map();
	const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
	const matchesCond = (doc, filter = {}) => {
		for (const [k, v] of Object.entries(filter)) {
			if (k === "$or") {
				if (!v.some((sub) => matchesCond(doc, sub))) return false;
				continue;
			}
			if (k === "$expr") {
				if (v.$lt?.[0] === "$attempts" && v.$lt?.[1] === "$maxAttempts") {
					if (!((doc.attempts ?? 0) < (doc.maxAttempts ?? 5))) return false;
				}
				continue;
			}
			const actual = doc[k];
			if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date)) {
				if ("$ne" in v && actual === v.$ne) return false;
				if ("$in" in v && !v.$in.includes(actual)) return false;
				if ("$lte" in v) {
					if (actual == null) return false;
					if (new Date(actual).getTime() > new Date(v.$lte).getTime()) return false;
				}
			} else if (actual !== v) {
				return false;
			}
		}
		return true;
	};
	return {
		docs,
		findOne(filter) {
			for (const d of docs.values()) {
				if (matchesCond(d, filter)) return { lean: async () => clone(d) };
			}
			return { lean: async () => null };
		},
		find(filter) {
			const matched = [...docs.values()].filter((d) => matchesCond(d, filter));
			const chain = {
				sort() { return chain; },
				limit(n) { matched.splice(n); return chain; },
				select() { return chain; },
				lean: async () => matched.map(clone),
			};
			return chain;
		},
		async findOneAndUpdate(filter, update, opts = {}) {
			let doc = null;
			for (const d of docs.values()) {
				if (matchesCond(d, filter)) { doc = d; break; }
			}
			if (!doc && opts.upsert) {
				doc = { events: [], sourceIds: [], recipients: [], attempts: 0, maxAttempts: 5, createdAt: new Date(), ...(update.$setOnInsert || {}) };
				docs.set(doc.batchId, doc);
			}
			if (!doc) return null;
			if (update.$set) Object.assign(doc, clone(update.$set));
			if (update.$inc) {
				for (const [k, n] of Object.entries(update.$inc)) doc[k] = (doc[k] || 0) + n;
			}
			if (update.$push?.events?.$each) {
				doc.events = [...(doc.events || []), ...clone(update.$push.events.$each)];
			}
			if (update.$addToSet?.sourceIds?.$each) {
				doc.sourceIds = [...new Set([...(doc.sourceIds || []), ...update.$addToSet.sourceIds.$each])];
			}
			return clone(doc);
		},
		async updateOne(filter, update) {
			for (const d of docs.values()) {
				if (matchesCond(d, filter)) {
					if (update.$set) Object.assign(d, clone(update.$set));
					return { modifiedCount: 1 };
				}
			}
			return { modifiedCount: 0 };
		},
	};
}

test("issue event detection: new notifies, unchanged repeat suppressed, reopened and material change notify, metadata/info ignored", async () => {
	const store = new MemoryStore();
	const at1 = new Date("2026-10-01T10:00:00.000Z");

	// 1. New actionable blocking issue -> created
	const ev1 = await store.upsertIssue({
		sourceId: "nsp_central_sector",
		schemeKey: "nsp:test:1",
		code: "income_conflict",
		severity: "blocking",
		message: "Income limit conflict detected",
		proposal: {
			proposalHash: "h1",
			deltas: [{ field: "eligibility.familyIncome", oldValue: { max: 200000, operator: "LTE" }, newValue: { max: 300000, operator: "LTE" } }],
		},
		seenAt: at1,
		runId: "r1",
	});
	assert.equal(ev1.shouldNotify, true);
	assert.equal(ev1.eventType, "created");

	// 2. Repeated unchanged issue with new timestamp & reordered JSON keys -> suppressed
	const ev2 = await store.upsertIssue({
		sourceId: "nsp_central_sector",
		schemeKey: "nsp:test:1",
		code: "income_conflict",
		severity: "blocking",
		message: "Income limit conflict detected",
		proposal: {
			deltas: [{ newValue: { operator: "LTE", max: 300000 }, oldValue: { operator: "LTE", max: 200000 }, field: "eligibility.familyIncome" }],
			proposalHash: "h1",
		},
		seenAt: new Date("2026-10-02T10:00:00.000Z"),
		runId: "r2",
	});
	assert.equal(ev2.shouldNotify, false);
	assert.equal(ev2.eventType, null);

	// 3. Materially changed proposal -> proposal_changed
	const ev3 = await store.upsertIssue({
		sourceId: "nsp_central_sector",
		schemeKey: "nsp:test:1",
		code: "income_conflict",
		severity: "blocking",
		message: "Income limit conflict updated",
		proposal: {
			proposalHash: "h2",
			deltas: [{ field: "eligibility.familyIncome", oldValue: { max: 200000, operator: "LTE" }, newValue: { max: 400000, operator: "LTE" } }],
		},
		seenAt: new Date("2026-10-03T10:00:00.000Z"),
		runId: "r3",
	});
	assert.equal(ev3.shouldNotify, true);
	assert.equal(ev3.eventType, "proposal_changed");

	// 4. Resolved then detected again -> reopened
	await store.resolveIssues({ sourceId: "nsp_central_sector", schemeKey: "nsp:test:1", keepKeys: new Set(), at: new Date("2026-10-04T00:00:00.000Z") });
	const ev4 = await store.upsertIssue({
		sourceId: "nsp_central_sector",
		schemeKey: "nsp:test:1",
		code: "income_conflict",
		severity: "blocking",
		message: "Income limit conflict reappeared",
		proposal: {
			proposalHash: "h2",
			deltas: [{ field: "eligibility.familyIncome", oldValue: { max: 200000, operator: "LTE" }, newValue: { max: 400000, operator: "LTE" } }],
		},
		seenAt: new Date("2026-10-05T10:00:00.000Z"),
		runId: "r4",
	});
	assert.equal(ev4.shouldNotify, true);
	assert.equal(ev4.eventType, "reopened");

	// 5. Info-only issue never triggers admin alert
	const evInfo = await store.upsertIssue({
		sourceId: "nsp_central_sector",
		schemeKey: "nsp:test:1",
		code: "shared_guideline_document",
		severity: "info",
		message: "Informational note",
		seenAt: at1,
		runId: "r5",
	});
	assert.equal(evInfo.shouldNotify, false);
	assert.equal(evInfo.eventType, null);

	// 6. Fingerprint ignores timestamps & operational metadata
	const fpA = computeIssueNotificationFingerprint({ sourceId: "s", code: "c", severity: "warning", seenAt: "2026-01-01", proposal: { proposalHash: "x", updatedAt: "2026-01-01" } });
	const fpB = computeIssueNotificationFingerprint({ sourceId: "s", code: "c", severity: "warning", seenAt: "2026-12-12", proposal: { proposalHash: "x", updatedAt: "2026-12-12" } });
	assert.equal(fpA, fpB);
});

test("digest aggregation, HTML escaping, admin-only deduplicated recipients, SMTP fail-open/retry, and concurrent claim safety", async () => {
	const DigestModel = createMemoryDigestModel();
	const UserModel = {
		find(q) {
			assert.equal(q.role, "admin", "Must never query non-admin/student users");
			return {
				select() { return this; },
				lean: async () => [
					{ email: "Admin@Udaan.Test" },
					{ email: "admin2@udaan.test" },
				],
			};
		},
	};

	const recipients = await resolveAdminRecipients({ UserModel, env: { ADMIN_REVIEW_EMAIL: "admin@udaan.test, ops@udaan.test" } });
	assert.deepEqual(recipients.sort(), ["admin2@udaan.test", "admin@udaan.test", "ops@udaan.test"]);

	// Aggregate multiple issues across sources into one batch digest
	await recordAdminReviewEvents({
		batchId: "batch-multi-1",
		DigestModel,
		events: [
			{
				shouldNotify: true,
				issueId: "id-1",
				issueKey: "nsp|s1|c1",
				sourceId: "nsp",
				sourceName: "NSP",
				scholarshipTitle: "<script>alert(1)</script> Merit",
				code: "income_conflict",
				severity: "blocking",
				eventType: "created",
				message: "<b>Bad</b> extracted income",
				fingerprint: "fp1",
			},
			{
				shouldNotify: true,
				issueId: "id-2",
				issueKey: "mahadbt|s2|c2",
				sourceId: "mahadbt",
				sourceName: "MahaDBT",
				scholarshipTitle: "Post Matric Warning",
				code: "deadline_shortened",
				severity: "warning",
				eventType: "reopened",
				message: "Deadline moved earlier",
				fingerprint: "fp2",
			},
			// Duplicate event in same batch must dedupe cleanly
			{
				shouldNotify: true,
				issueId: "id-1",
				issueKey: "nsp|s1|c1",
				sourceId: "nsp",
				sourceName: "NSP",
				code: "income_conflict",
				severity: "blocking",
				eventType: "created",
				fingerprint: "fp1",
			},
		],
	});

	const stored = DigestModel.docs.get("batch-multi-1");
	assert.equal(stored.events.length, 2);

	const rendered = renderAdminDigestEmail({ digest: stored, frontendUrl: "https://udaan.example.com/" });
	assert.equal(rendered.html.includes("<script>"), false, "Untrusted HTML must be escaped");
	assert.equal(rendered.html.includes("&lt;script&gt;"), true);
	assert.equal(rendered.html.includes("https://udaan.example.com/admin/review/id-1"), true);
	assert.equal(rendered.html.includes("https://udaan.example.com/admin/review"), true);

	// Missing SMTP fails open without throwing
	const noSmtpRes = await dispatchAdminDigest({
		batchId: "batch-multi-1",
		DigestModel,
		UserModel,
		isSmtpConfigured: false,
		sendMail: async () => { throw new Error("should not call"); },
	});
	assert.equal(noSmtpRes.status, "skipped_no_smtp");

	// Reset to pending to test transient SMTP failure -> retryable -> sent
	DigestModel.docs.get("batch-multi-1").status = "pending";
	DigestModel.docs.get("batch-multi-1").attempts = 0;

	const failRes = await dispatchAdminDigest({
		batchId: "batch-multi-1",
		DigestModel,
		UserModel,
		isSmtpConfigured: true,
		now: () => new Date("2026-10-01T10:00:00.000Z"),
		sendMail: async () => { throw new Error("SMTP connection reset"); },
	});
	assert.equal(failRes.status, "failed");
	assert.ok(failRes.nextRetryAt);

	// Concurrent workers attempting to dispatch the same ready digest: exactly ONE sends!
	let sentCount = 0;
	const sentPayloads = [];
	const [w1, w2] = await Promise.all([
		dispatchAdminDigest({
			batchId: "batch-multi-1",
			DigestModel,
			UserModel,
			isSmtpConfigured: true,
			now: () => new Date("2026-10-01T10:10:00.000Z"),
			sendMail: async (msg) => {
				await new Promise((r) => setTimeout(r, 20));
				sentCount += 1;
				sentPayloads.push(msg);
			},
		}),
		dispatchAdminDigest({
			batchId: "batch-multi-1",
			DigestModel,
			UserModel,
			isSmtpConfigured: true,
			now: () => new Date("2026-10-01T10:10:00.000Z"),
			sendMail: async (msg) => {
				sentCount += 1;
				sentPayloads.push(msg);
			},
		}),
	]);
	assert.equal(sentCount, 1);
	assert.deepEqual([w1.status, w2.status].sort(), ["sent", "skipped"]);
	assert.ok(sentPayloads[0].to.includes("admin@udaan.test"));

	// Interrupted sending batch with expired lease recovers via dispatchPendingAdminDigests
	DigestModel.docs.set("batch-interrupted", {
		batchId: "batch-interrupted",
		status: "sending",
		claimId: "old-dead-worker",
		claimExpiresAt: new Date("2026-10-01T09:00:00.000Z"),
		attempts: 1,
		maxAttempts: 5,
		events: [{ dedupeKey: "k:f", issueKey: "k", code: "c", severity: "warning", eventType: "created", fingerprint: "f", message: "Recovered" }],
		sourceIds: ["nsp"],
	});
	const recResults = await dispatchPendingAdminDigests({
		DigestModel,
		UserModel,
		isSmtpConfigured: true,
		now: () => new Date("2026-10-01T10:20:00.000Z"),
		sendMail: async () => {},
	});
	assert.equal(recResults.length, 1);
	assert.equal(recResults[0].batchId, "batch-interrupted");
	assert.equal(recResults[0].status, "sent");

	// Suppressed (replay/startup) events are never recorded
	const suppressedRes = await recordAdminReviewEvents({
		batchId: "batch-suppressed",
		suppressed: true,
		DigestModel,
		events: [{ shouldNotify: true, issueKey: "k", code: "c", severity: "blocking", eventType: "created", fingerprint: "f" }],
	});
	assert.equal(suppressedRes, null);
	assert.equal(DigestModel.docs.has("batch-suppressed"), false);
});

test("PipelineScheduler groups multiple due sources into one batchId and dispatches a single digest; startup suppresses alerts", async () => {
	const runCalls = [];
	const dispatched = [];
	const scheduler = new PipelineScheduler({
		env: { CRAWLER_ENABLED: "true" },
		sources: () => [{ id: "src_a" }, { id: "src_b" }],
		loadStates: async () => [],
		lock: async (_k, _ttl, fn) => fn(),
		run: async (opts) => {
			runCalls.push(opts);
			return [{ sourceId: opts.sourceId, status: "success" }];
		},
		dispatchDigest: async (opts) => {
			dispatched.push(opts);
		},
	});

	await scheduler.triggerNow("interval", { dueOnly: true, notify: true });
	assert.equal(runCalls.length, 2);
	assert.equal(runCalls[0].deferDigest, true);
	assert.equal(runCalls[1].deferDigest, true);
	assert.ok(runCalls[0].batchId);
	assert.equal(runCalls[0].batchId, runCalls[1].batchId, "Both sources must share one batchId");
	assert.equal(dispatched.length, 1);
	assert.equal(dispatched[0].batchId, runCalls[0].batchId);

	// Startup run suppresses digest dispatch
	runCalls.length = 0;
	dispatched.length = 0;
	await scheduler.triggerNow("startup", { dueOnly: true, notify: false });
	assert.equal(runCalls.length, 2);
	assert.equal(dispatched.length, 0);
});
