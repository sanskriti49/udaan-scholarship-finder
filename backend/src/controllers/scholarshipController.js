import crypto from "crypto";
import { stateSpellings } from "../engine/eligibilityLexicon.js";
import mongoose from "mongoose";
import Scholarship from "../models/Scholarship.js";
import ScholarshipVersion from "../models/ScholarshipVersion.js";
import UserProfile from "../models/UserProfile.js";
import { evaluateEligibility, normalizeProfile } from "../engine/ruleEvaluator.js";
import ScholarshipCycle from "../models/ScholarshipCycle.js";
import SourceSnapshot from "../models/SourceSnapshot.js";
import IngestionIssue from "../models/IngestionIssue.js";
import SourceState from "../models/SourceState.js";
import CrawlRun from "../models/CrawlRun.js";
import EligibilityRuleVersion from "../models/EligibilityRuleVersion.js";
import { explainEligibilityImpact } from "../engine/eligibilityImpact.js";
import { crawlerScheduler } from "../pipeline/scheduler.js";
import { SOURCE_REGISTRY } from "../pipeline/sources.js";
import { computeStatus } from "../pipeline/core/status.js";
import { verifyEvidence } from "../pipeline/core/evidence.js";
import { evaluationCacheKey } from "../pipeline/lock.js";
import { canonicalizeCatalogueQuery } from "../engine/catalogueQuery.js";
import { rankDiscovery } from "../engine/discoveryRanking.js";
import { evaluationProfileSchema, treeEvaluationSchema, validationIssues } from "../engine/ruleSchema.js";
import { publicPolicyVersion } from "../pipeline/core/changes.js";
import { getPublicUpdateIndex, withPublicUpdateState } from "../services/policyUpdates.js";
import { createReviewService, ReviewError } from "../pipeline/reviewService.js";
import { notifyDataChange } from "../pipeline/service.js";
import { getCatalogue } from "../catalogue/index.js";

const PUBLIC_FILTER = { "publication.state": "published" };
const HIDDEN_FIELDS = { legacySnapshot: 0, fieldEvidence: 0, dataHash: 0 };

function withLiveStatus(doc, now = new Date()) {
	if (!doc || doc.legacy) return doc;
	const s = computeStatus(doc, now);
	return { ...doc, status: s.status, statusReason: s.reason, stale: s.stale };
}

import { clearScholarshipCache } from "../middlewares/cacheMiddleware.js";
import { getRedisClient, isRedisAvailable } from "../config/redis.js";

/** Adds what the official text settles to a stored filter: include what it confirms, leave out what it rules out. */
function withOfficialText(condition, yes, no = []) {
	const ids = list => list.map(id => new mongoose.Types.ObjectId(id));
	const widened = yes.length ? { $or: [condition, { _id: { $in: ids(yes) } }] } : condition;
	return no.length ? { $and: [widened, { _id: { $nin: ids(no) } }] } : widened;
}

/** Replaces an entry that only repeats another website's listing with the listing it repeats. */
function resolveRepeats(items, catalogue) {
	const byId = new Map(items.map(item => [String(item._id), item]));
	for (const item of items) {
		const id = String(item._id), stands = catalogue.represents(id);
		if (stands.length === 1 && stands[0] === id) continue;
		byId.delete(id);
		for (const other of stands) {
			const found = byId.get(other), document = found ?? publicFields(catalogue.document(other));
			if (document) byId.set(other, { ...document, ...(Number.isFinite(item.score) ? { score: Math.max(item.score, found?.score ?? 0) } : {}) });
		}
	}
	return [...byId.values()];
}
const publicFields = document => document && Object.fromEntries(Object.entries(document).filter(([key]) => !Object.hasOwn(HIDDEN_FIELDS, key)));

