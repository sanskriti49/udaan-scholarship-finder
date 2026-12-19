import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto, { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import express from "express";
import jwt from "jsonwebtoken";
import User from "../../src/models/User.js";
import Scholarship from "../../src/models/Scholarship.js";
import ScholarshipCycle from "../../src/models/ScholarshipCycle.js";
import ScholarshipVersion from "../../src/models/ScholarshipVersion.js";
import EligibilityRuleVersion from "../../src/models/EligibilityRuleVersion.js";
import IngestionIssue from "../../src/models/IngestionIssue.js";
import SourceSnapshot from "../../src/models/SourceSnapshot.js";
import { MongoStore } from "../../src/pipeline/store/mongoStore.js";
import { Pipeline } from "../../src/pipeline/pipeline.js";
import { createReviewService } from "../../src/pipeline/reviewService.js";
import { makeEvidence } from "../../src/pipeline/core/evidence.js";
import scholarshipRoutes from "../../src/routes/scholarshipRoutes.js";
import { closeRedisClient } from "../../src/config/redis.js";

const mongoUri = process.env.REVIEW_TEST_MONGO;
const skip = !mongoUri && "Set REVIEW_TEST_MONGO to run isolated MongoDB ingestion-review integration tests.";

before(async () => {
	if (!mongoUri) return;
	await mongoose.connect(mongoUri, { autoCreate: true, autoIndex: true, serverSelectionTimeoutMS: 5000 });
});

after(async () => {
	if (mongoose.connection.readyState === 1) {
		await mongoose.connection.db.dropDatabase();
		await mongoose.disconnect();
	}
	await closeRedisClient();
});

test("real MongoDB HTTP workflow: admin lists, verifies evidence, approves correction with concurrent replay protection, and creates version history", { skip }, async () => {
	const prevSecret = process.env.JWT_SECRET;
	process.env.JWT_SECRET = "durable-review-jwt-secret-key-2026";
	try {
		const db = mongoose.connection.db;
		await db.dropDatabase();

		const adminUser = await User.create({ name: "Review Admin", email: "reviewer@udaan.test", role: "admin", authProvider: "google", googleId: "g-admin-1" });
		const studentUser = await User.create({ name: "Student Reader", email: "student@udaan.test", role: "student", authProvider: "google", googleId: "g-student-1" });
		const adminToken = jwt.sign({ id: String(adminUser._id) }, process.env.JWT_SECRET);
		const studentToken = jwt.sign({ id: String(studentUser._id) }, process.env.JWT_SECRET);

		const store = new MongoStore();
		const text1 = "Mongo Merit Scholarship\nAnnual family income limit Rs 200000.\nCloses 31-10-2026 AY 2026-27.";
		const text2 = "Mongo Merit Scholarship\nAnnual family income limit Rs 300000.\nCloses 31-10-2026 AY 2026-27.";
		const snap1 = await store.saveSnapshot({
			sourceId: "nsp_central_sector",
			url: "https://scholarships.gov.in/mongo-v1.pdf",
			fetchedAt: new Date("2026-10-01T10:00:00.000Z"),
			httpStatus: 200,
			fetchMethod: "static",
			kind: "pdf",
			sha256: crypto.createHash("sha256").update(text1).digest("hex"),
			textHash: crypto.createHash("sha256").update(text1).digest("hex"),
			text: text1,
			pages: [{ page: 1, start: 0 }],
		});
		const snap2 = await store.saveSnapshot({
			sourceId: "nsp_central_sector",
			url: "https://scholarships.gov.in/mongo-v2.pdf",
			fetchedAt: new Date("2026-10-05T10:00:00.000Z"),
			httpStatus: 200,
			fetchMethod: "static",
			kind: "pdf",
			sha256: crypto.createHash("sha256").update(text2).digest("hex"),
			textHash: crypto.createHash("sha256").update(text2).digest("hex"),
			text: text2,
			pages: [{ page: 1, start: 0 }],
		});

		const schemeKey = "nsp:mongo:merit";
		const pipeline = new Pipeline({ store, now: () => new Date("2026-10-01T10:00:00.000Z") });
		const makeSchemeDoc = (snap, limit, suffix) => {
			const evTitle = makeEvidence(snap, "Mongo Merit Scholarship", { field: "title", locator: "title" });
			const evInc = makeEvidence(snap, `Annual family income limit Rs ${limit}.`, { field: "familyIncome", locator: "income" });
			const evCycle = makeEvidence(snap, "Closes 31-10-2026 AY 2026-27.", { field: "cycle", locator: "cycle" });
			return {
				schemeKey,
				slug: `mongo-merit-${suffix}`,
				title: "Mongo Merit Scholarship",
				organization: "Department of Higher Education",
				sourceUrl: snap.url,
				sourceSite: "NSP",
				sourceType: "Government",
				primarySourceId: "nsp_central_sector",
				authorityTier: 1,
				applicationLink: "https://scholarships.gov.in/apply",
				officialLinks: { listingUrl: "https://scholarships.gov.in/All-Scholarships", guidelinesUrl: snap.url },
				level: "UG",
				state: "All India",
				amount: { value: 25000, currency: "INR", period: "yearly" },
				eligibility: { familyIncome: { max: limit, operator: "LTE" } },
				rules: [{ id: `${schemeKey}#income`, field: "familyIncome", operator: "LTE", targetValue: limit, isMandatory: true, evidenceSnapshotId: snap.id }],
				provenanceQuotes: [{ ruleId: `${schemeKey}#income`, sourceUrl: snap.url, quote: evInc.quote, clause: "income", page: 1, snapshotId: snap.id, verifiedAt: snap.fetchedAt }],
				fieldEvidence: [evTitle, evInc, evCycle],
				cycles: [{ academicYear: "2026-27", applicationType: "general", opensAt: new Date("2026-06-01T00:00:00Z"), closesAt: new Date("2026-10-31T23:59:59Z"), evidence: [evCycle] }],
			};
		};

		// Seed clean published scheme, then log an existing_rejected_before_merge blocking proposal
		await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, makeSchemeDoc(snap1, 200000, "1"), {
			blocking: false, guideline: null, at: new Date("2026-10-01T10:00:00Z"), runId: "r-clean", allIssues: [],
		});
		const blocked = makeSchemeDoc(snap2, 300000, "1");
		blocked.cycles[0].opensAt = new Date("2026-12-01T00:00:00Z"); // bad opening date > close date!
		const blockedRes = await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, blocked, {
			blocking: true, guideline: null, at: new Date("2026-10-05T10:00:00Z"), runId: "r-bad",
			allIssues: [{ code: "close_before_open", severity: "blocking", message: "Closing date precedes opening date." }],
		});
		await store.upsertIssue({
			sourceId: "nsp_central_sector",
			schemeKey,
			issueScope: "scholarship",
			blockingPath: blockedRes.blockingPath,
			code: "close_before_open",
			severity: "blocking",
			message: "Closing date precedes opening date.",
			proposal: blockedRes.proposal,
			seenAt: new Date("2026-10-05T10:00:00Z"),
			runId: "r-bad",
		});

		const app = express();
		app.use(express.json());
		app.use("/api/scholarships", scholarshipRoutes);
		const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
		const base = `http://127.0.0.1:${server.address().port}/api/scholarships`;

		try {
			// Student denied (403)
			assert.equal((await fetch(`${base}/crawler/issues`, { headers: { Authorization: `Bearer ${studentToken}` } })).status, 403);

			// Admin fetches queue & detail
			const listRes = await (await fetch(`${base}/crawler/issues?status=open`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
			assert.equal(listRes.count, 1);
			assert.equal(listRes.data[0].publicationState, "published");
			const issueId = listRes.data[0].id;

			const detailRes = await (await fetch(`${base}/crawler/issues/${issueId}`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
			assert.equal(detailRes.data.comparison.baseline.eligibility.familyIncome.max, 200000);
			assert.equal(detailRes.data.comparison.proposed.eligibility.familyIncome.max, 300000);

			// Admin fixes dates, verifies quote, approves atomically -> concurrent second call with different requestId gets 409!
			const reqId = randomUUID();
			const approvePayload = {
				requestId: reqId,
				reason: "Corrected cycle dates and verified 3 lakh limit against v2 official PDF.",
				concurrency: detailRes.data.concurrency,
				corrections: {
					eligibility: { familyIncome: { max: 300000, operator: "LTE" } },
					currentCycle: { academicYear: "2026-27", applicationType: "general", opensAt: "2026-06-01T00:00:00.000Z", closesAt: "2026-10-31T23:59:59.000Z" },
					evidenceBindings: [
						{ field: "familyIncome", ruleId: `${schemeKey}#income`, snapshotId: snap2.id, quote: "Annual family income limit Rs 300000." },
					],
				},
			};
			const [r1, r2] = await Promise.all([
				fetch(`${base}/crawler/issues/${issueId}/approve`, { method: "POST", headers: { Authorization: `Bearer ${adminToken}`, "content-type": "application/json" }, body: JSON.stringify(approvePayload) }),
				fetch(`${base}/crawler/issues/${issueId}/approve`, { method: "POST", headers: { Authorization: `Bearer ${adminToken}`, "content-type": "application/json" }, body: JSON.stringify({ ...approvePayload, requestId: randomUUID() }) }),
			]);
			assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);

			const updatedScheme = await Scholarship.findOne({ schemeKey }).lean();
			assert.equal(updatedScheme.publication.state, "published");
			assert.equal(updatedScheme.eligibility.familyIncome.max, 300000);
			assert.equal(updatedScheme.rules[0].targetValue, 300000);
			const versions = await ScholarshipVersion.find({ schemeKey }).lean();
			assert.equal(versions.length, 2); // FIRST_OBSERVED + review approval
			const eligVersions = await EligibilityRuleVersion.find({ schemeKey }).lean();
			assert.equal(eligVersions.length, 2);
			const issueDoc = await IngestionIssue.findById(issueId).lean();
			assert.equal(issueDoc.status, "approved");
			assert.equal(issueDoc.auditTrail.length, 1);
			assert.equal(issueDoc.auditTrail[0].actorEmail, "reviewer@udaan.test");

			// SourceSnapshot schema-level immutability & delete guard
			await assert.rejects(
				SourceSnapshot.deleteOne({ _id: snap1.id }),
				/immutable and cannot be deleted/i,
			);
			const beforeImmutableTry = await SourceSnapshot.findById(snap1.id).lean();
			await assert.rejects(
				SourceSnapshot.updateOne({ _id: snap1.id }, { $set: { text: "TAMPERED", textHash: "tampered" } }),
				/immutable/i,
			);
			const afterImmutableTry = await SourceSnapshot.findById(snap1.id).lean();
			assert.equal(afterImmutableTry.text, beforeImmutableTry.text);
			assert.equal(afterImmutableTry.textHash, beforeImmutableTry.textHash);

			// Seed an unpublished needs_review scholarship + version + unrelated scheme to test public HTTP isolation on real Mongo
			const draftScheme = await Scholarship.create({
				schemeKey: "nsp:mongo:hidden-draft",
				slug: "mongo-hidden-draft",
				title: "Hidden Draft Scheme",
				sourceUrl: snap1.url,
				publication: { state: "needs_review" },
			});
			const draftVersion = await ScholarshipVersion.create({
				scholarship: draftScheme._id,
				schemeKey: draftScheme.schemeKey,
				changeType: "FIRST_OBSERVED",
				summary: "Internal unapproved extraction",
				observedAt: new Date("2026-10-05T10:00:00Z"),
			});
			assert.ok(draftVersion._id);
			const draftRuleVer = await EligibilityRuleVersion.create({
				scholarship: draftScheme._id,
				schemeKey: draftScheme.schemeKey,
				versionKey: "hidden-draft-rule-key",
				contentHash: "h".repeat(64),
				snapshot: { rules: [{ id: "r1", field: "familyIncome", operator: "LTE", targetValue: 100000 }], provenanceQuotes: [], eligibility: {} },
				verified: false,
				observedAt: new Date("2026-10-05T10:00:00Z"),
			});

			// Public GET detail & history must 404 for unpublished/needs_review
			assert.equal((await fetch(`${base}/mongo-hidden-draft`)).status, 404);
			assert.equal((await fetch(`${base}/${draftScheme._id}`)).status, 404);
			assert.equal((await fetch(`${base}/mongo-hidden-draft/history`)).status, 404);
			assert.equal((await fetch(`${base}/${draftScheme._id}/history`)).status, 404);

			// Public replay on published scheme must NOT accept another scheme's versionKey!
			const crossReplay = await fetch(`${base}/${updatedScheme._id}/replay`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					profile: { familyIncome: 150000 },
					versionKey: draftRuleVer.versionKey,
				}),
			});
			assert.equal(crossReplay.status, 404);

			// Real MongoDB merge_conflict rejection restores trusted published baseline AND logs ScholarshipVersion + auditTrail
			await Scholarship.updateOne(
				{ schemeKey },
				{ $set: { "publication.state": "needs_review", amount: { value: 99999, currency: "INR", period: "yearly" } } },
			);
			const conflictSchemeNow = await Scholarship.findOne({ schemeKey }).lean();
			const preMergeBaseline = {
				...detailRes.data.comparison.baseline,
				publicationState: "published",
			};
			await store.upsertIssue({
				sourceId: "nsp_central_sector",
				schemeKey,
				issueScope: "scholarship",
				blockingPath: "merge_conflict",
				code: "rule_tree_requires_review",
				severity: "blocking",
				message: "Flat scraped update conflicts with structured ruleTree.",
				proposal: {
					blockingPath: "merge_conflict",
					proposalHash: "conflict_mongo_hash_1",
					mergedDataHash: conflictSchemeNow.dataHash,
					baseline: preMergeBaseline,
					proposed: { ...preMergeBaseline, amount: { value: 99999, currency: "INR", period: "yearly" } },
					deltas: [{ field: "amount", oldValue: preMergeBaseline.amount, newValue: { value: 99999, currency: "INR", period: "yearly" } }],
					snapshotIds: [snap2.id],
				},
				seenAt: new Date("2026-10-06T10:00:00Z"),
				runId: "r-conflict-mongo",
			});
			const conflictList = await (await fetch(`${base}/crawler/issues?status=open`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
			assert.equal(conflictList.count, 1);
			const conflictId = conflictList.data[0].id;
			const conflictDetail = await (await fetch(`${base}/crawler/issues/${conflictId}`, { headers: { Authorization: `Bearer ${adminToken}` } })).json();
			const rejRes = await fetch(`${base}/crawler/issues/${conflictId}/reject`, {
				method: "POST",
				headers: { Authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
				body: JSON.stringify({
					requestId: randomUUID(),
					reason: "Reject conflicting amount change; restore trusted published baseline.",
					concurrency: conflictDetail.data.concurrency,
				}),
			});
			assert.equal(rejRes.status, 200);
			const restoredScheme = await Scholarship.findOne({ schemeKey }).lean();
			assert.equal(restoredScheme.publication.state, "published");
			assert.equal(restoredScheme.amount.value, 25000);
			const postRejectVersions = await ScholarshipVersion.find({ schemeKey }).lean();
			assert.equal(postRejectVersions.length, 3);
		} finally {
			server.closeAllConnections?.();
			await new Promise((resolve) => server.close(resolve));
		}
	} finally {
		if (prevSecret === undefined) delete process.env.JWT_SECRET;
		else process.env.JWT_SECRET = prevSecret;
	}
});

test("real MongoDB durability: SourceSnapshot html/content immutability, multi-issue CAS race, approve-vs-reject race, and Stage 2 crash recovery", { skip }, async () => {
	const prevSecret = process.env.JWT_SECRET;
	process.env.JWT_SECRET = "durable-review-jwt-secret-key-2026";
	try {
		await mongoose.connection.db.dropDatabase();
		await Promise.all([
			SourceSnapshot.createIndexes(),
			Scholarship.createIndexes(),
			ScholarshipVersion.createIndexes(),
			EligibilityRuleVersion.createIndexes(),
			IngestionIssue.createIndexes(),
		]);

		const adminUser = await User.create({ name: "Race Admin", email: "race-admin@udaan.test", role: "admin", authProvider: "google", googleId: "g-race-admin" });
		const adminToken = jwt.sign({ id: String(adminUser._id) }, process.env.JWT_SECRET);
		const store = new MongoStore();

		// 1. SourceSnapshot html immutability & write-blocking across Mongoose APIs
		const snapText = "Immutable Scheme\nAnnual family income ceiling Rs 200000.\nAward Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const textHash = crypto.createHash("sha256").update(snapText).digest("hex");
		const htmlA = "<html><body><div>Immutable v1</div></body></html>";
		const htmlB = "<html><body><div>Immutable v2</div></body></html>";
		const snapA = await store.saveSnapshot({
			sourceId: "nsp_central_sector",
			url: "https://scholarships.gov.in/immutable.html",
			fetchedAt: new Date("2026-10-01T10:00:00.000Z"),
			httpStatus: 200,
			fetchMethod: "static",
			kind: "html",
			html: htmlA,
			sha256: textHash,
			textHash,
			text: snapText,
		});
		const snapReused = await store.saveSnapshot({
			sourceId: "nsp_central_sector",
			url: "https://scholarships.gov.in/immutable.html",
			fetchedAt: new Date("2026-10-02T10:00:00.000Z"),
			httpStatus: 200,
			fetchMethod: "static",
			kind: "html",
			html: htmlA,
			sha256: textHash,
			textHash,
			text: snapText,
		});
		assert.equal(snapReused.reused, true);
		assert.equal(snapReused.id, snapA.id);

		// Different HTML with same textHash creates a NEW snapshot and keeps snapA.html untouched!
		const snapB = await store.saveSnapshot({
			sourceId: "nsp_central_sector",
			url: "https://scholarships.gov.in/immutable.html",
			fetchedAt: new Date("2026-10-03T10:00:00.000Z"),
			httpStatus: 200,
			fetchMethod: "static",
			kind: "html",
			html: htmlB,
			sha256: textHash,
			textHash,
			text: snapText,
		});
		assert.equal(snapB.reused, false);
		assert.notEqual(snapB.id, snapA.id);
		assert.equal((await SourceSnapshot.findById(snapA.id).lean()).html, htmlA);
		assert.equal((await SourceSnapshot.findById(snapB.id).lean()).html, htmlB);

		// Blocked mutation/deletion paths on SourceSnapshot
		await assert.rejects(SourceSnapshot.updateOne({ _id: snapA.id }, { $set: { html: "<html>tampered</html>" } }), /immutable/i);
		await assert.rejects(SourceSnapshot.updateOne({ _id: snapA.id }, { $set: { text: "tampered" } }), /immutable/i);
		await assert.rejects(SourceSnapshot.updateMany({}, { $set: { lastSeenAt: new Date() } }), /immutable/i);
		await assert.rejects(SourceSnapshot.replaceOne({ _id: snapA.id }, { url: "x", textHash: "y", fetchedAt: new Date(), sourceId: "nsp_central_sector" }), /immutable/i);
		await assert.rejects(SourceSnapshot.findOneAndReplace({ _id: snapA.id }, { url: "x", textHash: "y", fetchedAt: new Date(), sourceId: "nsp_central_sector" }), /immutable/i);
		await assert.rejects(SourceSnapshot.bulkWrite([{ updateOne: { filter: { _id: snapA.id }, update: { $set: { text: "bulk" } } } }]), /immutable/i);
		await assert.rejects(SourceSnapshot.deleteOne({ _id: snapA.id }), /immutable/i);
		await assert.rejects(SourceSnapshot.deleteMany({ _id: snapA.id }), /immutable/i);
		await assert.rejects(SourceSnapshot.findOneAndDelete({ _id: snapA.id }), /immutable/i);
		const snapDoc = await SourceSnapshot.findById(snapA.id);
		snapDoc.html = "<html>mutated-save</html>";
		assert.equal(snapDoc.html, htmlA, "Mongoose immutable setter ignores direct html reassignment");
		snapDoc.markModified("html");
		await assert.rejects(snapDoc.save(), /immutable/i);
		snapDoc.unmarkModified("html");
		await assert.rejects(snapDoc.deleteOne(), /immutable/i);
		// Allowlisted refresh of lastSeenAt succeeds
		await SourceSnapshot.updateOne({ _id: snapA.id }, { $set: { lastSeenAt: new Date("2026-10-04T00:00:00.000Z") } });
		assert.equal((await SourceSnapshot.findById(snapA.id).lean()).html, htmlA);

		// 2. Two concurrent issues for the same scholarship: HTTP race WITHOUT concurrency tokens & approve-vs-reject race
		const schemeKey = "nsp:mongo:cas-race";
		const at1 = new Date("2026-10-01T10:00:00.000Z");
		const v2IncText = "Immutable Scheme\nAnnual family income ceiling Rs 300000.\nAward Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const v2AmtText = "Immutable Scheme\nAnnual family income ceiling Rs 200000.\nAward Rs 35000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const v2BothText = "Immutable Scheme\nAnnual family income ceiling Rs 400000.\nAward Rs 45000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const savePdf = async (url, text, dt) => store.saveSnapshot({
			sourceId: "nsp_central_sector",
			url,
			fetchedAt: dt,
			httpStatus: 200,
			fetchMethod: "static",
			kind: "pdf",
			sha256: crypto.createHash("sha256").update(text).digest("hex"),
			textHash: crypto.createHash("sha256").update(text).digest("hex"),
			text,
			pages: [{ page: 1, start: 0 }],
		});
		const snapV2Inc = await savePdf("https://scholarships.gov.in/immutable-v2-inc.pdf", v2IncText, new Date("2026-10-05T10:00:00.000Z"));
		const snapV2Amt = await savePdf("https://scholarships.gov.in/immutable-v2-amt.pdf", v2AmtText, new Date("2026-10-05T10:05:00.000Z"));
		const snapV2Both = await savePdf("https://scholarships.gov.in/immutable-v2-both.pdf", v2BothText, new Date("2026-10-06T10:00:00.000Z"));

		const pipeline = new Pipeline({ store, now: () => at1 });
		const makeDoc = (snap, incomeLimit, awardValue, slugSuffix) => {
			const evTitle = makeEvidence(snap, "Immutable Scheme", { field: "title", locator: "title" });
			const evInc = makeEvidence(snap, `Annual family income ceiling Rs ${incomeLimit}.`, { field: "familyIncome", locator: "income" });
			const evAmt = makeEvidence(snap, `Award Rs ${awardValue} per year.`, { field: "amount", locator: "amount" });
			const evCycle = makeEvidence(snap, "Closes 31-10-2026 AY 2026-27.", { field: "cycle", locator: "cycle" });
			return {
				schemeKey,
				slug: `cas-race-${slugSuffix}`,
				title: "Immutable Scheme",
				officialTitle: "Immutable Scheme",
				organization: "Department of Higher Education",
				sourceUrl: snap.url,
				sourceSite: "NSP",
				sourceType: "Government",
				primarySourceId: "nsp_central_sector",
				authorityTier: 1,
				applicationLink: "https://scholarships.gov.in/apply",
				officialLinks: { listingUrl: "https://scholarships.gov.in/All-Scholarships", guidelinesUrl: snap.url },
				level: "UG",
				state: "All India",
				amount: { value: awardValue, currency: "INR", period: "yearly" },
				eligibility: { familyIncome: { max: incomeLimit, operator: "LTE" } },
				rules: [{ id: `${schemeKey}#familyIncome`, field: "familyIncome", operator: "LTE", targetValue: incomeLimit, isMandatory: true, evidenceSnapshotId: snap.id }],
				provenanceQuotes: [{ ruleId: `${schemeKey}#familyIncome`, sourceUrl: snap.url, quote: evInc.quote, clause: "income", page: 1, snapshotId: snap.id, verifiedAt: snap.fetchedAt }],
				fieldEvidence: [evTitle, evInc, evAmt, evCycle],
				cycles: [{ academicYear: "2026-27", applicationType: "general", opensAt: new Date("2026-06-01T00:00:00.000Z"), closesAt: new Date("2026-10-31T23:59:59.000Z"), evidence: [evCycle] }],
			};
		};
		await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, makeDoc(snapA, 200000, 20000, "base"), {
			blocking: false, guideline: null, at: at1, runId: "r-base", allIssues: [],
		});
		const baseline = await store.getScholarship(schemeKey);

		const prop1 = makeDoc(snapV2Inc, 300000, 20000, "p1");
		const prop2 = makeDoc(snapV2Amt, 200000, 35000, "p2");
		await store.upsertIssue({
			sourceId: "nsp_central_sector",
			schemeKey,
			issueScope: "scholarship",
			blockingPath: "existing_rejected_before_merge",
			code: "race_income",
			severity: "blocking",
			message: "Income proposal",
			proposal: {
				blockingPath: "existing_rejected_before_merge",
				proposalHash: "mongo-race-1",
				baseline: { ...baseline, publicationState: "published" },
				proposed: prop1,
				deltas: [{ field: "eligibility.familyIncome", oldValue: baseline.eligibility.familyIncome, newValue: prop1.eligibility.familyIncome }],
				snapshotIds: [snapV2Inc.id],
			},
			seenAt: new Date("2026-10-05T10:00:00.000Z"),
			runId: "r-race-1",
		});
		await store.upsertIssue({
			sourceId: "nsp_central_sector",
			schemeKey,
			issueScope: "scholarship",
			blockingPath: "existing_rejected_before_merge",
			code: "race_amount",
			severity: "blocking",
			message: "Amount proposal",
			proposal: {
				blockingPath: "existing_rejected_before_merge",
				proposalHash: "mongo-race-2",
				baseline: { ...baseline, publicationState: "published" },
				proposed: prop2,
				deltas: [{ field: "amount", oldValue: baseline.amount, newValue: prop2.amount }],
				snapshotIds: [snapV2Amt.id],
			},
			seenAt: new Date("2026-10-05T10:05:00.000Z"),
			runId: "r-race-2",
		});
		const [issue1] = await store.listIssues({ schemeKey, code: "race_income" });
		const [issue2] = await store.listIssues({ schemeKey, code: "race_amount" });

		const app = express();
		app.use(express.json());
		app.use("/api/scholarships", scholarshipRoutes);
		const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
		const base = `http://127.0.0.1:${server.address().port}/api/scholarships`;

		try {
			// Simultaneous HTTP approvals of issue1 and issue2 WITHOUT concurrency tokens
			const [r1, r2] = await Promise.all([
				fetch(`${base}/crawler/issues/${issue1.id}/approve`, {
					method: "POST",
					headers: { Authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
					body: JSON.stringify({ requestId: randomUUID(), reason: "Win race 1" }),
				}),
				fetch(`${base}/crawler/issues/${issue2.id}/approve`, {
					method: "POST",
					headers: { Authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
					body: JSON.stringify({ requestId: randomUUID(), reason: "Race 2" }),
				}),
			]);
			const statuses = [r1.status, r2.status].sort((a, b) => a - b);
			assert.deepEqual(statuses, [200, 409], "Exactly one concurrent approval wins and the other gets 409");

			// Losing issue cannot be approved later without stale rejection protection
			const loserId = r1.status === 409 ? issue1.id : issue2.id;
			const staleAfter = await fetch(`${base}/crawler/issues/${loserId}/approve`, {
				method: "POST",
				headers: { Authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
				body: JSON.stringify({ requestId: randomUUID(), reason: "Delayed retry without token" }),
			});
			assert.equal(staleAfter.status, 409);

			// 3. Stage 2 crash simulation directly on MongoDB -> public endpoint keeps published state -> reconcile completes!
			const currentAfterWin = await store.getScholarship(schemeKey);
			await store.upsertIssue({
				sourceId: "nsp_central_sector",
				schemeKey,
				issueScope: "scholarship",
				blockingPath: "existing_rejected_before_merge",
				code: "stage2_crash_mongo",
				severity: "blocking",
				message: "Crash test proposal",
				proposal: {
					blockingPath: "existing_rejected_before_merge",
					proposalHash: "mongo-stage2-crash-1",
					baseline: { ...currentAfterWin, publicationState: "published" },
					proposed: { ...makeDoc(snapV2Both, 400000, 45000, "stage2"), eligibilityVersion: undefined },
					deltas: [{ field: "amount", oldValue: currentAfterWin.amount, newValue: { value: 45000, currency: "INR", period: "yearly" } }],
					snapshotIds: [snapV2Both.id],
				},
				seenAt: new Date("2026-10-06T10:00:00.000Z"),
				runId: "r-crash-mongo",
			});
			const [issue3] = await store.listIssues({ schemeKey, code: "stage2_crash_mongo" });
			const flushHttpCache = async () => {
				await fetch(`${base}/cache/clear`, { method: "POST", headers: { Authorization: `Bearer ${adminToken}` } });
			};
			const crashSvc = createReviewService({
				store,
				clearCache: flushHttpCache,
				testHooks: {
					afterStage2IssueApproved: async () => { throw new Error("MONGO_STAGE2_ABORT"); },
				},
			});
			await flushHttpCache();
			const beforeCrashPub = await (await fetch(`${base}/${currentAfterWin.id}`)).json();
			const beforeAmount = beforeCrashPub.data.amount.value;
			const crashReqId = randomUUID();
			await assert.rejects(
				crashSvc.approveIssue({ issueId: issue3.id, actor: adminUser, body: { requestId: crashReqId, reason: "Trigger stage 2 crash" } }),
				/MONGO_STAGE2_ABORT/,
			);
			// Public endpoint MUST still expose pre-crash value until Stage 3 CAS commits!
			await flushHttpCache();
			const duringCrashPub = await (await fetch(`${base}/${currentAfterWin.id}`)).json();
			assert.equal(duringCrashPub.data.amount.value, beforeAmount);
			const stagedIssueDoc = await IngestionIssue.findById(issue3.id).lean();
			assert.equal(stagedIssueDoc.status, "approved");
			assert.equal(stagedIssueDoc.review.publicationPending, true);

			// Recover via idempotent requestId replay or reconcile
			const recoverSvc = createReviewService({ store, clearCache: flushHttpCache });
			const recRes = await recoverSvc.approveIssue({ issueId: issue3.id, actor: adminUser, body: { requestId: crashReqId, reason: "Trigger stage 2 crash" } });
			assert.equal(recRes.idempotent, true);
			await flushHttpCache();
			const postCrashPub = await (await fetch(`${base}/${currentAfterWin.id}`)).json();
			assert.equal(postCrashPub.data.amount.value, 45000);
			assert.equal((await IngestionIssue.findById(issue3.id).lean()).review.publicationPending, false);

			// 4. Approve vs Reject race on the SAME scholarship (one issue approving vs another merge_conflict issue rejecting)
			const afterCrashBaseline = await store.getScholarship(schemeKey);
			await store.upsertIssue({
				sourceId: "nsp_central_sector",
				schemeKey,
				issueScope: "scholarship",
				blockingPath: "existing_rejected_before_merge",
				code: "race_app_vs_rej_approve",
				severity: "blocking",
				message: "Approve side of approve-vs-reject race",
				proposal: {
					blockingPath: "existing_rejected_before_merge",
					proposalHash: "mongo-app-vs-rej-1",
					baseline: { ...afterCrashBaseline, publicationState: "published" },
					proposed: makeDoc(snapV2Inc, 300000, 20000, "avr1"),
					deltas: [{ field: "amount", oldValue: afterCrashBaseline.amount, newValue: { value: 20000, currency: "INR", period: "yearly" } }],
					snapshotIds: [snapV2Inc.id],
				},
				seenAt: new Date("2026-10-07T10:00:00.000Z"),
				runId: "r-avr-1",
			});
			await store.upsertIssue({
				sourceId: "nsp_central_sector",
				schemeKey,
				issueScope: "scholarship",
				blockingPath: "merge_conflict",
				code: "race_app_vs_rej_reject",
				severity: "blocking",
				message: "Reject side of approve-vs-reject race",
				proposal: {
					blockingPath: "merge_conflict",
					proposalHash: "mongo-app-vs-rej-2",
					mergedDataHash: afterCrashBaseline.dataHash,
					baseline: { ...afterCrashBaseline, publicationState: "published" },
					proposed: makeDoc(snapV2Amt, 200000, 35000, "avr2"),
					deltas: [{ field: "amount", oldValue: afterCrashBaseline.amount, newValue: { value: 35000, currency: "INR", period: "yearly" } }],
					snapshotIds: [snapV2Amt.id],
				},
				seenAt: new Date("2026-10-07T10:05:00.000Z"),
				runId: "r-avr-2",
			});
			const [avrApprove] = await store.listIssues({ schemeKey, code: "race_app_vs_rej_approve" });
			const [avrReject] = await store.listIssues({ schemeKey, code: "race_app_vs_rej_reject" });
			const [resAvrA, resAvrR] = await Promise.all([
				fetch(`${base}/crawler/issues/${avrApprove.id}/approve`, {
					method: "POST",
					headers: { Authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
					body: JSON.stringify({ requestId: randomUUID(), reason: "Approve side race" }),
				}),
				fetch(`${base}/crawler/issues/${avrReject.id}/reject`, {
					method: "POST",
					headers: { Authorization: `Bearer ${adminToken}`, "content-type": "application/json" },
					body: JSON.stringify({ requestId: randomUUID(), reason: "Reject side race" }),
				}),
			]);
			assert.deepEqual([resAvrA.status, resAvrR.status].sort((a, b) => a - b), [200, 409]);
			const finalAvrScheme = await store.getScholarship(schemeKey);
			if (resAvrA.status === 200) {
				assert.equal(finalAvrScheme.amount.value, 20000);
			} else {
				assert.equal(finalAvrScheme.amount.value, 45000);
			}
		} finally {
			server.closeAllConnections?.();
			await new Promise((resolve) => server.close(resolve));
		}
	} finally {
		if (prevSecret === undefined) delete process.env.JWT_SECRET;
		else process.env.JWT_SECRET = prevSecret;
	}
});

test("real MongoDB public isolation across all 3 approval stages on an already-published scholarship", { skip }, async () => {
	const prevSecret = process.env.JWT_SECRET;
	process.env.JWT_SECRET = "durable-review-jwt-secret-key-2026";
	try {
		await mongoose.connection.db.dropDatabase();
		await Promise.all([
			SourceSnapshot.createIndexes(),
			Scholarship.createIndexes(),
			ScholarshipCycle.createIndexes(),
			ScholarshipVersion.createIndexes(),
			EligibilityRuleVersion.createIndexes(),
			IngestionIssue.createIndexes(),
		]);

		const adminUser = await User.create({ name: "Stage Visibility Admin", email: "stage-vis@udaan.test", role: "admin", authProvider: "google", googleId: "g-stage-vis" });
		const adminToken = jwt.sign({ id: String(adminUser._id) }, process.env.JWT_SECRET);
		const store = new MongoStore();
		const schemeKey = "nsp:mongo:stage-vis";
		const at1 = new Date("2026-10-01T10:00:00.000Z");

		const t1 = "Public Isolation Scheme\nAnnual family income ceiling Rs 200000.\nAward Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
		const t2 = "Public Isolation Scheme\nAnnual family income ceiling Rs 300000.\nAward Rs 35000 per year.\nCloses 30-11-2026 AY 2026-27.";
		const savePdf = (url, text, dt) => store.saveSnapshot({
			sourceId: "nsp_central_sector",
			url,
			fetchedAt: dt,
			httpStatus: 200,
			fetchMethod: "static",
			kind: "pdf",
			sha256: crypto.createHash("sha256").update(text).digest("hex"),
			textHash: crypto.createHash("sha256").update(text).digest("hex"),
			text,
			pages: [{ page: 1, start: 0 }],
		});
		const snap1 = await savePdf("https://scholarships.gov.in/stagevis-v1.pdf", t1, at1);
		const snap2 = await savePdf("https://scholarships.gov.in/stagevis-v2.pdf", t2, new Date("2026-10-05T10:00:00.000Z"));

		const makeDoc = (snap, incomeLimit, awardValue, closeStr, slugSuffix) => {
			const evTitle = makeEvidence(snap, "Public Isolation Scheme", { field: "title", locator: "title" });
			const evInc = makeEvidence(snap, `Annual family income ceiling Rs ${incomeLimit}.`, { field: "familyIncome", locator: "income" });
			const evAmt = makeEvidence(snap, `Award Rs ${awardValue} per year.`, { field: "amount", locator: "amount" });
			const evCycle = makeEvidence(snap, `Closes ${closeStr} AY 2026-27.`, { field: "cycle", locator: "cycle" });
			const [dd, mm, yyyy] = closeStr.split("-");
			return {
				schemeKey,
				slug: `stage-vis-${slugSuffix}`,
				title: "Public Isolation Scheme",
				officialTitle: "Public Isolation Scheme",
				organization: "Department of Higher Education",
				sourceUrl: snap.url,
				sourceSite: "NSP",
				sourceType: "Government",
				primarySourceId: "nsp_central_sector",
				authorityTier: 1,
				applicationLink: "https://scholarships.gov.in/apply",
				officialLinks: { listingUrl: "https://scholarships.gov.in/All-Scholarships", guidelinesUrl: snap.url },
				level: "UG",
				state: "All India",
				amount: { value: awardValue, currency: "INR", period: "yearly" },
				eligibility: { familyIncome: { max: incomeLimit, operator: "LTE" } },
				rules: [{ id: `${schemeKey}#familyIncome`, field: "familyIncome", operator: "LTE", targetValue: incomeLimit, isMandatory: true, evidenceSnapshotId: snap.id }],
				provenanceQuotes: [{ ruleId: `${schemeKey}#familyIncome`, sourceUrl: snap.url, quote: evInc.quote, clause: "income", page: 1, snapshotId: snap.id, verifiedAt: snap.fetchedAt }],
				fieldEvidence: [evTitle, evInc, evAmt, evCycle],
				cycles: [{
					academicYear: "2026-27",
					applicationType: "general",
					opensAt: new Date("2026-06-01T00:00:00.000Z"),
					closesAt: new Date(`${yyyy}-${mm}-${dd}T18:29:59.000Z`),
					evidence: [evCycle],
				}],
			};
		};

		const pipeline = new Pipeline({ store, now: () => at1 });
		await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, makeDoc(snap1, 200000, 20000, "31-10-2026", "base"), {
			blocking: false, guideline: null, at: at1, runId: "r-vis-base", allIssues: [],
		});
		const baseline = await store.getScholarship(schemeKey);

		const proposed = makeDoc(snap2, 300000, 35000, "30-11-2026", "base");
		await store.upsertIssue({
			sourceId: "nsp_central_sector",
			schemeKey,
			issueScope: "scholarship",
			blockingPath: "existing_rejected_before_merge",
			code: "vis_stage_test",
			severity: "blocking",
			message: "Update awaiting staged approval",
			proposal: {
				blockingPath: "existing_rejected_before_merge",
				proposalHash: "vis-stage-hash-1",
				baseline: { ...baseline, publicationState: "published" },
				proposed,
				deltas: [
					{ field: "eligibility.familyIncome", oldValue: baseline.eligibility.familyIncome, newValue: proposed.eligibility.familyIncome },
					{ field: "amount", oldValue: baseline.amount, newValue: proposed.amount },
				],
				snapshotIds: [snap2.id],
			},
			seenAt: new Date("2026-10-05T10:00:00.000Z"),
			runId: "r-vis-prop",
		});
		const [issue] = await store.listIssues({ schemeKey, code: "vis_stage_test" });

		const app = express();
		app.use(express.json());
		app.use("/api/scholarships", scholarshipRoutes);
		const server = await new Promise((resolve) => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
		const base = `http://127.0.0.1:${server.address().port}/api/scholarships`;
		const flushHttpCache = async () => {
			await fetch(`${base}/cache/clear`, { method: "POST", headers: { Authorization: `Bearer ${adminToken}` } });
		};

		try {
			const assertStillCommittedBaseline = async (stageLabel, stagedEligKey = null) => {
				await flushHttpCache();
				const detailRes = await (await fetch(`${base}/${baseline.id}`)).json();
				assert.equal(detailRes.data.amount.value, 20000, `${stageLabel}: public detail must keep baseline amount`);
				assert.equal(detailRes.data.eligibility.familyIncome.max, 200000, `${stageLabel}: public detail must keep baseline income`);
				assert.equal(detailRes.data.cycles.length, 1);
				assert.ok(String(detailRes.data.cycles[0].closesAt).startsWith("2026-10-31"), `${stageLabel}: public cycle must remain 2026-10-31`);
				assert.equal(detailRes.data.history.length, 1, `${stageLabel}: unapproved ScholarshipVersion must NOT appear in detail history`);

				const histRes = await (await fetch(`${base}/${baseline.id}/history`)).json();
				assert.equal(histRes.count, 1, `${stageLabel}: GET /:id/history must hide staged version`);

				const replayRes = await (await fetch(`${base}/${baseline.id}/replay`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({ targetDate: "2027-01-01T00:00:00.000Z", profile: { familyIncome: 250000 } }),
				})).json();
				assert.equal(replayRes.historical.isEligible, false, `${stageLabel}: replay targetDate must not select staged 300k rule`);
				assert.equal(replayRes.current.isEligible, false, `${stageLabel}: replay current must remain 200k rule`);

				if (stagedEligKey) {
					const directKeyRes = await fetch(`${base}/${baseline.id}/replay`, {
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ versionKey: stagedEligKey, profile: { familyIncome: 250000 } }),
					});
					assert.equal(directKeyRes.status, 404, `${stageLabel}: direct versionKey lookup of staged rule must 404`);
				}
			};

			let stagedEligKeyCaptured = null;
			const svc = createReviewService({
				store,
				clearCache: flushHttpCache,
				testHooks: {
					afterScholarshipVersion: async () => {
						const stagedElig = await EligibilityRuleVersion.findOne({ schemeKey, publicationState: "staged" }).lean();
						stagedEligKeyCaptured = stagedElig?.versionKey || null;
						assert.ok(stagedEligKeyCaptured, "Stage 1 should create staged EligibilityRuleVersion");
						await assertStillCommittedBaseline("Stage 1", stagedEligKeyCaptured);
					},
					afterStage2IssueApproved: async () => {
						await assertStillCommittedBaseline("Stage 2", stagedEligKeyCaptured);
					},
				},
			});

			const res = await svc.approveIssue({
				issueId: issue.id,
				actor: adminUser,
				body: { requestId: randomUUID(), reason: "Staged visibility verification" },
			});
			assert.equal(res.issue.status, "approved");
			assert.equal(res.issue.review.publicationPending, false);

			// After Stage 3 commits: new amount, cycle, history (2), and replay (eligible for 250k) are now public!
			await flushHttpCache();
			const postDetail = await (await fetch(`${base}/${baseline.id}`)).json();
			assert.equal(postDetail.data.amount.value, 35000);
			assert.ok(String(postDetail.data.cycles[0].closesAt).startsWith("2026-11-30"));
			assert.equal(postDetail.data.history.length, 2);
			const postHist = await (await fetch(`${base}/${baseline.id}/history`)).json();
			assert.equal(postHist.count, 2);
			const postReplay = await (await fetch(`${base}/${baseline.id}/replay`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ targetDate: "2027-01-01T00:00:00.000Z", profile: { familyIncome: 250000 } }),
			})).json();
			assert.equal(postReplay.current.isEligible, true);
		} finally {
			server.closeAllConnections?.();
			await new Promise((resolve) => server.close(resolve));
		}
	} finally {
		if (prevSecret === undefined) delete process.env.JWT_SECRET;
		else process.env.JWT_SECRET = prevSecret;
	}
});

