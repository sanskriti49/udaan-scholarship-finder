import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto, { randomUUID } from "node:crypto";
import express from "express";
import jwt from "jsonwebtoken";
import { closeRedisClient } from "../../src/config/redis.js";
import { MemoryStore } from "../../src/pipeline/store/memoryStore.js";

after(closeRedisClient);
import { Pipeline } from "../../src/pipeline/pipeline.js";
import { makeEvidence, verifyEvidence } from "../../src/pipeline/core/evidence.js";
import { createReviewService } from "../../src/pipeline/reviewService.js";
import { createReviewHandlers, getScholarshipById, getScholarshipHistory } from "../../src/controllers/scholarshipController.js";
import Scholarship from "../../src/models/Scholarship.js";
import ScholarshipCycle from "../../src/models/ScholarshipCycle.js";
import ScholarshipVersion from "../../src/models/ScholarshipVersion.js";
import { protect, authorizeRoles } from "../../src/middlewares/authMiddleware.js";
import User from "../../src/models/User.js";
import { makeHarness, KEYS, LISTING_URL, NSP, textResponse } from "../helpers.js";
import { SafeFetcher } from "../../src/pipeline/core/http.js";

const SECRET = "synthetic-admin-review-jwt-secret-key-2026";

function makeSnapshotPayload(text, url = "https://scholarships.gov.in/official-guidelines.pdf") {
	return {
		sourceId: "nsp_central_sector",
		url,
		finalUrl: url,
		fetchedAt: new Date("2026-10-01T10:00:00.000Z"),
		httpStatus: 200,
		fetchMethod: "static",
		kind: "pdf",
		sha256: crypto.createHash("sha256").update(text).digest("hex"),
		textHash: crypto.createHash("sha256").update(text).digest("hex"),
		byteLength: Buffer.byteLength(text),
		text,
		pages: [{ page: 1, start: 0 }],
		quality: { requiresManualReview: false },
		authorityTier: 1,
	};
}

function makeSeededScheme({ snapshot, titleQuote, incomeQuote, amountQuote, cycleQuote, incomeLimit = 200000, schemeKey = "nsp:test:scheme-a", ruleTree = null }) {
	const evTitle = makeEvidence(snapshot, titleQuote, { field: "title", locator: "title" });
	const evIncome = makeEvidence(snapshot, incomeQuote, { field: "familyIncome", locator: "income" });
	const evAmount = makeEvidence(snapshot, amountQuote, { field: "amount", locator: "amount" });
	const evCycle = makeEvidence(snapshot, cycleQuote, { field: "cycle", locator: "cycle" });
	const ruleId = `${schemeKey}#income`;
	const rules = [{ id: ruleId, field: "familyIncome", operator: "LTE", targetValue: incomeLimit, isMandatory: true, evidenceSnapshotId: snapshot.id }];
	const provenanceQuotes = [{ ruleId, sourceUrl: snapshot.url, quote: evIncome.quote, clause: "income", page: 1, snapshotId: snapshot.id, verifiedAt: snapshot.fetchedAt }];
	return {
		schemeKey,
		slug: `${schemeKey.replace(/[^a-z0-9]+/gi, "-")}-111111`,
		title: "Test National Merit Scholarship",
		officialTitle: "Test National Merit Scholarship",
		organization: "Department of Higher Education",
		sourceUrl: snapshot.url,
		sourceSite: "National Scholarship Portal (Government of India)",
		sourceType: "Government",
		primarySourceId: "nsp_central_sector",
		authorityTier: 1,
		applicationLink: "https://scholarships.gov.in/apply",
		officialLinks: { listingUrl: "https://scholarships.gov.in/All-Scholarships", guidelinesUrl: snapshot.url },
		level: "UG",
		state: "All India",
		amount: { value: 20000, currency: "INR", period: "yearly" },
		eligibility: { familyIncome: { max: incomeLimit, operator: "LTE" } },
		ruleTree,
		rules,
		provenanceQuotes,
		fieldEvidence: [evTitle, evIncome, evAmount, evCycle],
		cycles: [{
			academicYear: "2026-27",
			applicationType: "general",
			opensAt: new Date("2026-06-01T00:00:00.000Z"),
			closesAt: new Date("2026-10-31T23:59:59.000Z"),
			evidence: [evCycle],
		}],
	};
}

function buildReviewRouter(service) {
	const handlers = createReviewHandlers(service);
	const app = express();
	app.use(express.json());
	app.get("/api/scholarships/crawler/issues", protect, authorizeRoles("admin"), handlers.getIngestionIssues);
	app.get("/api/scholarships/crawler/issues/:id", protect, authorizeRoles("admin"), handlers.getIngestionIssueDetail);
	app.post("/api/scholarships/crawler/issues/:id/approve", protect, authorizeRoles("admin"), handlers.approveIngestionIssue);
	app.post("/api/scholarships/crawler/issues/:id/reject", protect, authorizeRoles("admin"), handlers.rejectIngestionIssue);
	app.post("/api/scholarships/crawler/issues/:id/hold", protect, authorizeRoles("admin"), handlers.holdIngestionIssue);
	app.post("/api/scholarships/crawler/issues/:id/verify-evidence", protect, authorizeRoles("admin"), handlers.verifyIssueEvidence);
	return app;
}

test("admin authorization enforces 401/403 for guests and ordinary students across all review endpoints", async (t) => {
	const prevSecret = process.env.JWT_SECRET;
	process.env.JWT_SECRET = SECRET;
	t.after(() => { if (prevSecret === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = prevSecret; });

	const studentId = "111111111111111111111111";
	const adminId = "222222222222222222222222";
	t.mock.method(User, "findById", (id) => ({
		select: async () => id === adminId
			? { _id: adminId, name: "Admin Reviewer", email: "admin@udaan.test", role: "admin" }
			: id === studentId
				? { _id: studentId, name: "Student User", email: "student@udaan.test", role: "student" }
				: null,
	}));

	const store = new MemoryStore();
	const service = createReviewService({ store, clearCache: async () => {} });
	const app = buildReviewRouter(service);
	const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
	t.after(() => server.close());
	const base = `http://127.0.0.1:${server.address().port}/api/scholarships/crawler/issues`;

	const studentToken = jwt.sign({ id: studentId }, SECRET);
	const adminToken = jwt.sign({ id: adminId }, SECRET);

	// 1. Guest requests blocked with 401
	assert.equal((await fetch(base)).status, 401);
	assert.equal((await fetch(`${base}/fake-id/approve`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status, 401);

	// 2. Ordinary student blocked with 403 across read and write endpoints
	for (const [method, path] of [
		["GET", ""],
		["GET", "/abc"],
		["POST", "/abc/approve"],
		["POST", "/abc/reject"],
		["POST", "/abc/hold"],
		["POST", "/abc/verify-evidence"],
	]) {
		const res = await fetch(`${base}${path}`, {
			method,
			headers: { Authorization: `Bearer ${studentToken}`, "content-type": "application/json" },
			...(method === "POST" ? { body: JSON.stringify({}) } : {}),
		});
		assert.equal(res.status, 403, `${method} ${path} must reject non-admin with 403`);
	}

	// 3. Admin succeeds with 200 on list
	const okRes = await fetch(base, { headers: { Authorization: `Bearer ${adminToken}` } });
	assert.equal(okRes.status, 200);
	const body = await okRes.json();
	assert.equal(body.success, true);
	assert.deepEqual(body.data, []);
});

test("pipeline distinguishes all 5 blocking paths while capturing proposals and clean subsequent ingestion resolution", async () => {
	// Scenario A: Page-level failure sets issueScope="page", preserves existing published scheme, blocks approval
	{
		const harness = makeHarness();
		await harness.run();
		const before = await harness.store.getScholarship(KEYS.csss);
		assert.equal(before.publication.state, "published");

		harness.setOverrides({ [LISTING_URL]: textResponse(`<html><body>${"Temporary portal layout without scholarship accordion sections. ".repeat(12)}</body></html>`) });
		const rejected = await harness.run();
		assert.equal(rejected.status, "rejected");

		const service = createReviewService({ store: harness.store, findCrawlRun: async (id) => (await harness.store.listRuns()).find((r) => r.runId === id) || null, clearCache: async () => {} });
		const { issues } = await service.listIssues({ status: "open" });
		const pageIssue = issues.find((i) => i.code === "page_structure_changed");
		assert.ok(pageIssue);
		assert.equal(pageIssue.issueScope, "page");
		assert.equal(pageIssue.publicationState, null, "Page issues must never falsely claim a scholarship is needs_review");
		assert.equal(pageIssue.approvalEligible, false);

		await assert.rejects(
			service.approveIssue({ issueId: pageIssue.id, actor: { _id: "a1", role: "admin", name: "Admin" }, body: {} }),
			(err) => err.status === 422 && err.code === "EXTRACTION_BLOCKER_REQUIRES_RECRAWL",
		);
		// Existing published scheme untouched
		assert.equal((await harness.store.getScholarship(KEYS.csss)).publication.state, "published");

		// Clean subsequent crawl restores clean state and auto-resolves open page issue
		harness.setOverrides({});
		const clean = await harness.run();
		assert.equal(clean.status, "success");
		const afterClean = await service.listIssues({ status: "resolved" });
		assert.ok(afterClean.issues.some((i) => i.code === "page_structure_changed"));
	}

	// Scenario B & C & D: Pipeline upsert blocking paths (new_scholarship_blocked, existing_rejected_before_merge, merge_conflict, clean recovery)
	{
		const store = new MemoryStore();
		const at1 = new Date("2026-10-01T10:00:00.000Z");
		const text1 = "Test National Merit Scholarship\nAnnual family income must not exceed Rs 200000.\nAward amount Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const snap1 = await store.saveSnapshot(makeSnapshotPayload(text1));
		const pipeline = new Pipeline({ store, now: () => at1 });

		// Path B: New scholarship with blocking issue (`close_before_open`) -> saved as needs_review
		const badNewIncoming = makeSeededScheme({
			snapshot: snap1,
			schemeKey: "nsp:test:bad-new",
			titleQuote: "Test National Merit Scholarship",
			incomeQuote: "Annual family income must not exceed Rs 200000.",
			amountQuote: "Award amount Rs 20000 per year.",
			cycleQuote: "Closes 31-10-2026 AY 2026-27.",
		});
		badNewIncoming.cycles[0].opensAt = new Date("2026-11-15T00:00:00.000Z"); // closes BEFORE opens!
		const badNewRes = await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, badNewIncoming, {
			blocking: true, guideline: null, at: at1, runId: "run-1",
			allIssues: [{ code: "close_before_open", severity: "blocking", message: "Closing date is before opening date." }],
		});
		assert.equal(badNewRes.publication, "needs_review");
		assert.equal(badNewRes.blockingPath, "new_scholarship_blocked");
		assert.ok(badNewRes.proposal?.proposed);

		// Path C: Existing published scheme blocked BEFORE merge -> preserves published scheme AND captures before-vs-after proposal!
		const goodIncoming = makeSeededScheme({
			snapshot: snap1,
			schemeKey: "nsp:test:published-scheme",
			titleQuote: "Test National Merit Scholarship",
			incomeQuote: "Annual family income must not exceed Rs 200000.",
			amountQuote: "Award amount Rs 20000 per year.",
			cycleQuote: "Closes 31-10-2026 AY 2026-27.",
			incomeLimit: 200000,
		});
		const created = await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, goodIncoming, {
			blocking: false, guideline: null, at: at1, runId: "run-2", allIssues: [],
		});
		assert.equal(created.publication, "published");

		const text2 = "Test National Merit Scholarship\nAnnual family income must not exceed Rs 300000.\nAward amount Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const snap2 = await store.saveSnapshot(makeSnapshotPayload(text2, "https://scholarships.gov.in/official-guidelines-v2.pdf"));
		const blockedUpdateIncoming = makeSeededScheme({
			snapshot: snap2,
			schemeKey: "nsp:test:published-scheme",
			titleQuote: "Test National Merit Scholarship",
			incomeQuote: "Annual family income must not exceed Rs 300000.",
			amountQuote: "Award amount Rs 20000 per year.",
			cycleQuote: "Closes 31-10-2026 AY 2026-27.",
			incomeLimit: 300000,
		});
		blockedUpdateIncoming.cycles[0].opensAt = new Date("2026-12-01T00:00:00.000Z"); // invalid dates trigger blocking before merge!
		const blockedUpdateRes = await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, blockedUpdateIncoming, {
			blocking: true, guideline: null, at: new Date("2026-10-05T10:00:00.000Z"), runId: "run-3",
			allIssues: [{ code: "close_before_open", severity: "blocking", message: "Closing date is before opening date." }],
		});
		assert.equal(blockedUpdateRes.publication, "published", "Existing published scheme must remain published when blocked before merge");
		assert.equal(blockedUpdateRes.blockingPath, "existing_rejected_before_merge");
		assert.equal(blockedUpdateRes.proposal.baseline.eligibility.familyIncome.max, 200000);
		assert.equal(blockedUpdateRes.proposal.proposed.eligibility.familyIncome.max, 300000);
		assert.ok(blockedUpdateRes.proposal.deltas.some((d) => d.field === "eligibility.familyIncome"));

		// Path D: Clean crawl updates and keeps published cleanly; conflict in mergeRecordFields triggers merge_conflict!
		const treeScheme = makeSeededScheme({
			snapshot: snap1,
			schemeKey: "nsp:test:tree-scheme",
			titleQuote: "Test National Merit Scholarship",
			incomeQuote: "Annual family income must not exceed Rs 200000.",
			amountQuote: "Award amount Rs 20000 per year.",
			cycleQuote: "Closes 31-10-2026 AY 2026-27.",
			incomeLimit: 200000,
			ruleTree: { type: "AND", id: "root_and", children: [{ type: "CONDITION", id: "nsp:test:tree-scheme#income", field: "familyIncome", operator: "LTE", targetValue: 200000 }] },
		});
		treeScheme.fieldEvidence.push(makeEvidence(snap1, text1, { field: "eligibility", locator: "full policy" }));
		treeScheme.provenanceQuotes.push({ ruleId: "policy_tree", sourceUrl: snap1.url, quote: text1, clause: "full policy", page: 1, snapshotId: snap1.id, verifiedAt: snap1.fetchedAt });
		await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, treeScheme, { blocking: false, guideline: null, at: at1, runId: "run-4", allIssues: [] });

		const flatConflict = makeSeededScheme({
			snapshot: snap2,
			schemeKey: "nsp:test:tree-scheme",
			titleQuote: "Test National Merit Scholarship",
			incomeQuote: "Annual family income must not exceed Rs 300000.",
			amountQuote: "Award amount Rs 20000 per year.",
			cycleQuote: "Closes 31-10-2026 AY 2026-27.",
			incomeLimit: 300000,
		});
		const conflictRes = await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, flatConflict, { blocking: false, guideline: null, at: at1, runId: "run-5", allIssues: [] });
		assert.equal(conflictRes.blockingPath, "merge_conflict");
		assert.equal(conflictRes.publication, "needs_review");
		assert.ok(conflictRes.extraIssues.some((i) => i.code === "rule_tree_requires_review"));
		assert.equal(conflictRes.proposal.baseline.publicationState, "published");
		assert.equal(conflictRes.proposal.baseline.eligibility.familyIncome.max, 200000);
		assert.equal(conflictRes.proposal.proposed.eligibility.familyIncome.max, 300000);
	}
});

