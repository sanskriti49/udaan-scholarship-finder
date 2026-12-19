import mongoose from "mongoose";
import { z } from "zod";
import { conditionSchema, ruleTreeSchema } from "../engine/ruleSchema.js";
import { eligibilityRules } from "../engine/ruleEvaluator.js";
import { makeEvidence, verifyEvidence } from "./core/evidence.js";
import { computeStatus, sortDeadline } from "./core/status.js";
import { slugify } from "./core/dedupe.js";
import { validateRecord, selectCurrentCycle } from "./core/assemble.js";
import { classifyFieldDeltas, classifySemanticChange, cycleDataHash, diffCycle, recordDataHash, TRACKED_FIELDS } from "./core/changes.js";
import { checkedRuleEvidence, prepareEligibilityVersion } from "./core/eligibilityVersions.js";
import { samePolicyValue } from "./core/policyValues.js";
import { buildCycleDeltas, classifyIssueApproval, collectSnapshotIds, summarizeScholarshipState } from "./core/reviewProposals.js";
import { MongoStore } from "./store/mongoStore.js";
import { SOURCE_REGISTRY } from "./sources.js";
import { hostMatches } from "./core/urls.js";
import crypto from "crypto";

export class ReviewError extends Error {
	constructor(status, code, message, details = null) {
		super(message);
		this.status = status;
		this.code = code;
		this.details = details;
	}
}

const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const toDateOrNull = (v) => {
	if (v == null || v === "") return null;
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
	const parsed = new Date(v);
	return Number.isNaN(parsed.getTime()) ? null : parsed;
};
const hydrateEvidenceArray = (entries) => {
	if (!Array.isArray(entries)) return [];
	return entries.map((ev) => {
		if (!ev || typeof ev !== "object") return ev;
		const copy = { ...ev };
		if ("fetchedAt" in copy) copy.fetchedAt = toDateOrNull(copy.fetchedAt) ?? copy.fetchedAt;
		if ("verifiedAt" in copy) copy.verifiedAt = toDateOrNull(copy.verifiedAt) ?? copy.verifiedAt;
		return copy;
	});
};
const hydrateCycleDates = (cycle) => {
	if (!cycle || typeof cycle !== "object") return cycle;
	const copy = {
		...cycle,
		opensAt: toDateOrNull(cycle.opensAt),
		closesAt: toDateOrNull(cycle.closesAt),
		latestPossibleClosesAt: toDateOrNull(cycle.latestPossibleClosesAt),
		defectiveVerificationUntil: toDateOrNull(cycle.defectiveVerificationUntil),
		instituteVerificationUntil: toDateOrNull(cycle.instituteVerificationUntil),
		officerVerificationUntil: toDateOrNull(cycle.officerVerificationUntil),
		evidence: hydrateEvidenceArray(cycle.evidence),
	};
	if ("firstSeenAt" in copy) copy.firstSeenAt = toDateOrNull(copy.firstSeenAt) ?? copy.firstSeenAt;
	if ("lastSeenAt" in copy) copy.lastSeenAt = toDateOrNull(copy.lastSeenAt) ?? copy.lastSeenAt;
	return copy;
};
const hydrateRecordDates = (record) => {
	if (!record || typeof record !== "object") return record;
	const copy = {
		...record,
		fieldEvidence: hydrateEvidenceArray(record.fieldEvidence),
		provenanceQuotes: hydrateEvidenceArray(record.provenanceQuotes),
	};
	if ("deadline" in copy) copy.deadline = toDateOrNull(copy.deadline);
	if ("applicationOpenDate" in copy) copy.applicationOpenDate = toDateOrNull(copy.applicationOpenDate);
	if ("sortDeadline" in copy) copy.sortDeadline = toDateOrNull(copy.sortDeadline);
	if ("statusComputedAt" in copy) copy.statusComputedAt = toDateOrNull(copy.statusComputedAt) ?? copy.statusComputedAt;
	if (copy.currentCycle) copy.currentCycle = hydrateCycleDates(copy.currentCycle);
	if (Array.isArray(copy.cycles)) copy.cycles = copy.cycles.map(hydrateCycleDates);
	if (copy.freshness && typeof copy.freshness === "object") {
		const f = { ...copy.freshness };
		for (const k of ["firstSeenAt", "lastSeenAt", "lastChangedAt", "lastVerifiedAt", "lastSuccessfulCrawlAt", "missingSince"]) {
			if (k in f) f[k] = toDateOrNull(f[k]);
		}
		copy.freshness = f;
	}
	if (copy.publication && typeof copy.publication === "object" && "updatedAt" in copy.publication) {
		copy.publication = { ...copy.publication, updatedAt: toDateOrNull(copy.publication.updatedAt) };
	}
	return copy;
};
const plain = (doc) => {
	if (!doc) return null;
	const { _id, __v, ...rest } = doc;
	return { ...rest, id: String(_id || doc.id) };
};

const optionalNullableUrl = z.string().trim().max(2048).refine(
	(v) => {
		try {
			const u = new URL(v);
			return ["https:", "http:"].includes(u.protocol) && !u.username && !u.password;
		} catch {
			return false;
		}
	},
	"Expected a valid HTTP/HTTPS URL",
).nullable().optional();

const evidenceBindingSchema = z.strictObject({
	field: z.string().trim().min(1).max(80),
	ruleId: z.string().trim().min(1).max(160).optional(),
	snapshotId: z.string().trim().min(1).max(64),
	quote: z.string().trim().min(3).max(2000),
	locator: z.string().trim().max(300).optional(),
});

const correctionsSchema = z.strictObject({
	title: z.string().trim().min(5).max(300).optional(),
	officialTitle: z.string().trim().min(1).max(400).nullable().optional(),
	organization: z.string().trim().min(1).max(300).optional(),
	applicationLink: optionalNullableUrl,
	summary: z.string().trim().min(1).max(2000).optional(),
	description: z.string().trim().min(1).max(8000).optional(),
	category: z.enum(["Merit based", "Need based", "Welfare based", "Women", "SC / ST / OBC", "Minority", "Sports", "Disability", "Government"]).nullable().optional(),
	level: z.enum(["Class 10", "Class 12", "Diploma", "UG", "PG", "PhD"]).nullable().optional(),
	state: z.string().trim().min(1).max(120).optional(),
	officialLinks: z.strictObject({
		guidelinesUrl: optionalNullableUrl,
		detailUrl: optionalNullableUrl,
		faqUrl: optionalNullableUrl,
		applyUrl: optionalNullableUrl,
		listingUrl: optionalNullableUrl,
	}).optional(),
	amount: z.strictObject({
		value: z.number().nonnegative().nullable(),
		currency: z.string().trim().min(1).max(10).default("INR"),
		period: z.enum(["yearly", "monthly", "one-time", "total"]).nullable().optional(),
		months: z.number().int().positive().max(120).nullable().optional(),
		displayString: z.string().trim().max(300).optional(),
	}).nullable().optional(),
	eligibility: z.strictObject({
		gender: z.enum(["Any", "Male", "Female"]).nullable().optional(),
		disabilityRequired: z.boolean().optional(),
		minDisabilityPercent: z.number().min(0).max(100).nullable().optional(),
		casteCategories: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
		eligibleLevels: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
		eligibleStreams: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
		minCGPA: z.number().min(0).max(10).nullable().optional(),
		maxCGPA: z.number().min(0).max(10).nullable().optional(),
		familyIncome: z.strictObject({
			min: z.number().nonnegative().nullable().optional(),
			max: z.number().nonnegative().nullable().optional(),
			operator: z.enum(["LT", "LTE"]).nullable().optional(),
		}).nullable().optional(),
	}).optional(),
	rules: z.array(z.strictObject({
		id: z.string().trim().min(1).max(160),
		field: z.enum(["familyIncome", "cgpa", "percentage", "educationLevel", "stream", "gender", "casteCategory", "state", "hasDisability"]),
		operator: z.enum(["LT", "LTE", "GTE", "EQ", "IN", "BOOLEAN_MATCH"]),
		targetValue: z.union([z.string().trim().min(1).max(500), z.number().nonnegative(), z.boolean(), z.array(z.string().trim().min(1).max(500)).min(1).max(100)]),
		isMandatory: z.boolean().optional(),
		description: z.string().max(2000).optional(),
		failMessage: z.string().max(2000).optional(),
		evidenceSnapshotId: z.string().trim().max(64).optional(),
	})).max(60).optional(),
	ruleTree: z.unknown().nullable().optional(),
	currentCycle: z.strictObject({
		academicYear: z.string().trim().min(4).max(20),
		applicationType: z.enum(["general", "renewal", "fresh"]).default("general"),
		opensAt: z.union([z.string(), z.date()]).nullable().optional(),
		closesAt: z.union([z.string(), z.date()]).nullable().optional(),
		latestPossibleClosesAt: z.union([z.string(), z.date()]).nullable().optional(),
	}).optional(),
	evidenceBindings: z.array(evidenceBindingSchema).max(40).optional(),
});

const concurrencySchema = z.strictObject({
	expectedProposalHash: z.string().trim().min(1).max(128).nullable().optional(),
	expectedBaselineDataHash: z.string().trim().min(1).max(128).nullable().optional(),
	expectedScholarshipUpdatedAt: z.string().trim().max(64).nullable().optional(),
	issueOccurrences: z.number().int().nonnegative().optional(),
	issueLastSeenAt: z.string().trim().max(64).nullable().optional(),
});

export const approveBodySchema = z.strictObject({
	requestId: z.string().uuid().optional(),
	reason: z.string().trim().max(1000).optional(),
	concurrency: concurrencySchema.optional(),
	corrections: correctionsSchema.optional(),
});

export const rejectBodySchema = z.strictObject({
	requestId: z.string().uuid().optional(),
	reason: z.string().trim().min(5, "Provide a rejection reason (at least 5 characters).").max(1000),
	concurrency: concurrencySchema.optional(),
});

export const holdBodySchema = z.strictObject({
	requestId: z.string().uuid().optional(),
	reason: z.string().trim().min(5, "Provide a review note (at least 5 characters).").max(1000),
	concurrency: concurrencySchema.optional(),
});

export const listQuerySchema = z.strictObject({
	status: z.enum(["open", "acknowledged", "approved", "rejected", "resolved", "active", "all"]).default("open"),
	severity: z.enum(["blocking", "warning", "info"]).optional(),
	scope: z.enum(["page", "scholarship"]).optional(),
	sourceId: z.string().trim().max(100).optional(),
	schemeKey: z.string().trim().max(300).optional(),
	search: z.string().trim().max(200).optional(),
});

const getByPath = (obj, path) => path.split(".").reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
const setByPath = (obj, path, value) => {
	const parts = path.split(".");
	let cur = obj;
	for (const key of parts.slice(0, -1)) {
		if (cur[key] == null || typeof cur[key] !== "object") cur[key] = {};
		cur = cur[key];
	}
	cur[parts[parts.length - 1]] = value;
};

function parseDateValue(value, label) {
	if (value == null || value === "") return null;
	const parsed = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(parsed.getTime())) {
		throw new ReviewError(400, "INVALID_DATE", `Invalid date provided for ${label}.`);
	}
	return parsed;
}

function actorInfo(actor) {
	if (!actor || actor.role !== "admin") {
		throw new ReviewError(403, "FORBIDDEN", "Administrator privileges are required for ingestion review actions.");
	}
	return {
		actorId: actor._id || actor.id || null,
		actorName: actor.name || "Administrator",
		actorEmail: actor.email || null,
		actorRole: actor.role,
	};
}

function verifySnapshotDomain(url, source) {
	if (!url || typeof url !== "string") return false;
	try {
		const parsed = new URL(url);
		if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) return false;
		if (!source?.allowedDomains?.length) return true;
		return hostMatches(parsed.hostname, source.allowedDomains);
	} catch {
		return false;
	}
}

function canonicalRequestValue(v) {
	if (v instanceof Date) return v.toISOString();
	if (Array.isArray(v)) return v.map(canonicalRequestValue);
	if (v && typeof v === "object") {
		return Object.fromEntries(
			Object.keys(v)
				.filter((k) => v[k] !== undefined)
				.sort()
				.map((k) => [k, canonicalRequestValue(v[k])]),
		);
	}
	return v ?? null;
}

