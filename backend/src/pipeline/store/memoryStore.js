import crypto from "crypto";
import { ACTIONABLE_SEVERITIES, computeIssueNotificationFingerprint } from "../core/reviewNotifications.js";

/**
 * Store contract used by the pipeline (implemented by MemoryStore and MongoStore):
 *
 *   getSourceState(sourceId) / saveSourceState(state)
 *   getLatestSnapshot(url) / getSnapshot(id) / saveSnapshot(snapshot) / touchSnapshot(id, at)
 *   saveDocumentExtraction(artifact) / getLatestDocumentExtraction(url, canonicalTextHash)
 *   getScholarship(schemeKey) / findByLegacySlug(slug) / listScholarships({ primarySourceId })
 *   saveScholarship(record)
 *   getCycle(schemeKey, academicYear, applicationType) / listCycles(schemeKey) / saveCycle(cycle)
 *   addVersion(version) / listVersions(schemeKey)
 *   upsertIssue(issue) / resolveIssues({ sourceId, schemeKey, keepKeys }) / listIssues(filter)
 *   saveRun(run) / listRuns(sourceId)
 *
 * All methods return plain objects. Nothing in the contract deletes records.
 */
const clone = (v) => (v === undefined ? undefined : structuredClone(v));
const newId = () => crypto.randomBytes(12).toString("hex");

export function issueKey(issue) {
	return [issue.sourceId || "", issue.schemeKey || "", issue.code, issue.details?.label || ""].join("|");
}

export class MemoryStore {
	constructor() {
		this.sourceStates = new Map();
		this.snapshots = new Map();
		this.documentExtractions = new Map();
		this.scholarships = new Map();
		this.cycles = new Map();
		this.versions = [];
		this.eligibilityVersions = new Map();
		this.issues = new Map();
		this.runs = [];
	}

	async getSourceState(sourceId) {
		return clone(this.sourceStates.get(sourceId)) || null;
	}
	async saveSourceState(state) {
		this.sourceStates.set(state.sourceId, clone(state));
	}

	async getLatestSnapshot(url) {
		let latest = null;
		for (const s of this.snapshots.values()) {
			if (s.url === url && (!latest || s.lastSeenAt > latest.lastSeenAt)) latest = s;
		}
		return clone(latest);
	}
	async getSnapshot(id) {
		return clone(this.snapshots.get(String(id))) || null;
	}
	async saveSnapshot(snapshot) {
		const htmlHash = snapshot.html != null
			? crypto.createHash("sha256").update(snapshot.html).digest("hex")
			: "";
		for (const s of this.snapshots.values()) {
			const existingHtmlHash = s.htmlHash ?? (s.html != null ? crypto.createHash("sha256").update(s.html).digest("hex") : "");
			if (s.url === snapshot.url && s.textHash === snapshot.textHash && existingHtmlHash === htmlHash) {
				s.lastSeenAt = snapshot.fetchedAt;
				s.fetchMethod = snapshot.fetchMethod || "static";
				s.etag = snapshot.fetchMethod === "dynamic" ? null : snapshot.etag ?? s.etag;
				s.lastModified = snapshot.fetchMethod === "dynamic" ? null : snapshot.lastModified ?? s.lastModified;
				return { ...clone(s), reused: true };
			}
		}
		const saved = { ...clone(snapshot), htmlHash, id: newId(), firstSeenAt: snapshot.fetchedAt, lastSeenAt: snapshot.fetchedAt };
		this.snapshots.set(saved.id, saved);
		return { ...clone(saved), reused: false };
	}
	async touchSnapshot(id, at) {
		const s = this.snapshots.get(String(id));
		if (s) s.lastSeenAt = at;
	}
	async saveDocumentExtraction(artifact) {
		const existing = this.documentExtractions.get(artifact.key);
		if (existing) { existing.lastSeenAt = artifact.seenAt; return clone(existing); }
		const { seenAt, ...data } = artifact;
		const saved = { ...clone(data), id: newId(), firstSeenAt: seenAt, lastSeenAt: seenAt };
		this.documentExtractions.set(artifact.key, saved);
		return clone(saved);
	}
	async getLatestDocumentExtraction(url, canonicalTextHash) {
		return clone([...this.documentExtractions.values()].reverse().filter(a => a.url === url && a.canonicalTextHash === canonicalTextHash).sort((a, b) => b.lastSeenAt - a.lastSeenAt).at(0)) || null;
	}