test("review workflows enforce validation, evidence proofs, stale-proposal 409, duplicate idempotency, version history & safe rejection", async () => {
	const store = new MemoryStore();
	const at = new Date("2026-10-01T10:00:00.000Z");
	const admin = { _id: "aaaaaaaaaaaaaaaaaaaaaaaa", name: "Priya Sharma", email: "priya@udaan.gov.in", role: "admin" };
	const notifiedEvents = [];
	let cacheCleared = 0;

	const text1 = "Test National Merit Scholarship\nAnnual family income must not exceed Rs 200000.\nAward amount Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
	const text2 = "Test National Merit Scholarship\nAnnual family income must not exceed Rs 300000.\nAward amount Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
	const snap1 = await store.saveSnapshot(makeSnapshotPayload(text1));
	const snap2 = await store.saveSnapshot(makeSnapshotPayload(text2, "https://scholarships.gov.in/official-guidelines-v2.pdf"));

	const pipeline = new Pipeline({ store, now: () => at });
	const schemeKey = "nsp:test:income-review";
	const initial = makeSeededScheme({
		snapshot: snap1,
		schemeKey,
		titleQuote: "Test National Merit Scholarship",
		incomeQuote: "Annual family income must not exceed Rs 200000.",
		amountQuote: "Award amount Rs 20000 per year.",
		cycleQuote: "Closes 31-10-2026 AY 2026-27.",
		incomeLimit: 200000,
		ruleTree: { type: "AND", id: "root_policy", children: [{ type: "CONDITION", id: `${schemeKey}#income`, field: "familyIncome", operator: "LTE", targetValue: 200000 }] },
	});
	initial.fieldEvidence.push(makeEvidence(snap1, text1, { field: "eligibility", locator: "full policy" }));
	initial.provenanceQuotes.push({ ruleId: "policy_tree", sourceUrl: snap1.url, quote: text1, clause: "full policy", page: 1, snapshotId: snap1.id, verifiedAt: snap1.fetchedAt });
	await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, initial, { blocking: false, guideline: null, at, runId: "r-init", allIssues: [] });

	// Simulate flat extraction update (2 lakh -> 3 lakh) causing merge_conflict
	const updatedExtraction = makeSeededScheme({
		snapshot: snap2,
		schemeKey,
		titleQuote: "Test National Merit Scholarship",
		incomeQuote: "Annual family income must not exceed Rs 300000.",
		amountQuote: "Award amount Rs 20000 per year.",
		cycleQuote: "Closes 31-10-2026 AY 2026-27.",
		incomeLimit: 300000,
	});
	const conflictRes = await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, updatedExtraction, { blocking: false, guideline: null, at: new Date("2026-10-05T10:00:00.000Z"), runId: "r-conflict", allIssues: [] });
	for (const iss of conflictRes.extraIssues) {
		await store.upsertIssue({
			...iss,
			sourceId: "nsp_central_sector",
			schemeKey,
			issueScope: "scholarship",
			blockingPath: conflictRes.blockingPath,
			proposal: conflictRes.proposal,
			seenAt: new Date("2026-10-05T10:00:00.000Z"),
			runId: "r-conflict",
		});
	}

	const reviewNow = new Date("2026-10-06T09:00:00.000Z");
	const service = createReviewService({
		store,
		clearCache: async () => { cacheCleared++; },
		notifyDataChange: async (ev) => { notifiedEvents.push(ev); },
		now: () => reviewNow,
	});

	const listed = await service.listIssues({ status: "open" });
	assert.equal(listed.issues.length, 1);
	const issueId = listed.issues[0].id;
	const detail = await service.getIssueDetail(issueId);
	assert.equal(detail.comparison.baseline.eligibility.familyIncome.max, 200000);
	assert.equal(detail.comparison.proposed.eligibility.familyIncome.max, 300000);
	assert.ok(detail.approval.requiresCorrection);

	// 1. Direct approve without resolving conflict / corrections is blocked (422)
	await assert.rejects(
		service.approveIssue({ issueId, actor: admin, body: { concurrency: detail.concurrency } }),
		(err) => err.status === 422 && err.code === "CORRECTION_REQUIRED",
	);

	// 2. Invalid eligibility ruleTree rejected (422), DB unchanged
	await assert.rejects(
		service.approveIssue({
			issueId,
			actor: admin,
			body: {
				concurrency: detail.concurrency,
				corrections: {
					ruleTree: { type: "INVALID_NODE", children: [] },
				},
			},
		}),
		(err) => err.status === 422 && err.code === "INVALID_RULE_TREE",
	);

	// 3. Forged / non-verbatim quote in evidenceBindings fails 422 (missing/insufficient evidence prevents approval!)
	await assert.rejects(
		service.approveIssue({
			issueId,
			actor: admin,
			body: {
				concurrency: detail.concurrency,
				corrections: {
					ruleTree: null,
					eligibility: { familyIncome: { max: 300000, operator: "LTE" } },
					evidenceBindings: [{ field: "familyIncome", snapshotId: snap2.id, quote: "Annual family income limit Rs 999999 fabricated" }],
				},
			},
		}),
		(err) => err.status === 422 && err.code === "INVALID_EVIDENCE_QUOTE",
	);

	// 4. Stale proposal concurrency hash rejected with 409
	await assert.rejects(
		service.approveIssue({
			issueId,
			actor: admin,
			body: {
				concurrency: { ...detail.concurrency, expectedProposalHash: "0".repeat(64) },
				corrections: { ruleTree: null },
			},
		}),
		(err) => err.status === 409 && err.code === "STALE_PROPOSAL",
	);

	// 5. Hold ("Keep Under Review") preserves needs_review and logs audit trail without publishing!
	const holdReqId = randomUUID();
	const held = await service.holdIssue({
		issueId,
		actor: admin,
		body: { requestId: holdReqId, reason: "Checking ministry circular before adopting 3 lakh cap", concurrency: detail.concurrency },
	});
	assert.equal(held.issue.status, "acknowledged");
	assert.equal((await store.getScholarship(schemeKey)).publication.state, "needs_review");

	// 6. Valid corrected approval adopting updated ruleTree + verified snapshot quotations publishes cleanly!
	const approveReqId = randomUUID();
	const approved = await service.approveIssue({
		issueId,
		actor: admin,
		body: {
			requestId: approveReqId,
			reason: "Verified updated official 3 lakh ceiling in v2 guideline PDF.",
			concurrency: detail.concurrency,
			corrections: {
				eligibility: { familyIncome: { max: 300000, operator: "LTE" } },
				ruleTree: {
					type: "AND",
					id: "root_policy",
					children: [{ type: "CONDITION", id: `${schemeKey}#income`, field: "familyIncome", operator: "LTE", targetValue: 300000 }],
				},
				evidenceBindings: [
					{ field: "eligibility", ruleId: "policy_tree", snapshotId: snap2.id, quote: text2 },
					{ field: "familyIncome", ruleId: `${schemeKey}#income`, snapshotId: snap2.id, quote: "Annual family income must not exceed Rs 300000." },
				],
			},
		},
	});
	assert.equal(approved.idempotent, false);
	assert.equal(approved.scholarship.publicationState, "published");
	assert.equal(approved.scholarship.rules[0].targetValue, 300000);
	assert.equal(approved.issue.status, "approved");
	assert.ok(approved.scholarshipVersionId);
	assert.ok(approved.eligibilityVersionId);
	assert.ok(cacheCleared >= 1);
	assert.ok(notifiedEvents.some((e) => e.changeType === "ELIGIBILITY_RULES_CHANGED"));

	const versions = await store.listVersions(schemeKey);
	assert.ok(versions.some((v) => v.runId === `review:${issueId}` && v.summary.includes("Priya Sharma")));
	const eligVer = await store.getEligibilityVersion(approved.eligibilityVersionId);
	assert.equal(eligVer.verified, true);
	assert.equal(eligVer.snapshot.rules[0].targetValue, 300000);

	// 7. Duplicate submission with same requestId AND same payload returns idempotent success without creating duplicate versions
	const approvePayload = {
		requestId: approveReqId,
		reason: "Verified updated official 3 lakh ceiling in v2 guideline PDF.",
		concurrency: detail.concurrency,
		corrections: {
			eligibility: { familyIncome: { max: 300000, operator: "LTE" } },
			ruleTree: {
				type: "AND",
				id: "root_policy",
				children: [{ type: "CONDITION", id: `${schemeKey}#income`, field: "familyIncome", operator: "LTE", targetValue: 300000 }],
			},
			evidenceBindings: [
				{ field: "eligibility", ruleId: "policy_tree", snapshotId: snap2.id, quote: text2 },
				{ field: "familyIncome", ruleId: `${schemeKey}#income`, snapshotId: snap2.id, quote: "Annual family income must not exceed Rs 300000." },
			],
		},
	};
	const versionCountBefore = versions.length;
	const dup = await service.approveIssue({ issueId, actor: admin, body: approvePayload });
	assert.equal(dup.idempotent, true);
	assert.equal(dup.scholarshipVersionId, approved.scholarshipVersionId);
	assert.equal(dup.eligibilityVersionId, approved.eligibilityVersionId);
	assert.equal((await store.listVersions(schemeKey)).length, versionCountBefore);

	// 7b. Same requestId with DIFFERENT payload MUST fail 409 IDEMPOTENCY_KEY_REUSE
	await assert.rejects(
		service.approveIssue({
			issueId,
			actor: admin,
			body: { requestId: approveReqId, reason: "Different tampered payload", concurrency: detail.concurrency },
		}),
		(err) => err.status === 409 && err.code === "IDEMPOTENCY_KEY_REUSE",
	);

	// 8. Second distinct approval request after completion fails with 409 ISSUE_ALREADY_DECIDED
	await assert.rejects(
		service.approveIssue({ issueId, actor: admin, body: { requestId: randomUUID(), concurrency: detail.concurrency } }),
		(err) => err.status === 409 && err.code === "ISSUE_ALREADY_DECIDED",
	);
});