test("real MongoDB child-process SIGKILL crash recovery at Stage 1, Stage 2, and Stage 3", { skip }, async () => {
	await mongoose.connection.db.dropDatabase();
	await Promise.all([
		SourceSnapshot.createIndexes(),
		Scholarship.createIndexes(),
		ScholarshipCycle.createIndexes(),
		ScholarshipVersion.createIndexes(),
		EligibilityRuleVersion.createIndexes(),
		IngestionIssue.createIndexes(),
	]);

	const adminUser = await User.create({ name: "SIGKILL Admin", email: "sigkill@udaan.test", role: "admin", authProvider: "google", googleId: "g-sigkill" });
	const store = new MongoStore();
	const at1 = new Date("2026-10-01T10:00:00.000Z");

	const t1 = "SIGKILL Scheme\nAnnual family income ceiling Rs 200000.\nAward Rs 20000 per year.\nCloses 31-10-2026 AY 2026-27.";
	const t2 = "SIGKILL Scheme\nAnnual family income ceiling Rs 300000.\nAward Rs 40000 per year.\nCloses 15-12-2026 AY 2026-27.";
	const savePdf = (url, text, dt) => store.saveSnapshot({
		sourceId: "nsp_central_sector",
		url,
		fetchedAt: dt,
		httpStatus: 200,
		fetchMethod: "static",
		kind: "pdf",
		sha256: crypto.createHash("sha256").update(text).digest("hex"),
		textHash: crypto.createHash("sha256").update(text).digest("hex"),
		text,
		pages: [{ page: 1, start: 0 }],
	});
	const snap1 = await savePdf("https://scholarships.gov.in/sigkill-v1.pdf", t1, at1);
	const snap2 = await savePdf("https://scholarships.gov.in/sigkill-v2.pdf", t2, new Date("2026-10-05T10:00:00.000Z"));

	const runSigkillWorker = ({ issueId, requestId, hookName }) => new Promise((resolve, reject) => {
		const workerScript = `
			import mongoose from "mongoose";
			import { MongoStore } from "./src/pipeline/store/mongoStore.js";
			import { createReviewService } from "./src/pipeline/reviewService.js";
			await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 5000 });
			const store = new MongoStore();
			const svc = createReviewService({
				store,
				leaseMs: 100,
				renewIntervalMs: 0,
				testHooks: {
					[process.env.FAIL_HOOK]: async () => {
						process.send("KILL_ME");
						await new Promise(() => {});
					},
				},
			});
			await svc.approveIssue({
				issueId: process.env.ISSUE_ID,
				actor: { _id: process.env.ACTOR_ID, role: "admin", name: "SIGKILL Worker", email: "sigkill@udaan.test" },
				body: { requestId: process.env.REQ_ID, reason: "SIGKILL recovery test" },
			});
		`;
		const child = spawn(process.execPath, ["--input-type=module", "-e", workerScript], {
			cwd: process.cwd(),
			stdio: ["ignore", "pipe", "pipe", "ipc"],
			env: {
				...process.env,
				MONGO_URI: mongoUri,
				ISSUE_ID: issueId,
				ACTOR_ID: String(adminUser._id),
				REQ_ID: requestId,
				FAIL_HOOK: hookName,
			},
		});
		let stderr = "";
		child.stderr.on("data", (d) => { stderr += d.toString(); });
		child.on("message", (msg) => {
			if (msg === "KILL_ME") child.kill("SIGKILL");
		});
		child.on("error", reject);
		child.on("exit", (code, signal) => resolve({ code, signal, stderr }));
	});

	const seedCase = async (suffix) => {
		const schemeKey = `nsp:mongo:sigkill-${suffix}`;
		const makeDoc = (snap, inc, amt, closeStr) => {
			const evTitle = makeEvidence(snap, "SIGKILL Scheme", { field: "title", locator: "title" });
			const evInc = makeEvidence(snap, `Annual family income ceiling Rs ${inc}.`, { field: "familyIncome", locator: "income" });
			const evAmt = makeEvidence(snap, `Award Rs ${amt} per year.`, { field: "amount", locator: "amount" });
			const evCycle = makeEvidence(snap, `Closes ${closeStr} AY 2026-27.`, { field: "cycle", locator: "cycle" });
			const [dd, mm, yyyy] = closeStr.split("-");
			return {
				schemeKey,
				slug: `sigkill-${suffix}`,
				title: "SIGKILL Scheme",
				officialTitle: "SIGKILL Scheme",
				organization: "Department of Higher Education",
				sourceUrl: snap.url,
				sourceSite: "NSP",
				sourceType: "Government",
				primarySourceId: "nsp_central_sector",
				authorityTier: 1,
				applicationLink: "https://scholarships.gov.in/apply",
				officialLinks: { listingUrl: "https://scholarships.gov.in/All-Scholarships", guidelinesUrl: snap.url },
				level: "UG",
				state: "All India",
				amount: { value: amt, currency: "INR", period: "yearly" },
				eligibility: { familyIncome: { max: inc, operator: "LTE" } },
				rules: [{ id: `${schemeKey}#familyIncome`, field: "familyIncome", operator: "LTE", targetValue: inc, isMandatory: true, evidenceSnapshotId: snap.id }],
				provenanceQuotes: [{ ruleId: `${schemeKey}#familyIncome`, sourceUrl: snap.url, quote: evInc.quote, clause: "income", page: 1, snapshotId: snap.id, verifiedAt: snap.fetchedAt }],
				fieldEvidence: [evTitle, evInc, evAmt, evCycle],
				cycles: [{ academicYear: "2026-27", applicationType: "general", opensAt: new Date("2026-06-01T00:00:00.000Z"), closesAt: new Date(`${yyyy}-${mm}-${dd}T18:29:59.000Z`), evidence: [evCycle] }],
			};
		};
		const pipeline = new Pipeline({ store, now: () => at1 });
		await pipeline.upsert({ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 }, makeDoc(snap1, 200000, 20000, "31-10-2026"), {
			blocking: false, guideline: null, at: at1, runId: `r-sk-${suffix}`, allIssues: [],
		});
		const baseline = await store.getScholarship(schemeKey);
		const proposed = makeDoc(snap2, 300000, 40000, "15-12-2026");
		await store.upsertIssue({
			sourceId: "nsp_central_sector",
			schemeKey,
			issueScope: "scholarship",
			blockingPath: "existing_rejected_before_merge",
			code: `sk_${suffix}`,
			severity: "blocking",
			message: "SIGKILL update",
			proposal: {
				blockingPath: "existing_rejected_before_merge",
				proposalHash: `sk-hash-${suffix}`,
				baseline: { ...baseline, publicationState: "published" },
				proposed,
				deltas: [{ field: "amount", oldValue: baseline.amount, newValue: proposed.amount }],
				snapshotIds: [snap2.id],
			},
			seenAt: new Date("2026-10-05T10:00:00.000Z"),
			runId: `r-sk-p-${suffix}`,
		});
		const [issue] = await store.listIssues({ schemeKey, code: `sk_${suffix}` });
		return { schemeKey, issue };
	};

	// 1. SIGKILL after Stage 1 (afterScholarshipVersion, before Stage 2)
	{
		const { schemeKey, issue } = await seedCase("stage1");
		const reqId = randomUUID();
		const exitInfo = await runSigkillWorker({ issueId: issue.id, requestId: reqId, hookName: "afterScholarshipVersion" });
		assert.equal(exitInfo.signal, "SIGKILL", `Worker must terminate via SIGKILL (stderr: ${exitInfo.stderr})`);

		// Scholarship & cycle untouched; staged versions exist ONLY as publicationState: "staged"
		assert.equal((await Scholarship.findOne({ schemeKey }).lean()).amount.value, 20000);
		assert.ok(new Date((await ScholarshipCycle.findOne({ schemeKey }).lean()).closesAt).toISOString().startsWith("2026-10-31"));
		assert.equal((await IngestionIssue.findById(issue.id).lean()).status, "open");
		assert.equal(await ScholarshipVersion.countDocuments({ schemeKey, publicationState: "staged" }), 1);
		assert.equal(await EligibilityRuleVersion.countDocuments({ schemeKey, publicationState: "staged" }), 1);

		// Wait past short 100ms lease so fresh process can reclaim and complete cleanly without duplicate versions
		await new Promise((r) => setTimeout(r, 140));
		const freshSvc = createReviewService({ store });
		const rec = await freshSvc.approveIssue({ issueId: issue.id, actor: adminUser, body: { requestId: reqId, reason: "SIGKILL recovery test" } });
		assert.equal(rec.issue.status, "approved");
		assert.equal((await Scholarship.findOne({ schemeKey }).lean()).amount.value, 40000);
		assert.ok(new Date((await ScholarshipCycle.findOne({ schemeKey }).lean()).closesAt).toISOString().startsWith("2026-12-15"));
		assert.equal(await ScholarshipVersion.countDocuments({ schemeKey }), 2);
		assert.equal(await ScholarshipVersion.countDocuments({ schemeKey, publicationState: "staged" }), 0);
		assert.equal(await EligibilityRuleVersion.countDocuments({ schemeKey, publicationState: "staged" }), 0);
	}

	// 2. SIGKILL after Stage 2 (afterStage2IssueApproved, before Stage 3)
	{
		const { schemeKey, issue } = await seedCase("stage2");
		const reqId = randomUUID();
		const exitInfo = await runSigkillWorker({ issueId: issue.id, requestId: reqId, hookName: "afterStage2IssueApproved" });
		assert.equal(exitInfo.signal, "SIGKILL", `Worker must terminate via SIGKILL (stderr: ${exitInfo.stderr})`);

		assert.equal((await Scholarship.findOne({ schemeKey }).lean()).amount.value, 20000);
		assert.ok(new Date((await ScholarshipCycle.findOne({ schemeKey }).lean()).closesAt).toISOString().startsWith("2026-10-31"));
		const stagedIssue = await IngestionIssue.findById(issue.id).lean();
		assert.equal(stagedIssue.status, "approved");
		assert.equal(stagedIssue.review.publicationPending, true);
		assert.ok(stagedIssue.review.stagedScholarshipPayload);

		await new Promise((r) => setTimeout(r, 140));
		const freshSvc = createReviewService({ store });
		const remaining = await freshSvc.reconcilePendingPublications();
		assert.equal(remaining, 0);

		const doneScheme = await Scholarship.findOne({ schemeKey }).lean();
		assert.equal(doneScheme.amount.value, 40000);
		assert.equal(doneScheme.reviewLock, null);
		assert.ok(new Date((await ScholarshipCycle.findOne({ schemeKey }).lean()).closesAt).toISOString().startsWith("2026-12-15"));
		const doneIssue = await IngestionIssue.findById(issue.id).lean();
		assert.equal(doneIssue.review.publicationPending, false);
		assert.equal(doneIssue.review.stagedScholarshipPayload, null);
		assert.equal(await ScholarshipVersion.countDocuments({ schemeKey }), 2);
		assert.equal(await ScholarshipVersion.countDocuments({ schemeKey, publicationState: "staged" }), 0);
	}

	// 3. SIGKILL mid-Stage 3 (after Scholarship CAS published, before cycles/versions promoted & publicationPending cleared)
	{
		const { schemeKey, issue } = await seedCase("stage3");
		const reqId = randomUUID();
		const exitInfo = await runSigkillWorker({ issueId: issue.id, requestId: reqId, hookName: "afterStage3PublishedBeforeClear" });
		assert.equal(exitInfo.signal, "SIGKILL", `Worker must terminate via SIGKILL (stderr: ${exitInfo.stderr})`);

		assert.equal((await Scholarship.findOne({ schemeKey }).lean()).amount.value, 40000);
		assert.equal((await IngestionIssue.findById(issue.id).lean()).review.publicationPending, true);

		await new Promise((r) => setTimeout(r, 140));
		const freshSvc = createReviewService({ store });
		const remaining = await freshSvc.reconcilePendingPublications();
		assert.equal(remaining, 0);
		assert.ok(new Date((await ScholarshipCycle.findOne({ schemeKey }).lean()).closesAt).toISOString().startsWith("2026-12-15"));
		assert.equal(await ScholarshipVersion.countDocuments({ schemeKey, publicationState: "staged" }), 0);
		assert.equal(await EligibilityRuleVersion.countDocuments({ schemeKey, publicationState: "staged" }), 0);
		assert.equal((await IngestionIssue.findById(issue.id).lean()).review.publicationPending, false);
		assert.equal(await ScholarshipVersion.countDocuments({ schemeKey }), 2);
	}
});