function computeRequestDigest(action, payload = {}) {
	return crypto
		.createHash("sha256")
		.update(JSON.stringify(canonicalRequestValue({ action, reason: payload.reason ?? null, corrections: payload.corrections ?? null })))
		.digest("hex");
}

function extractContextualNumbers(field, text = "") {
	const str = String(text || "")
		.replace(/\b\d{1,2}[-/]\d{1,2}[-/]\d{2,4}\b/g, " ")
		.replace(/\b20\d{2}-\d{2}\b/g, " ")
		.replace(/\b(Rs|INR|No|Dr|Mr|Mrs|Ms|Govt|Dept|Approx|Max|Min)\./gi, "$1");
	const clauses = str.split(/[;\n]+|(?<!\d)\.(?!\d)/).map((s) => s.trim()).filter(Boolean);
	const matchesContext = (clause) => {
		if (field === "familyIncome") return /income|earning|parent|guardian|family|annual|annum|means|ceiling|limit/i.test(clause);
		if (field === "cgpa") return /cgpa|gpa|grade\s*point/i.test(clause);
		if (field === "percentage") return /%|percent|percentage|marks|score|aggregate|division/i.test(clause);
		if (field === "amount") return /amount|award|grant|stipend|assistance|per\s*(?:year|annum|month)|fellowship|scholarship|rs\.?|₹|inr/i.test(clause) && !/\b(?:family|parent|guardian)\s+income\b/i.test(clause);
		return true;
	};
	const parseNumbersFromClause = (clause) => {
		const found = [];
		for (const m of clause.matchAll(/(?:(?:rs\.?|inr|₹)\s*)?(\d+(?:,\d+)*(?:\.\d+)?)\s*(?:-|\/-)?\s*(lakh|lakhs|lac|lacs|crore|crores)?(%?)/gi)) {
			if (field === "familyIncome" && m[3] === "%") continue;
			if (field === "amount" && m[3] === "%") continue;
			const num = Number(m[1].replace(/,/g, ""));
			if (!Number.isFinite(num)) continue;
			const unit = (m[2] || "").toLowerCase();
			if (unit.startsWith("lakh") || unit.startsWith("lac")) found.push(num * 100000);
			else if (unit.startsWith("crore")) found.push(num * 10000000);
			else found.push(num);
		}
		return found;
	};
	const relevantClauses = clauses.filter(matchesContext);
	if (!relevantClauses.length) return { values: [], relevantClauses };
	const values = new Set();
	for (const c of relevantClauses) {
		for (const n of parseNumbersFromClause(c)) values.add(n);
	}
	return { values: [...values], relevantClauses };
}

const LEVEL_QUOTE_PATTERNS = {
	"Class 10": /class\s*10|10th|matric|sslc|secondary/i,
	"Class 12": /class\s*12|12th|higher\s*secondary|senior\s*secondary|intermediate|\+2/i,
	Diploma: /diploma|polytechnic/i,
	UG: /undergraduate|\bug\b|bachelor|graduation|graduate|degree|b\.?\s?tech|b\.?\s?e\.?/i,
	PG: /post\s*-?\s*graduate|\bpg\b|master|m\.?\s?tech|m\.?\s?sc|m\.?\s?a\b/i,
	PhD: /ph\.?\s?d|doctoral|doctorate/i,
};

function hasConflictOrNegationForInclusion(quote) {
	return /\b(?:not\s+eligible|ineligible|exclud(?:e|ed|ing|es)|except|other\s+than|not\s+open\s+to|not\s+applicable\s+to|not\s+for|prohibited|bar(?:red)?)\b/i.test(quote);
}

function quoteSupportsFieldValue(field, targetValue, quote, operator = null) {
	if (!quote || typeof quote !== "string") return false;
	const q = quote.trim();
	if (!q) return false;
	if (field === "familyIncome" || field === "cgpa" || field === "percentage" || field === "amount") {
		const { values, relevantClauses } = extractContextualNumbers(field, q);
		const target = Number(targetValue);
		if (!Number.isFinite(target)) return true;
		const joined = relevantClauses.join(". ");
		if (!values.length) return false;
		// Conflicting limits in the same rule clause (e.g. "Rs 200000 ... Rs 300000") must be resolved explicitly.
		if (values.length > 1 && values.some((n) => Math.abs(n - target) > Math.max(0.01, target * 1e-6))) {
			return false;
		}
		if (!values.some((n) => Math.abs(n - target) <= Math.max(0.01, target * 1e-6))) return false;
		// Bound-direction & negative-clause checks for numeric limits.
		if (operator === "LT" || operator === "LTE") {
			const hasNegativeExclusion = /\b(?:not\s+eligible|ineligible|exclud(?:e|ed|ing|es)|disqualif(?:y|ied))\b/i.test(joined);
			const statesLowerBoundWords = /\b(?:minimum|at\s+least|not\s+less\s+than|greater\s+than|more\s+than|above|exceed(?:s|ing)?)\b/i.test(joined);
			if (statesLowerBoundWords && !hasNegativeExclusion && !/\b(?:not|no|never)\s+(?:more\s+than|exceed(?:ing)?|above)\b/i.test(joined)) {
				return false;
			}
			// "below/less than X are not eligible" actually describes a LOWER bound (>= X), never an upper bound!
			if (hasNegativeExclusion && /\b(?:below|less\s+than|under)\b/i.test(joined)) {
				return false;
			}
			if (operator === "LT") {
				const inclusiveWording = /\b(?:less\s+than\s+or\s+equal|up\s*to|upto|at\s+most|not\s+exceed(?:ing)?|max(?:imum)?\s*limit)\b/i.test(joined);
				const strictWording = /\b(?:strictly\s+below|below|less\s+than|under)\b/i.test(joined);
				if (inclusiveWording && !strictWording) return false;
			}
		} else if (operator === "GTE") {
			const statesUpperBoundOnly = /\b(?:maximum|at\s+most|not\s+exceed|below|less\s+than|up\s*to|upto)\b/i.test(joined)
				&& !/\b(?:at\s+least|minimum|not\s+less\s+than)\b/i.test(joined);
			if (statesUpperBoundOnly) return false;
		}
		return true;
	}
	if (field === "gender") {
		if (hasConflictOrNegationForInclusion(q)) return false;
		if (targetValue === "Female") return (/female|girl|woman|women|mahila|kanya|daughter|single\s+girl/i.test(q) && !/\bmale\s+only|boys\s+only\b/i.test(q));
		if (targetValue === "Male") return /\bmale\b|boy|\bmen\b/i.test(q) && !/\bgirls?\s+only|women\s+only|female\s+only\b/i.test(q);
		return true;
	}
	if (field === "hasDisability") {
		if (hasConflictOrNegationForInclusion(q)) return false;
		return targetValue === true ? /disab|divyang|pwd|handicap|impair|visual|orthop|hearing|locomotor|benchmark/i.test(q) : true;
	}
	if (field === "educationLevel") {
		if (hasConflictOrNegationForInclusion(q)) return false;
		const pat = LEVEL_QUOTE_PATTERNS[targetValue];
		if (pat) return pat.test(q);
		return q.toLowerCase().includes(String(targetValue).toLowerCase());
	}
	if (field === "state") {
		if (hasConflictOrNegationForInclusion(q)) return false;
		if (/^all\s*india$/i.test(String(targetValue))) return /all\s*india|india|national|domicile|resident/i.test(q);
		const words = String(targetValue).toLowerCase().split(/\s+/).filter((w) => w.length > 2);
		return words.length > 0 && words.every((w) => q.toLowerCase().includes(w));
	}
	if (field === "casteCategory" || field === "stream") {
		if (hasConflictOrNegationForInclusion(q)) return false;
		const vals = Array.isArray(targetValue) ? targetValue : [targetValue];
		return vals.some((v) => {
			const lower = String(v || "").toLowerCase();
			if (!lower) return false;
			if (q.toLowerCase().includes(lower)) return true;
			if (lower === "sc") return /scheduled\s*caste|\bsc\b/i.test(q);
			if (lower === "st") return /scheduled\s*tribe|\bst\b/i.test(q);
			if (lower === "obc") return /backward\s*class|\bobc\b/i.test(q);
			if (lower === "ews") return /economically\s*weaker|\bews\b/i.test(q);
			return false;
		});
	}
	return true;
}

function quoteSupportsCycle(cycle, quote) {
	if (!quote || typeof quote !== "string") return false;
	const q = quote.toLowerCase();
	if (cycle.academicYear && !q.includes(String(cycle.academicYear).toLowerCase())) {
		const yearParts = String(cycle.academicYear).split("-");
		if (!yearParts[0] || !q.includes(yearParts[0])) return false;
	}
	if (cycle.closesAt instanceof Date && !Number.isNaN(cycle.closesAt.getTime())) {
		const ist = new Date(cycle.closesAt.getTime() + 330 * 60 * 1000);
		const dd = String(ist.getUTCDate()).padStart(2, "0");
		const d = String(ist.getUTCDate());
		const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
		const yyyy = String(ist.getUTCFullYear());
		const utcDd = String(cycle.closesAt.getUTCDate()).padStart(2, "0");
		const utcD = String(cycle.closesAt.getUTCDate());
		const utcMm = String(cycle.closesAt.getUTCMonth() + 1).padStart(2, "0");
		const utcYyyy = String(cycle.closesAt.getUTCFullYear());
		const months = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
		const mon = months[ist.getUTCMonth()];
		const utcMon = months[cycle.closesAt.getUTCMonth()];
		const shortMon = mon.slice(0, 3);
		const utcShortMon = utcMon.slice(0, 3);
		const dateMatched = q.includes(`${dd}-${mm}-${yyyy}`)
			|| q.includes(`${dd}/${mm}/${yyyy}`)
			|| q.includes(`${yyyy}-${mm}-${dd}`)
			|| q.includes(`${utcDd}-${utcMm}-${utcYyyy}`)
			|| q.includes(`${utcDd}/${utcMm}/${utcYyyy}`)
			|| q.includes(`${utcYyyy}-${utcMm}-${utcDd}`)
			|| (q.includes(yyyy) && (q.includes(mon) || q.includes(shortMon)) && (q.includes(dd) || q.includes(d)))
			|| (q.includes(utcYyyy) && (q.includes(utcMon) || q.includes(utcShortMon)) && (q.includes(utcDd) || q.includes(utcD)));
		if (!dateMatched) return false;
	}
	return true;
}