test("rejecting a merge_conflict restores previously trusted published rules and suppresses identical repeat crawl", async () => {
	const store = new MemoryStore();
	const at = new Date("2026-10-01T10:00:00.000Z");
	const admin = { _id: "bbbbbbbbbbbbbbbbbbbbbbbb", name: "Admin Two", email: "admin2@udaan.gov.in", role: "admin" };

	const text1 = "Test National Merit Scholarship\nAnnual family income must not exceed Rs 200000.\nAward amount Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
	const text2 = "Test National Merit Scholarship\nAnnual family income must not exceed Rs 300000.\nAward amount Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
	const snap1 = await store.saveSnapshot(makeSnapshotPayload(text1));
	const snap2 = await store.saveSnapshot(makeSnapshotPayload(text2, "https://scholarships.gov.in/v2.pdf"));
	const pipeline = new Pipeline({ store, now: () => at });
	const schemeKey = "nsp:test:reject-restore";

	const baselineScheme = makeSeededScheme({
		snapshot: snap1,
		schemeKey,
		titleQuote: "Test National Merit Scholarship",
		incomeQuote: "Annual family income must not exceed Rs 200000.",
		amountQuote: "Award amount Rs 20000 per year.",
		cycleQuote: "Closes 31-10-2026 AY 2026-27.",
		incomeLimit: 200000,
		ruleTree: { type: "AND", id: "root", children: [{ type: "CONDITION", id: `${schemeKey}#income`, field: "familyIncome", operator: "LTE", targetValue: 200000 }] },
	});
	baselineScheme.fieldEvidence.push(makeEvidence(snap1, text1, { field: "eligibility" }));
	baselineScheme.provenanceQuotes.push({ ruleId: "policy_tree", sourceUrl: snap1.url, quote: text1, clause: "full", page: 1, snapshotId: snap1.id, verifiedAt: snap1.fetchedAt });
	await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, baselineScheme, { blocking: false, guideline: null, at, runId: "r1", allIssues: [] });

	const incomingConflict = makeSeededScheme({
		snapshot: snap2,
		schemeKey,
		titleQuote: "Test National Merit Scholarship",
		incomeQuote: "Annual family income must not exceed Rs 300000.",
		amountQuote: "Award amount Rs 20000 per year.",
		cycleQuote: "Closes 31-10-2026 AY 2026-27.",
		incomeLimit: 300000,
	});
	const res = await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, incomingConflict, { blocking: false, guideline: null, at: new Date("2026-10-02T10:00:00.000Z"), runId: "r2", allIssues: [] });
	for (const iss of res.extraIssues) {
		await store.upsertIssue({
			...iss,
			sourceId: "nsp_central_sector",
			schemeKey,
			issueScope: "scholarship",
			blockingPath: res.blockingPath,
			proposal: res.proposal,
			seenAt: new Date("2026-10-02T10:00:00.000Z"),
			runId: "r2",
		});
	}

	const service = createReviewService({ store, clearCache: async () => {}, now: () => new Date("2026-10-03T10:00:00.000Z") });
	const [item] = (await service.listIssues({ status: "open" })).issues;
	const detail = await service.getIssueDetail(item.id);
	const rejected = await service.rejectIssue({
		issueId: item.id,
		actor: admin,
		body: { reason: "Draft PDF v2 is not signed by ministry; retain trusted 2 lakh limit.", concurrency: detail.concurrency },
	});
	assert.equal(rejected.issue.status, "rejected");
	assert.equal(rejected.scholarship.publicationState, "published");
	assert.equal(rejected.scholarship.eligibility.familyIncome.max, 200000);
	assert.equal(rejected.scholarship.rules[0].targetValue, 200000);

	// Re-ingesting the EXACT same rejected proposalHash keeps it rejected rather than re-spamming open queue
	for (const iss of res.extraIssues) {
		await store.upsertIssue({
			...iss,
			sourceId: "nsp_central_sector",
			schemeKey,
			issueScope: "scholarship",
			blockingPath: res.blockingPath,
			proposal: res.proposal,
			seenAt: new Date("2026-10-04T10:00:00.000Z"),
			runId: "r3",
		});
	}
	assert.equal((await service.listIssues({ status: "open" })).issues.length, 0);
	const rejList = await service.listIssues({ status: "rejected" });
	assert.equal(rejList.issues.length, 1);
	assert.equal(rejList.issues[0].occurrences, 2);
});