test("real MongoDB writer concurrency locks & pre-upgrade legacy document + index compatibility", { skip }, async () => {
	await mongoose.connection.db.dropDatabase();
	const db = mongoose.connection.db;

	// 1. Insert raw pre-upgrade legacy documents WITHOUT reviewVersion, reviewFence, reviewLock, htmlHash, versionKey, or publicationState
	const legacySchemeId = new mongoose.Types.ObjectId();
	const legacySchemeKey = "nsp:mongo:legacy-compat";
	const legacyText = "Legacy Compat Scheme\nAnnual family income ceiling Rs 200000.\nAward Rs 15000 per year.\nCloses 31-10-2026 AY 2026-27.";
	const legacyHash = crypto.createHash("sha256").update(legacyText).digest("hex");

	const snapInsert = await db.collection("sourcesnapshots").insertOne({
		sourceId: "nsp_central_sector",
		url: "https://scholarships.gov.in/legacy-compat.pdf",
		fetchedAt: new Date("2026-09-01T10:00:00.000Z"),
		firstSeenAt: new Date("2026-09-01T10:00:00.000Z"),
		lastSeenAt: new Date("2026-09-01T10:00:00.000Z"),
		httpStatus: 200,
		fetchMethod: "static",
		kind: "pdf",
		sha256: legacyHash,
		textHash: legacyHash,
		text: legacyText,
	});
	const legacyEligRes = await db.collection("eligibilityruleversions").insertOne({
		scholarship: legacySchemeId,
		schemeKey: legacySchemeKey,
		versionKey: "legacy-elig-v1",
		contentHash: "a".repeat(64),
		snapshot: { rules: [{ id: `${legacySchemeKey}#familyIncome`, field: "familyIncome", operator: "LTE", targetValue: 200000 }], provenanceQuotes: [], eligibility: { familyIncome: { max: 200000, operator: "LTE" } } },
		evidence: [],
		verified: true,
		observedAt: new Date("2026-09-01T10:00:00.000Z"),
	});
	await db.collection("scholarships").insertOne({
		_id: legacySchemeId,
		schemeKey: legacySchemeKey,
		slug: "legacy-compat-1",
		title: "Legacy Compat Scheme",
		officialTitle: "Legacy Compat Scheme",
		organization: "Department of Higher Education",
		sourceUrl: "https://scholarships.gov.in/legacy-compat.pdf",
		sourceSite: "NSP",
		sourceType: "Government",
		primarySourceId: "nsp_central_sector",
		authorityTier: 1,
		applicationLink: "https://scholarships.gov.in/apply",
		level: "UG",
		state: "All India",
		amount: { value: 15000, currency: "INR", period: "yearly" },
		eligibility: { familyIncome: { max: 200000, operator: "LTE" } },
		rules: [{ id: `${legacySchemeKey}#familyIncome`, field: "familyIncome", operator: "LTE", targetValue: 200000, isMandatory: true }],
		eligibilityVersion: legacyEligRes.insertedId,
		publication: { state: "published", updatedAt: new Date("2026-09-01T10:00:00.000Z") },
		verified: true,
		dataHash: "legacy_data_hash_1",
	});
	// Multiple legacy ScholarshipVersions WITHOUT versionKey or publicationState
	await db.collection("scholarshipversions").insertMany([
		{ scholarship: legacySchemeId, schemeKey: legacySchemeKey, changeType: "FIRST_OBSERVED", summary: "Legacy v1", observedAt: new Date("2026-09-01T10:00:00.000Z") },
		{ scholarship: legacySchemeId, schemeKey: legacySchemeKey, changeType: "AWARD_UPDATE", summary: "Legacy v2", observedAt: new Date("2026-09-02T10:00:00.000Z") },
	]);
	const legacyIssueRes = await db.collection("ingestionissues").insertOne({
		key: `nsp_central_sector|${legacySchemeKey}|legacy_issue`,
		sourceId: "nsp_central_sector",
		schemeKey: legacySchemeKey,
		issueScope: "scholarship",
		blockingPath: "existing_rejected_before_merge",
		code: "legacy_issue",
		severity: "blocking",
		message: "Pre-upgrade issue without reviewFence",
		status: "open",
		occurrences: 1,
		firstSeenAt: new Date("2026-09-10T10:00:00.000Z"),
		lastSeenAt: new Date("2026-09-10T10:00:00.000Z"),
	});

	// Creating all new indexes against pre-upgrade documents must succeed cleanly!
	await Promise.all([
		SourceSnapshot.createIndexes(),
		Scholarship.createIndexes(),
		ScholarshipCycle.createIndexes(),
		ScholarshipVersion.createIndexes(),
		EligibilityRuleVersion.createIndexes(),
		IngestionIssue.createIndexes(),
	]);

	// Re-ingesting same text on legacy SourceSnapshot without htmlHash reuses existing snapshot cleanly
	const store = new MongoStore();
	const reusedLegacySnap = await store.saveSnapshot({
		sourceId: "nsp_central_sector",
		url: "https://scholarships.gov.in/legacy-compat.pdf",
		fetchedAt: new Date("2026-10-01T10:00:00.000Z"),
		httpStatus: 200,
		fetchMethod: "static",
		kind: "pdf",
		sha256: legacyHash,
		textHash: legacyHash,
		text: legacyText,
	});
	assert.equal(reusedLegacySnap.reused, true);
	assert.equal(reusedLegacySnap.id, String(snapInsert.insertedId));

	// Legacy issue (missing reviewFence) + legacy scholarship (missing reviewVersion) can be claimed and updated cleanly
	const claimedLegacy = await store.claimIssueReview(String(legacyIssueRes.insertedId), { claimId: "c-leg-1", at: new Date(), leaseMs: 10_000 });
	assert.equal(claimedLegacy.reviewFence, 1);
	await store.releaseIssueReviewClaim(String(legacyIssueRes.insertedId), "c-leg-1");

	// 2. Active admin review lock blocks Pipeline.upsert, Pipeline.refreshStatuses, and direct MongoStore.saveScholarship!
	const lockHeld = await store.claimScholarshipLock(legacySchemeKey, { claimId: "admin-lock-1", issueId: String(legacyIssueRes.insertedId), fence: 1, at: new Date(), leaseMs: 30_000 });
	assert.ok(lockHeld?.reviewLock?.claimId === "admin-lock-1");

	await assert.rejects(
		store.saveScholarship({ ...(await store.getScholarship(legacySchemeKey)), amount: { value: 99999, currency: "INR", period: "yearly" } }),
		(err) => err.code === "REVIEW_LOCK_ACTIVE",
	);

	const pipeline = new Pipeline({ store, now: () => new Date() });
	const evTitle = makeEvidence(reusedLegacySnap, "Legacy Compat Scheme", { field: "title", locator: "title" });
	const evInc = makeEvidence(reusedLegacySnap, "Annual family income ceiling Rs 200000.", { field: "familyIncome", locator: "income" });
	const evCycle = makeEvidence(reusedLegacySnap, "Closes 31-10-2026 AY 2026-27.", { field: "cycle", locator: "cycle" });
	const pipeLockedRes = await pipeline.upsert(
		{ id: "nsp_central_sector", name: "NSP", authorityTier: 1, staleAfterHours: 72 },
		{
			schemeKey: legacySchemeKey,
			title: "Legacy Compat Scheme",
			organization: "Department of Higher Education",
			sourceUrl: reusedLegacySnap.url,
			sourceSite: "NSP",
			sourceType: "Government",
			applicationLink: "https://scholarships.gov.in/apply",
			officialLinks: { guidelinesUrl: reusedLegacySnap.url },
			level: "UG",
			state: "All India",
			amount: { value: 99999, currency: "INR", period: "yearly" },
			eligibility: { familyIncome: { max: 200000, operator: "LTE" } },
			rules: [{ id: `${legacySchemeKey}#familyIncome`, field: "familyIncome", operator: "LTE", targetValue: 200000, isMandatory: true, evidenceSnapshotId: reusedLegacySnap.id }],
			provenanceQuotes: [{ ruleId: `${legacySchemeKey}#familyIncome`, sourceUrl: reusedLegacySnap.url, quote: evInc.quote, clause: "income", page: 1, snapshotId: reusedLegacySnap.id, verifiedAt: reusedLegacySnap.fetchedAt }],
			fieldEvidence: [evTitle, evInc, evCycle],
			cycles: [{ academicYear: "2026-27", applicationType: "general", opensAt: new Date("2026-06-01T00:00:00.000Z"), closesAt: new Date("2026-10-31T23:59:59.000Z"), evidence: [evCycle] }],
		},
		{ blocking: false, guideline: null, at: new Date(), runId: "r-locked-pipe", allIssues: [] },
	);
	assert.equal(pipeLockedRes.outcome, "skipped_locked");
	assert.equal((await Scholarship.findById(legacySchemeId).lean()).amount.value, 15000);

	// Background refreshStatuses must also skip locked scholarship cleanly without crashing or overwriting
	await pipeline.refreshStatuses();
	assert.equal((await Scholarship.findById(legacySchemeId).lean()).amount.value, 15000);

	await store.releaseScholarshipLock(legacySchemeKey, "admin-lock-1");
});
