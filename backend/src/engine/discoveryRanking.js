import { evaluateEligibility, normalizeProfile } from "./ruleEvaluator.js";
import { RULE_FIELDS } from "./ruleSchema.js";
import { computeStatus } from "../pipeline/core/status.js";
import { assessEligibility } from "./eligibilityAssessment.js";
import { readProfile } from "../agents/discovery/applicant.js";

const tiers = { passed: 0, unknown: 1, failed: 2 };
const labels = { passed: "Looks like a fit", unknown: "Check if you fit", failed: "May not fit you" };
const fields = {
	state: "home state", educationLevel: "level of study", stream: "course",
	casteCategory: "category", familyIncome: "family income", cgpa: "CGPA",
	percentage: "marks", gender: "gender", hasDisability: "disability",
};
const time = value => value && Number.isFinite(new Date(value).getTime()) ? new Date(value).getTime() : Infinity;
const compareText = (a, b) => String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
const concise = text => text.length > 160 ? `${text.slice(0, 157)}…` : text;

export function hasDiscoveryProfile(rawProfile = {}) {
	const profile = normalizeProfile(rawProfile);
	return RULE_FIELDS.some(field => profile[field] != null && profile[field] !== "");
}

export function lexicalRelevance(scholarship, search = "") {
	const tokens = [...new Set(search.toLowerCase().split(/[\s-]+/).filter(Boolean))];
	return tokens.reduce((score, token) => score + [
		[scholarship.title, 10], [scholarship.organization, 6], [scholarship.tags?.join(" "), 5],
		[scholarship.category, 3], [scholarship.description, 1],
	].reduce((sum, [text, weight]) => sum + (String(text || "").toLowerCase().includes(token) ? weight : 0), 0), 0);
}

/** Judges a scheme by the conditions read from its official text, in the same shape as the rule engine. */
function evaluateConditions(applicant, record) {
	const { status, checks } = assessEligibility(applicant, { ...record.criteria, tree: null });
	const pick = wanted => checks.filter(check => check.status === wanted);
	return { checks, status: { eligible: "passed", ineligible: "failed", needs_info: "unknown" }[status],
		passedRules: pick("passed").map(check => ({ field: check.field, actual: check.yours })),
		failedRules: pick("failed").map(check => ({ field: check.field, required: check.requirement })),
		unknownRules: pick("unknown").filter(check => check.missing === "applicant").map(check => ({ field: check.field, required: check.requirement })) };
}

/**
 * Structured rules decide where they exist. Conditions read from official text cover schemes that have
 * none, and can still rule a scheme out. They never turn an uncertain result into a confident one.
 */
function evaluate(profile, applicant, scholarship, entry) {
	const evaluation = evaluateEligibility(profile, scholarship);
	if (!entry) return evaluation;
	const read = evaluateConditions(applicant, entry.record), { checks } = read;
	if (evaluation.status === "failed") return { ...evaluation, checks };
	if (read.status === "failed" || !scholarship.rules?.length && !scholarship.ruleTree) return read;
	// The recorded rules can be silent on something the official title makes plain, such as "in Schools".
	return { ...evaluation, checks, ...(evaluation.status === "passed" && checks.some(check => check.unlikely) ? { status: "unknown" } : {}) };
}