	async getScholarship(schemeKey) {
		return clone(this.scholarships.get(schemeKey)) || null;
	}
	async findByLegacySlug(slug) {
		for (const s of this.scholarships.values()) if (s.slug === slug && s.legacy) return clone(s);
		return null;
	}
	async listScholarships({ primarySourceId } = {}) {
		return [...this.scholarships.values()]
			.filter((s) => !primarySourceId || s.primarySourceId === primarySourceId)
			.map(clone);
	}
	async saveScholarship(record, { at = new Date() } = {}) {
		const prev = this.scholarships.get(record.schemeKey);
		const lockExpiry = prev?.reviewLock?.expiresAt ? new Date(prev.reviewLock.expiresAt) : null;
		if (prev?.reviewLock && lockExpiry && lockExpiry > at) {
			const lockErr = new Error("Scholarship is currently locked by an active admin review.");
			lockErr.code = "REVIEW_LOCK_ACTIVE";
			lockErr.status = 409;
			throw lockErr;
		}
		const saved = {
			...clone(record),
			id: record.id || prev?.id || newId(),
			reviewVersion: (prev?.reviewVersion ?? 0) + 1,
		};
		if (record.legacySchemeKeyFrom) this.scholarships.delete(record.legacySchemeKeyFrom);
		delete saved.legacySchemeKeyFrom;
		this.scholarships.set(saved.schemeKey, saved);
		return clone(saved);
	}
	async claimScholarshipLock(schemeKey, { claimId, issueId = null, fence = 0, at = new Date(), leaseMs = 30_000 } = {}) {
		const s = this.scholarships.get(schemeKey);
		if (!s) return null;
		const exp = s.reviewLock?.expiresAt ? new Date(s.reviewLock.expiresAt) : null;
		if (s.reviewLock && exp && exp > at) return null;
		s.reviewLock = { claimId, issueId, fence, claimedAt: at, expiresAt: new Date(at.getTime() + leaseMs) };
		return clone(s);
	}
	async renewScholarshipLock(schemeKey, { claimId, fence, at = new Date(), leaseMs = 30_000 } = {}) {
		const s = this.scholarships.get(schemeKey);
		if (!s || s.reviewLock?.claimId !== claimId) return null;
		if (fence !== undefined && s.reviewLock.fence !== fence) return null;
		s.reviewLock.expiresAt = new Date(at.getTime() + leaseMs);
		return clone(s);
	}
	async releaseScholarshipLock(schemeKey, claimId) {
		const s = this.scholarships.get(schemeKey);
		if (s && s.reviewLock?.claimId === claimId) s.reviewLock = null;
	}
	async saveScholarshipWithCas(record, { expectedId = null, expectedReviewVersion = 0, expectedDataHash = undefined, expectedExists = true, lock = null } = {}) {
		const existing = this.scholarships.get(record.schemeKey);
		if (!expectedExists) {
			if (existing) return { ok: false, reason: "CAS_MISMATCH" };
			const created = { ...clone(record), id: record.id || newId(), reviewVersion: 1, reviewLock: null };
			this.scholarships.set(created.schemeKey, created);
			return { ok: true, doc: clone(created) };
		}
		if (!existing) return { ok: false, reason: "CAS_MISMATCH" };
		if (expectedId && String(existing.id) !== String(expectedId)) return { ok: false, reason: "CAS_MISMATCH" };
		if ((existing.reviewVersion ?? 0) !== expectedReviewVersion) return { ok: false, reason: "CAS_MISMATCH" };
		if (expectedDataHash !== undefined && (existing.dataHash ?? null) !== expectedDataHash) return { ok: false, reason: "CAS_MISMATCH" };
		if (lock) {
			if (existing.reviewLock?.claimId !== lock.claimId) return { ok: false, reason: "CAS_MISMATCH" };
			if (lock.fence !== undefined && existing.reviewLock.fence !== lock.fence) return { ok: false, reason: "CAS_MISMATCH" };
		}
		const saved = {
			...clone(record),
			id: existing.id,
			reviewVersion: (existing.reviewVersion ?? 0) + 1,
			reviewLock: null,
		};
		this.scholarships.set(saved.schemeKey, saved);
		return { ok: true, doc: clone(saved) };
	}