test("page extraction blockers & invalid dates cannot be bypassed, while valid evidence-backed proposals approve directly without corrections", async () => {
	const store = new MemoryStore();
	const at = new Date("2026-10-01T10:00:00.000Z");
	const admin = { _id: "cccccccccccccccccccccccc", name: "Admin Three", email: "admin3@udaan.gov.in", role: "admin" };

	const text1 = "Direct Approve Scholarship\nAnnual family income must not exceed Rs 200000.\nAward amount Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
	const text2 = "Direct Approve Scholarship\nAnnual family income must not exceed Rs 300000.\nAward amount Rs 25000 per year.\nCloses 15-11-2026 AY 2026-27.";
	const snap1 = await store.saveSnapshot(makeSnapshotPayload(text1));
	const snap2 = await store.saveSnapshot(makeSnapshotPayload(text2, "https://scholarships.gov.in/direct-v2.pdf"));
	const pipeline = new Pipeline({ store, now: () => at });

	// 1. Page extraction blocker cannot be approved directly
	await store.upsertIssue({
		sourceId: "nsp_central_sector",
		schemeKey: null,
		issueScope: "page",
		blockingPath: "page_extraction",
		code: "page_structure_changed",
		severity: "blocking",
		message: "HTML layout changed; no schemes extracted.",
		seenAt: at,
		runId: "r-page",
	});
	const [pageIssue] = await store.listIssues({ code: "page_structure_changed" });
	const service = createReviewService({ store, clearCache: async () => {}, now: () => new Date("2026-10-02T10:00:00.000Z") });
	const pageDetail = await service.getIssueDetail(pageIssue.id);
	assert.equal(pageDetail.approval.approvalEligible, false);
	await assert.rejects(
		service.approveIssue({ issueId: pageIssue.id, actor: admin, body: { concurrency: pageDetail.concurrency } }),
		(err) => err.status === 422 && err.code === "EXTRACTION_BLOCKER_REQUIRES_RECRAWL",
	);

	// 2. Existing scheme with close_before_open in incoming proposal cannot be approved as-is without fixing dates
	const schemeKey = "nsp:test:direct-scheme";
	const baseline = makeSeededScheme({
		snapshot: snap1,
		schemeKey,
		titleQuote: "Direct Approve Scholarship",
		incomeQuote: "Annual family income must not exceed Rs 200000.",
		amountQuote: "Award amount Rs 20000 per year.",
		cycleQuote: "Closes 31-10-2026 AY 2026-27.",
		incomeLimit: 200000,
	});
	await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, baseline, { blocking: false, guideline: null, at, runId: "r1", allIssues: [] });

	const badDatesIncoming = makeSeededScheme({
		snapshot: snap2,
		schemeKey,
		titleQuote: "Direct Approve Scholarship",
		incomeQuote: "Annual family income must not exceed Rs 300000.",
		amountQuote: "Award amount Rs 25000 per year.",
		cycleQuote: "Closes 15-11-2026 AY 2026-27.",
		incomeLimit: 300000,
	});
	badDatesIncoming.amount.value = 25000;
	badDatesIncoming.cycles[0].opensAt = new Date("2026-12-01T00:00:00.000Z");
	const blockedRes = await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, badDatesIncoming, {
		blocking: true,
		guideline: null,
		at: new Date("2026-10-02T09:00:00.000Z"),
		runId: "r2",
		allIssues: [{ code: "close_before_open", severity: "blocking", message: "Closing date is before opening date." }],
	});
	await store.upsertIssue({
		sourceId: "nsp_central_sector",
		schemeKey,
		issueScope: "scholarship",
		blockingPath: blockedRes.blockingPath,
		proposal: blockedRes.proposal,
		code: "close_before_open",
		severity: "blocking",
		message: "Closing date is before opening date.",
		seenAt: new Date("2026-10-02T09:00:00.000Z"),
		runId: "r2",
	});
	const [blockedIssue] = await store.listIssues({ code: "close_before_open", schemeKey });
	const blockedDetail = await service.getIssueDetail(blockedIssue.id);
	await assert.rejects(
		service.approveIssue({ issueId: blockedIssue.id, actor: admin, body: { concurrency: blockedDetail.concurrency } }),
		(err) => err.status === 422 && err.code === "CORRECTION_REQUIRED",
	);
	await assert.rejects(
		service.approveIssue({ issueId: blockedIssue.id, actor: admin, body: { concurrency: blockedDetail.concurrency, corrections: { summary: "Updated summary only" } } }),
		(err) => err.status === 422 && err.code === "VALIDATION_FAILED",
	);

	// 3. Valid evidenced incoming proposal (e.g. non-structural review warning on scheme without ruleTree conflict) approves directly WITHOUT corrections!
	const validIncoming = makeSeededScheme({
		snapshot: snap2,
		schemeKey,
		titleQuote: "Direct Approve Scholarship",
		incomeQuote: "Annual family income must not exceed Rs 300000.",
		amountQuote: "Award amount Rs 25000 per year.",
		cycleQuote: "Closes 15-11-2026 AY 2026-27.",
		incomeLimit: 300000,
	});
	validIncoming.amount.value = 25000;
	validIncoming.cycles[0].closesAt = new Date("2026-11-15T00:00:00.000Z");
	await store.upsertIssue({
		sourceId: "nsp_central_sector",
		schemeKey,
		issueScope: "scholarship",
		blockingPath: "warning_applied",
		proposal: {
			capturedAt: new Date("2026-10-02T09:30:00.000Z"),
			proposalHash: "direct_valid_hash_001",
			snapshotIds: [snap2.id],
			baseline: blockedRes.proposal.baseline,
			proposed: {
				...validIncoming,
				publicationState: "needs_review",
			},
			deltas: blockedRes.proposal.deltas,
			cycleDeltas: [],
		},
		code: "deadline_extended_requires_confirmation",
		severity: "warning",
		message: "Official notice extended closing date and raised income ceiling to 3 lakh.",
		seenAt: new Date("2026-10-02T09:30:00.000Z"),
		runId: "r3",
	});
	const [directIssue] = await store.listIssues({ code: "deadline_extended_requires_confirmation", schemeKey });
	const directDetail = await service.getIssueDetail(directIssue.id);
	assert.equal(directDetail.approval.approvalEligible, true);
	assert.equal(directDetail.approval.requiresCorrection, false);
	const approvedDirect = await service.approveIssue({
		issueId: directIssue.id,
		actor: admin,
		body: { requestId: randomUUID(), reason: "Confirmed directly against snap2 guideline.", concurrency: directDetail.concurrency },
	});
	assert.equal(approvedDirect.idempotent, false);
	assert.equal(approvedDirect.issue.status, "approved");
	assert.equal(approvedDirect.scholarship.eligibility.familyIncome.max, 300000);
	assert.equal(approvedDirect.scholarship.amount.value, 25000);
	assert.equal(approvedDirect.scholarship.publicationState, "published");
});

test("audit-1 & 5: partial write failures roll back scholarship/cycles cleanly, release claims safely, and stale reject never overwrites newer state", async () => {
	const store = new MemoryStore();
	const at = new Date("2026-10-01T10:00:00.000Z");
	const admin = { _id: "dddddddddddddddddddddddd", name: "Audit Admin", email: "audit@udaan.gov.in", role: "admin" };
	const text1 = "Rollback Test Scholarship\nAnnual family income must not exceed Rs 200000.\nAward amount Rs 15000 per year.\nCloses 31-10-2026 AY 2026-27.";
	const text2 = "Rollback Test Scholarship\nAnnual family income must not exceed Rs 300000.\nAward amount Rs 15000 per year.\nCloses 30-11-2026 AY 2026-27.";
	const snap1 = await store.saveSnapshot(makeSnapshotPayload(text1));
	const snap2 = await store.saveSnapshot(makeSnapshotPayload(text2, "https://scholarships.gov.in/rollback-v2.pdf"));
	const pipeline = new Pipeline({ store, now: () => at });
	const schemeKey = "nsp:test:rollback-scheme";

	const baseline = makeSeededScheme({
		snapshot: snap1,
		schemeKey,
		titleQuote: "Rollback Test Scholarship",
		incomeQuote: "Annual family income must not exceed Rs 200000.",
		amountQuote: "Award amount Rs 15000 per year.",
		cycleQuote: "Closes 31-10-2026 AY 2026-27.",
		incomeLimit: 200000,
		ruleTree: { type: "AND", id: "root", children: [{ type: "CONDITION", id: `${schemeKey}#income`, field: "familyIncome", operator: "LTE", targetValue: 200000 }] },
	});
	baseline.title = "Rollback Test Scholarship";
	baseline.amount.value = 15000;
	baseline.fieldEvidence.push(makeEvidence(snap1, text1, { field: "eligibility" }));
	baseline.provenanceQuotes.push({ ruleId: "policy_tree", sourceUrl: snap1.url, quote: text1, clause: "full", page: 1, snapshotId: snap1.id, verifiedAt: snap1.fetchedAt });
	await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, baseline, { blocking: false, guideline: null, at, runId: "r-rb1", allIssues: [] });

	const incoming = makeSeededScheme({
		snapshot: snap2,
		schemeKey,
		titleQuote: "Rollback Test Scholarship",
		incomeQuote: "Annual family income must not exceed Rs 300000.",
		amountQuote: "Award amount Rs 15000 per year.",
		cycleQuote: "Closes 30-11-2026 AY 2026-27.",
		incomeLimit: 300000,
	});
	incoming.title = "Rollback Test Scholarship";
	incoming.amount.value = 15000;
	incoming.cycles[0].closesAt = new Date("2026-11-30T23:59:59.000Z");
	const conflictRes = await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, incoming, { blocking: false, guideline: null, at: new Date("2026-10-05T10:00:00.000Z"), runId: "r-rb2", allIssues: [] });
	for (const iss of conflictRes.extraIssues) {
		await store.upsertIssue({
			...iss,
			sourceId: "nsp_central_sector",
			schemeKey,
			issueScope: "scholarship",
			blockingPath: conflictRes.blockingPath,
			proposal: conflictRes.proposal,
			seenAt: new Date("2026-10-05T10:00:00.000Z"),
			runId: "r-rb2",
		});
	}
	const [issue] = await store.listIssues({ schemeKey, status: "open" });

	// Simulate mid-approval crash right inside addVersion AFTER saveCycle & saveScholarship!
	const origAddVersion = store.addVersion.bind(store);
	let failNextAddVersion = true;
	store.addVersion = async (...args) => {
		if (failNextAddVersion) {
			failNextAddVersion = false;
			throw new Error("Simulated Mongo connection drop before ScholarshipVersion write");
		}
		return origAddVersion(...args);
	};

	const service = createReviewService({ store, clearCache: async () => {}, now: () => new Date("2026-10-06T10:00:00.000Z") });
	const detail = await service.getIssueDetail(issue.id);
	const preCrashScheme = await store.getScholarship(schemeKey);
	const preCrashCycle = await store.getCycle(schemeKey, "2026-27", "general");

	await assert.rejects(
		service.approveIssue({
			issueId: issue.id,
			actor: admin,
			body: {
				concurrency: detail.concurrency,
				corrections: {
					eligibility: { familyIncome: { max: 300000, operator: "LTE" } },
					ruleTree: { type: "AND", id: "root", children: [{ type: "CONDITION", id: `${schemeKey}#income`, field: "familyIncome", operator: "LTE", targetValue: 300000 }] },
					evidenceBindings: [
						{ field: "eligibility", ruleId: "policy_tree", snapshotId: snap2.id, quote: text2 },
						{ field: "familyIncome", ruleId: `${schemeKey}#income`, snapshotId: snap2.id, quote: "Annual family income must not exceed Rs 300000." },
					],
				},
			},
		}),
		/Simulated Mongo connection drop/,
	);

	// Compensating rollback restored scholarship & cycle AND freed reviewClaim cleanly
	const postCrashScheme = await store.getScholarship(schemeKey);
	const postCrashCycle = await store.getCycle(schemeKey, "2026-27", "general");
	const postCrashIssue = await store.getIssueById(issue.id);
	assert.equal(postCrashScheme.publication.state, preCrashScheme.publication.state);
	assert.equal(postCrashScheme.dataHash, preCrashScheme.dataHash);
	assert.equal(new Date(postCrashCycle.closesAt).toISOString(), new Date(preCrashCycle.closesAt).toISOString());
	assert.equal(postCrashIssue.status, "open");
	assert.equal(postCrashIssue.reviewClaim, null);

	// Claim expiry & ownership protection: old owner cannot release new owner's claim after expiry
	const claim1 = await store.claimIssueReview(issue.id, { claimId: "old-claim", at: new Date("2026-10-06T10:00:00Z"), leaseMs: 1000 });
	assert.ok(claim1);
	const claim2 = await store.claimIssueReview(issue.id, { claimId: "new-claim", at: new Date("2026-10-06T10:00:05Z"), leaseMs: 30000 });
	assert.ok(claim2);
	await store.releaseIssueReviewClaim(issue.id, "old-claim");
	assert.equal((await store.getIssueById(issue.id)).reviewClaim.claimId, "new-claim");
	await store.releaseIssueReviewClaim(issue.id, "new-claim");

	// Rejecting merge_conflict MUST record ScholarshipVersion + EligibilityRuleVersion AND guard post-conflict edits even without concurrency!
	const currentConflictScheme = await store.getScholarship(schemeKey);
	await store.saveScholarship({ ...currentConflictScheme, organization: "Manually Edited Newer Org", dataHash: "newer_edited_hash" });
	await assert.rejects(
		service.rejectIssue({
			issueId: issue.id,
			actor: admin,
			body: { reason: "Attempt stale reject without passing concurrency token" },
		}),
		(err) => err.status === 409 && err.code === "STALE_PROPOSAL",
	);

	// Restore exact pre-reject conflict doc so valid reject runs cleanly and creates ScholarshipVersion + EligibilityRuleVersion
	await store.saveScholarship(currentConflictScheme);
	const versionsBeforeReject = (await store.listVersions(schemeKey)).length;
	const rejOut = await service.rejectIssue({
		issueId: issue.id,
		actor: admin,
		body: { requestId: randomUUID(), reason: "Reject unverified PDF update; restore 2 lakh baseline." },
	});
	assert.equal(rejOut.scholarship.publicationState, "published");
	assert.equal(rejOut.scholarship.eligibility.familyIncome.max, 200000);
	assert.ok(rejOut.scholarshipVersionId);
	assert.ok(rejOut.eligibilityVersionId);
	const versionsAfterReject = await store.listVersions(schemeKey);
	assert.equal(versionsAfterReject.length, versionsBeforeReject + 1);
	assert.match(versionsAfterReject.at(-1).summary, /restored trusted published baseline/i);
});