function syncRulesFromEligibility({ record, schemeKey, corrections, boundEvidence }) {
	const hasRuleMutation = Boolean(corrections?.rules || corrections?.ruleTree !== undefined || corrections?.eligibility || corrections?.level !== undefined || corrections?.state !== undefined);
	if (!hasRuleMutation) return;

	if (record.ruleTree != null && corrections?.ruleTree === undefined && (corrections?.eligibility || corrections?.rules)) {
		throw new ReviewError(
			422,
			"RULE_TREE_CONFLICT",
			"This scholarship defines a structured policy ruleTree. Update ruleTree explicitly (or clear ruleTree to null to adopt flat rules) alongside verified evidence.",
		);
	}
	if (corrections?.ruleTree !== undefined) {
		if (corrections.ruleTree === null) {
			record.ruleTree = null;
		} else {
			const parsed = ruleTreeSchema.safeParse(corrections.ruleTree);
			if (!parsed.success) {
				throw new ReviewError(422, "INVALID_RULE_TREE", "Corrected ruleTree failed schema validation.", parsed.error.issues);
			}
			record.ruleTree = parsed.data;
		}
	}

	if (corrections?.rules) {
		for (const rawRule of corrections.rules) {
			const { evidenceSnapshotId: _ignoredSnapId, ...schemaRule } = rawRule;
			const parsed = conditionSchema.safeParse({ type: "CONDITION", ...schemaRule });
			if (!parsed.success) {
				throw new ReviewError(422, "INVALID_RULE_CRITERION", `Invalid rule "${rawRule.id}": target value or operator does not match field type.`, parsed.error.issues);
			}
		}
		record.rules = clone(corrections.rules).map((r) => ({ ...r, isMandatory: r.isMandatory ?? true }));
	} else if (record.ruleTree != null) {
		record.rules = eligibilityRules(record).map(({ type, ...rule }) => rule);
	} else if (corrections?.eligibility || corrections?.level !== undefined || corrections?.state !== undefined) {
		// Rebuild/update matching scalar rule entries cleanly so evaluator rules match scalar edits.
		const nextRules = (record.rules || []).filter((r) => {
			if (corrections.eligibility?.familyIncome !== undefined && r.field === "familyIncome") return false;
			if (corrections.eligibility?.gender !== undefined && r.field === "gender") return false;
			if (corrections.eligibility?.disabilityRequired !== undefined && r.field === "hasDisability") return false;
			if (corrections.eligibility?.casteCategories !== undefined && r.field === "casteCategory") return false;
			if (corrections.eligibility?.minCGPA !== undefined && r.field === "cgpa") return false;
			if (corrections.level !== undefined && r.field === "educationLevel") return false;
			if (corrections.state !== undefined && r.field === "state") return false;
			return true;
		});
		const evFor = (fields) => boundEvidence.find((e) => fields.includes(e.field)) || (record.fieldEvidence || []).find((e) => fields.includes(e.field));
		const pushDerived = (idSuffix, ruleObj, fields) => {
			const ev = evFor(fields);
			nextRules.push({
				id: `${schemeKey}#${idSuffix}`,
				...ruleObj,
				isMandatory: true,
				...(ev?.snapshotId ? { evidenceSnapshotId: ev.snapshotId } : {}),
			});
			if (ev) {
				record.provenanceQuotes = [
					...(record.provenanceQuotes || []).filter((q) => q.ruleId !== `${schemeKey}#${idSuffix}`),
					{
						ruleId: `${schemeKey}#${idSuffix}`,
						sourceUrl: ev.url,
						quote: ev.quote,
						clause: ev.locator,
						page: ev.page ?? null,
						snapshotId: ev.snapshotId,
						verifiedAt: ev.fetchedAt,
					},
				];
			}
		};
		if (corrections.eligibility?.familyIncome?.max != null) {
			const { max, operator = "LTE" } = corrections.eligibility.familyIncome;
			const inr = `₹${Number(max).toLocaleString("en-IN")}`;
			pushDerived("income", {
				field: "familyIncome",
				operator: operator === "LT" ? "LT" : "LTE",
				targetValue: max,
				description: operator === "LT" ? `Family income must be below ${inr} per year` : `Family income must not exceed ${inr} per year`,
			}, ["familyIncome", "eligibility.familyIncome"]);
		}
		if (corrections.eligibility?.gender && corrections.eligibility.gender !== "Any") {
			pushDerived("gender", { field: "gender", operator: "EQ", targetValue: corrections.eligibility.gender }, ["gender", "eligibility.gender"]);
		}
		if (corrections.eligibility?.disabilityRequired === true) {
			pushDerived("disability", { field: "hasDisability", operator: "BOOLEAN_MATCH", targetValue: true }, ["disabilityRequired", "minDisabilityPercent", "hasDisability"]);
		}
		if (corrections.eligibility?.minCGPA != null) {
			pushDerived("cgpa", { field: "cgpa", operator: "GTE", targetValue: corrections.eligibility.minCGPA }, ["minCGPA", "cgpa", "eligibility.minCGPA"]);
		}
		if (corrections.eligibility?.casteCategories?.length) {
			pushDerived("caste", { field: "casteCategory", operator: "IN", targetValue: corrections.eligibility.casteCategories }, ["casteGroups", "casteCategories", "casteCategory"]);
		}
		if (corrections.level) {
			pushDerived("level", { field: "educationLevel", operator: "EQ", targetValue: corrections.level }, ["level", "educationLevel"]);
		}
		if (corrections.state && corrections.state.toLowerCase() !== "all india") {
			pushDerived("state", { field: "state", operator: "EQ", targetValue: corrections.state }, ["state"]);
		}
		record.rules = nextRules;
	}

	// Ensure provenanceQuotes remain synced for any newly bound ruleId or policy_tree
	for (const ev of boundEvidence) {
		if (!ev._ruleId) continue;
		record.provenanceQuotes = [
			...(record.provenanceQuotes || []).filter((q) => q.ruleId !== ev._ruleId),
			{
				ruleId: ev._ruleId,
				sourceUrl: ev.url,
				quote: ev.quote,
				clause: ev.locator,
				page: ev.page ?? null,
				snapshotId: ev.snapshotId,
				verifiedAt: ev.fetchedAt,
			},
		];
	}
}