function escapeRegex(text) {
	return String(text).replace(/[-[\]{}()*+?.,\\^$|#\s]/g, "\\$&");
}

function buildSearchRegex(token) {
	const escaped = escapeRegex(token);
	const flexible = escaped.replace(/\\-/g, "[- ]?");
	return new RegExp(flexible, "i");
}

function parseMultiParam(param) {
	if (!param) return [];
	if (Array.isArray(param)) {
		return param.flatMap((p) => String(p).split(",")).map((s) => s.trim()).filter(Boolean);
	}
	return String(param).split(",").map((s) => s.trim()).filter(Boolean);
}

function getCategoryCondition(cat) {
	if (cat === "Government") {
		return { $or: [{ category: "Government" }, { sourceType: "Government" }] };
	} else if (cat === "STEM") {
		return {
			$or: [
				{ category: "STEM" },
				{ tags: { $in: ["STEM", "Engineering", "Technical"] } },
				{ title: /aicte|technical|energy|statistical|science/i },
			],
		};
	} else if (cat === "Women") {
		return {
			$or: [
				{ category: "Women" },
				{ tags: "Women" },
				{ "eligibility.gender": "Female" },
				{ title: /\b(girl|girls|women|female)\b/i },
			],
		};
	} else if (cat === "SC / ST / OBC") {
		return {
			$or: [
				{ category: "SC / ST / OBC" },
				{ tags: { $in: ["SC/ST/OBC", "SC / ST / OBC"] } },
				{ "eligibility.casteCategories": { $in: ["SC", "ST", "OBC"] } },
				{ title: /\b(sc|st|obc|ebc|dnt|schedule\s+tribe)\b/i },
			],
		};
	} else if (cat === "Need based") {
		return {
			$or: [
				{ category: "Need based" },
				{ category: "Welfare based" },
				{ tags: "Need based" },
				{ "eligibility.familyIncome": { $ne: null } },
				{ title: /means|welfare|pre[\s-]matric|post[\s-]matric/i },
			],
		};
	} else if (cat === "Minority") {
		return {
			$or: [
				{ category: "Minority" },
				{ tags: "Minority" },
				{ title: /minority/i },
			],
		};
	} else if (cat === "Merit based") {
		return {
			$or: [{ category: "Merit based" }, { title: /merit/i }],
		};
	}
	return { category: cat };
}

function getLevelCondition(level) {
	if (level === "Class 10") {
		return { $or: [{ level: "Class 10" }, { tags: "Class 10" }, { title: /pre[\s-]matric|school/i }] };
	} else if (level === "Class 12") {
		return { $or: [{ level: "Class 12" }, { tags: "Class 12" }, { title: /post[\s-]matric/i }] };
	} else if (level === "UG") {
		return { $or: [{ level: "UG" }, { tags: "UG" }, { title: /degree|college|university|nts-ug|under\s*graduate/i }] };
	} else if (level === "PG") {
		return { $or: [{ level: "PG" }, { tags: "PG" }, { title: /post\s*graduate|nts-pg|pgs/i }] };
	} else if (level === "PhD") {
		return { $or: [{ level: "PhD" }, { tags: "PhD" }, { title: /fellowship|jrf|srf/i }] };
	}
	return { $or: [{ level }, { tags: level }] };
}

export const getScholarships = async (req, res) => {
	try {
		const {
			search,
			category,
			level,
			state,
			sourceType,
			minAmount,
			maxAmount,
			hasChanges,
			status,
			sort = "relevance",
			page = 1,
			limit = 12,
		} = canonicalizeCatalogueQuery(req.query);

		const conditions = [PUBLIC_FILTER];
		const [updateIndex, catalogue] = await Promise.all([getPublicUpdateIndex(), getCatalogue()]);

		let isTextSearch = false;
		const found = catalogue && typeof search === "string" && search.trim() ? catalogue.search(search) : null;
		if (found) {
			conditions.push({ _id: { $in: [...found.scores.keys()].map(id => new mongoose.Types.ObjectId(id)) } });
		} else if (search && search.trim()) {
			conditions.push({ $text: { $search: search.trim() } });
			isTextSearch = true;
		}

		const categories = parseMultiParam(category).filter((c) => c !== "All");
		if (categories.length > 0) {
			const catConditions = categories.map(cat => catalogue ? withOfficialText(getCategoryCondition(cat), catalogue.categoryMatches(cat)) : getCategoryCondition(cat));
			if (catConditions.length === 1) {
				conditions.push(catConditions[0]);
			} else {
				conditions.push({ $or: catConditions });
			}
		}

		const levels = parseMultiParam(level).filter((l) => l !== "All");
		if (levels.length > 0) {
			const lvlConditions = levels.map(lvl => { const read = catalogue?.levelMatches(lvl); return read ? withOfficialText(getLevelCondition(lvl), read.yes, read.no) : getLevelCondition(lvl); });
			if (lvlConditions.length === 1) {
				conditions.push(lvlConditions[0]);
			} else {
				conditions.push({ $or: lvlConditions });
			}
		}

		const rawStates = parseMultiParam(state).filter((s) => s !== "All" && s !== "All India");
		if (rawStates.length > 0) {
			const allVariants = new Set(["All India", ...rawStates.flatMap(stateSpellings)]);
			conditions.push({ state: { $in: Array.from(allVariants) } });
		}

		const rawSources = parseMultiParam(sourceType).filter((s) => s !== "All");
		if (rawSources.length > 0) {
			const resolvedSources = new Set();
			for (const src of rawSources) {
				if (src === "Corporate") {
					resolvedSources.add("Corporate");
					resolvedSources.add("Corporate CSR");
				} else {
					resolvedSources.add(src);
				}
			}
			conditions.push({ sourceType: { $in: Array.from(resolvedSources) } });
		}

		if (hasChanges === "true" || hasChanges === true) conditions.push({ hasChanges: true, _id: { $in: updateIndex.ids } });
		
		const now = new Date();

		if (minAmount || maxAmount) {
			const amountCond = {};
			if (minAmount) amountCond.$gte = Number(minAmount);
			if (maxAmount) amountCond.$lte = Number(maxAmount);
			conditions.push({ "amount.value": amountCond });
		}

		const pageNum = Math.max(1, parseInt(page, 10) || 1);
		const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 12));
		const configuredMax = Number(process.env.DISCOVERY_MAX_CANDIDATES);
		const maxCandidates = Number.isInteger(configuredMax) && configuredMax >= 1 && configuredMax <= 50000 ? configuredMax : 5000;
		const runQuery = async (conds) => Scholarship.aggregate([
			{ $match: { $and: conds } },
			...(isTextSearch ? [{ $addFields: { score: { $meta: "textScore" } } }] : []),
			{ $limit: maxCandidates + 1 },
			// Records already held in memory only need their ids from the database.
			{ $project: catalogue ? { _id: 1, updatedAt: 1, ...(isTextSearch ? { score: 1 } : {}) } : HIDDEN_FIELDS },
		]);

		let scholarships;
		try {
			scholarships = await runQuery(conditions);
		} catch (mongoErr) {
			if (!isTextSearch) throw mongoErr;
			const fallbackConditions = conditions.filter((c) => !c.$text);
			const cleanedSearch = search.trim().replace(/\s*-\s*/g, "-");
			const rawTokens = cleanedSearch.split(/\s+/).filter((t) => t.length > 0 && t !== "-");
			for (const token of rawTokens) {
				const tokenRegex = buildSearchRegex(token);
				fallbackConditions.push({
					$or: [
						{ title: tokenRegex },
						{ organization: tokenRegex },
						{ tags: tokenRegex },
						{ category: tokenRegex },
						{ state: tokenRegex },
						{ description: tokenRegex },
					],
				});
			}
			isTextSearch = false;
			scholarships = await runQuery(fallbackConditions);
		}
		if (scholarships.length > maxCandidates) {
			return res.status(503).json({ success: false, message: "Too many matching scholarships to rank safely. Please narrow your search or filters.", code: "DISCOVERY_CANDIDATE_LIMIT" });
		}
		if (catalogue) {
			const current = item => catalogue.document(item._id)?.updatedAt?.getTime?.() === item.updatedAt?.getTime?.();
			const changed = scholarships.filter(item => !current(item));
			const fresh = new Map(changed.length ? (await Scholarship.find({ _id: { $in: changed.map(item => item._id) } }).select(HIDDEN_FIELDS).lean()).map(item => [String(item._id), item]) : []);
			scholarships = scholarships.map(item => fresh.get(String(item._id)) ?? publicFields(catalogue.document(item._id))).filter(Boolean);
		}
		if (found) scholarships = scholarships.map(item => ({ ...item, score: found.scores.get(String(item._id)) }));
		if (catalogue) scholarships = resolveRepeats(scholarships, catalogue);
		const ranked = rankDiscovery(scholarships.map(d => withPublicUpdateState(d, updateIndex)), {
			profile: req.discoveryProfile || {}, search, sort, status,
			page: pageNum, limit: limitNum, now, catalogue,
		});

		const recentUpdatesCount = updateIndex.count;

		return res.status(200).json({
			success: true,
			...ranked,
			...(found ? { searchReading: { understood: found.understood, closest: found.closest, corrected: found.corrected } } : {}),
			count: ranked.data.length,
			recentUpdatesCount,
		});
	} catch (error) {
		console.error("Error fetching scholarships:", error);
		return res.status(500).json({
			success: false,
			message: "Server error fetching scholarships",
			error: error.message,
		});
	}
};

