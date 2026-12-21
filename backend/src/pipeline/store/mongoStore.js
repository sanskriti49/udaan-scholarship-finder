import crypto from "crypto";
import mongoose from "mongoose";
import Scholarship from "../../models/Scholarship.js";
import ScholarshipCycle from "../../models/ScholarshipCycle.js";
import ScholarshipVersion from "../../models/ScholarshipVersion.js";
import EligibilityRuleVersion from "../../models/EligibilityRuleVersion.js";
import SourceSnapshot from "../../models/SourceSnapshot.js";
import SourceState from "../../models/SourceState.js";
import CrawlRun from "../../models/CrawlRun.js";
import IngestionIssue from "../../models/IngestionIssue.js";
import { ACTIONABLE_SEVERITIES, computeIssueNotificationFingerprint } from "../core/reviewNotifications.js";
import DocumentExtraction from "../../models/DocumentExtraction.js";
import { issueKey } from "./memoryStore.js";

/**
 * MongoDB implementation of the pipeline store contract (see memoryStore.js).
 * Returns plain objects with `id` as a string. Never deletes documents.
 */
const plain = (doc) => {
	if (!doc) return null;
	const { _id, __v, ...rest } = doc;
	return { ...rest, id: String(_id) };
};

const SCHOLARSHIP_TRANSIENT = ["id", "legacySchemeKeyFrom", "adoptedFromLegacy", "createdAt", "updatedAt", "reviewVersion", "reviewLock"];

export class MongoStore {
	async getSourceState(sourceId) {
		return plain(await SourceState.findOne({ sourceId }).lean());
	}
	async saveSourceState(state) {
		const { id, ...rest } = state;
		await SourceState.updateOne({ sourceId: state.sourceId }, { $set: rest }, { upsert: true });
	}

	async getLatestSnapshot(url) {
		return plain(await SourceSnapshot.findOne({ url }).sort({ lastSeenAt: -1 }).lean());
	}
	async getSnapshot(id) {
		return plain(await SourceSnapshot.findById(id).lean());
	}
	async saveSnapshot(snapshot) {
		const htmlHash = snapshot.html != null
			? crypto.createHash("sha256").update(snapshot.html).digest("hex")
			: "";
		const lookup = {
			url: snapshot.url,
			textHash: snapshot.textHash,
			...(htmlHash === ""
				? { $or: [{ htmlHash: "" }, { htmlHash: { $exists: false } }] }
				: { htmlHash }),
		};
		const setRefresh = {
			lastSeenAt: snapshot.fetchedAt,
			fetchMethod: snapshot.fetchMethod || "static",
			...(snapshot.fetchMethod === "dynamic" ? { etag: null, lastModified: null } : {}),
			...(snapshot.etag ? { etag: snapshot.etag } : {}),
			...(snapshot.lastModified ? { lastModified: snapshot.lastModified } : {}),
		};
		const existing = await SourceSnapshot.findOneAndUpdate(
			lookup,
			{ $set: setRefresh },
			{ returnDocument: "after", lean: true },
		);
		if (existing) return { ...plain(existing), reused: true };
		try {
			const created = await SourceSnapshot.create({
				...snapshot,
				htmlHash,
				firstSeenAt: snapshot.fetchedAt,
				lastSeenAt: snapshot.fetchedAt,
			});
			return { ...plain(created.toObject()), reused: false };
		} catch (err) {
			if (err?.code === 11000) {
				// The unique index on sourcesnapshots is (url, textHash). When a
				// dynamic portal returns identical extracted text with different
				// wrapper HTML (different htmlHash), fall back to (url, textHash)
				// so the crawl does not fail permanently on duplicate key errors.
				const raced = await SourceSnapshot.findOneAndUpdate(
					{ url: snapshot.url, textHash: snapshot.textHash },
					{ $set: setRefresh },
					{ returnDocument: "after", lean: true },
				);
				if (raced) return { ...plain(raced), reused: true };
			}
			throw err;
		}
	}
	async touchSnapshot(id, at) {
		await SourceSnapshot.updateOne({ _id: id }, { $set: { lastSeenAt: at } });
	}
	async saveDocumentExtraction(artifact) {
		const { seenAt, ...data } = artifact;
		return plain(await DocumentExtraction.findOneAndUpdate({ key: artifact.key }, {
			$setOnInsert: { ...data, firstSeenAt: seenAt }, $set: { lastSeenAt: seenAt },
		}, { upsert: true, returnDocument: "after", lean: true }));
	}
	async getLatestDocumentExtraction(url, canonicalTextHash) {
		return plain(await DocumentExtraction.findOne({ url, canonicalTextHash }).sort({ lastSeenAt: -1, _id: -1 }).lean());
	}