export function createReviewService({
	store = new MongoStore(),
	findCrawlRun = (runId) => (runId && typeof store.getRunById === "function" ? store.getRunById(runId) : null),
	listVersions = (schemeKey) => store.listVersions(schemeKey),
	getEligibilityVersion = (id) => store.getEligibilityVersion(id),
	clearCache = async () => {
		const { clearScholarshipCache } = await import("../middlewares/cacheMiddleware.js");
		await clearScholarshipCache();
	},
	notifyDataChange = null,
	sources = SOURCE_REGISTRY,
	now = () => new Date(),
	leaseMs = 30_000,
	renewIntervalMs = 10_000,
	testHooks = null,
} = {}) {
	const sourceMap = new Map(sources.map((s) => [s.id, s]));

	function validateServerStaleness({ issue, scholarship, concurrency }) {
		if (!scholarship || !issue?.proposal) return;
		const expectedRecordedHash = ["merge_conflict", "warning_applied", "warning_retained"].includes(issue.blockingPath)
			? (issue.proposal.mergedDataHash ?? issue.proposal.baseline?.dataHash ?? null)
			: (issue.proposal.baseline?.dataHash ?? null);
		if (
			expectedRecordedHash != null
			&& scholarship.dataHash != null
			&& scholarship.dataHash !== expectedRecordedHash
			&& concurrency?.expectedBaselineDataHash !== scholarship.dataHash
		) {
			throw new ReviewError(
				409,
				"STALE_PROPOSAL",
				"The stored scholarship record was modified after this issue was captured. Reload before submitting review actions.",
			);
		}
	}

	async function acquireFencedLocks({ issueId, schemeKey, requestId, at }) {
		const claimId = crypto.randomUUID();
		const claimed = await (store.claimIssueReview
			? store.claimIssueReview(issueId, { claimId, requestId, at, leaseMs })
			: Promise.resolve(null));
		if (!claimed) {
			throw new ReviewError(409, "ISSUE_ALREADY_DECIDED", "Another review action is already in progress or completed for this issue.");
		}
		const fence = claimed.reviewFence ?? 1;
		let hasSchemeLock = false;
		if (schemeKey && typeof store.claimScholarshipLock === "function") {
			const existingScheme = await store.getScholarship(schemeKey);
			if (existingScheme) {
				const lockAcquired = await store.claimScholarshipLock(schemeKey, { claimId, issueId, fence, at, leaseMs });
				if (!lockAcquired) {
					await store.releaseIssueReviewClaim?.(issueId, claimId).catch(() => {});
					throw new ReviewError(409, "CONCURRENT_SCHOLARSHIP_MODIFICATION", "Another review action is currently mutating this scholarship.");
				}
				hasSchemeLock = true;
			}
		}

		let fencedOut = false;
		let timer = null;
		const renewOnce = async () => {
			const tickAt = now();
			if (store.renewIssueReviewClaim) {
				const renewed = await store.renewIssueReviewClaim(issueId, { claimId, fence, at: tickAt, leaseMs });
				if (!renewed) { fencedOut = true; return false; }
			}
			if (hasSchemeLock && store.renewScholarshipLock) {
				const lockRenewed = await store.renewScholarshipLock(schemeKey, { claimId, fence, at: tickAt, leaseMs });
				if (!lockRenewed) { fencedOut = true; return false; }
			}
			return true;
		};
		if (renewIntervalMs > 0) {
			timer = setInterval(() => {
				renewOnce().catch(() => { fencedOut = true; });
			}, renewIntervalMs);
			timer.unref?.();
		}

		const assertActiveFence = async () => {
			if (fencedOut) {
				throw new ReviewError(409, "REVIEW_CLAIM_LOST", "Review lease expired or was reclaimed by another administrator.");
			}
			const latestIssue = await store.getIssueById(issueId);
			if (latestIssue?.reviewClaim?.claimId !== claimId || (latestIssue.reviewFence ?? 0) !== fence) {
				fencedOut = true;
				throw new ReviewError(409, "REVIEW_CLAIM_LOST", "Review lease expired or was superseded by a newer claim.");
			}
			if (hasSchemeLock) {
				const latestScheme = await store.getScholarship(schemeKey);
				if (latestScheme?.reviewLock?.claimId !== claimId || (latestScheme.reviewLock?.fence ?? 0) !== fence) {
					fencedOut = true;
					throw new ReviewError(409, "REVIEW_CLAIM_LOST", "Scholarship lock expired or was superseded by a newer worker.");
				}
			}
		};

		const stopHeartbeat = () => {
			if (timer) {
				clearInterval(timer);
				timer = null;
			}
		};

		const releaseAll = async () => {
			stopHeartbeat();
			if (hasSchemeLock && store.releaseScholarshipLock) {
				await store.releaseScholarshipLock(schemeKey, claimId).catch(() => {});
			}
			if (store.releaseIssueReviewClaim) {
				await store.releaseIssueReviewClaim(issueId, claimId).catch(() => {});
			}
		};

		const markSchemeLockHeld = async () => {
			if (!schemeKey || hasSchemeLock || typeof store.claimScholarshipLock !== "function") return;
			const lockAcquired = await store.claimScholarshipLock(schemeKey, { claimId, issueId, fence, at: now(), leaseMs });
			if (!lockAcquired) {
				throw new ReviewError(409, "CONCURRENT_SCHOLARSHIP_MODIFICATION", "Another review action locked this scholarship concurrently.");
			}
			hasSchemeLock = true;
		};

		return {
			claimed,
			claimId,
			fence,
			get hasSchemeLock() { return hasSchemeLock; },
			consumeSchemeLock() { hasSchemeLock = false; },
			renewOnce,
			assertActiveFence,
			stopHeartbeat,
			releaseAll,
			markSchemeLockHeld,
		};
	}

	async function commitStagedPublication(issue, { lock = null, at = now(), runBeforeClearHook = false } = {}) {
		const rev = issue?.review;
		if (!rev?.publicationPending || !rev?.stagedScholarshipPayload) return null;
		const payload = hydrateRecordDates(clone(rev.stagedScholarshipPayload));
		const expectedId = payload.id || rev.stagedScholarshipId || null;
		const expectedReviewVersion = rev.stagedExpectedReviewVersion ?? 0;
		const expectedDataHash = rev.stagedExpectedDataHash;

		let publishedDoc = null;
		const currentScheme = issue.schemeKey ? await store.getScholarship(issue.schemeKey) : null;
		if (
			currentScheme
			&& currentScheme.publication?.state === "published"
			&& currentScheme.dataHash === payload.dataHash
			&& String(currentScheme.eligibilityVersion || "") === String(payload.eligibilityVersion || "")
		) {
			// Crash occurred after Scholarship CAS succeeded but before clearing publicationPending.
			publishedDoc = currentScheme;
		} else if (typeof store.saveScholarshipWithCas === "function") {
			const casRes = await store.saveScholarshipWithCas(payload, {
				expectedId,
				expectedReviewVersion,
				expectedDataHash,
				expectedExists: true,
				lock,
			});
			if (!casRes.ok) {
				return { ok: false, reason: casRes.reason || "CAS_MISMATCH" };
			}
			publishedDoc = casRes.doc;
		} else {
			publishedDoc = await store.saveScholarship(payload);
		}

		if (runBeforeClearHook && testHooks?.afterStage3PublishedBeforeClear) {
			await testHooks.afterStage3PublishedBeforeClear({ issue, scholarship: publishedDoc });
		}

		for (const cycle of rev.stagedCycles || []) {
			await store.saveCycle(hydrateCycleDates(cycle));
		}
		if (typeof store.publishStagedRecords === "function") {
			await store.publishStagedRecords({
				scholarshipVersionId: rev.stagedScholarshipVersionId || rev.scholarshipVersionId || null,
				eligibilityVersionId: rev.stagedEligibilityVersionId || rev.eligibilityVersionId || null,
			});
		}

		await store.updateIssueReview(String(issue.id || issue._id), {
			filter: { status: "approved", "review.publicationPending": true },
			set: {
				reviewClaim: null,
				"review.publicationPending": false,
				"review.stagedScholarshipPayload": null,
				"review.stagedCycles": null,
				"review.reconciliationError": null,
				"review.publishedAt": at,
			},
		});
		return { ok: true, doc: publishedDoc };
	}

	async function reconcilePendingPublicationsForIssues(issues = [], { limit = Infinity } = {}) {
		let processed = 0;
		for (const issue of issues) {
			if (processed >= limit) break;
			if (issue?.status !== "approved" || !issue?.review?.publicationPending) continue;
			const at = now();
			const activeExpiry = issue.reviewClaim?.expiresAt ? new Date(issue.reviewClaim.expiresAt) : null;
			if (issue.reviewClaim && activeExpiry && activeExpiry > at) continue;

			processed += 1;
			const issueIdStr = String(issue.id || issue._id);
			const claimId = `reconcile:${crypto.randomUUID()}`;
			const fence = issue.reviewFence ?? 0;
			let lockHeld = null;
			try {
				if (issue.schemeKey && typeof store.claimScholarshipLock === "function") {
					const claimedLock = await store.claimScholarshipLock(issue.schemeKey, {
						claimId,
						issueId: issueIdStr,
						fence,
						at,
						leaseMs,
					});
					if (!claimedLock) continue; // Locked by another active review or reconciler.
					lockHeld = { claimId, fence };
				}
				const res = await commitStagedPublication(issue, { lock: lockHeld, at });
				if (res?.ok) {
					try { await clearCache(); } catch {}
				} else if (res && !res.ok) {
					await store.updateIssueReview(issueIdStr, {
						filter: { status: "approved", "review.publicationPending": true },
						set: { "review.reconciliationError": res.reason || "CAS_MISMATCH" },
					}).catch(() => {});
				}
			} catch (err) {
				await store.updateIssueReview(issueIdStr, {
					filter: { status: "approved", "review.publicationPending": true },
					set: { "review.reconciliationError": err?.message || "Reconciliation failed." },
				}).catch(() => {});
			} finally {
				if (lockHeld && issue.schemeKey && typeof store.releaseScholarshipLock === "function") {
					await store.releaseScholarshipLock(issue.schemeKey, claimId).catch(() => {});
				}
			}
		}
	}

	async function validateConcurrency({ issue, scholarship, concurrency }) {
		if (!concurrency) return;
		if (
			concurrency.expectedProposalHash !== undefined
			&& (issue.proposal?.proposalHash ?? null) !== concurrency.expectedProposalHash
		) {
			throw new ReviewError(
				409,
				"STALE_PROPOSAL",
				"The underlying extracted proposal changed since you opened this issue. Reload and review the latest proposal.",
			);
		}
		if (
			concurrency.expectedBaselineDataHash !== undefined
			&& (scholarship?.dataHash ?? null) !== concurrency.expectedBaselineDataHash
		) {
			throw new ReviewError(
				409,
				"STALE_PROPOSAL",
				"The stored scholarship record changed since you opened this issue. Reload the latest state before acting.",
			);
		}
		if (
			concurrency.expectedScholarshipUpdatedAt !== undefined
		) {
			const actualIso = scholarship?.updatedAt ? new Date(scholarship.updatedAt).toISOString() : null;
			if (actualIso !== concurrency.expectedScholarshipUpdatedAt) {
				throw new ReviewError(
					409,
					"STALE_PROPOSAL",
					"The scholarship record was modified concurrently. Reload before submitting review actions.",
				);
			}
		}
	}

	async function bindEvidenceEntries({ bindings = [], issue, source, allowedSnapshotIds = new Set(), knownSchemeUrls = new Set() }) {
		const created = [];
		for (const binding of bindings) {
			const sid = String(binding.snapshotId);
			const snap = await store.getSnapshot(sid);
			if (!snap) {
				throw new ReviewError(422, "SNAPSHOT_NOT_FOUND", `Referenced source snapshot "${binding.snapshotId}" does not exist.`);
			}
			if (issue?.sourceId && snap.sourceId && snap.sourceId !== issue.sourceId) {
				throw new ReviewError(
					422,
					"CROSS_SOURCE_SNAPSHOT",
					`Snapshot "${binding.snapshotId}" belongs to source "${snap.sourceId}", not "${issue.sourceId}".`,
				);
			}
			if (!verifySnapshotDomain(snap.url, source)) {
				throw new ReviewError(422, "UNTRUSTED_SNAPSHOT_SOURCE", `Snapshot "${binding.snapshotId}" does not originate from an allowed official domain.`);
			}
			if ((allowedSnapshotIds.size > 0 || knownSchemeUrls.size > 0) && !allowedSnapshotIds.has(sid) && !knownSchemeUrls.has(snap.url)) {
				throw new ReviewError(
					422,
					"CROSS_SCHOLARSHIP_SNAPSHOT",
					`Snapshot "${binding.snapshotId}" is not associated with this scholarship or issue.`,
				);
			}
			const built = makeEvidence(snap, binding.quote, {
				field: binding.field,
				locator: binding.locator || "Admin-verified official clause",
			});
			if (!built || !verifyEvidence(built, snap).ok) {
				throw new ReviewError(
					422,
					"INVALID_EVIDENCE_QUOTE",
					`Provided quotation for "${binding.field}" was not found verbatim in official snapshot "${binding.snapshotId}".`,
				);
			}
			if (binding.ruleId) built._ruleId = binding.ruleId;
			created.push(built);
		}
		return created;
	}

	async function verifyRecordEvidence({ record, source, corrections }) {
		const evidenceChecks = [];
		const snapshotCache = new Map();
		const loadSnap = async (id) => {
			const key = String(id || "");
			if (!key) return null;
			if (!snapshotCache.has(key)) snapshotCache.set(key, await store.getSnapshot(key));
			return snapshotCache.get(key);
		};

		for (const ev of record.fieldEvidence || []) {
			const snap = await loadSnap(ev?.snapshotId);
			const check = snap ? verifyEvidence(ev, snap) : { ok: false, reason: "snapshot_missing" };
			evidenceChecks.push({ field: ev?.field, snapshotId: ev?.snapshotId ? String(ev.snapshotId) : null, quote: ev?.quote, ok: check.ok, reason: check.reason || null });
		}

		// Require title citation backed by intact snapshot.
		const titleEvidence = (record.fieldEvidence || []).find((e) => e.field === "title");
		const titleSnap = titleEvidence ? await loadSnap(titleEvidence.snapshotId) : null;
		if (!titleEvidence || !titleSnap || !verifyEvidence(titleEvidence, titleSnap).ok) {
			throw new ReviewError(422, "MISSING_OR_INVALID_EVIDENCE", "Scholarship title must be backed by a valid, verified official-source snapshot quotation.");
		}

		// If eligibility rules or ruleTree are present, require full provenance verification against immutable snapshots!
		const hasRules = (record.rules && record.rules.length > 0) || record.ruleTree != null;
		if (hasRules) {
			if (record.ruleTree != null) {
				const parsed = ruleTreeSchema.safeParse(record.ruleTree);
				if (!parsed.success) {
					throw new ReviewError(422, "INVALID_RULE_TREE", "Eligibility ruleTree does not conform to rule schema.", parsed.error.issues);
				}
			}
			for (const r of record.rules || []) {
				const { evidenceSnapshotId: _snapId, _id: _mongoId, ...ruleBody } = r || {};
				if (ruleBody.description === null) delete ruleBody.description;
				if (ruleBody.failMessage === null) delete ruleBody.failMessage;
				const parsed = conditionSchema.safeParse({ type: "CONDITION", ...ruleBody });
				if (!parsed.success) {
					throw new ReviewError(422, "INVALID_RULE_CRITERION", `Rule "${r?.id}" fails condition schema validation.`, parsed.error.issues);
				}
			}
			const verifiedRules = await checkedRuleEvidence(
				{
					rules: eligibilityRules(record),
					...(record.ruleTree != null ? { ruleTree: ruleTreeSchema.parse(record.ruleTree) } : {}),
					provenanceQuotes: record.provenanceQuotes || [],
					_fieldEvidence: record.fieldEvidence || [],
				},
				{ getSnapshot: loadSnap },
			);
			if (!verifiedRules) {
				throw new ReviewError(
					422,
					"MISSING_OR_INVALID_EVIDENCE",
					"Every eligibility rule (and policy tree expression, if used) requires an exact quotation verified against an immutable official SourceSnapshot.",
				);
			}
			for (const rule of eligibilityRules(record)) {
				const matchedEv = verifiedRules.find((e) => e.ruleId === rule.id);
				if (!matchedEv || !quoteSupportsFieldValue(rule.field, rule.targetValue, matchedEv.quote, rule.operator)) {
					throw new ReviewError(
						422,
						"EVIDENCE_VALUE_MISMATCH",
						`Cited quotation for rule "${rule.id}" (${rule.field}) does not mention, match operator/bounds, or conflict-free support value "${rule.targetValue}".`,
					);
				}
			}
		}

		// Require verified snapshot evidence for EVERY explicitly edited/changed field in corrections!
		if (corrections) {
			const checksRequired = [];
			if (corrections.eligibility?.familyIncome !== undefined) {
				checksRequired.push({
					field: "familyIncome",
					acceptedFields: ["familyIncome", "eligibility.familyIncome"],
					value: corrections.eligibility.familyIncome?.max ?? null,
					operator: corrections.eligibility.familyIncome?.operator ?? "LTE",
				});
			}
			if (corrections.eligibility?.gender !== undefined) {
				checksRequired.push({
					field: "gender",
					acceptedFields: ["gender", "eligibility.gender"],
					value: corrections.eligibility.gender,
				});
			}
			if (corrections.eligibility?.disabilityRequired === true) {
				checksRequired.push({
					field: "hasDisability",
					acceptedFields: ["disabilityRequired", "minDisabilityPercent", "hasDisability"],
					value: true,
				});
			}
			if (corrections.eligibility?.casteCategories !== undefined) {
				checksRequired.push({
					field: "casteCategory",
					acceptedFields: ["casteGroups", "casteCategories", "casteCategory"],
					value: corrections.eligibility.casteCategories,
				});
			}
			if (corrections.eligibility?.eligibleStreams !== undefined) {
				checksRequired.push({
					field: "stream",
					acceptedFields: ["eligibleStreams", "stream", "eligibility.eligibleStreams", "eligibility"],
					value: corrections.eligibility.eligibleStreams,
				});
			}
			if (corrections.eligibility?.minCGPA !== undefined) {
				checksRequired.push({
					field: "cgpa",
					acceptedFields: ["minCGPA", "cgpa", "eligibility.minCGPA"],
					value: corrections.eligibility.minCGPA,
					operator: "GTE",
				});
			}
			if (corrections.eligibility?.maxCGPA !== undefined) {
				checksRequired.push({
					field: "cgpa",
					acceptedFields: ["maxCGPA", "cgpa", "eligibility.maxCGPA"],
					value: corrections.eligibility.maxCGPA,
					operator: "LTE",
				});
			}
			if (corrections.level !== undefined) {
				checksRequired.push({
					field: "educationLevel",
					acceptedFields: ["level", "educationLevel"],
					value: corrections.level,
				});
			}
			if (corrections.state !== undefined) {
				checksRequired.push({
					field: "state",
					acceptedFields: ["state"],
					value: corrections.state,
				});
			}
			for (const reqField of checksRequired) {
				const passing = evidenceChecks.filter((c) => c.ok && reqField.acceptedFields.includes(c.field));
				if (!passing.length) {
					throw new ReviewError(
						422,
						"MISSING_OR_INVALID_EVIDENCE",
						`Eligibility correction for "${reqField.field}" requires a verified quotation from an official SourceSnapshot.`,
					);
				}
				if (reqField.value != null && !passing.some((c) => quoteSupportsFieldValue(reqField.field, reqField.value, c.quote, reqField.operator))) {
					throw new ReviewError(
						422,
						"EVIDENCE_VALUE_MISMATCH",
						`Verified quotation for "${reqField.field}" does not support corrected value "${reqField.value}".`,
					);
				}
			}

			// Enforce verified citations for edited non-rule scalar fields & cycle deadlines
			if (corrections.title !== undefined) {
				const words = String(corrections.title).toLowerCase().split(/\s+/).filter((w) => w.length > 2);
				const qLower = String(titleEvidence.quote || "").toLowerCase();
				if (words.length && !words.every((w) => qLower.includes(w))) {
					throw new ReviewError(
						422,
						"EVIDENCE_VALUE_MISMATCH",
						"Verified title quotation must support the corrected scholarship title.",
					);
				}
			}
			if (corrections.amount !== undefined) {
				const amountChecks = evidenceChecks.filter((c) => c.ok && c.field === "amount");
				if (!amountChecks.length) {
					throw new ReviewError(422, "MISSING_OR_INVALID_EVIDENCE", "Grant amount corrections require a verified official-source quotation.");
				}
				if (corrections.amount?.value != null && !amountChecks.some((c) => quoteSupportsFieldValue("amount", corrections.amount.value, c.quote))) {
					throw new ReviewError(
						422,
						"EVIDENCE_VALUE_MISMATCH",
						`Cited amount quotation does not support grant amount "${corrections.amount.value}".`,
					);
				}
			}
			if (corrections.organization !== undefined) {
				const orgChecks = evidenceChecks.filter((c) => c.ok && c.field === "organization");
				if (!orgChecks.length) {
					throw new ReviewError(422, "MISSING_OR_INVALID_EVIDENCE", "Organization corrections require a verified official-source quotation.");
				}
			}
			if (corrections.currentCycle) {
				const cycleEv = record._resolvedCycle?.evidence || [];
				const cycleChecks = [];
				for (const ev of cycleEv) {
					const snap = await loadSnap(ev?.snapshotId);
					if (snap && verifyEvidence(ev, snap).ok) cycleChecks.push(ev);
				}
				if (!cycleChecks.length || !cycleChecks.some((c) => quoteSupportsCycle(record._resolvedCycle, c.quote))) {
					throw new ReviewError(
						422,
						"MISSING_OR_INVALID_EVIDENCE",
						"Edited application cycle dates require a verified official-source quotation matching the academic year and deadline.",
					);
				}
			}
		}

		// Verify domain safety for links if present
		for (const url of [record.sourceUrl, record.applicationLink].filter(Boolean)) {
			if (!verifySnapshotDomain(url, null)) {
				throw new ReviewError(422, "INVALID_SOURCE_URL", `URL "${url}" is not a valid HTTP/HTTPS official link.`);
			}
		}
		void source;
		return evidenceChecks;
	}

	return {
		async reconcilePendingPublications() {
			const approved = await store.listIssues({ status: "approved" });
			await reconcilePendingPublicationsForIssues(approved);
			const remaining = await store.listIssues({ status: "approved" });
			return remaining.filter((i) => i.review?.publicationPending).length;
		},

		async listIssues(rawQuery = {}) {
			const parsed = listQuerySchema.safeParse(rawQuery);
			if (!parsed.success) {
				throw new ReviewError(400, "INVALID_QUERY", "Invalid issue query parameters.", parsed.error.issues);
			}
			const q = parsed.data;
			let allIssues = await store.listIssues({});
			if (allIssues.some((i) => i.status === "approved" && i.review?.publicationPending)) {
				await reconcilePendingPublicationsForIssues(allIssues, { limit: 10 });
				allIssues = await store.listIssues({});
			}
			const counts = { open: 0, acknowledged: 0, approved: 0, rejected: 0, resolved: 0, publicationPending: 0, total: allIssues.length };
			for (const item of allIssues) {
				counts[item.status] = (counts[item.status] || 0) + 1;
				if (item.status === "approved" && item.review?.publicationPending) {
					counts.publicationPending += 1;
				}
			}

			const allScholarships = await store.listScholarships();
			const bySchemeKey = new Map(allScholarships.map((s) => [s.schemeKey, s]));

			const filtered = allIssues.filter((issue) => {
				if (q.status === "active" && !["open", "acknowledged"].includes(issue.status)) return false;
				if (!["all", "active"].includes(q.status) && issue.status !== q.status) return false;
				if (q.severity && issue.severity !== q.severity) return false;
				const scope = issue.issueScope || (issue.schemeKey ? "scholarship" : "page");
				if (q.scope && scope !== q.scope) return false;
				if (q.sourceId && issue.sourceId !== q.sourceId) return false;
				if (q.schemeKey && issue.schemeKey !== q.schemeKey) return false;
				if (q.search) {
					const term = q.search.toLowerCase();
					const sch = issue.schemeKey ? bySchemeKey.get(issue.schemeKey) : null;
					const src = sourceMap.get(issue.sourceId);
					const hay = [
						issue.code,
						issue.message,
						issue.schemeKey,
						issue.details?.label,
						sch?.title,
						issue.proposal?.proposed?.title,
						src?.name,
					].filter(Boolean).join(" ").toLowerCase();
					if (!hay.includes(term)) return false;
				}
				return true;
			});

			const items = filtered.map((issue) => {
				const scholarship = issue.schemeKey ? bySchemeKey.get(issue.schemeKey) || null : null;
				const source = sourceMap.get(issue.sourceId) || null;
				const issueScope = issue.issueScope || (issue.schemeKey ? "scholarship" : "page");
				const approval = classifyIssueApproval({ ...issue, issueScope }, scholarship);
				return {
					id: String(issue.id || issue._id),
					key: issue.key,
					sourceId: issue.sourceId,
					sourceName: source?.name || issue.sourceId || "Unknown source",
					sourceAuthorityTier: source?.authorityTier ?? null,
					sourceUrl: issue.details?.url || scholarship?.sourceUrl || issue.proposal?.proposed?.sourceUrl || source?.entries?.[0]?.url || null,
					schemeKey: issue.schemeKey ?? null,
					issueScope,
					blockingPath: issue.blockingPath ?? (issueScope === "page" ? "page_extraction" : null),
					scholarshipTitle: issueScope === "scholarship"
						? (scholarship?.title || issue.proposal?.proposed?.title || issue.details?.label || issue.schemeKey)
						: null,
					publicationState: issueScope === "scholarship"
						? (scholarship?.publication?.state ?? null)
						: null,
					code: issue.code,
					severity: issue.severity,
					message: issue.message,
					status: issue.status,
					occurrences: issue.occurrences ?? 1,
					firstSeenAt: issue.firstSeenAt ?? null,
					lastSeenAt: issue.lastSeenAt ?? null,
					resolvedAt: issue.resolvedAt ?? null,
					changedFieldsCount: issue.proposal?.deltas?.length ?? 0,
					approvalEligible: approval.approvalEligible,
					requiresCorrection: approval.requiresCorrection,
					review: issue.review ?? null,
				};
			});

			return { counts, issues: items };
		},

		async getIssueDetail(issueId) {
			if (!issueId || (typeof issueId === "string" && issueId.length === 24 && !mongoose.Types.ObjectId.isValid(issueId))) {
				throw new ReviewError(400, "INVALID_ISSUE_ID", "Invalid ingestion issue ID.");
			}
			let issue = await store.getIssueById(issueId);
			if (!issue) throw new ReviewError(404, "ISSUE_NOT_FOUND", "Ingestion issue was not found.");
			if (issue.status === "approved" && issue.review?.publicationPending) {
				await reconcilePendingPublicationsForIssues([issue]);
				issue = (await store.getIssueById(issueId)) || issue;
			}

			const issueScope = issue.issueScope || (issue.schemeKey ? "scholarship" : "page");
			const source = sourceMap.get(issue.sourceId) || null;
			const scholarship = issue.schemeKey ? await store.getScholarship(issue.schemeKey) : null;
			const cycles = issue.schemeKey ? await store.listCycles(issue.schemeKey) : [];
			const crawlRun = issue.runId ? plain(await findCrawlRun(issue.runId)) : null;

			const baseline = issue.proposal?.baseline ?? (issue.blockingPath === "new_scholarship_blocked" ? null : summarizeScholarshipState(scholarship));
			const proposed = issue.proposal?.proposed ?? (scholarship && scholarship.publication?.state === "needs_review" ? summarizeScholarshipState(scholarship) : null);
			const deltas = clone(issue.proposal?.deltas || []);

			const snapshotIdSet = new Set([
				...(issue.proposal?.snapshotIds || []),
				...collectSnapshotIds(baseline),
				...collectSnapshotIds(proposed),
				...collectSnapshotIds(scholarship),
				...(crawlRun?.pages || []).map((p) => p?.snapshotId).filter(Boolean).map(String),
			]);
			if (issue.details?.url && typeof store.getLatestSnapshot === "function") {
				const byUrl = await store.getLatestSnapshot(issue.details.url);
				if (byUrl?.id) snapshotIdSet.add(String(byUrl.id));
			}

			const snapshots = [];
			const snapshotMap = new Map();
			for (const id of snapshotIdSet) {
				const snap = await store.getSnapshot(id);
				if (!snap) continue;
				const sid = String(snap.id || snap._id);
				snapshotMap.set(sid, { ...snap, id: sid });
				snapshots.push({
					id: sid,
					url: snap.url,
					finalUrl: snap.finalUrl || snap.url,
					kind: snap.kind,
					fetchedAt: snap.fetchedAt,
					sha256: snap.sha256 || null,
					textHash: snap.textHash || null,
					fetchMethod: snap.fetchMethod || null,
					extractionMethod: snap.extractionMethod || null,
					quality: snap.quality || null,
					textPreview: typeof snap.text === "string" ? snap.text.slice(0, 20000) : "",
					textLength: snap.text?.length ?? 0,
				});
			}

			const checkEvidenceList = (list = [], origin) =>
				(list || []).map((ev) => {
					const sid = ev?.snapshotId ? String(ev.snapshotId) : null;
					const snap = sid ? snapshotMap.get(sid) : null;
					const verified = snap ? verifyEvidence(ev, snap) : { ok: false, reason: "snapshot_missing" };
					return { ...ev, snapshotId: sid, origin, verified: verified.ok, verifyReason: verified.reason || null };
				});

			const evidenceChecks = [
				...checkEvidenceList(proposed?.fieldEvidence || [], "proposed"),
				...checkEvidenceList(baseline?.fieldEvidence || [], "baseline"),
			];

			const versions = issue.schemeKey ? (await listVersions(issue.schemeKey)).slice(-15).reverse() : [];
			const eligibilityVersions = [];
			let cursorId = scholarship?.eligibilityVersion ? String(scholarship.eligibilityVersion) : null;
			for (let i = 0; i < 4 && cursorId; i++) {
				const ev = await getEligibilityVersion(cursorId);
				if (!ev) break;
				eligibilityVersions.push(ev);
				cursorId = ev.previousVersion ? String(ev.previousVersion) : null;
			}

			const approval = classifyIssueApproval({ ...issue, issueScope }, scholarship);
			return {
				issue: {
					...issue,
					id: String(issue.id || issue._id),
					issueScope,
				},
				source: source ? {
					id: source.id,
					name: source.name,
					publisher: source.publisher,
					authorityTier: source.authorityTier,
					allowedDomains: source.allowedDomains,
					ingestionStatus: source.ingestionStatus || "ready",
					ingestionNote: source.ingestionNote || null,
				} : { id: issue.sourceId, name: issue.sourceId },
				crawlRun: crawlRun ? {
					runId: crawlRun.runId,
					startedAt: crawlRun.startedAt,
					finishedAt: crawlRun.finishedAt,
					status: crawlRun.status,
					counts: crawlRun.counts,
					failures: crawlRun.failures || [],
					pages: (crawlRun.pages || []).map((p) => ({
						url: p.url,
						role: p.role,
						adapter: p.adapter,
						httpStatus: p.httpStatus,
						pageChanged: p.pageChanged,
						notModified: p.notModified,
						snapshotId: p.snapshotId ? String(p.snapshotId) : null,
						error: p.error || null,
						documentIssues: p.documentIssues || [],
					})),
				} : null,
				scholarship: summarizeScholarshipState(scholarship),
				cycles,
				comparison: {
					baseline,
					proposed,
					deltas,
				},
				snapshots,
				evidenceChecks,
				versions,
				eligibilityVersions,
				approval,
				concurrency: {
					expectedProposalHash: issue.proposal?.proposalHash ?? null,
					expectedBaselineDataHash: scholarship?.dataHash ?? null,
					expectedScholarshipUpdatedAt: scholarship?.updatedAt ? new Date(scholarship.updatedAt).toISOString() : null,
					issueOccurrences: issue.occurrences ?? 1,
					issueLastSeenAt: issue.lastSeenAt ? new Date(issue.lastSeenAt).toISOString() : null,
				},
			};
		},

		async approveIssue({ issueId, actor, body = {} }) {
			const reviewer = actorInfo(actor);
			const parsed = approveBodySchema.safeParse(body);
			if (!parsed.success) {
				throw new ReviewError(400, "INVALID_REVIEW_INPUT", "Invalid approval payload.", parsed.error.issues);
			}
			const { requestId = null, reason = null, concurrency, corrections } = parsed.data;
			const requestDigest = computeRequestDigest("approve", { reason, corrections });
			let issue = await store.getIssueById(issueId);
			if (!issue) throw new ReviewError(404, "ISSUE_NOT_FOUND", "Ingestion issue was not found.");

			// Idempotent retry if same requestId already approved on this issue with matching payload.
			const priorReq = requestId ? issue.auditTrail?.find((e) => e.requestId === requestId) : null;
			if (priorReq) {
				if (!["approved", "corrected"].includes(priorReq.action) || (priorReq.requestDigest && priorReq.requestDigest !== requestDigest)) {
					throw new ReviewError(409, "IDEMPOTENCY_KEY_REUSE", "This requestId was already used with a different review action or payload.");
				}
				if (issue.status === "approved" && issue.review?.publicationPending) {
					const rec = await commitStagedPublication(issue, { lock: null, at: now() });
					if (rec && !rec.ok) {
						throw new ReviewError(409, "CONCURRENT_SCHOLARSHIP_MODIFICATION", "Staged publication collided with a newer concurrent scholarship update.");
					}
					issue = (await store.getIssueById(issueId)) || issue;
				}
				const latest = issue.schemeKey ? await store.getScholarship(issue.schemeKey) : null;
				return {
					idempotent: true,
					issue,
					scholarship: summarizeScholarshipState(latest),
					scholarshipVersionId: priorReq.scholarshipVersionId ?? null,
					eligibilityVersionId: priorReq.eligibilityVersionId ?? null,
				};
			}
			if (!["open", "acknowledged"].includes(issue.status)) {
				throw new ReviewError(409, "ISSUE_ALREADY_DECIDED", `This issue has already been marked "${issue.status}". Reload the review queue.`);
			}

			const scholarship = issue.schemeKey ? await store.getScholarship(issue.schemeKey) : null;
			await validateConcurrency({ issue, scholarship, concurrency });
			validateServerStaleness({ issue, scholarship, concurrency });

			const approval = classifyIssueApproval(issue, scholarship);
			if (!approval.approvalEligible) {
				throw new ReviewError(422, "EXTRACTION_BLOCKER_REQUIRES_RECRAWL", approval.reason);
			}
			if (approval.requiresCorrection && !corrections) {
				throw new ReviewError(
					422,
					"CORRECTION_REQUIRED",
					"This conflict or validation blocker cannot be published as-is. Supply validated corrections with supporting official-source evidence.",
				);
			}

			const source = sourceMap.get(issue.sourceId) || null;
			const at = now();
			const baseState = clone(issue.proposal?.proposed || summarizeScholarshipState(scholarship));
			if (!baseState) {
				throw new ReviewError(422, "MISSING_PROPOSAL", "No extracted or stored scholarship data is available to publish.");
			}

			const existingFull = scholarship ? hydrateRecordDates(clone(scholarship)) : null;
			// Start from existing full Mongoose record (or incoming proposal) so non-edited metadata/slugs are preserved!
			let working = existingFull ? clone(existingFull) : {
				schemeKey: baseState.schemeKey,
				slug: `${slugify(baseState.title || "scheme", 80)}-${crypto.createHash("sha1").update(baseState.schemeKey).digest("hex").slice(0, 6)}`,
				legacy: false,
				freshness: { firstSeenAt: at },
			};

			// Apply proposed extraction fields on top of working record (for approved incoming crawl data)
			for (const field of [
				"title", "officialTitle", "organization", "sourceUrl", "sourceSite", "sourceType", "primarySourceId",
				"authorityTier", "applicationLink", "officialLinks", "category", "level", "tags", "state",
				"description", "summary", "amount", "eligibility", "rules", "ruleTree", "provenanceQuotes",
				"requiredDocuments", "fieldEvidence",
			]) {
				if (baseState[field] !== undefined) {
					working[field] = clone(baseState[field]);
				}
			}
			working = hydrateRecordDates(working);

			const issueCrawlRun = issue.runId ? plain(await findCrawlRun(issue.runId)) : null;
			const allowedSnapshotIds = new Set([
				...(issue.proposal?.snapshotIds || []).map(String),
				...collectSnapshotIds(issue.proposal?.baseline),
				...collectSnapshotIds(issue.proposal?.proposed),
				...collectSnapshotIds(scholarship),
				...(issueCrawlRun?.pages || []).map((p) => p?.snapshotId).filter(Boolean).map(String),
			]);
			const knownSchemeUrls = new Set(
				[
					working.sourceUrl,
					...Object.values(working.officialLinks || {}),
					...Object.values(corrections?.officialLinks || {}),
				].filter(Boolean),
			);

			// Re-bind verified official evidence quotes if provided in admin corrections
			const boundEvidence = await bindEvidenceEntries({
				bindings: corrections?.evidenceBindings || [],
				issue,
				source,
				allowedSnapshotIds,
				knownSchemeUrls,
			});

			// Apply admin corrections carefully
			if (corrections) {
				for (const field of ["title", "officialTitle", "organization", "applicationLink", "summary", "description", "category", "level", "state", "amount"]) {
					if (corrections[field] !== undefined) working[field] = clone(corrections[field]);
				}
				if (corrections.officialLinks) {
					working.officialLinks = { ...(working.officialLinks || {}), ...clone(corrections.officialLinks) };
				}
				if (corrections.eligibility) {
					working.eligibility = { ...(working.eligibility || {}), ...clone(corrections.eligibility) };
				}
				if (boundEvidence.length) {
					const replacedFields = new Set(boundEvidence.map((e) => e.field));
					working.fieldEvidence = [
						...(working.fieldEvidence || []).filter((e) => !replacedFields.has(e.field)),
						...boundEvidence.map(({ _ruleId, ...ev }) => ev),
					];
				}
				syncRulesFromEligibility({ record: working, schemeKey: working.schemeKey, corrections, boundEvidence });
			}

			// Apply cycle updates (either from incoming proposal cycles or admin-corrected currentCycle)
			const incomingCycles = clone(issue.proposal?.proposed?.cycles || []).map(hydrateCycleDates);
			let resolvedCycle = null;
			if (corrections?.currentCycle) {
				const cc = corrections.currentCycle;
				const opensAt = parseDateValue(cc.opensAt, "opensAt");
				const closesAt = parseDateValue(cc.closesAt, "closesAt");
				const latestPossibleClosesAt = parseDateValue(cc.latestPossibleClosesAt, "latestPossibleClosesAt");
				const matchingEv = boundEvidence.filter((e) => ["cycle", "closesAt", "opensAt"].includes(e.field)).map(({ _ruleId, ...ev }) => ev);
				const prevCycleEv = working.currentCycle?.evidence || incomingCycles[0]?.evidence || [];
				const idx = incomingCycles.findIndex((c) => c.academicYear === cc.academicYear && c.applicationType === cc.applicationType);
				const nextCycle = {
					academicYear: cc.academicYear,
					applicationType: cc.applicationType,
					opensAt,
					closesAt,
					latestPossibleClosesAt,
					conflicts: [],
					evidence: matchingEv.length ? matchingEv : prevCycleEv,
				};
				if (idx >= 0) incomingCycles[idx] = { ...incomingCycles[idx], ...nextCycle };
				else incomingCycles.push(nextCycle);
				resolvedCycle = nextCycle;
			}

			// Revalidate every record rule & citation BEFORE acquiring locks or writing!
			const recordForValidation = { ...working, cycles: incomingCycles.length ? incomingCycles : (working.currentCycle ? [working.currentCycle] : []) };
			const validationIssues = validateRecord(recordForValidation);
			const blockingValidation = validationIssues.filter((v) => v.severity === "blocking");
			if (blockingValidation.length) {
				throw new ReviewError(
					422,
					"VALIDATION_FAILED",
					blockingValidation.map((b) => b.message).join(" "),
					blockingValidation,
				);
			}
			await verifyRecordEvidence({ record: { ...working, _resolvedCycle: resolvedCycle }, source, corrections });

			// Acquire fenced locks on BOTH IngestionIssue AND Scholarship BEFORE any durable writes!
			const targetIssueId = String(issue.id || issue._id);
			const locks = await acquireFencedLocks({
				issueId: targetIssueId,
				schemeKey: working.schemeKey,
				requestId,
				at,
			});
			const { claimed, claimId, fence } = locks;

			let updatedIssue;
			let saved;
			let savedVersion;
			let eligibilityVersion;
			let cycleChanges;
			const priorCycles = [];
			let stage2Committed = false;
			try {
				if (testHooks?.afterLock) {
					await testHooks.afterLock({ issueId: targetIssueId, schemeKey: working.schemeKey, claimId, fence, locks });
				}
				await locks.assertActiveFence();

				// Ensure brand-new schemes have a non-public "needs_review" DB ID before recording version history.
				let casTargetId = existingFull?.id || null;
				let casExpectedReviewVersion = existingFull?.reviewVersion ?? 0;
				let casExpectedDataHash = existingFull?.dataHash ?? null;
				if (!existingFull) {
					const placeholder = {
						...clone(working),
						publication: {
							state: "needs_review",
							updatedAt: at,
							note: "Staged for review approval.",
						},
					};
					if (typeof store.saveScholarshipWithCas === "function") {
						const createRes = await store.saveScholarshipWithCas(placeholder, { expectedExists: false });
						if (!createRes.ok) {
							throw new ReviewError(409, "CONCURRENT_SCHOLARSHIP_MODIFICATION", "Scholarship was created concurrently before approval.");
						}
						casTargetId = createRes.doc.id;
						casExpectedReviewVersion = createRes.doc.reviewVersion ?? 1;
						casExpectedDataHash = createRes.doc.dataHash ?? null;
					} else {
						const created = await store.saveScholarship(placeholder);
						casTargetId = created.id;
						casExpectedReviewVersion = created.reviewVersion ?? 1;
						casExpectedDataHash = created.dataHash ?? null;
					}
					working.id = casTargetId;
					await locks.markSchemeLockHeld();
				}

				// Stage 1: Compute cycle changes & persist STAGED versions BEFORE any public visibility!
				cycleChanges = [];
				const stagedCycles = [];
				for (const cycle of incomingCycles) {
					const storedCycle = await store.getCycle(working.schemeKey, cycle.academicYear, cycle.applicationType);
					if (!storedCycle) {
						const nextCycle = {
							...cycle,
							schemeKey: working.schemeKey,
							sourceId: issue.sourceId || working.primarySourceId,
							firstSeenAt: at,
							lastSeenAt: at,
							dataHash: cycleDataHash(cycle),
						};
						stagedCycles.push(nextCycle);
						cycleChanges.push({
							changeType: "NEW_CYCLE",
							summary: `AY ${cycle.academicYear} ${cycle.applicationType} window approved & published.`,
							deltas: [],
							academicYear: cycle.academicYear,
						});
					} else {
						const { deltas: cDeltas, changeType } = diffCycle(storedCycle, cycle);
						const updatedCycle = { ...storedCycle, lastSeenAt: at, conflicts: cycle.conflicts || [] };
						for (const d of cDeltas) updatedCycle[d.field] = d.newValue;
						if (cycle.opensAt !== undefined) updatedCycle.opensAt = cycle.opensAt;
						if (cycle.closesAt !== undefined) updatedCycle.closesAt = cycle.closesAt;
						if (cycle.latestPossibleClosesAt !== undefined) updatedCycle.latestPossibleClosesAt = cycle.latestPossibleClosesAt;
						if (cycle.evidence?.length) updatedCycle.evidence = cycle.evidence;
						updatedCycle.dataHash = cycleDataHash(updatedCycle);
						stagedCycles.push(updatedCycle);
						if (cDeltas.length) {
							cycleChanges.push({
								changeType,
								summary: `AY ${cycle.academicYear} ${cycle.applicationType}: ${cDeltas.map((d) => d.humanReadable).join("; ")}`,
								deltas: cDeltas,
								academicYear: cycle.academicYear,
							});
						}
					}
				}

				const storedCycles = await store.listCycles(working.schemeKey);
				const cycleKey = (c) => `${c.academicYear}|${c.applicationType}`;
				const mergedCycleMap = new Map(storedCycles.map((c) => [cycleKey(c), c]));
				for (const sc of stagedCycles) mergedCycleMap.set(cycleKey(sc), sc);
				const allCycles = [...mergedCycleMap.values()];
				const current = selectCurrentCycle(allCycles) || working.currentCycle || null;
				working.currentCycle = current ? {
					academicYear: current.academicYear,
					applicationType: current.applicationType,
					opensAt: current.opensAt || null,
					closesAt: current.closesAt || null,
					latestPossibleClosesAt: current.latestPossibleClosesAt || null,
					defectiveVerificationUntil: current.defectiveVerificationUntil || null,
					instituteVerificationUntil: current.instituteVerificationUntil || null,
					officerVerificationUntil: current.officerVerificationUntil || null,
					hasConflict: Boolean(current.conflicts?.length),
					evidence: current.evidence || [],
				} : null;
				working.deadline = current?.closesAt || null;
				working.applicationOpenDate = current?.opensAt || null;
				working.sortDeadline = sortDeadline(current);
				working.academicYears = [...new Set(allCycles.map((c) => c.academicYear))].sort();

				const prevUnknown = (working.dataQuality?.unknownFields || []).filter((f) => f !== "eligibility");
				working.dataQuality = { ...(working.dataQuality || {}), unknownFields: prevUnknown };
				working.freshness = {
					...(working.freshness || {}),
					lastSeenAt: at,
					lastVerifiedAt: at,
					lastSuccessfulCrawlAt: working.freshness?.lastSuccessfulCrawlAt || at,
					missingRunCount: 0,
					missingSince: null,
				};

				const recordDeltas = [];
				if (existingFull) {
					for (const field of TRACKED_FIELDS) {
						const oldVal = getByPath(existingFull, field);
						const newVal = getByPath(working, field);
						if (!samePolicyValue(field, oldVal, newVal)) {
							recordDeltas.push({ field, oldValue: oldVal ?? null, newValue: newVal ?? null });
						}
					}
					if (!samePolicyValue("rules", existingFull.rules || [], working.rules || [])) {
						recordDeltas.push({ field: "rules", oldValue: existingFull.rules || [], newValue: working.rules || [] });
					}
					if (!samePolicyValue("ruleTree", existingFull.ruleTree || null, working.ruleTree || null)) {
						recordDeltas.push({ field: "ruleTree", oldValue: existingFull.ruleTree || null, newValue: working.ruleTree || null });
					}
				}

				const allCombinedDeltas = [...recordDeltas, ...cycleChanges.flatMap((c) => c.deltas || [])];
				if (allCombinedDeltas.length) working.freshness.lastChangedAt = at;

				const status = computeStatus(working, at);
				working.status = status.status;
				working.statusReason = status.reason;
				working.stale = status.stale;
				working.statusComputedAt = status.computedAt;
				working.dataHash = recordDataHash(working);
				working.publication = {
					state: "published",
					updatedAt: at,
					note: reason || (corrections ? "Corrected and published by admin review." : "Approved and published by admin review."),
				};
				working.verified = Boolean(current) && !status.stale;

				await locks.assertActiveFence();
				eligibilityVersion = await prepareEligibilityVersion(
					{ ...working, id: casTargetId },
					existingFull,
					store,
					at,
					Boolean(notifyDataChange),
					"staged",
				);
				working.eligibilityVersion = eligibilityVersion.id;
				if (testHooks?.afterEligibilityVersion) {
					await testHooks.afterEligibilityVersion({ issueId: targetIssueId, eligibilityVersion, claimId, fence });
				}

				await locks.assertActiveFence();
				const actionType = corrections ? "corrected" : "approved";
				const changeType = !existingFull
					? "FIRST_OBSERVED"
					: recordDeltas.length
						? classifyFieldDeltas(recordDeltas)
						: cycleChanges[0]?.changeType || "FIELD_UPDATED";
				const semanticCategory = allCombinedDeltas.length ? classifySemanticChange(allCombinedDeltas, changeType) : "PROCEDURAL_UPDATE";
				const reviewSummary = `Admin ${actionType} (${reviewer.actorName})${reason ? `: ${reason}` : ""}`;
				const svKey = `sv:${crypto.createHash("sha256").update(`${targetIssueId}|${claimed.occurrences ?? 1}|${issue.proposal?.proposalHash ?? ""}|${requestDigest}`).digest("hex")}`;
				savedVersion = await store.addVersion({
					scholarshipId: casTargetId,
					schemeKey: working.schemeKey,
					sourceId: issue.sourceId,
					runId: `review:${issueId}`,
					versionKey: svKey,
					academicYear: current?.academicYear || null,
					observedAt: at,
					changeType,
					semanticCategory,
					summary: allCombinedDeltas.length
						? `${reviewSummary} — Updated ${allCombinedDeltas.map((d) => d.field).join(", ")}`
						: reviewSummary,
					deltas: allCombinedDeltas.map((d) => ({ ...d, humanReadable: d.humanReadable || `${d.field} approved by admin` })),
					evidence: working.fieldEvidence || [],
					publicationState: "staged",
				});
				if (testHooks?.afterScholarshipVersion) {
					await testHooks.afterScholarshipVersion({ issueId: targetIssueId, savedVersion, claimId, fence });
				}

				// Stage 2: Persist approval decision & staged publication payload BEFORE making scholarship public!
				await locks.assertActiveFence();
				const auditEntry = {
					action: actionType,
					...reviewer,
					reason: reason || (corrections ? "Corrected and approved by admin." : "Approved by admin."),
					requestId,
					requestDigest,
					proposalHash: issue.proposal?.proposalHash ?? null,
					changesSummary: allCombinedDeltas.length ? allCombinedDeltas.map((d) => d.field).join(", ") : "Published reviewed state",
					deltas: clone(allCombinedDeltas),
					scholarshipVersionId: savedVersion?.id || null,
					eligibilityVersionId: eligibilityVersion?.id || null,
					at,
				};
				const stagedPayload = clone({ ...working, id: casTargetId });
				const priorAuditCount = (claimed.auditTrail || []).length;

				updatedIssue = await store.updateIssueReview(targetIssueId, {
					filter: {
						status: { $in: ["open", "acknowledged"] },
						...(store.claimIssueReview ? { "reviewClaim.claimId": claimId, reviewFence: fence } : {}),
					},
					set: {
						status: "approved",
						resolvedAt: at,
						lastApprovedHash: issue.proposal?.proposalHash ?? null,
						review: {
							decision: actionType,
							decidedAt: at,
							decidedBy: reviewer,
							reason: auditEntry.reason,
							requestId,
							requestDigest,
							scholarshipVersionId: savedVersion?.id || null,
							eligibilityVersionId: eligibilityVersion?.id || null,
							publicationPending: true,
							stagedScholarshipId: casTargetId,
							stagedExpectedReviewVersion: casExpectedReviewVersion,
							stagedExpectedDataHash: casExpectedDataHash,
							stagedScholarshipPayload: stagedPayload,
							stagedCycles: clone(stagedCycles),
							stagedScholarshipVersionId: savedVersion?.id || null,
							stagedEligibilityVersionId: eligibilityVersion?.id || null,
							reconciliationError: null,
						},
					},
					pushAudit: auditEntry,
				});

				if (!updatedIssue) {
					throw new ReviewError(409, "REVIEW_CLAIM_LOST", "Review lease expired or another administrator already modified this issue.");
				}
				stage2Committed = true;

				if (testHooks?.afterStage2IssueApproved) {
					await testHooks.afterStage2IssueApproved({ issue: updatedIssue, claimId, fence, locks });
				}

				// Stage 3: Final public visibility transition protected by server CAS & active lock fence!
				await locks.assertActiveFence();
				const publishRes = await commitStagedPublication(updatedIssue, {
					lock: locks.hasSchemeLock ? { claimId, fence } : null,
					at,
					runBeforeClearHook: true,
				});
				if (!publishRes?.ok) {
					// Revert Stage 2 decision if CAS failed so the issue does not stay approved against a diverged record.
					await store.updateIssueReview(targetIssueId, {
						filter: { status: "approved" },
						set: {
							status: claimed.status,
							resolvedAt: null,
							lastApprovedHash: claimed.lastApprovedHash ?? null,
							reviewClaim: null,
							review: claimed.review ?? null,
							auditTrail: (claimed.auditTrail || []).slice(0, priorAuditCount),
						},
					}).catch(() => {});
					stage2Committed = false;
					throw new ReviewError(409, "CONCURRENT_SCHOLARSHIP_MODIFICATION", "Scholarship record was modified concurrently before final publication.");
				}
				saved = publishRes.doc;
				locks.consumeSchemeLock();
				locks.stopHeartbeat();
				updatedIssue = (await store.getIssueById(targetIssueId)) || updatedIssue;
			} catch (err) {
				// Compensate cycle changes only if Stage 2 didn't durably stage approval for later recovery.
				if (!stage2Committed) {
					for (const pc of priorCycles) {
						await store.saveCycle(hydrateCycleDates(pc)).catch(() => {});
					}
				}
				throw err;
			} finally {
				await locks.releaseAll();
			}

			try { await clearCache(); } catch { /* cache offline is non-fatal */ }
			if (notifyDataChange && eligibilityVersion.alert?.status === "pending") {
				await notifyDataChange({
					record: saved,
					changeType: "ELIGIBILITY_RULES_CHANGED",
					previousVersionId: eligibilityVersion.previousVersion,
					currentVersionId: eligibilityVersion.id,
				}).catch(() => {});
			}
			if (notifyDataChange && cycleChanges.length) {
				for (const cc of cycleChanges) {
					await notifyDataChange({ record: saved, ...cc, isNew: false }).catch(() => {});
				}
			}

			return {
				idempotent: false,
				issue: updatedIssue,
				scholarship: summarizeScholarshipState(saved),
				scholarshipVersionId: savedVersion?.id || null,
				eligibilityVersionId: eligibilityVersion?.id || null,
			};
		},

		async rejectIssue({ issueId, actor, body = {} }) {
			const reviewer = actorInfo(actor);
			const parsed = rejectBodySchema.safeParse(body);
			if (!parsed.success) {
				throw new ReviewError(400, "INVALID_REVIEW_INPUT", parsed.error.issues[0]?.message || "Invalid rejection payload.", parsed.error.issues);
			}
			const { requestId = null, reason, concurrency } = parsed.data;
			const requestDigest = computeRequestDigest("reject", { reason });
			const issue = await store.getIssueById(issueId);
			if (!issue) throw new ReviewError(404, "ISSUE_NOT_FOUND", "Ingestion issue was not found.");

			const priorReq = requestId ? issue.auditTrail?.find((e) => e.requestId === requestId) : null;
			if (priorReq) {
				if (priorReq.action !== "rejected" || (priorReq.requestDigest && priorReq.requestDigest !== requestDigest)) {
					throw new ReviewError(409, "IDEMPOTENCY_KEY_REUSE", "This requestId was already used with a different review action or payload.");
				}
				const current = issue.schemeKey ? await store.getScholarship(issue.schemeKey) : null;
				return {
					idempotent: true,
					issue,
					scholarship: summarizeScholarshipState(current),
					scholarshipVersionId: priorReq.scholarshipVersionId ?? null,
					eligibilityVersionId: priorReq.eligibilityVersionId ?? null,
				};
			}
			if (!["open", "acknowledged"].includes(issue.status)) {
				throw new ReviewError(409, "ISSUE_ALREADY_DECIDED", `This issue has already been marked "${issue.status}". Reload the review queue.`);
			}

			const scholarship = issue.schemeKey ? await store.getScholarship(issue.schemeKey) : null;
			await validateConcurrency({ issue, scholarship, concurrency });
			validateServerStaleness({ issue, scholarship, concurrency });

			// Protect newer edits even when client omits concurrency tokens on merge_conflict rejection.
			if (
				issue.blockingPath === "merge_conflict"
				&& issue.proposal?.mergedDataHash
				&& scholarship?.dataHash
				&& scholarship.publication?.state === "needs_review"
				&& scholarship.dataHash !== issue.proposal.mergedDataHash
			) {
				throw new ReviewError(
					409,
					"STALE_PROPOSAL",
					"The scholarship record changed after this conflict was captured. Reload before rejecting.",
				);
			}

			const at = now();
			const targetIssueId = String(issue.id || issue._id);
			const locks = await acquireFencedLocks({
				issueId: targetIssueId,
				schemeKey: scholarship?.schemeKey,
				requestId,
				at,
			});
			const { claimed, claimId, fence } = locks;

			let savedScholarship = scholarship;
			let didRestoreScholarship = false;
			let restoredVersion = null;
			let restoredEligibilityVersion = null;
			let updatedIssue;
			try {
				if (testHooks?.afterLock) {
					await testHooks.afterLock({ issueId: targetIssueId, schemeKey: scholarship?.schemeKey, claimId, fence, locks });
				}
				await locks.assertActiveFence();

				// If a merge_conflict provisionally moved a published scholarship into needs_review,
				// rejecting the conflicting extraction restores the previously trusted baseline cleanly.
				const baseline = issue.proposal?.baseline;
				const restoreDeltas = [];
				if (
					issue.blockingPath === "merge_conflict"
					&& scholarship
					&& baseline
					&& baseline.publicationState === "published"
					&& scholarship.publication?.state === "needs_review"
				) {
					const beforeRestore = hydrateRecordDates(clone(scholarship));
					const restored = hydrateRecordDates({
						...clone(scholarship),
						title: baseline.title,
						organization: baseline.organization,
						amount: clone(baseline.amount),
						level: baseline.level,
						state: baseline.state,
						eligibility: clone(baseline.eligibility),
						rules: clone(baseline.rules || []),
						ruleTree: clone(baseline.ruleTree ?? null),
						provenanceQuotes: clone(baseline.provenanceQuotes || []),
						fieldEvidence: clone(baseline.fieldEvidence || []),
						requiredDocuments: clone(baseline.requiredDocuments || []),
						publication: {
							state: "published",
							updatedAt: at,
							note: `Conflicting ingestion update rejected (${reviewer.actorName}): ${reason}`,
						},
					});
					for (const field of TRACKED_FIELDS) {
						const oldVal = getByPath(beforeRestore, field);
						const newVal = getByPath(restored, field);
						if (!samePolicyValue(field, oldVal, newVal)) {
							restoreDeltas.push({ field, oldValue: oldVal ?? null, newValue: newVal ?? null });
						}
					}
					if (!samePolicyValue("rules", beforeRestore.rules || [], restored.rules || [])) {
						restoreDeltas.push({ field: "rules", oldValue: beforeRestore.rules || [], newValue: restored.rules || [] });
					}
					if (!samePolicyValue("ruleTree", beforeRestore.ruleTree || null, restored.ruleTree || null)) {
						restoreDeltas.push({ field: "ruleTree", oldValue: beforeRestore.ruleTree || null, newValue: restored.ruleTree || null });
					}
					restored.dataHash = recordDataHash(restored);
					const status = computeStatus(restored, at);
					restored.status = status.status;
					restored.statusReason = status.reason;
					restored.stale = status.stale;
					restored.statusComputedAt = status.computedAt;
					restored.verified = Boolean(restored.currentCycle) && !status.stale;

					await locks.assertActiveFence();
					restoredEligibilityVersion = await prepareEligibilityVersion(restored, beforeRestore, store, at, false);
					restored.eligibilityVersion = restoredEligibilityVersion.id;

					const svKey = `sv:${crypto.createHash("sha256").update(`${targetIssueId}|${claimed.occurrences ?? 1}|${issue.proposal?.proposalHash ?? ""}|${requestDigest}|reject`).digest("hex")}`;
					const restoreChangeType = restoreDeltas.length ? classifyFieldDeltas(restoreDeltas) : "FIELD_UPDATED";
					await locks.assertActiveFence();
					restoredVersion = await store.addVersion({
						scholarshipId: scholarship.id,
						schemeKey: scholarship.schemeKey,
						sourceId: issue.sourceId,
						runId: `review:${targetIssueId}:reject`,
						versionKey: svKey,
						academicYear: restored.currentCycle?.academicYear || null,
						observedAt: at,
						changeType: restoreChangeType,
						semanticCategory: restoreDeltas.length ? classifySemanticChange(restoreDeltas, restoreChangeType) : "PROCEDURAL_UPDATE",
						summary: `Admin rejected conflicting update (${reviewer.actorName}); restored trusted published baseline: ${reason}`,
						deltas: restoreDeltas.map((d) => ({ ...d, humanReadable: `Restored ${d.field} to prior verified value` })),
						evidence: restored.fieldEvidence || [],
					});

					const casLock = locks.hasSchemeLock ? { claimId, fence } : null;
					if (typeof store.saveScholarshipWithCas === "function") {
						const casRes = await store.saveScholarshipWithCas(restored, {
							expectedId: scholarship.id,
							expectedReviewVersion: scholarship.reviewVersion ?? 0,
							expectedDataHash: scholarship.dataHash ?? null,
							expectedExists: true,
							lock: casLock,
						});
						if (!casRes.ok) {
							throw new ReviewError(409, "CONCURRENT_SCHOLARSHIP_MODIFICATION", "Scholarship record was modified concurrently before rejection restore.");
						}
						savedScholarship = casRes.doc;
					} else {
						savedScholarship = await store.saveScholarship(restored);
					}
					didRestoreScholarship = true;
					locks.consumeSchemeLock();
					try { await clearCache(); } catch {}
				}

				locks.stopHeartbeat();
				await locks.assertActiveFence();
				const auditEntry = {
					action: "rejected",
					...reviewer,
					reason,
					requestId,
					requestDigest,
					proposalHash: issue.proposal?.proposalHash ?? null,
					changesSummary: didRestoreScholarship
						? "Rejected conflicting update and restored trusted published baseline."
						: "Rejected unverified proposal; preserved previously trusted data.",
					deltas: clone(restoreDeltas),
					scholarshipVersionId: restoredVersion?.id || null,
					eligibilityVersionId: restoredEligibilityVersion?.id || null,
					at,
				};

				updatedIssue = await store.updateIssueReview(targetIssueId, {
					filter: {
						status: { $in: ["open", "acknowledged"] },
						...(store.claimIssueReview ? { "reviewClaim.claimId": claimId, reviewFence: fence } : {}),
					},
					set: {
						status: "rejected",
						resolvedAt: at,
						lastRejectedHash: issue.proposal?.proposalHash ?? null,
						reviewClaim: null,
						review: {
							decision: "rejected",
							decidedAt: at,
							decidedBy: reviewer,
							reason,
							requestId,
							requestDigest,
							scholarshipVersionId: restoredVersion?.id || null,
							eligibilityVersionId: restoredEligibilityVersion?.id || null,
						},
					},
					pushAudit: auditEntry,
				});
				if (!updatedIssue) {
					throw new ReviewError(409, "ISSUE_ALREADY_DECIDED", "This issue was already modified by another administrator.");
				}
			} catch (err) {
				if (didRestoreScholarship && scholarship) {
					await store.saveScholarship(hydrateRecordDates(clone(scholarship))).catch(() => {});
				}
				throw err;
			} finally {
				await locks.releaseAll();
			}

			return {
				idempotent: false,
				issue: updatedIssue,
				scholarship: summarizeScholarshipState(savedScholarship),
				scholarshipVersionId: restoredVersion?.id || null,
				eligibilityVersionId: restoredEligibilityVersion?.id || null,
			};
		},

		async holdIssue({ issueId, actor, body = {} }) {
			const reviewer = actorInfo(actor);
			const parsed = holdBodySchema.safeParse(body);
			if (!parsed.success) {
				throw new ReviewError(400, "INVALID_REVIEW_INPUT", parsed.error.issues[0]?.message || "Invalid hold note.", parsed.error.issues);
			}
			const { requestId = null, reason, concurrency } = parsed.data;
			const requestDigest = computeRequestDigest("hold", { reason });
			const issue = await store.getIssueById(issueId);
			if (!issue) throw new ReviewError(404, "ISSUE_NOT_FOUND", "Ingestion issue was not found.");

			const priorReq = requestId ? issue.auditTrail?.find((e) => e.requestId === requestId) : null;
			if (priorReq) {
				if (priorReq.action !== "kept_under_review" || (priorReq.requestDigest && priorReq.requestDigest !== requestDigest)) {
					throw new ReviewError(409, "IDEMPOTENCY_KEY_REUSE", "This requestId was already used with a different review action or payload.");
				}
				return { idempotent: true, issue };
			}
			if (!["open", "acknowledged"].includes(issue.status)) {
				throw new ReviewError(409, "ISSUE_ALREADY_DECIDED", `Cannot hold an issue already marked "${issue.status}".`);
			}

			const scholarship = issue.schemeKey ? await store.getScholarship(issue.schemeKey) : null;
			await validateConcurrency({ issue, scholarship, concurrency });

			const at = now();
			const targetIssueId = String(issue.id || issue._id);
			const claimId = crypto.randomUUID();
			const claimed = await (store.claimIssueReview
				? store.claimIssueReview(targetIssueId, { claimId, requestId, at })
				: Promise.resolve(issue));
			if (!claimed) {
				throw new ReviewError(409, "ISSUE_ALREADY_DECIDED", "Another review action is already in progress or completed for this issue.");
			}

			const auditEntry = {
				action: "kept_under_review",
				...reviewer,
				reason,
				requestId,
				requestDigest,
				proposalHash: issue.proposal?.proposalHash ?? null,
				changesSummary: "Kept under review; publication state unchanged.",
				at,
			};

			let updatedIssue;
			try {
				updatedIssue = await store.updateIssueReview(targetIssueId, {
					filter: {
						status: { $in: ["open", "acknowledged"] },
						...(store.claimIssueReview ? { "reviewClaim.claimId": claimId } : {}),
					},
					set: {
						status: "acknowledged",
						reviewClaim: null,
						review: {
							decision: "kept_under_review",
							decidedAt: at,
							decidedBy: reviewer,
							reason,
							requestId,
							requestDigest,
						},
					},
					pushAudit: auditEntry,
				});
				if (!updatedIssue) {
					throw new ReviewError(409, "ISSUE_ALREADY_DECIDED", "This issue was already modified by another administrator.");
				}
			} catch (err) {
				if (store.releaseIssueReviewClaim) {
					await store.releaseIssueReviewClaim(targetIssueId, claimId).catch(() => {});
				}
				throw err;
			}

			return {
				idempotent: false,
				issue: updatedIssue,
				scholarship: summarizeScholarshipState(scholarship),
			};
		},

		async verifyEvidenceQuote(rawBody = {}) {
			const verifySchema = z.strictObject({
				sourceId: z.string().trim().max(100).optional(),
				snapshotId: z.string().trim().min(1).max(64),
				quote: z.string().trim().min(3).max(2000),
				field: z.string().trim().min(1).max(80).default("eligibility"),
			});
			const parsed = verifySchema.safeParse(rawBody);
			if (!parsed.success) {
				throw new ReviewError(400, "INVALID_REVIEW_INPUT", "Invalid evidence verification payload.", parsed.error.issues);
			}
			const { sourceId, snapshotId, quote, field } = parsed.data;
			const snap = await store.getSnapshot(snapshotId);
			if (!snap) throw new ReviewError(404, "SNAPSHOT_NOT_FOUND", "Source snapshot not found.");
			const source = sourceMap.get(sourceId || snap.sourceId) || null;
			if (!verifySnapshotDomain(snap.url, source)) {
				throw new ReviewError(422, "UNTRUSTED_SNAPSHOT_SOURCE", "Snapshot domain is not allowed.");
			}
			const built = makeEvidence(snap, quote, { field, locator: "Admin-verified official clause" });
			if (!built || !verifyEvidence(built, snap).ok) {
				return { valid: false, reason: "quote_not_found_in_snapshot", evidence: null };
			}
			return { valid: true, reason: null, evidence: built };
		},
	};
}