export const discoverScholarships = async (req, res) => {
	res.setHeader("Cache-Control", "private, no-store");
	res.setHeader("X-Cache", "BYPASS");
	const body = req.body ?? {};
	if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => key !== "profile")) {
		return res.status(400).json({ success: false, message: "Expected an optional profile object" });
	}
	const parsed = evaluationProfileSchema.safeParse(Object.hasOwn(body, "profile") ? body.profile : {});
	if (!parsed.success) return res.status(400).json({ success: false, message: "Invalid discovery profile", errors: validationIssues(parsed.error) });
	try {
		req.discoveryProfile = Object.hasOwn(body, "profile") ? parsed.data : req.user
			? await UserProfile.findOne({ user: req.user._id }).lean() || {} : {};
		return getScholarships(req, res);
	} catch (error) {
		return res.status(500).json({ success: false, message: "Could not load the discovery profile" });
	}
};

export const getFeaturedScholarships = async (req, res) => {
	try {
		const [updateIndex, catalogue] = await Promise.all([getPublicUpdateIndex(), getCatalogue()]);
		// Several entries can describe one scheme, so read a few more than are shown.
		const wanted = 6, limit = catalogue ? wanted * 4 : wanted;
		const oneEach = items => catalogue ? items.filter((item, at) => items.findIndex(other => catalogue.familyKey(other._id) === catalogue.familyKey(item._id)) === at).slice(0, wanted) : items;
		let featured = await Scholarship.find({
			...PUBLIC_FILTER,
			verified: true,
			status: { $in: ["open", "closing_soon"] },
		})
			.select(HIDDEN_FIELDS)
			.sort({ sortDeadline: 1 })
			.limit(limit)
			.lean();

		if (featured.length === 0) {
			featured = await Scholarship.find(PUBLIC_FILTER)
				.select(HIDDEN_FIELDS)
				.sort({ sortDeadline: 1 })
				.limit(limit)
				.lean();
		}

		return res.status(200).json({ success: true, data: oneEach(featured).map((d) => { const item = withLiveStatus(withPublicUpdateState(d, updateIndex)); return catalogue ? catalogue.present(item) : item; }) });
	} catch (error) {
		return res
			.status(500)
			.json({ success: false, message: "Error fetching featured items" });
	}
};