	async getScholarship(schemeKey) {
		return plain(await Scholarship.findOne({ schemeKey }).lean());
	}
	async findByLegacySlug(slug) {
		return plain(await Scholarship.findOne({ slug, legacy: true }).lean());
	}
	async listScholarships({ primarySourceId } = {}) {
		const filter = primarySourceId ? { primarySourceId } : {};
		return (await Scholarship.find(filter).lean()).map(plain);
	}
	async saveScholarship(record, { at = new Date() } = {}) {
		const data = { ...record };
		for (const k of SCHOLARSHIP_TRANSIENT) delete data[k];
		const baseFilter = record.id ? { _id: record.id } : { schemeKey: record.schemeKey };
		const lockFilter = {
			...baseFilter,
			$or: [{ reviewLock: null }, { reviewLock: { $exists: false } }, { "reviewLock.expiresAt": { $lte: at } }],
		};
		try {
			const saved = await Scholarship.findOneAndUpdate(
				lockFilter,
				{ $set: data, $inc: { reviewVersion: 1 } },
				{ upsert: true, returnDocument: "after", runValidators: true, setDefaultsOnInsert: true, lean: true },
			);
			return plain(saved);
		} catch (err) {
			if (err?.code === 11000) {
				const existing = await Scholarship.findOne(baseFilter).select({ reviewLock: 1 }).lean();
				if (existing?.reviewLock?.expiresAt && new Date(existing.reviewLock.expiresAt) > at) {
					const lockErr = new Error("Scholarship is currently locked by an active admin review.");
					lockErr.code = "REVIEW_LOCK_ACTIVE";
					lockErr.status = 409;
					throw lockErr;
				}
			}
			throw err;
		}
	}
	async claimScholarshipLock(schemeKey, { claimId, issueId = null, fence = 0, at = new Date(), leaseMs = 30_000 } = {}) {
		if (!schemeKey || !claimId) return null;
		const lock = {
			claimId,
			issueId,
			fence,
			claimedAt: at,
			expiresAt: new Date(at.getTime() + leaseMs),
		};
		const claimed = await Scholarship.findOneAndUpdate(
			{
				schemeKey,
				$or: [{ reviewLock: null }, { reviewLock: { $exists: false } }, { "reviewLock.expiresAt": { $lte: at } }],
			},
			{ $set: { reviewLock: lock } },
			{ returnDocument: "after", lean: true },
		);
		return plain(claimed);
	}
	async renewScholarshipLock(schemeKey, { claimId, fence, at = new Date(), leaseMs = 30_000 } = {}) {
		if (!schemeKey || !claimId) return null;
		const renewed = await Scholarship.findOneAndUpdate(
			{
				schemeKey,
				"reviewLock.claimId": claimId,
				...(fence !== undefined ? { "reviewLock.fence": fence } : {}),
			},
			{ $set: { "reviewLock.expiresAt": new Date(at.getTime() + leaseMs) } },
			{ returnDocument: "after", lean: true },
		);
		return plain(renewed);
	}
	async releaseScholarshipLock(schemeKey, claimId) {
		if (!schemeKey || !claimId) return;
		await Scholarship.updateOne({ schemeKey, "reviewLock.claimId": claimId }, { $set: { reviewLock: null } });
	}
	async saveScholarshipWithCas(record, { expectedId = null, expectedReviewVersion = 0, expectedDataHash = undefined, expectedExists = true, lock = null } = {}) {
		const data = { ...record };
		for (const k of SCHOLARSHIP_TRANSIENT) delete data[k];
		if (!expectedExists) {
			try {
				const created = await Scholarship.create({ ...data, reviewVersion: 1, reviewLock: null });
				return { ok: true, doc: plain(created.toObject()) };
			} catch (err) {
				if (err?.code === 11000) return { ok: false, reason: "CAS_MISMATCH" };
				throw err;
			}
		}
		const andClauses = [
			expectedReviewVersion === 0
				? { $or: [{ reviewVersion: 0 }, { reviewVersion: { $exists: false } }, { reviewVersion: null }] }
				: { reviewVersion: expectedReviewVersion },
		];
		if (expectedDataHash !== undefined) {
			andClauses.push(
				expectedDataHash == null
					? { $or: [{ dataHash: null }, { dataHash: { $exists: false } }] }
					: { dataHash: expectedDataHash },
			);
		}
		if (lock) {
			andClauses.push({ "reviewLock.claimId": lock.claimId });
			if (lock.fence !== undefined) andClauses.push({ "reviewLock.fence": lock.fence });
		}
		const filter = {
			...(expectedId ? { _id: expectedId } : { schemeKey: record.schemeKey }),
			$and: andClauses,
		};
		const saved = await Scholarship.findOneAndUpdate(
			filter,
			{ $set: { ...data, reviewLock: null }, $inc: { reviewVersion: 1 } },
			{ returnDocument: "after", runValidators: true, lean: true },
		);
		if (!saved) return { ok: false, reason: "CAS_MISMATCH" };
		return { ok: true, doc: plain(saved) };
	}