	cycleId(schemeKey, ay, type) {
		return `${schemeKey}|${ay}|${type}`;
	}
	async getCycle(schemeKey, academicYear, applicationType) {
		const cycle = this.cycles.get(this.cycleId(schemeKey, academicYear, applicationType));
		return cycle?.legacyUnverified ? null : clone(cycle) || null;
	}
	async listCycles(schemeKey) {
		return [...this.cycles.values()].filter((c) => c.schemeKey === schemeKey && !c.legacyUnverified).map(clone);
	}
	async saveCycle(cycle) {
		const id = this.cycleId(cycle.schemeKey, cycle.academicYear, cycle.applicationType);
		const saved = { ...clone(cycle), legacyUnverified: false, id };
		this.cycles.set(id, saved);
		return clone(saved);
	}

	async addVersion(version) {
		if (version.versionKey) {
			const existing = this.versions.find((v) => v.versionKey === version.versionKey);
			if (existing) return clone(existing);
		}
		const saved = { ...clone(version), id: newId() };
		this.versions.push(saved);
		return clone(saved);
	}
	async getEligibilityVersion(id) {
		return clone(this.eligibilityVersions.get(String(id))) || null;
	}
	async addEligibilityVersion(version) {
		const existing = [...this.eligibilityVersions.values()].find(v => v.versionKey === version.versionKey);
		if (existing) return clone(existing);
		const saved = { ...clone(version), id: newId() };
		this.eligibilityVersions.set(saved.id, saved);
		return clone(saved);
	}
	async listVersions(schemeKey) {
		return this.versions.filter((v) => v.schemeKey === schemeKey).map(clone);
	}
	async publishStagedRecords({ scholarshipVersionId = null, eligibilityVersionId = null } = {}) {
		if (scholarshipVersionId) {
			for (const v of this.versions) {
				if (String(v.id) === String(scholarshipVersionId) && v.publicationState === "staged") {
					v.publicationState = "published";
				}
			}
		}
		if (eligibilityVersionId) {
			const ev = this.eligibilityVersions.get(String(eligibilityVersionId));
			if (ev && ev.publicationState === "staged") {
				ev.publicationState = "published";
			}
		}
	}