export const getScholarshipById = async (req, res) => {
	try {
		const { id } = req.params;
		let query;

		if (mongoose.Types.ObjectId.isValid(id)) {
			query = { _id: id };
		} else {
			query = { slug: id };
		}

		const scholarship = await Scholarship.findOne(query).select({ legacySnapshot: 0 }).lean();
		if (!scholarship || !["published", "retired"].includes(scholarship.publication?.state)) {
			return res
				.status(404)
				.json({ success: false, message: "Scholarship opportunity not found" });
		}
		if (scholarship.publication?.state === "retired") {
			return res.status(410).json({
				success: false,
				message: "This listing could not be verified against an official source and has been withdrawn.",
				data: { _id: scholarship._id, title: scholarship.title, publication: scholarship.publication },
			});
		}

		const [history, cycles] = await Promise.all([
			ScholarshipVersion.find({ scholarship: scholarship._id, legacyUnverified: { $ne: true }, publicationState: { $ne: "staged" } })
				.sort({ observedAt: -1 })
				.lean(),
			scholarship.schemeKey
				? ScholarshipCycle.find({ schemeKey: scholarship.schemeKey, legacyUnverified: { $ne: true } }).sort({ academicYear: -1 }).lean()
				: [],
		]);
		const [updateIndex, catalogue] = await Promise.all([getPublicUpdateIndex(), getCatalogue()]);
		const item = withLiveStatus(withPublicUpdateState(scholarship, updateIndex));

		return res.status(200).json({
			success: true,
			data: {
				...(catalogue ? catalogue.present(item) : item),
				cycles: cycles.map(({ evidence, ...c }) => c),
				history: history.map(publicPolicyVersion),
			},
		});
	} catch (error) {
		console.error("Error retrieving scholarship details:", error);
		return res
			.status(500)
			.json({ success: false, message: "Error retrieving scholarship details" });
	}
};

export const getScholarshipHistory = async (req, res) => {
	try {
		const { id } = req.params;
		const query = mongoose.Types.ObjectId.isValid(id) ? { _id: id } : { slug: id };
		const s = await Scholarship.findOne({ ...query, ...PUBLIC_FILTER }).select("_id").lean();
		if (!s) {
			return res
				.status(404)
				.json({ success: false, message: "Scholarship not found" });
		}
		const scholarshipId = s._id;

		const history = await ScholarshipVersion.find({ scholarship: scholarshipId, legacyUnverified: { $ne: true }, publicationState: { $ne: "staged" } })
			.sort({ observedAt: -1 })
			.lean();

		return res.status(200).json({
			success: true,
			count: history.length,
			data: history.map(publicPolicyVersion),
		});
	} catch (error) {
		return res
			.status(500)
			.json({ success: false, message: "Error fetching scholarship history" });
	}
};