test("audit-3: cross-source, cross-scholarship, tampered contentSha256 & unrelated quote value mismatches are rejected", async () => {
	const store = new MemoryStore();
	const at = new Date("2026-10-01T10:00:00.000Z");
	const admin = { _id: "eeeeeeeeeeeeeeeeeeeeeeee", name: "Evidence Auditor", email: "ev@udaan.gov.in", role: "admin" };

	const textNsp = "Evidence Check Scholarship\nAnnual family income must not exceed Rs 200000.\nAward amount Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
	const textOtherSchemeSamePortal = "Unrelated Different Scheme\nAnnual family income must not exceed Rs 900000.\nAward amount Rs 50000 per year.";
	const textOtherSource = "UP State Scholarship\nAnnual family income must not exceed Rs 800000.";
	const snapNsp = await store.saveSnapshot(makeSnapshotPayload(textNsp, "https://scholarships.gov.in/ev-check.pdf"));
	const snapOtherScheme = await store.saveSnapshot(makeSnapshotPayload(textOtherSchemeSamePortal, "https://scholarships.gov.in/different-scheme.pdf"));
	const snapUp = await store.saveSnapshot({ ...makeSnapshotPayload(textOtherSource, "https://scholarship.up.gov.in/rules.pdf"), sourceId: "up_state_scholarship" });

	// 1. contentSha256 mismatch caught by verifyEvidence
	const ev = makeEvidence(snapNsp, "Annual family income must not exceed Rs 200000.", { field: "familyIncome" });
	assert.equal(verifyEvidence({ ...ev, contentSha256: "f".repeat(64) }, snapNsp).reason, "content_hash_mismatch");

	const pipeline = new Pipeline({ store, now: () => at });
	const schemeKey = "nsp:test:evidence-strict";
	const base = makeSeededScheme({
		snapshot: snapNsp,
		schemeKey,
		titleQuote: "Evidence Check Scholarship",
		incomeQuote: "Annual family income must not exceed Rs 200000.",
		amountQuote: "Award amount Rs 20000 per year.",
		cycleQuote: "Closes 31-10-2026 AY 2026-27.",
		incomeLimit: 200000,
	});
	base.title = "Evidence Check Scholarship";
	await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, base, { blocking: false, guideline: null, at, runId: "r-ev1", allIssues: [] });

	await store.upsertIssue({
		sourceId: "nsp_central_sector",
		schemeKey,
		issueScope: "scholarship",
		blockingPath: "warning_applied",
		code: "eligibility_manual_review",
		severity: "warning",
		message: "Verify income update manually.",
		seenAt: at,
		runId: "r-ev2",
	});
	const [issue] = await store.listIssues({ schemeKey, status: "open" });
	const service = createReviewService({ store, clearCache: async () => {}, now: () => new Date("2026-10-02T10:00:00.000Z") });
	const detail = await service.getIssueDetail(issue.id);

	// 2. Snapshot from DIFFERENT sourceId (even ending in .gov.in!) rejected
	await assert.rejects(
		service.approveIssue({
			issueId: issue.id,
			actor: admin,
			body: {
				concurrency: detail.concurrency,
				corrections: {
					eligibility: { familyIncome: { max: 800000, operator: "LTE" } },
					evidenceBindings: [{ field: "familyIncome", ruleId: `${schemeKey}#income`, snapshotId: snapUp.id, quote: "Annual family income must not exceed Rs 800000." }],
				},
			},
		}),
		(err) => err.status === 422 && err.code === "CROSS_SOURCE_SNAPSHOT",
	);

	// 3. Unrelated snapshot from ANOTHER scholarship on same portal rejected
	await assert.rejects(
		service.approveIssue({
			issueId: issue.id,
			actor: admin,
			body: {
				concurrency: detail.concurrency,
				corrections: {
					eligibility: { familyIncome: { max: 900000, operator: "LTE" } },
					evidenceBindings: [{ field: "familyIncome", ruleId: `${schemeKey}#income`, snapshotId: snapOtherScheme.id, quote: "Annual family income must not exceed Rs 900000." }],
				},
			},
		}),
		(err) => err.status === 422 && err.code === "CROSS_SCHOLARSHIP_SNAPSHOT",
	);

	// 4. Verbatim quote from RIGHT snapshot that does NOT support the proposed numeric value rejected
	await assert.rejects(
		service.approveIssue({
			issueId: issue.id,
			actor: admin,
			body: {
				concurrency: detail.concurrency,
				corrections: {
					eligibility: { familyIncome: { max: 500000, operator: "LTE" } },
					evidenceBindings: [{ field: "familyIncome", ruleId: `${schemeKey}#income`, snapshotId: snapNsp.id, quote: "Evidence Check Scholarship" }],
				},
			},
		}),
		(err) => err.status === 422 && err.code === "EVIDENCE_VALUE_MISMATCH",
	);
});

test("audit-6: resolveIssues never auto-resolves primary page issues on fallback, failed upserts, or 304 PDF runs", async () => {
	const store = new MemoryStore();
	const at1 = new Date("2026-09-17T08:00:00.000Z");
	const at2 = new Date("2026-09-18T08:00:00.000Z");
	const harness = makeHarness({ now: at1, store });
	await harness.run();

	// Seed an open primary page issue, PDF gazette page issue, and scheme issue on nsp_central_sector
	await store.upsertIssue({
		sourceId: NSP.id,
		schemeKey: null,
		issueScope: "page",
		blockingPath: "page_extraction",
		code: "page_structure_changed",
		severity: "blocking",
		message: "Primary listing DOM changed.",
		seenAt: at1,
		runId: "r-primary-fail",
	});
	await store.upsertIssue({
		sourceId: NSP.id,
		schemeKey: null,
		issueScope: "page",
		blockingPath: "page_extraction",
		code: "gazette_review_required",
		severity: "warning",
		message: "PDF OCR layout requires review.",
		seenAt: at1,
		runId: "r-gazette-pdf",
	});
	await store.upsertIssue({
		sourceId: NSP.id,
		schemeKey: KEYS.pragatiDegree,
		issueScope: "scholarship",
		blockingPath: "warning_applied",
		code: "guideline_layout_review",
		severity: "warning",
		message: "PDF layout warning still unfixed.",
		seenAt: at1,
		runId: "r-pdf-warn",
	});

	// 1. Fallback run (isFallback: true, same source.id) that publishes schemes MUST NOT auto-resolve primary page issues
	const listingEntry = NSP.entries.find((e) => e.role === "listing");
	const fallbackRes = await harness.pipeline.runSourceAttempt({
		...NSP,
		isFallback: true,
		entries: [listingEntry],
		followUps: { maxPerRun: 0 },
	});
	assert.ok(fallbackRes.counts.published > 0);
	assert.equal(
		(await store.listIssues({ sourceId: NSP.id, code: "page_structure_changed", status: "open" })).length,
		1,
		"Fallback run must never mark primary page_structure_changed resolved",
	);

	// 2. Partial run where csss succeeds (published >= 1) while pragatiDegree upsert throws UPSERT_FAILED
	// MUST leave pragatiDegree open issue AND page issues unresolved!
	const origUpsert = harness.pipeline.upsert.bind(harness.pipeline);
	harness.pipeline.upsert = async (source, incoming, ctx) => {
		if (incoming.schemeKey === KEYS.pragatiDegree) {
			throw new Error("Simulated per-scheme upsert error");
		}
		return origUpsert(source, incoming, ctx);
	};
	const partialRes = await harness.pipeline.runSourceAttempt(NSP);
	harness.pipeline.upsert = origUpsert;
	assert.equal(partialRes.status, "partial");
	assert.ok(partialRes.counts.published > 0);
	assert.equal(
		(await store.listIssues({ sourceId: NSP.id, schemeKey: KEYS.pragatiDegree, code: "guideline_layout_review", status: "open" })).length,
		1,
		"Failed scheme upsert must not auto-resolve open scheme issues",
	);
	assert.equal(
		(await store.listIssues({ sourceId: NSP.id, code: "page_structure_changed", status: "open" })).length,
		1,
		"Run with errors must not auto-resolve open page issues",
	);

	// 3. Clean run where guideline PDF returns 304 (notModified + kind=pdf) MUST NOT close open gazette_review_required
	const origFetchDoc = harness.pipeline.fetchDocument.bind(harness.pipeline);
	harness.pipeline.fetchDocument = async (source, entry, fetcher, run) => {
		const res = await origFetchDoc(source, entry, fetcher, run);
		if (entry.role === "guidelines") {
			const lastPage = run.pages.at(-1);
			if (lastPage) {
				lastPage.notModified = true;
				lastPage.kind = "pdf";
			}
		}
		return res;
	};
	await store.saveSnapshot(makeSnapshotPayload("Unrelated", LISTING_URL));
	harness.pipeline.now = () => at2;
	const pdf304Res = await harness.pipeline.runSourceAttempt(NSP);
	harness.pipeline.fetchDocument = origFetchDoc;
	assert.equal(pdf304Res.status, "success");
	assert.equal(
		(await store.listIssues({ sourceId: NSP.id, code: "gazette_review_required", status: "open" })).length,
		1,
		"Run with un-reparsed 304 PDF must not auto-resolve PDF page issues",
	);
});