	async upsertIssue(issue) {
		const key = issueKey(issue);
		const existing = this.issues.get(key);
		const incomingHash = issue.proposal?.proposalHash ?? null;
		const unchangedRejection = existing?.status === "rejected"
			&& existing.lastRejectedHash != null
			&& incomingHash != null
			&& existing.lastRejectedHash === incomingHash;
		const nextStatus = unchangedRejection ? "rejected" : "open";
		const reopened = Boolean(existing && ["resolved", "rejected", "approved"].includes(existing.status) && nextStatus === "open");
		const fingerprint = computeIssueNotificationFingerprint({ ...issue, key });
		const isActionable = ACTIONABLE_SEVERITIES.has(issue.severity) && !unchangedRejection;
		let eventType = null;
		if (isActionable) {
			if (!existing) eventType = "created";
			else if (reopened) eventType = "reopened";
			else if (existing.lastNotifiedFingerprint !== fingerprint) eventType = "proposal_changed";
		}
		const shouldNotify = Boolean(eventType);

		let id;
		if (existing) {
			const trail = [...(existing.auditTrail || [])];
			if (reopened) {
				trail.push({
					action: "reopened",
					reason: "Subsequent ingestion run detected issue again or extracted updated proposal data.",
					proposalHash: incomingHash,
					at: issue.seenAt,
				});
			}
			Object.assign(existing, clone(issue), {
				issueScope: issue.issueScope || (issue.schemeKey ? "scholarship" : "page"),
				status: nextStatus,
				lastSeenAt: issue.seenAt,
				...(reopened ? { resolvedAt: null } : {}),
				...(shouldNotify ? { lastNotifiedFingerprint: fingerprint } : {}),
				auditTrail: trail,
				occurrences: existing.occurrences + 1,
			});
			id = existing.id;
		} else {
			id = newId();
			this.issues.set(key, {
				id,
				...clone(issue),
				key,
				issueScope: issue.issueScope || (issue.schemeKey ? "scholarship" : "page"),
				status: "open",
				lastNotifiedFingerprint: shouldNotify ? fingerprint : null,
				auditTrail: [],
				firstSeenAt: issue.seenAt,
				lastSeenAt: issue.seenAt,
				occurrences: 1,
			});
		}
		return {
			id: String(id),
			key,
			sourceId: issue.sourceId || null,
			schemeKey: issue.schemeKey || null,
			code: issue.code,
			severity: issue.severity,
			message: issue.message || "",
			scholarshipTitle: issue.proposal?.proposed?.title || issue.details?.label || null,
			eventType,
			fingerprint,
			shouldNotify,
			seenAt: issue.seenAt,
		};
	}
	async resolveIssues({ sourceId, schemeKey, keepKeys, at }) {
		for (const issue of this.issues.values()) {
			if (issue.sourceId !== sourceId || !["open", "acknowledged"].includes(issue.status)) continue;
			if (schemeKey !== undefined && (issue.schemeKey || null) !== schemeKey) continue;
			if (!keepKeys.has(issue.key)) {
				issue.status = "resolved";
				issue.resolvedAt = at;
				issue.auditTrail = [...(issue.auditTrail || []), {
					action: "auto_resolved",
					reason: "Resolved automatically after a subsequent clean ingestion run.",
					at,
				}];
			}
		}
	}
	async getIssueById(id) {
		for (const issue of this.issues.values()) {
			if (String(issue.id) === String(id) || issue.key === id) return clone(issue);
		}
		return null;
	}
	async listIssues(filter = {}) {
		return [...this.issues.values()]
			.filter((i) => Object.entries(filter).every(([k, v]) => i[k] === v))
			.map(clone);
	}
	async claimIssueReview(id, { claimId, requestId = null, at = new Date(), leaseMs = 30_000 } = {}) {
		for (const issue of this.issues.values()) {
			if (String(issue.id) !== String(id)) continue;
			if (!["open", "acknowledged"].includes(issue.status)) return null;
			const activeExpiry = issue.reviewClaim?.expiresAt ? new Date(issue.reviewClaim.expiresAt) : null;
			if (issue.reviewClaim && activeExpiry && activeExpiry > at) return null;
			issue.reviewFence = (issue.reviewFence ?? 0) + 1;
			issue.reviewClaim = {
				claimId,
				requestId,
				claimedAt: at,
				expiresAt: new Date(at.getTime() + leaseMs),
			};
			return clone(issue);
		}
		return null;
	}
	async renewIssueReviewClaim(id, { claimId, fence, at = new Date(), leaseMs = 30_000 } = {}) {
		for (const issue of this.issues.values()) {
			if (String(issue.id) !== String(id)) continue;
			if (issue.reviewClaim?.claimId !== claimId) return null;
			if (fence !== undefined && (issue.reviewFence ?? 0) !== fence) return null;
			issue.reviewClaim.expiresAt = new Date(at.getTime() + leaseMs);
			return clone(issue);
		}
		return null;
	}
	async releaseIssueReviewClaim(id, claimId) {
		for (const issue of this.issues.values()) {
			if (String(issue.id) === String(id) && issue.reviewClaim?.claimId === claimId) {
				issue.reviewClaim = null;
			}
		}
	}
	async updateIssueReview(id, { filter = {}, set = {}, pushAudit = null } = {}) {
		const getPath = (obj, path) => path.split(".").reduce((acc, k) => (acc == null ? undefined : acc[k]), obj);
		const setPath = (obj, path, val) => {
			const parts = path.split(".");
			let cur = obj;
			for (const p of parts.slice(0, -1)) {
				if (cur[p] == null || typeof cur[p] !== "object") cur[p] = {};
				cur = cur[p];
			}
			cur[parts[parts.length - 1]] = val;
		};
		for (const issue of this.issues.values()) {
			if (String(issue.id) !== String(id)) continue;
			for (const [fk, fv] of Object.entries(filter)) {
				const actual = getPath(issue, fk);
				if (fv && typeof fv === "object" && !Array.isArray(fv) && "$in" in fv) {
					if (!fv.$in.includes(actual)) return null;
				} else if (actual !== fv) {
					return null;
				}
			}
			for (const [sk, sv] of Object.entries(set)) {
				setPath(issue, sk, clone(sv));
			}
			if (pushAudit) issue.auditTrail = [...(issue.auditTrail || []), clone(pushAudit)];
			return clone(issue);
		}
		return null;
	}

	async saveRun(run) {
		this.runs.push(clone(run));
	}
	async getRunById(runId) {
		return clone(this.runs.find((r) => r.runId === runId) || null);
	}
	async listRuns(sourceId) {
		return this.runs.filter((r) => !sourceId || r.sourceId === sourceId).map(clone);
	}
}