export const evaluateScholarships = async (req, res) => {
	try {
		const request = evaluationProfileSchema.safeParse(req.body === undefined ? {} : req.body);
		if (!request.success) return res.status(400).json({ success: false, message: "Invalid eligibility profile", errors: validationIssues(request.error) });
		let profile = request.data;

		if (!profile || Object.keys(profile).length === 0) {
			if (req.user) {
				const saved = await UserProfile.findOne({ user: req.user._id }).lean();
				if (saved) {
					const fields = Object.fromEntries(Object.keys(evaluationProfileSchema.shape).filter(key => saved[key] !== undefined).map(key => [key, saved[key]]));
					const parsed = evaluationProfileSchema.safeParse(fields);
					if (!parsed.success) return res.status(400).json({ success: false, message: "Please review your saved eligibility profile", errors: validationIssues(parsed.error) });
					profile = parsed.data;
				} else profile = null;
			}
		}

		if (!profile) {
			return res.status(400).json({
				success: false,
				message: "Please provide student profile details to evaluate eligibility.",
			});
		}

		if (req.user && Object.keys(request.data).length > 0) {
			const normalized = normalizeProfile(profile);
			const updates = { ...request.data };
			const supplied = (...fields) => fields.some(field => Object.hasOwn(request.data, field));
			if (supplied("educationLevel", "level")) updates.educationLevel = normalized.educationLevel;
			if (supplied("stream", "courseStream", "eligibleStreams")) Object.assign(updates, { stream: normalized.stream, courseStream: normalized.stream || null });
			if (supplied("familyIncome", "income")) Object.assign(updates, { familyIncome: normalized.familyIncome, income: normalized.familyIncome });
			if (supplied("casteCategory", "caste_category", "category")) Object.assign(updates, { casteCategory: normalized.casteCategory, caste_category: normalized.casteCategory });
			if (supplied("hasDisability", "disabilityRequired")) updates.hasDisability = normalized.hasDisability;
			for (const field of ["cgpa", "percentage", "gender"]) if (supplied(field)) updates[field] = normalized[field];
			UserProfile.findOneAndUpdate(
				{ user: req.user._id },
				{
					$set: {
						...updates,
						user: req.user._id,
					},
				},
				{ upsert: true, returnDocument: "after", runValidators: false },
			).catch((err) =>
				console.warn("[Evaluate] Non-fatal profile auto-save warning:", err.message),
			);
		}

		const normalizedProfile = normalizeProfile(profile);
		delete normalizedProfile.fullName;
		const profileFingerprint = {
			...normalizedProfile,
			documentsHeld: normalizedProfile.documentsHeld.slice().sort(),
			nationalOnly: profile.state === "All India",
			evaluatorVersion: 5,
		};
		const profileHash = crypto
			.createHash("sha256")
			.update(JSON.stringify(profileFingerprint))
			.digest("hex")
			.slice(0, 16);
		const cacheKey = evaluationCacheKey(profileHash);

		if (isRedisAvailable()) {
			try {
				const cached = await getRedisClient().get(cacheKey);
				if (cached) {
					res.setHeader("X-Cache", "HIT");
					return res.status(200).json(JSON.parse(cached));
				}
			} catch (_) {}
		}

		const now = new Date();
		const query = {
			...PUBLIC_FILTER,
			status: { $ne: "closed" },
		};

		if (profile.state === "All India") {
			query.state = "All India";
		}

		const catalogue = await getCatalogue();
		const candidateScholarships = (await Scholarship.find(query).select(HIDDEN_FIELDS).lean())
			.map((d) => withLiveStatus(d, now))
			.filter((d) => d.status !== "closed");

		const matched = [];
		const ineligible = [];
		const missingProfileData = [];

		for (const scholarship of candidateScholarships) {
			const evaluation = evaluateEligibility(profile, scholarship);

			const cardData = {
				...(catalogue ? catalogue.present(scholarship) : scholarship),
				evaluation: {
					isEligible: evaluation.isEligible,
					status: evaluation.status,
					evaluationTree: evaluation.evaluationTree,
					matchConfidence: evaluation.matchConfidence,
					documentReadiness: evaluation.documentReadiness,
					readinessScore: evaluation.readinessScore,
					passedRules: evaluation.passedRules,
					failedRules: evaluation.failedRules,
					unknownRules: evaluation.unknownRules,
					documentAudit: evaluation.documentAudit,
				},
			};

			if (evaluation.status === "failed") {
				ineligible.push(cardData);
			} else if (evaluation.status === "unknown") {
				missingProfileData.push(cardData);
			} else if (evaluation.isEligible) {
				matched.push(cardData);
			}
		}

		matched.sort(
			(a, b) => b.evaluation.readinessScore - a.evaluation.readinessScore,
		);

		ineligible.sort(
			(a, b) => b.evaluation.matchConfidence - a.evaluation.matchConfidence,
		);

		const responsePayload = {
			success: true,
			summary: {
				totalEvaluated: candidateScholarships.length,
				eligibleCount: matched.length,
				ineligibleCount: ineligible.length,
				missingInfoCount: missingProfileData.length,
			},
			data: {
				matched,
				ineligible,
				missingProfileData,
			},
		};

		if (isRedisAvailable()) {
			try {
				await getRedisClient().set(
					cacheKey,
					JSON.stringify(responsePayload),
					"EX",
					300,
				);
			} catch (_) {}
		}

		res.setHeader("X-Cache", "MISS");
		return res.status(200).json(responsePayload);
	} catch (error) {
		console.error("Evaluation error:", error);
		return res.status(500).json({
			success: false,
			message: "Error evaluating scholarship eligibility",
			error: error.message,
		});
	}
};

export const evaluateRuleTree = (req, res) => {
	const parsed = treeEvaluationSchema.safeParse(req.body);
	if (!parsed.success) return res.status(400).json({ success: false, message: "Invalid rule tree or profile", errors: validationIssues(parsed.error) });
	return res.status(200).json({ success: true, data: evaluateEligibility(parsed.data.profile, { ruleTree: parsed.data.ruleTree }) });
};