test("audit-7: getScholarshipById & getScholarshipHistory reject needs_review, missing-state, and retired history", async (t) => {
	const callMock = (fn, params) => new Promise((resolve) => {
		let status = 200;
		let body = null;
		fn({ params }, { status(c) { status = c; return this; }, json(d) { body = d; resolve({ status, body }); return this; } });
	});

	t.mock.method(Scholarship, "findOne", (q) => ({
		select() { return this; },
		lean: async () => {
			if (q["publication.state"] === "published") return null;
			return { _id: "507f1f77bcf86cd799439099", title: "Unpublished Scheme", publication: {} };
		},
	}));
	t.mock.method(ScholarshipVersion, "find", () => ({
		sort() { return this; },
		lean: async () => [{ _id: "v1", changeType: "FIRST_OBSERVED", summary: "Secret draft version" }],
	}));
	t.mock.method(ScholarshipCycle, "find", () => ({ sort() { return this; }, lean: async () => [] }));

	// Unexpected/missing publication.state must 404 on GET /:id
	const detailRes = await callMock(getScholarshipById, { id: "507f1f77bcf86cd799439099" });
	assert.equal(detailRes.status, 404);

	// GET /:id/history by ObjectId OR slug must 404 when not published
	const histById = await callMock(getScholarshipHistory, { id: "507f1f77bcf86cd799439099" });
	const histBySlug = await callMock(getScholarshipHistory, { id: "secret-draft-slug" });
	assert.equal(histById.status, 404);
	assert.equal(histBySlug.status, 404);
});

test("integrity-1: staged approval crash recovery across every write boundary without exposing partial approvals", async () => {
	const adminActor = { _id: "admin-crash-1", role: "admin", name: "Crash Auditor" };

	async function upsertAndGet(store, payload) {
		await store.upsertIssue(payload);
		const [found] = await store.listIssues({ schemeKey: payload.schemeKey, code: payload.code });
		return found;
	}

	async function seedConflictScenario(store) {
		const at1 = new Date("2026-10-01T10:00:00.000Z");
		const t1 = "Crash Safe Scheme\nAnnual family income must not exceed Rs 200000.\nAward Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const t2 = "Crash Safe Scheme\nAnnual family income must not exceed Rs 300000.\nAward Rs 25000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const s1 = await store.saveSnapshot(makeSnapshotPayload(t1, "https://scholarships.gov.in/crash-v1.pdf"));
		const s2 = await store.saveSnapshot(makeSnapshotPayload(t2, "https://scholarships.gov.in/crash-v2.pdf"));
		const pipeline = new Pipeline({ store, now: () => at1 });

		const base = makeSeededScheme({
			snapshot: s1,
			schemeKey: "nsp:test:crash-safe",
			titleQuote: "Crash Safe Scheme",
			incomeQuote: "Annual family income must not exceed Rs 200000.",
			amountQuote: "Award Rs 20000 per year.",
			cycleQuote: "Closes 31-10-2026 AY 2026-27.",
			incomeLimit: 200000,
		});
		base.title = "Crash Safe Scheme";
		base.officialTitle = "Crash Safe Scheme";
		await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, base, {
			blocking: false, guideline: null, at: at1, runId: "r-base", allIssues: [],
		});

		const proposed = makeSeededScheme({
			snapshot: s2,
			schemeKey: "nsp:test:crash-safe",
			titleQuote: "Crash Safe Scheme",
			incomeQuote: "Annual family income must not exceed Rs 300000.",
			amountQuote: "Award Rs 25000 per year.",
			cycleQuote: "Closes 31-10-2026 AY 2026-27.",
			incomeLimit: 300000,
		});
		proposed.title = "Crash Safe Scheme";
		proposed.officialTitle = "Crash Safe Scheme";
		proposed.amount = { value: 25000, currency: "INR", period: "yearly" };

		const baseline = await store.getScholarship("nsp:test:crash-safe");
		const issue = await upsertAndGet(store, {
			sourceId: "nsp_central_sector",
			schemeKey: "nsp:test:crash-safe",
			issueScope: "scholarship",
			blockingPath: "existing_rejected_before_merge",
			code: "income_proposal_pending",
			severity: "blocking",
			message: "Simulated pending proposal requiring review",
			proposal: {
				blockingPath: "existing_rejected_before_merge",
				proposalHash: "hash-crash-safe-1",
				baseline: {
					...baseline,
					publicationState: "published",
				},
				proposed,
				deltas: [
					{ field: "eligibility.familyIncome", oldValue: baseline.eligibility.familyIncome, newValue: proposed.eligibility.familyIncome },
					{ field: "amount", oldValue: baseline.amount, newValue: proposed.amount },
				],
				snapshotIds: [s2.id],
			},
			seenAt: new Date("2026-10-05T10:00:00.000Z"),
			runId: "r-prop",
		});
		return { store, s2, issue, proposed };
	}

	// Case A: Crash right after EligibilityRuleVersion & ScholarshipVersion (before Stage 2 issue approval)
	for (const hookName of ["afterEligibilityVersion", "afterScholarshipVersion"]) {
		const store = new MemoryStore();
		const { issue, proposed } = await seedConflictScenario(store);
		const crashingService = createReviewService({
			store,
			testHooks: {
				[hookName]: async () => { throw new Error(`SIMULATED_CRASH_${hookName}`); },
			},
		});
		const reqId = randomUUID();
		await assert.rejects(
			crashingService.approveIssue({ issueId: issue.id, actor: adminActor, body: { requestId: reqId, reason: "Approved update" } }),
			new RegExp(`SIMULATED_CRASH_${hookName}`),
		);
		// Public scholarship MUST still show original published baseline (Rs 20000 / 200000), issue MUST still be open
		const publicBefore = await store.getScholarship("nsp:test:crash-safe");
		assert.equal(publicBefore.amount.value, 20000);
		assert.equal(publicBefore.eligibility.familyIncome.max, 200000);
		assert.equal((await store.getIssueById(issue.id)).status, "open");

		// Retrying with same requestId succeeds cleanly without creating duplicate ScholarshipVersion records!
		const cleanService = createReviewService({ store });
		const retryRes = await cleanService.approveIssue({ issueId: issue.id, actor: adminActor, body: { requestId: reqId, reason: "Approved update" } });
		assert.equal(retryRes.scholarship.title, proposed.title);
		const postScheme = await store.getScholarship("nsp:test:crash-safe");
		assert.equal(postScheme.amount.value, 25000);
		assert.equal(postScheme.eligibility.familyIncome.max, 300000);
		const svCount = [...store.versions.values()].filter((v) => v.schemeKey === "nsp:test:crash-safe").length;
		assert.equal(svCount, 2, `Must have initial + 1 approval version (no duplicates after ${hookName})`);
	}

	// Case B: Crash after Stage 2 (issue marked approved + publicationPending=true), BEFORE Stage 3 CAS publication
	{
		const store = new MemoryStore();
		const { issue } = await seedConflictScenario(store);
		const crashingService = createReviewService({
			store,
			testHooks: {
				afterStage2IssueApproved: async () => { throw new Error("SIMULATED_CRASH_STAGE2"); },
			},
		});
		const reqId = randomUUID();
		await assert.rejects(
			crashingService.approveIssue({ issueId: issue.id, actor: adminActor, body: { requestId: reqId, reason: "Stage 2 crash check" } }),
			/SIMULATED_CRASH_STAGE2/,
		);

		// Before recovery: public record is STILL old baseline (20000 / 200000), issue is staged with publicationPending: true
		const midScheme = await store.getScholarship("nsp:test:crash-safe");
		assert.equal(midScheme.amount.value, 20000);
		const midIssue = await store.getIssueById(issue.id);
		assert.equal(midIssue.status, "approved");
		assert.equal(midIssue.review.publicationPending, true);

		// Retrying with same requestId reconciles Stage 3 idempotently and publishes!
		const cleanService = createReviewService({ store });
		const recRes = await cleanService.approveIssue({ issueId: issue.id, actor: adminActor, body: { requestId: reqId, reason: "Stage 2 crash check" } });
		assert.equal(recRes.idempotent, true);
		const finalScheme = await store.getScholarship("nsp:test:crash-safe");
		assert.equal(finalScheme.amount.value, 25000);
		assert.equal(finalScheme.publication.state, "published");
		const finalIssue = await store.getIssueById(issue.id);
		assert.equal(finalIssue.review.publicationPending, false);
		assert.equal(finalIssue.review.stagedScholarshipPayload, null);
		assert.equal([...store.versions.values()].filter((v) => v.schemeKey === "nsp:test:crash-safe").length, 2);
	}

	// Case C: Crash in Stage 3 AFTER Scholarship CAS publish but BEFORE clearing review.publicationPending
	{
		const store = new MemoryStore();
		const { issue } = await seedConflictScenario(store);
		const crashingService = createReviewService({
			store,
			testHooks: {
				afterStage3PublishedBeforeClear: async () => { throw new Error("SIMULATED_CRASH_STAGE3_BEFORE_CLEAR"); },
			},
		});
		const stage3ReqId = randomUUID();
		await assert.rejects(
			crashingService.approveIssue({ issueId: issue.id, actor: adminActor, body: { requestId: stage3ReqId, reason: "Stage 3 clear check" } }),
			/SIMULATED_CRASH_STAGE3_BEFORE_CLEAR/,
		);
		// Scholarship IS published, version IS durable, and publicationPending is still true until reconciled
		assert.equal((await store.getScholarship("nsp:test:crash-safe")).amount.value, 25000);
		assert.equal((await store.getIssueById(issue.id)).review.publicationPending, true);

		const cleanService = createReviewService({ store });
		const remaining = await cleanService.reconcilePendingPublications();
		assert.equal(remaining, 0);
		const reconciledIssue = await store.getIssueById(issue.id);
		assert.equal(reconciledIssue.review.publicationPending, false);
		assert.equal(reconciledIssue.review.stagedScholarshipPayload, null);
		assert.equal([...store.versions.values()].filter((v) => v.schemeKey === "nsp:test:crash-safe").length, 2);
	}
});