	async getCycle(schemeKey, academicYear, applicationType) {
		return plain(await ScholarshipCycle.findOne({ schemeKey, academicYear, applicationType, legacyUnverified: { $ne: true } }).lean());
	}
	async listCycles(schemeKey) {
		return (await ScholarshipCycle.find({ schemeKey, legacyUnverified: { $ne: true } }).lean()).map(plain);
	}
	async saveCycle(cycle) {
		const { id, createdAt, updatedAt, ...data } = cycle;
		const saved = await ScholarshipCycle.findOneAndUpdate(
			{ schemeKey: cycle.schemeKey, academicYear: cycle.academicYear, applicationType: cycle.applicationType },
			{ $set: { ...data, legacyUnverified: false } },
			{ upsert: true, returnDocument: "after", runValidators: true, lean: true },
		);
		return plain(saved);
	}

	async addVersion(version) {
		const { scholarshipId, ...rest } = version;
		if (rest.versionKey) {
			const doc = await ScholarshipVersion.findOneAndUpdate(
				{ versionKey: rest.versionKey },
				{ $setOnInsert: { ...rest, scholarship: scholarshipId } },
				{ upsert: true, returnDocument: "after", runValidators: true, lean: true },
			);
			return plain(doc);
		}
		const created = await ScholarshipVersion.create({ ...rest, scholarship: scholarshipId });
		return plain(created.toObject());
	}
	async getEligibilityVersion(id) {
		return plain(await EligibilityRuleVersion.findById(id).lean());
	}
	async addEligibilityVersion(version) {
		return plain(await EligibilityRuleVersion.findOneAndUpdate({ versionKey: version.versionKey },
			{ $setOnInsert: version }, { upsert: true, returnDocument: "after", runValidators: true, lean: true }));
	}
	async listVersions(schemeKey) {
		return (await ScholarshipVersion.find({ schemeKey }).sort({ observedAt: 1 }).lean()).map(plain);
	}
	async publishStagedRecords({ scholarshipVersionId = null, eligibilityVersionId = null } = {}) {
		if (scholarshipVersionId && mongoose.isValidObjectId(scholarshipVersionId)) {
			await ScholarshipVersion.updateOne(
				{ _id: scholarshipVersionId, publicationState: "staged" },
				{ $set: { publicationState: "published" } },
			);
		}
		if (eligibilityVersionId && mongoose.isValidObjectId(eligibilityVersionId)) {
			await EligibilityRuleVersion.updateOne(
				{ _id: eligibilityVersionId, publicationState: "staged" },
				{ $set: { publicationState: "published" } },
			);
		}
	}