export const getCrawlerStatus = async (req, res) => {
	try {
		const [states, recentRuns, byStatus, byPublication, openIssues, staleCount] = await Promise.all([
			SourceState.find({}).lean(),
			CrawlRun.find({}).sort({ startedAt: -1 }).limit(10).select({ pages: 0 }).lean(),
			Scholarship.aggregate([{ $match: PUBLIC_FILTER }, { $group: { _id: "$status", count: { $sum: 1 } } }]),
			Scholarship.aggregate([{ $group: { _id: "$publication.state", count: { $sum: 1 } } }]),
			IngestionIssue.aggregate([{ $match: { status: "open" } }, { $group: { _id: "$severity", count: { $sum: 1 } } }]),
			Scholarship.countDocuments({ ...PUBLIC_FILTER, stale: true }),
		]);
		const stateById = new Map(states.map((s) => [s.sourceId, s]));
		const toMap = (rows) => Object.fromEntries(rows.map((r) => [r._id ?? "unset", r.count]));

		return res.status(200).json({
			success: true,
			sources: SOURCE_REGISTRY.map((src) => ({
				id: src.id,
				name: src.name,
				enabled: src.enabled,
				authorityTier: src.authorityTier,
				strategy: src.strategy,
				ingestionStatus: src.ingestionStatus || "ready",
				ingestionNote: src.ingestionNote || null,
				allowedDomains: src.allowedDomains,
				cadenceHours: src.cadenceHours,
				staleAfterHours: src.staleAfterHours,
				state: stateById.get(src.id) || null,
			})),
			catalog: {
				byStatus: toMap(byStatus),
				byPublication: toMap(byPublication),
				stalePublished: staleCount,
			},
			openIssues: toMap(openIssues),
			recentRuns,
			scheduler: crawlerScheduler.getStatus(),
		});
	} catch (error) {
		console.error("Error retrieving crawler status:", error);
		return res.status(500).json({ success: false, message: "Failed to retrieve crawler status", error: error.message });
	}
};

export const runCrawler = async (req, res) => {
	try {
		const { sourceId } = req.body || {};
		if (sourceId && !SOURCE_REGISTRY.some((s) => s.id === sourceId)) {
			return res.status(400).json({ success: false, message: `Unknown source '${sourceId}'` });
		}
		const outcome = await crawlerScheduler.triggerNow("admin", { sourceId });
		if (!outcome.executed) {
			return res.status(409).json({ success: false, message: "A crawl is already running on another instance." });
		}
		const reports = outcome.result.map(({ pages, ...r }) => r);
		return res.status(200).json({ success: true, reports });
	} catch (error) {
		console.error("Error running crawler:", error);
		return res.status(500).json({ success: false, message: "Crawler execution encountered an error", error: error.message });
	}
};

const defaultReviewService = createReviewService({ notifyDataChange });

export function createReviewHandlers(service = defaultReviewService) {
	const sendReviewError = (res, error, fallbackMessage) => {
		if (error instanceof ReviewError) {
			return res.status(error.status).json({
				success: false,
				code: error.code,
				message: error.message,
				...(error.details ? { details: error.details } : {}),
			});
		}
		return res.status(500).json({ success: false, message: fallbackMessage, error: error.message });
	};

	return {
		getIngestionIssues: async (req, res) => {
			try {
				const { counts, issues } = await service.listIssues(req.query || {});
				return res.status(200).json({ success: true, count: issues.length, counts, data: issues });
			} catch (error) {
				return sendReviewError(res, error, "Failed to load issues");
			}
		},
		getIngestionIssueDetail: async (req, res) => {
			try {
				const data = await service.getIssueDetail(req.params.id);
				return res.status(200).json({ success: true, data });
			} catch (error) {
				return sendReviewError(res, error, "Failed to load ingestion issue details");
			}
		},
		approveIngestionIssue: async (req, res) => {
			try {
				const data = await service.approveIssue({ issueId: req.params.id, actor: req.user, body: req.body || {} });
				return res.status(200).json({ success: true, data });
			} catch (error) {
				return sendReviewError(res, error, "Failed to approve ingestion issue");
			}
		},
		rejectIngestionIssue: async (req, res) => {
			try {
				const data = await service.rejectIssue({ issueId: req.params.id, actor: req.user, body: req.body || {} });
				return res.status(200).json({ success: true, data });
			} catch (error) {
				return sendReviewError(res, error, "Failed to reject ingestion issue");
			}
		},
		holdIngestionIssue: async (req, res) => {
			try {
				const data = await service.holdIssue({ issueId: req.params.id, actor: req.user, body: req.body || {} });
				return res.status(200).json({ success: true, data });
			} catch (error) {
				return sendReviewError(res, error, "Failed to update issue status");
			}
		},
		verifyIssueEvidence: async (req, res) => {
			try {
				if (req.user?.role !== "admin") throw new ReviewError(403, "FORBIDDEN", "Administrator privileges required.");
				const data = await service.verifyEvidenceQuote(req.body || {});
				return res.status(200).json({ success: true, data });
			} catch (error) {
				return sendReviewError(res, error, "Failed to verify snapshot evidence");
			}
		},
	};
}

export const {
	getIngestionIssues,
	getIngestionIssueDetail,
	approveIngestionIssue,
	rejectIngestionIssue,
	holdIngestionIssue,
	verifyIssueEvidence,
} = createReviewHandlers();