test("integrity-2: server-enforced CAS prevents concurrent multi-issue overwrites, approve-vs-reject races, and omitted-token stale writes", async () => {
	const adminActor = { _id: "admin-cas-1", role: "admin", name: "CAS Reviewer" };
	const makeTwoIssuesHarness = async () => {
		const store = new MemoryStore();
		const at1 = new Date("2026-10-01T10:00:00.000Z");
		const t1 = "Multi Issue Scheme\nAnnual family income must not exceed Rs 200000.\nAward Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const t2a = "Multi Issue Scheme\nAnnual family income must not exceed Rs 300000.\nAward Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const t2b = "Multi Issue Scheme\nAnnual family income must not exceed Rs 200000.\nAward Rs 35000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const s1 = await store.saveSnapshot(makeSnapshotPayload(t1, "https://scholarships.gov.in/cas-v1.pdf"));
		const s2a = await store.saveSnapshot(makeSnapshotPayload(t2a, "https://scholarships.gov.in/cas-v2a.pdf"));
		const s2b = await store.saveSnapshot(makeSnapshotPayload(t2b, "https://scholarships.gov.in/cas-v2b.pdf"));
		const pipeline = new Pipeline({ store, now: () => at1 });

		const base = makeSeededScheme({
			snapshot: s1,
			schemeKey: "nsp:test:multi-issue",
			titleQuote: "Multi Issue Scheme",
			incomeQuote: "Annual family income must not exceed Rs 200000.",
			amountQuote: "Award Rs 20000 per year.",
			cycleQuote: "Closes 31-10-2026 AY 2026-27.",
			incomeLimit: 200000,
		});
		base.title = "Multi Issue Scheme";
		base.officialTitle = "Multi Issue Scheme";
		await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, base, {
			blocking: false, guideline: null, at: at1, runId: "r-cas-base", allIssues: [],
		});
		const baseline = await store.getScholarship("nsp:test:multi-issue");

		const propIncome = makeSeededScheme({
			snapshot: s2a,
			schemeKey: "nsp:test:multi-issue",
			titleQuote: "Multi Issue Scheme",
			incomeQuote: "Annual family income must not exceed Rs 300000.",
			amountQuote: "Award Rs 20000 per year.",
			cycleQuote: "Closes 31-10-2026 AY 2026-27.",
			incomeLimit: 300000,
		});
		propIncome.title = "Multi Issue Scheme";
		propIncome.officialTitle = "Multi Issue Scheme";

		const propAmount = makeSeededScheme({
			snapshot: s2b,
			schemeKey: "nsp:test:multi-issue",
			titleQuote: "Multi Issue Scheme",
			incomeQuote: "Annual family income must not exceed Rs 200000.",
			amountQuote: "Award Rs 35000 per year.",
			cycleQuote: "Closes 31-10-2026 AY 2026-27.",
			incomeLimit: 200000,
		});
		propAmount.title = "Multi Issue Scheme";
		propAmount.officialTitle = "Multi Issue Scheme";
		propAmount.amount = { value: 35000, currency: "INR", period: "yearly" };

		await store.upsertIssue({
			sourceId: "nsp_central_sector",
			schemeKey: "nsp:test:multi-issue",
			issueScope: "scholarship",
			blockingPath: "existing_rejected_before_merge",
			code: "income_proposal_a",
			severity: "blocking",
			message: "Income proposal A",
			proposal: {
				blockingPath: "existing_rejected_before_merge",
				proposalHash: "cas-hash-a",
				baseline: { ...baseline, publicationState: "published", dataHash: baseline.dataHash, eligibilityVersion: baseline.eligibilityVersion },
				proposed: propIncome,
				deltas: [{ field: "eligibility.familyIncome", oldValue: baseline.eligibility.familyIncome, newValue: propIncome.eligibility.familyIncome }],
				snapshotIds: [s2a.id],
			},
			seenAt: new Date("2026-10-02T10:00:00.000Z"),
			runId: "r-cas-a",
		});
		await store.upsertIssue({
			sourceId: "nsp_central_sector",
			schemeKey: "nsp:test:multi-issue",
			issueScope: "scholarship",
			blockingPath: "existing_rejected_before_merge",
			code: "amount_proposal_b",
			severity: "blocking",
			message: "Amount proposal B",
			proposal: {
				blockingPath: "existing_rejected_before_merge",
				proposalHash: "cas-hash-b",
				baseline: { ...baseline, publicationState: "published", dataHash: baseline.dataHash, eligibilityVersion: baseline.eligibilityVersion },
				proposed: propAmount,
				deltas: [{ field: "amount", oldValue: baseline.amount, newValue: propAmount.amount }],
				snapshotIds: [s2b.id],
			},
			seenAt: new Date("2026-10-02T11:00:00.000Z"),
			runId: "r-cas-b",
		});
		const [issueA] = await store.listIssues({ schemeKey: "nsp:test:multi-issue", code: "income_proposal_a" });
		const [issueB] = await store.listIssues({ schemeKey: "nsp:test:multi-issue", code: "amount_proposal_b" });
		return { store, issueA, issueB };
	};

	// Scenario 1: Two concurrent approvals of DIFFERENT issues for the SAME scholarship, WITHOUT client concurrency tokens!
	{
		const { store, issueA, issueB } = await makeTwoIssuesHarness();
		let releaseBarrier;
		const barrier = new Promise((r) => { releaseBarrier = r; });
		let lockHits = 0;
		const service = createReviewService({
			store,
			testHooks: {
				afterLock: async () => {
					lockHits += 1;
					if (lockHits === 1) await barrier;
				},
			},
		});

		const pA = service.approveIssue({ issueId: issueA.id, actor: adminActor, body: { requestId: randomUUID(), reason: "Approve A" } });
		// Give pA a microtask to acquire scheme lock and hit barrier
		await new Promise((r) => setTimeout(r, 15));
		const pB = service.approveIssue({ issueId: issueB.id, actor: adminActor, body: { requestId: randomUUID(), reason: "Approve B" } });
		releaseBarrier();

		const [resA, resB] = await Promise.allSettled([pA, pB]);
		assert.equal(resA.status, "fulfilled");
		assert.equal(resB.status, "rejected");
		assert.equal(resB.reason.status, 409);
		assert.equal(resB.reason.code, "CONCURRENT_SCHOLARSHIP_MODIFICATION");

		// Even AFTER pA completed cleanly, retrying Issue B WITHOUT concurrency token MUST be rejected by server staleness check!
		await assert.rejects(
			service.approveIssue({ issueId: issueB.id, actor: adminActor, body: { requestId: randomUUID(), reason: "Approve B after A" } }),
			(err) => err.status === 409 && err.code === "STALE_PROPOSAL",
		);
		const finalScheme = await store.getScholarship("nsp:test:multi-issue");
		assert.equal(finalScheme.eligibility.familyIncome.max, 300000);
		assert.equal(finalScheme.amount.value, 20000, "Rejected/stale Issue B must not overwrite Issue A approval");
	}

	// Scenario 2: External concurrent CAS modification right before Stage 3 cleanly reverts Stage 2 decision
	{
		const { store, issueA } = await makeTwoIssuesHarness();
		const service = createReviewService({
			store,
			testHooks: {
				afterStage2IssueApproved: async () => {
					// Simulate another process advancing reviewVersion behind our back
					const cur = store.scholarships.get("nsp:test:multi-issue");
					cur.reviewVersion = (cur.reviewVersion || 0) + 1;
				},
			},
		});
		await assert.rejects(
			service.approveIssue({ issueId: issueA.id, actor: adminActor, body: { requestId: randomUUID(), reason: "Test CAS revert" } }),
			(err) => err.status === 409 && err.code === "CONCURRENT_SCHOLARSHIP_MODIFICATION",
		);
		const reverted = await store.getIssueById(issueA.id);
		assert.equal(reverted.status, "open", "Failed Stage 3 CAS must revert Stage 2 issue decision cleanly");
		assert.equal((await store.getScholarship("nsp:test:multi-issue")).eligibility.familyIncome.max, 200000);
	}
});