/** One place per scheme. The first version in the sorted list leads, so it is the one that suits this search best. */
function onePerScheme(items, catalogue) {
	const seen = new Set();
	return items.filter(({ scholarship }) => {
		const key = catalogue.familyKey(scholarship._id);
		if (!key) return true;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}

const CHECK_ORDER = ["unmet", "unlikely", "ask", "met", "unsure"];
/** What the scheme asks for, one condition a line, and how each compares with what the student has told us. */
export function conditionChecks(evaluation) {
	const lines = new Map();
	const add = (field, label, status) => { if (label && !lines.has(`${field}|${label}`)) lines.set(`${field}|${label}`, { field, name: fields[field] ?? null, label: concise(String(label)), status }); };
	for (const check of evaluation.checks ?? []) {
		// These say nothing specific about the scheme, so the details page covers them.
		if (check.field === "eligibility" && check.kind !== "studies_outside_state" || check.reason === "The official text Udaan read does not name a course level.") continue;
		add(check.field, check.requirement, check.status === "passed" ? "met" : check.status === "failed" ? "unmet" : check.unlikely ? "unlikely" : check.missing === "applicant" && !check.yours && fields[check.field] ? "ask" : "unsure");
	}
	const covered = new Set([...lines.values()].map(line => line.field));
	const rest = (rules, status) => { for (const rule of rules ?? []) if (fields[rule.field] && !covered.has(rule.field)) add(rule.field, rule.required || rule.description, status); };
	rest(evaluation.failedRules, "unmet");
	if (!evaluation.checks) { rest(evaluation.unknownRules, "ask"); rest(evaluation.passedRules?.filter(rule => rule.actual !== "Not specified"), "met"); }
	return [...lines.values()].sort((a, b) => CHECK_ORDER.indexOf(a.status) - CHECK_ORDER.indexOf(b.status));
}

function describe(evaluation, cycle, personalized) {
	const reasons = [];
	if (evaluation.status === "failed") {
		for (const rule of evaluation.failedRules.slice(0, 2)) {
			reasons.push(fields[rule.field]
				? `Your ${fields[rule.field]} doesn’t match what it asks for: ${concise(rule.required)}.`
				: "Your details don’t match its rules. Open it to see why.");
		}
	} else {
		const matched = [...new Set(evaluation.passedRules.filter(rule => rule.actual !== "Not specified" && fields[rule.field]).map(rule => fields[rule.field]))];
		if (personalized && matched.length) reasons.push(`Matches your ${matched.slice(0, 3).join(", ")}.`);
		const missing = [...new Set(evaluation.unknownRules.filter(rule => fields[rule.field]).map(rule => fields[rule.field]))];
		if (missing.length) reasons.push(`We still need your ${missing.slice(0, 3).join(", ")}.`);
		else if (evaluation.status === "unknown") reasons.push("Some of its rules aren’t clear yet. Check the official page.");
	}
	if (!personalized && !reasons.length) reasons.push("Add your details to see if you fit.");
	if (cycle.status === "closed") reasons.push("Applications have closed.");
	else if (!cycle.verified) reasons.push("Check the dates on the official website.");
	else if (cycle.status === "upcoming") reasons.push("Applications haven’t opened yet.");
	return reasons.slice(0, 3);
}

export function rankDiscovery(candidates, { profile = {}, search = "", sort = "relevance", status = "active", page = 1, limit = 12, now = new Date(), catalogue = null } = {}) {
	const personalized = hasDiscoveryProfile(profile);
	const wanted = new Set(String(status).split(","));
	const applicant = catalogue && personalized ? readProfile(profile) : {};
	const items = candidates.map(scholarship => {
		const live = scholarship.legacy
			? { status: scholarship.status || "unknown", reason: scholarship.statusReason, stale: scholarship.stale ?? true }
			: computeStatus(scholarship, now);
		const cycle = { ...live, verified: scholarship.verified === true && !scholarship.legacy && !live.stale && ["open", "closing_soon", "upcoming"].includes(live.status) };
		const evaluation = evaluate(profile, applicant, scholarship, catalogue?.entry(scholarship._id));
		const matched = new Set(evaluation.passedRules.filter(rule => rule.actual !== "Not specified").map(rule => rule.field));
		return { scholarship: { ...scholarship, status: live.status, statusReason: live.reason, stale: live.stale,
			discovery: { status: evaluation.status === "passed" ? "potentially_eligible" : evaluation.status === "failed" ? "known_mismatch" : "needs_verification",
				label: labels[evaluation.status], personalized, checks: personalized ? conditionChecks(evaluation) : [], reasons: describe(evaluation, cycle, personalized),
				caveat: "Based on the rules we have. The official website has the final word." } },
			tier: personalized ? tiers[evaluation.status] : 0,
			query: Number.isFinite(scholarship.score) ? scholarship.score : lexicalRelevance(scholarship, search),
			academic: Number(matched.has("educationLevel")) + Number(matched.has("stream")),
			domicile: Number(matched.has("state")), category: Number(matched.has("casteCategory")),
			cycle: live.status === "closed" ? 3 : cycle.verified ? live.status === "upcoming" ? 1 : 0 : 2,
			deadline: cycle.verified ? time(scholarship.currentCycle?.closesAt) : Infinity };
	}).filter(({ scholarship }) => {
		if (status === "all") return true;
		if (!status || status === "active") return scholarship.status !== "closed";
		return wanted.has(scholarship.status);
	});
	items.sort((a, b) => {
		let order = a.tier - b.tier;
		if (order) return order;
		const sa = a.scholarship, sb = b.scholarship;
		if (sort === "amount_high") order = (sb.amount?.value ?? -Infinity) - (sa.amount?.value ?? -Infinity);
		else if (sort === "amount_low") order = (sa.amount?.value ?? Infinity) - (sb.amount?.value ?? Infinity);
		else if (sort === "newest") order = (sa.freshness?.firstSeenAt ? -time(sa.freshness.firstSeenAt) : Infinity) - (sb.freshness?.firstSeenAt ? -time(sb.freshness.firstSeenAt) : Infinity);
		else if (sort === "trust") order = Number(sb.verified === true && !sb.stale) - Number(sa.verified === true && !sa.stale);
		else if (sort === "deadline") order = a.deadline - b.deadline;
		else if (sort === "relevance") order = b.query - a.query || (personalized ? b.academic - a.academic || b.domicile - a.domicile || b.category - a.category : 0);
		return order || a.cycle - b.cycle || a.deadline - b.deadline || compareText(sa.title, sb.title) || compareText(sa._id ?? sa.slug, sb._id ?? sb.slug);
	});
	const listed = catalogue ? onePerScheme(items, catalogue) : items;
	const total = listed.length;
	return { data: listed.slice((page - 1) * limit, page * limit).map(item => {
		const { score, _isClosed, _noDeadline, _noAmount, ...scholarship } = item.scholarship;
		return catalogue ? catalogue.present(scholarship) : scholarship;
	}), total, totalPages: Math.ceil(total / limit), currentPage: page, personalized };
}