export const getScholarshipEvidence = async (req, res) => {
	try {
		const { id } = req.params;
		const query = mongoose.Types.ObjectId.isValid(id) ? { _id: id } : { slug: id };
		const scholarship = await Scholarship.findOne({ ...query, ...PUBLIC_FILTER })
			.select({
				title: 1,
				organization: 1,
				category: 1,
				sourceUrl: 1,
				officialLinks: 1,
				applicationLink: 1,
				amount: 1,
				fieldEvidence: 1,
				currentCycle: 1,
			})
			.lean();
		if (!scholarship) return res.status(404).json({ success: false, message: "Scholarship not found" });

		const evidence = [...(scholarship.fieldEvidence || []), ...(scholarship.currentCycle?.evidence || [])];
		const snapshotIds = [...new Set(evidence.map((e) => String(e.snapshotId)).filter(Boolean))];
		const snapshots = await SourceSnapshot.find({ _id: { $in: snapshotIds } })
			.select({ url: 1, text: 1, textHash: 1, fetchedAt: 1, lastSeenAt: 1 })
			.lean();
		const byId = new Map(snapshots.map((s) => [String(s._id), { ...s, id: String(s._id) }]));

		const seen = new Set();
		const data = [];
		for (const e of evidence) {
			const key = `${e.field}|${e.snapshotId}|${e.charStart}`;
			if (seen.has(key)) continue;
			seen.add(key);
			const check = verifyEvidence({ ...e, snapshotId: String(e.snapshotId) }, byId.get(String(e.snapshotId)));
			data.push({
				field: e.field,
				quote: e.quote,
				url: e.url,
				page: e.page ?? null,
				locator: e.locator,
				fetchedAt: e.fetchedAt,
				lastConfirmedAt: byId.get(String(e.snapshotId))?.lastSeenAt || null,
				documentDate: e.documentDate || null,
				verified: check.ok,
				verificationError: check.ok ? null : check.reason,
			});
		}
		return res.status(200).json({
			success: true,
			title: scholarship.title,
			organization: scholarship.organization,
			category: scholarship.category,
			sourceUrl: scholarship.sourceUrl,
			officialLinks: scholarship.officialLinks,
			applicationLink: scholarship.applicationLink,
			amount: scholarship.amount,
			count: data.length,
			data,
		});
	} catch (error) {
		return res.status(500).json({ success: false, message: "Failed to load evidence", error: error.message });
	}
};

export const flushScholarshipCache = async (req, res) => {
	try {
		const cleared = await clearScholarshipCache();
		return res.status(200).json({
			success: true,
			message: `Purged ${cleared} cached search keys from Redis`,
			cleared,
		});
	} catch (error) {
		return res.status(500).json({
			success: false,
			message: "Failed to flush scholarship cache",
			error: error.message,
		});
	}
};

export const getScholarshipSuggestions = async (req, res) => {
	try {
		const { q } = req.query;
		if (!q || !q.trim()) {
			return res.status(200).json({ success: true, count: 0, data: [] });
		}

		const catalogue = typeof q === "string" ? await getCatalogue() : null;
		if (catalogue) {
			const ranked = [...catalogue.search(q).scores].sort((a, b) => b[1] - a[1]), schemes = new Map();
			for (const [id] of ranked) if (!schemes.has(catalogue.familyKey(id))) schemes.set(catalogue.familyKey(id), catalogue.represents(id)[0]);
			const data = [...schemes.values()].slice(0, 6).map(id => {
				const { title, organization, slug, category, amount, deadline, status, tags, state, _id, listing } = catalogue.present(catalogue.document(id));
				return { _id, title: listing.family?.title ?? listing.title, organization: listing.provider, slug, category, amount, deadline, status, tags, state, officialTitle: title, officialOrganization: organization };
			});
			return res.status(200).json({ success: true, count: data.length, data });
		}

		const cleanedSearch = q.trim().replace(/\s*-\s*/g, "-");
		const rawTokens = cleanedSearch
			.split(/\s+/)
			.filter((t) => t.length > 0 && t !== "-");

		const tokenConditions = rawTokens.map((token) => {
			const tokenRegex = buildSearchRegex(token);
			return {
				$or: [
					{ title: tokenRegex },
					{ organization: tokenRegex },
					{ tags: tokenRegex },
					{ category: tokenRegex },
					{ state: tokenRegex },
				],
			};
		});

		const query = { $and: [PUBLIC_FILTER, ...tokenConditions] };

		const suggestions = await Scholarship.find(query)
			.select("title organization slug category amount deadline status tags state")
			.limit(6)
			.lean();

		return res.status(200).json({
			success: true,
			count: suggestions.length,
			data: suggestions,
		});
	} catch (error) {
		console.error("Error retrieving suggestions:", error);
		return res.status(500).json({
			success: false,
			message: "Failed to retrieve suggestions",
			error: error.message,
		});
	}
};