	async upsertIssue(issue) {
		const key = issueKey(issue);
		const { seenAt, ...rest } = issue;
		const existing = await IngestionIssue.findOne({ key })
			.select({ _id: 1, status: 1, lastRejectedHash: 1, lastApprovedHash: 1, lastNotifiedFingerprint: 1 })
			.lean();
		const incomingHash = rest.proposal?.proposalHash ?? null;
		const unchangedRejection = existing?.status === "rejected"
			&& existing.lastRejectedHash != null
			&& incomingHash != null
			&& existing.lastRejectedHash === incomingHash;
		const nextStatus = unchangedRejection ? "rejected" : "open";
		const reopened = Boolean(existing && ["resolved", "rejected", "approved"].includes(existing.status) && nextStatus === "open");
		const fingerprint = computeIssueNotificationFingerprint({ ...rest, key });
		const isActionable = ACTIONABLE_SEVERITIES.has(rest.severity) && !unchangedRejection;
		let eventType = null;
		if (isActionable) {
			if (!existing) eventType = "created";
			else if (reopened) eventType = "reopened";
			else if (existing.lastNotifiedFingerprint !== fingerprint) eventType = "proposal_changed";
		}
		const shouldNotify = Boolean(eventType);

		const update = {
			$set: {
				...rest,
				key,
				issueScope: rest.issueScope || (rest.schemeKey ? "scholarship" : "page"),
				status: nextStatus,
				lastSeenAt: seenAt,
				...(reopened ? { resolvedAt: null } : {}),
				...(shouldNotify ? { lastNotifiedFingerprint: fingerprint } : {}),
			},
			$setOnInsert: { firstSeenAt: seenAt },
			$inc: { occurrences: 1 },
			...(reopened ? {
				$push: {
					auditTrail: {
						action: "reopened",
						reason: "Subsequent ingestion run detected issue again or extracted updated proposal data.",
						proposalHash: incomingHash,
						at: seenAt,
					},
				},
			} : {}),
		};
		const res = await IngestionIssue.updateOne({ key }, update, { upsert: true });
		const id = existing?._id || res?.upsertedId || null;
		return {
			id: id ? String(id) : null,
			key,
			sourceId: rest.sourceId || null,
			schemeKey: rest.schemeKey || null,
			code: rest.code,
			severity: rest.severity,
			message: rest.message || "",
			scholarshipTitle: rest.proposal?.proposed?.title || rest.details?.label || null,
			eventType,
			fingerprint,
			shouldNotify,
			seenAt,
		};
	}
	async resolveIssues({ sourceId, schemeKey, keepKeys, at }) {
		await IngestionIssue.updateMany(
			{ sourceId, schemeKey: schemeKey ?? null, status: { $in: ["open", "acknowledged"] }, key: { $nin: [...keepKeys] } },
			{
				$set: { status: "resolved", resolvedAt: at },
				$push: {
					auditTrail: {
						action: "auto_resolved",
						reason: "Resolved automatically after a subsequent clean ingestion run.",
						at,
					},
				},
			},
		);
	}
	async getIssueById(id) {
		if (!id || !mongoose.isValidObjectId(id)) return null;
		return plain(await IngestionIssue.findById(id).lean());
	}
	async listIssues(filter = {}) {
		return (await IngestionIssue.find(filter).sort({ severity: 1, lastSeenAt: -1 }).lean()).map(plain);
	}
	async claimIssueReview(id, { claimId, requestId = null, at = new Date(), leaseMs = 30_000 } = {}) {
		if (!id || !mongoose.isValidObjectId(id)) return null;
		const claim = {
			claimId,
			requestId,
			claimedAt: at,
			expiresAt: new Date(at.getTime() + leaseMs),
		};
		const claimed = await IngestionIssue.findOneAndUpdate(
			{
				_id: id,
				status: { $in: ["open", "acknowledged"] },
				$or: [{ reviewClaim: null }, { reviewClaim: { $exists: false } }, { "reviewClaim.expiresAt": { $lte: at } }],
			},
			{ $set: { reviewClaim: claim }, $inc: { reviewFence: 1 } },
			{ returnDocument: "after", lean: true },
		);
		return plain(claimed);
	}
	async renewIssueReviewClaim(id, { claimId, fence, at = new Date(), leaseMs = 30_000 } = {}) {
		if (!id || !mongoose.isValidObjectId(id) || !claimId) return null;
		const renewed = await IngestionIssue.findOneAndUpdate(
			{
				_id: id,
				"reviewClaim.claimId": claimId,
				...(fence !== undefined ? { reviewFence: fence } : {}),
			},
			{ $set: { "reviewClaim.expiresAt": new Date(at.getTime() + leaseMs) } },
			{ returnDocument: "after", lean: true },
		);
		return plain(renewed);
	}
	async releaseIssueReviewClaim(id, claimId) {
		if (!id || !mongoose.isValidObjectId(id) || !claimId) return;
		await IngestionIssue.updateOne({ _id: id, "reviewClaim.claimId": claimId }, { $set: { reviewClaim: null } });
	}
	async updateIssueReview(id, { filter = {}, set = {}, pushAudit = null } = {}) {
		if (!id || !mongoose.isValidObjectId(id)) return null;
		const updated = await IngestionIssue.findOneAndUpdate(
			{ _id: id, ...filter },
			{
				$set: set,
				...(pushAudit ? { $push: { auditTrail: pushAudit } } : {}),
			},
			{ returnDocument: "after", lean: true },
		);
		return plain(updated);
	}

	async saveRun(run) {
		const { errors, ...rest } = run;
		await CrawlRun.updateOne({ runId: run.runId }, { $set: { ...rest, failures: errors } }, { upsert: true });
	}
	async getRunById(runId) {
		return plain(await CrawlRun.findOne({ runId }).lean());
	}
	async listRuns(sourceId, limit = 20) {
		const filter = sourceId ? { sourceId } : {};
		return (await CrawlRun.find(filter).sort({ startedAt: -1 }).limit(limit).lean()).map(plain);
	}
}