test("integrity-3: review lease renewal keeps slow approvals alive while expired workers fail fence without overwriting newer owner", async () => {
	const adminActor = { _id: "admin-fence-1", role: "admin", name: "Fence Auditor" };
	const setupSingleIssue = async () => {
		const store = new MemoryStore();
		const at1 = new Date("2026-10-01T10:00:00.000Z");
		const text1 = "Fence Test Scheme\nAnnual family income must not exceed Rs 200000.\nAward Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const snap1 = await store.saveSnapshot(makeSnapshotPayload(text1));
		const pipeline = new Pipeline({ store, now: () => at1 });
		const incoming = makeSeededScheme({
			snapshot: snap1,
			schemeKey: "nsp:test:fence",
			titleQuote: "Fence Test Scheme",
			incomeQuote: "Annual family income must not exceed Rs 200000.",
			amountQuote: "Award Rs 20000 per year.",
			cycleQuote: "Closes 31-10-2026 AY 2026-27.",
		});
		incoming.title = "Fence Test Scheme";
		incoming.officialTitle = "Fence Test Scheme";
		incoming.cycles[0].opensAt = new Date("2026-12-01T00:00:00.000Z");
		const upRes = await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, incoming, {
			blocking: true, guideline: null, at: at1, runId: "r-fence",
			allIssues: [{ code: "close_before_open", severity: "blocking", message: "Closing date before open date" }],
		});
		await store.upsertIssue({
			sourceId: "nsp_central_sector",
			schemeKey: "nsp:test:fence",
			issueScope: "scholarship",
			blockingPath: upRes.blockingPath || "new_scholarship_blocked",
			code: "close_before_open",
			severity: "blocking",
			message: "Closing date before open date",
			proposal: upRes.proposal || { blockingPath: "new_scholarship_blocked", proposalHash: "fence-h-1", baseline: null, proposed: incoming, deltas: [], snapshotIds: [snap1.id] },
			seenAt: at1,
			runId: "r-fence",
		});
		const [issue] = await store.listIssues({ schemeKey: "nsp:test:fence" });
		return { store, snap1, issue };
	};

	// Subcase A: Approval takes longer than leaseMs (150ms > 80ms) — heartbeat renews lease and succeeds!
	{
		const { store, snap1, issue } = await setupSingleIssue();
		const service = createReviewService({
			store,
			leaseMs: 80,
			renewIntervalMs: 25,
			testHooks: {
				afterLock: async () => {
					await new Promise((r) => setTimeout(r, 150));
				},
			},
		});
		const res = await service.approveIssue({
			issueId: issue.id,
			actor: adminActor,
			body: {
				requestId: randomUUID(),
				corrections: {
					currentCycle: { academicYear: "2026-27", opensAt: "2026-06-01T00:00:00.000Z", closesAt: "2026-10-31T23:59:59.000Z" },
					evidenceBindings: [{ field: "cycle", snapshotId: snap1.id, quote: "Closes 31-10-2026 AY 2026-27." }],
				},
				reason: "Heartbeat renewed across slow step",
			},
		});
		assert.equal(res.issue.status, "approved");
		assert.equal((await store.getScholarship("nsp:test:fence")).publication.state, "published");
	}

	// Subcase B: Worker 1 pauses WITHOUT heartbeat beyond leaseMs; Worker 2 reclaims and approves; Worker 1 wakes up and is blocked by reviewFence!
	{
		const { store, snap1, issue } = await setupSingleIssue();
		let worker1Paused;
		const pausedSignal = new Promise((r) => { worker1Paused = r; });
		let releaseWorker1;
		const worker1Gate = new Promise((r) => { releaseWorker1 = r; });

		const slowStaleWorker = createReviewService({
			store,
			leaseMs: 40,
			renewIntervalMs: 0, // disable heartbeat on stalled worker to test fence takeover
			testHooks: {
				afterLock: async () => {
					worker1Paused();
					await worker1Gate;
				},
			},
		});
		const fastNewOwner = createReviewService({ store, leaseMs: 5000, renewIntervalMs: 0 });
		const worker2ReqId = randomUUID();

		const worker1Promise = slowStaleWorker.approveIssue({
			issueId: issue.id,
			actor: adminActor,
			body: {
				requestId: randomUUID(),
				corrections: {
					currentCycle: { academicYear: "2026-27", opensAt: "2026-06-01T00:00:00.000Z", closesAt: "2026-10-31T23:59:59.000Z" },
					evidenceBindings: [{ field: "cycle", snapshotId: snap1.id, quote: "Closes 31-10-2026 AY 2026-27." }],
				},
				reason: "Stale worker attempt",
			},
		});

		await pausedSignal;
		// Wait past leaseMs=40ms so claim expires, then Worker 2 acquires with higher reviewFence & completes!
		await new Promise((r) => setTimeout(r, 70));
		const worker2Res = await fastNewOwner.approveIssue({
			issueId: issue.id,
			actor: { _id: "admin-fence-2", role: "admin", name: "New Owner" },
			body: {
				requestId: worker2ReqId,
				corrections: {
					currentCycle: { academicYear: "2026-27", opensAt: "2026-06-05T00:00:00.000Z", closesAt: "2026-10-31T23:59:59.000Z" },
					evidenceBindings: [{ field: "cycle", snapshotId: snap1.id, quote: "Closes 31-10-2026 AY 2026-27." }],
				},
				reason: "New owner takes over expired claim",
			},
		});
		assert.equal(worker2Res.issue.status, "approved");

		// Release Worker 1: MUST fail and NEVER overwrite Worker 2's decision/scholarship!
		releaseWorker1();
		await assert.rejects(worker1Promise, (err) => err.status === 409 && err.code === "REVIEW_CLAIM_LOST");
		const finalIssue = await store.getIssueById(issue.id);
		assert.equal(finalIssue.review.requestId, worker2ReqId);
		assert.equal(finalIssue.reviewFence >= 2, true);
	}
});

test("integrity-4: semantic evidence safeguards enforce contextual numbers, Indian formats, bound directions, negation/exclusion, conflicts, and metadata evidence", async () => {
	const store = new MemoryStore();
	const at = new Date("2026-10-01T10:00:00.000Z");
	const docText = [
		"Semantic Evidence Scholarship.",
		"Minimum 75% marks required in qualifying exam.",
		"Award amount Rs 20000 per year.",
		"Annual family income ceiling is Rs. 2,50,000/- or 2.5 lakh per annum.",
		"Families earning Rs 3,00,000 or Rs 4,00,000 per year are referenced in old annexures.",
		"Students earning at least Rs 150000 per year in special allowance category.",
		"Applicants with family income below Rs 100000 are not eligible under sub-quota B.",
		"Annual family income limit up to Rs 180000 allowed.",
		"Female candidates are not eligible for Boys Hostel grant.",
		"Only Female students from Bihar may apply for Kanya grant.",
		"Application deadline 31-10-2026 for AY 2026-27.",
	].join("\n");
	const snap = await store.saveSnapshot(makeSnapshotPayload(docText));
	const pipeline = new Pipeline({ store, now: () => at });
	const schemeKey = "nsp:test:semantic";
	const seed = makeSeededScheme({
		snapshot: snap,
		schemeKey,
		titleQuote: "Semantic Evidence Scholarship.",
		incomeQuote: "Annual family income ceiling is Rs. 2,50,000/- or 2.5 lakh per annum.",
		amountQuote: "Award amount Rs 20000 per year.",
		cycleQuote: "Application deadline 31-10-2026 for AY 2026-27.",
		incomeLimit: 250000,
	});
	seed.title = "Semantic Evidence Scholarship.";
	seed.officialTitle = "Semantic Evidence Scholarship.";
	await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, seed, {
		blocking: false, guideline: null, at, runId: "r-sem", allIssues: [],
	});
	const baseline = await store.getScholarship(schemeKey);

	// 1. Contextual numbers, bound direction, inclusive-on-LT, negation/exclusion, and conflicting clause checks
	for (const badCheck of [
		{ field: "familyIncome", operator: "LTE", targetValue: 75, quote: "Minimum 75% marks required in qualifying exam." },
		{ field: "familyIncome", operator: "LTE", targetValue: 20000, quote: "Award amount Rs 20000 per year." },
		{ field: "familyIncome", operator: "LTE", targetValue: 150000, quote: "Students earning at least Rs 150000 per year in special allowance category." },
		{ field: "familyIncome", operator: "LTE", targetValue: 100000, quote: "Applicants with family income below Rs 100000 are not eligible under sub-quota B." },
		{ field: "familyIncome", operator: "LT", targetValue: 180000, quote: "Annual family income limit up to Rs 180000 allowed." },
		{ field: "familyIncome", operator: "LTE", targetValue: 300000, quote: "Families earning Rs 3,00,000 or Rs 4,00,000 per year are referenced in old annexures." },
		{ field: "gender", operator: "EQ", targetValue: "Female", quote: "Female candidates are not eligible for Boys Hostel grant." },
	]) {
		const badCode = `sem_${randomUUID()}`;
		await store.upsertIssue({
			sourceId: "nsp_central_sector",
			schemeKey,
			issueScope: "scholarship",
			blockingPath: "existing_rejected_before_merge",
			code: badCode,
			severity: "blocking",
			message: "Semantic check",
			proposal: {
				blockingPath: "existing_rejected_before_merge",
				proposalHash: `h-${randomUUID()}`,
				baseline: { ...baseline, publicationState: "published" },
				proposed: baseline,
				deltas: [],
				snapshotIds: [snap.id],
			},
			seenAt: at,
			runId: "r-sem",
		});
		const [issue] = await store.listIssues({ schemeKey, code: badCode });
		const service = createReviewService({ store });
		const verifiedSnap = await service.verifyEvidenceQuote({
			sourceId: "nsp_central_sector",
			snapshotId: snap.id,
			quote: badCheck.quote,
			field: badCheck.field,
		});
		assert.equal(verifiedSnap.valid, true, "Quote exists verbatim in snapshot");

		// Even though the quote exists in the snapshot, approveIssue MUST reject it because semantically it does not support the rule!
		const ruleId = `${schemeKey}#${badCheck.field}`;
		await assert.rejects(
			service.approveIssue({
				issueId: issue.id,
				actor: { _id: "admin-sem", role: "admin", name: "Sem Admin" },
				body: {
					requestId: randomUUID(),
					corrections: {
						rules: [{
							id: ruleId,
							field: badCheck.field,
							operator: badCheck.operator,
							targetValue: badCheck.targetValue,
							isMandatory: true,
							evidenceSnapshotId: snap.id,
						}],
						evidenceBindings: [{
							field: badCheck.field,
							ruleId,
							snapshotId: snap.id,
							quote: badCheck.quote,
						}],
					},
					reason: "Should reject unsupported rule quote",
				},
			}),
			(err) => err.status === 422 && (err.code === "EVIDENCE_VALUE_MISMATCH" || err.code === "MISSING_OR_INVALID_EVIDENCE"),
		);
	}

	// 2. Indian currency/lakh formats ("Rs. 2,50,000/- or 2.5 lakh") PASS for familyIncome LTE 250000, AND edited title without matching title quote FAILS!
	await store.upsertIssue({
		sourceId: "nsp_central_sector",
		schemeKey,
		issueScope: "scholarship",
		blockingPath: "existing_rejected_before_merge",
		code: "sem_good",
		severity: "blocking",
		message: "Indian number & metadata edit check",
		proposal: {
			blockingPath: "existing_rejected_before_merge",
			proposalHash: "h-sem-good",
			baseline: { ...baseline, publicationState: "published" },
			proposed: baseline,
			deltas: [],
			snapshotIds: [snap.id],
		},
		seenAt: at,
		runId: "r-sem",
	});
	const [goodIssue] = await store.listIssues({ schemeKey, code: "sem_good" });
	const service = createReviewService({ store });

	// Editing title without verified title quotation supporting the edited title must be rejected!
	await assert.rejects(
		service.approveIssue({
			issueId: goodIssue.id,
			actor: { _id: "admin-sem", role: "admin", name: "Sem Admin" },
			body: {
				requestId: randomUUID(),
				corrections: { title: "Fabricated Unverified Title Change" },
				reason: "Attempt title change without evidence",
			},
		}),
		(err) => err.status === 422 && (err.code === "EVIDENCE_VALUE_MISMATCH" || err.code === "MISSING_OR_INVALID_EVIDENCE"),
	);

	// Indian currency/lakh format succeeds when approved against verified snapshot quote!
	const lakhRes = await service.approveIssue({
		issueId: goodIssue.id,
		actor: { _id: "admin-sem", role: "admin", name: "Sem Admin" },
		body: {
			requestId: randomUUID(),
			corrections: {
				rules: [{
					id: `${schemeKey}#familyIncome`,
					field: "familyIncome",
					operator: "LTE",
					targetValue: 250000,
					isMandatory: true,
					evidenceSnapshotId: snap.id,
				}],
				evidenceBindings: [{
					field: "familyIncome",
					ruleId: `${schemeKey}#familyIncome`,
					snapshotId: snap.id,
					quote: "Annual family income ceiling is Rs. 2,50,000/- or 2.5 lakh per annum.",
				}],
			},
			reason: "Indian format Rs. 2,50,000/- / 2.5 lakh validated",
		},
	});
	assert.equal(lakhRes.issue.status, "approved");
});