export const replayScholarshipEligibility = async (req, res) => {
	try {
		const { id } = req.params;
		const query = mongoose.Types.ObjectId.isValid(id) ? { _id: id } : { slug: id };
		const scholarship = await Scholarship.findOne({ ...query, ...PUBLIC_FILTER }).lean();
		if (!scholarship) {
			return res.status(404).json({ success: false, message: "Scholarship not found" });
		}

		const body = req.body || {};
		const rawProfile = body.profile;
		let profile = null;

		if (rawProfile && Object.keys(rawProfile).length > 0) {
			const parsed = evaluationProfileSchema.safeParse(rawProfile);
			if (!parsed.success) {
				return res.status(400).json({ success: false, message: "Invalid eligibility profile", errors: validationIssues(parsed.error) });
			}
			profile = parsed.data;
		} else if (req.user) {
			const saved = await UserProfile.findOne({ user: req.user._id }).lean();
			if (saved) {
				const fields = Object.fromEntries(
					Object.keys(evaluationProfileSchema.shape)
						.filter((key) => saved[key] !== undefined)
						.map((key) => [key, saved[key]])
				);
				const parsed = evaluationProfileSchema.safeParse(fields);
				if (parsed.success) profile = parsed.data;
			}
		}

		if (!profile) {
			return res.status(400).json({
				success: false,
				message: "Please provide student profile details to replay eligibility.",
			});
		}

		const { targetDate, versionKey } = body;
		if (!targetDate && !versionKey) {
			return res.status(400).json({
				success: false,
				message: "Provide either targetDate or versionKey for historical replay.",
			});
		}

		let historicalVersion = null;
		if (versionKey) {
			historicalVersion = await EligibilityRuleVersion.findOne({
				versionKey,
				scholarship: scholarship._id,
				publicationState: { $ne: "staged" },
			}).lean();
		} else if (targetDate) {
			const targetDateObj = new Date(targetDate);
			if (Number.isNaN(targetDateObj.getTime())) {
				return res.status(400).json({ success: false, message: "Invalid targetDate format" });
			}
			historicalVersion = await EligibilityRuleVersion.findOne({
				scholarship: scholarship._id,
				publicationState: { $ne: "staged" },
				observedAt: { $lte: targetDateObj },
			})
				.sort({ observedAt: -1 })
				.lean();

			if (!historicalVersion) {
				historicalVersion = await EligibilityRuleVersion.findOne({
					scholarship: scholarship._id,
					publicationState: { $ne: "staged" },
				})
					.sort({ observedAt: 1 })
					.lean();
			}
		}

		if (!historicalVersion) {
			return res.status(404).json({
				success: false,
				message: "No historical rule version found for the requested criteria.",
			});
		}

		let currentVersion = null;
		if (scholarship.eligibilityVersion) {
			currentVersion = await EligibilityRuleVersion.findOne({
				_id: scholarship.eligibilityVersion,
				publicationState: { $ne: "staged" },
			}).lean();
		}
		if (!currentVersion) {
			currentVersion = await EligibilityRuleVersion.findOne({
				scholarship: scholarship._id,
				publicationState: { $ne: "staged" },
			})
				.sort({ observedAt: -1 })
				.lean();
		}
		if (!currentVersion) {
			currentVersion = {
				_id: null,
				versionKey: "current_catalogue",
				snapshot: scholarship,
				evidence: scholarship.fieldEvidence || [],
				verified: Boolean(scholarship.verified),
				observedAt: scholarship.updatedAt || new Date(),
			};
		}

		const historicalEval = evaluateEligibility(profile, historicalVersion.snapshot || historicalVersion);
		const currentEval = evaluateEligibility(profile, currentVersion.snapshot || currentVersion);

		const impact = explainEligibilityImpact(profile, historicalVersion, currentVersion);
		const statusFlipped = historicalEval.status !== currentEval.status;

		return res.status(200).json({
			success: true,
			scholarship: {
				id: scholarship._id,
				slug: scholarship.slug,
				title: scholarship.title,
				schemeKey: scholarship.schemeKey,
			},
			historical: {
				versionKey: historicalVersion.versionKey || null,
				observedAt: historicalVersion.observedAt || null,
				verified: Boolean(historicalVersion.verified),
				status: historicalEval.status,
				isEligible: historicalEval.isEligible,
				matchConfidence: historicalEval.matchConfidence,
				passedRules: historicalEval.passedRules,
				failedRules: historicalEval.failedRules,
				unknownRules: historicalEval.unknownRules,
				documentReadiness: historicalEval.documentReadiness,
				evaluationTree: historicalEval.evaluationTree || null,
			},
			current: {
				versionKey: currentVersion.versionKey || null,
				observedAt: currentVersion.observedAt || null,
				verified: Boolean(currentVersion.verified),
				status: currentEval.status,
				isEligible: currentEval.isEligible,
				matchConfidence: currentEval.matchConfidence,
				passedRules: currentEval.passedRules,
				failedRules: currentEval.failedRules,
				unknownRules: currentEval.unknownRules,
				documentReadiness: currentEval.documentReadiness,
				evaluationTree: currentEval.evaluationTree || null,
			},
			statusFlipped,
			transition: {
				from: historicalEval.status,
				to: currentEval.status,
				summary: statusFlipped
					? `Your eligibility changed from ${historicalEval.status} to ${currentEval.status} between versions.`
					: `Your eligibility remained ${currentEval.status} across versions.`,
			},
			impact,
			changes: impact?.changes || [],
		});
	} catch (error) {
		console.error("Error running historical replay:", error);
		return res.status(500).json({
			success: false,
			message: "Failed to replay eligibility",
			error: error.message,
		});
	}
};
