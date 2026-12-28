import { readClauses } from "../../engine/eligibilityText.js";


const RUPEE = String.raw`(?:Rs\.?|₹|INR)`;
const NUMBER = String.raw`([0-9][0-9,]*(?:\.[0-9]+)?)`;

function lineBounds(text, index, length) {
	let start = text.lastIndexOf("\n", index - 1) + 1;
	let end = text.indexOf("\n", index + length);
	if (end === -1) end = text.length;
	if (end - start < 50 && end < text.length) {
		const next = text.indexOf("\n", end + 1);
		end = next === -1 ? text.length : next;
	}
	return { start, end };
}

function contextQuote(text, index, length) {
	const { start, end } = lineBounds(text, index, length);
	const raw = text.slice(start, end);
	const leading = raw.length - raw.trimStart().length;
	return { quote: raw.trim(), index: start + leading };
}

export function parseIndianNumber(raw) {
	if (raw === null || raw === undefined) return null;
	const cleaned = String(raw).replace(/,/g, "");
	if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
	const n = Number(cleaned);
	return Number.isFinite(n) ? n : null;
}

const PERIOD_MAP = [
	[/^(per\s+annum|p\.?\s*a\.?|per\s+year)$/i, "yearly"],
	[/^(per\s+month|p\.?\s*m\.?)$/i, "monthly"],
];

function normalizePeriod(raw) {
	const cleaned = String(raw || "").replace(/\s+/g, " ").trim();
	for (const [re, period] of PERIOD_MAP) if (re.test(cleaned)) return period;
	return null;
}

export function extractAmounts(text) {
	const re = new RegExp(
		String.raw`${RUPEE}\s*${NUMBER}\s*(?:\/-|\/)?\s*(per\s+annum|p\.\s?a\.|per\s+year|per\s+month)(?:\s+for\s+(\d{1,2})\s+months)?`,
		"gi",
	);
	const out = [];
	let m;
	while ((m = re.exec(text))) {
		const { start, end } = lineBounds(text, m.index, m[0].length);
		const line = text.slice(start, end);
		if (/income/i.test(line)) continue;
		const prefix = text.slice(start, m.index);
		const previousStart = text.lastIndexOf("\n", start - 2) + 1;
		if (/^\s*(?:not\s+)?(?:exceed(?:ing|s)?|more\s+than|less\s+than|below|up\s+to)\b/i.test(prefix) && /\bincome\b/i.test(text.slice(previousStart, start))) continue;
		if (/^\s*note\b/i.test(line)) continue;
		const value = parseIndianNumber(m[1]);
		const period = normalizePeriod(m[2]);
		if (value === null || !period) continue;
		const ctx = contextQuote(text, m.index, m[0].length);
		out.push({
			value,
			period,
			months: m[3] ? Number(m[3]) : null,
			quote: ctx.quote,
			index: ctx.index,
			matched: m[0],
		});
	}
	return out;
}

export function extractIncomeLimits(text) {
	const re = new RegExp(
		String.raw`income[^\n.;]{0,80}(?:\n[^\n.;]{0,60})?\s(not\s+(?:be\s+)?more\s+than|upto|up\s+to|not\s+exceed(?:ing)?|below|less\s+than\s+or\s+equal\s+to|less\s+than)\s*${RUPEE}\s*${NUMBER}\s*(lakhs?|lacs?)?`,
		"gi",
	);
	const out = [];
	let m;
	while ((m = re.exec(text))) {
		const base = parseIndianNumber(m[2]);
		if (base === null) continue;
		const value = m[3] ? Math.round(base * 100000) : base;
		const operator = /equal/i.test(m[1]) ? "LTE" : /below|less/i.test(m[1]) ? "LT" : "LTE";
		const ctx = contextQuote(text, m.index, m[0].length);
		out.push({ value, operator, quote: ctx.quote, index: ctx.index, matched: m[0] });
	}
	return out;
}

export function extractMinDisabilityPercent(text) {
	const re = /disability\s+of\s+not\s+less\s+than\s+(\d{2})\s*%/gi;
	const out = [];
	let m;
	while ((m = re.exec(text))) {
		const ctx = contextQuote(text, m.index, m[0].length);
		out.push({ value: Number(m[1]), quote: ctx.quote, index: ctx.index });
	}
	return out;
}

export function consolidate(candidates, keyFn = (c) => JSON.stringify([c.value, c.period ?? null, c.operator ?? null])) {
	const groups = new Map();
	for (const c of candidates) {
		const key = keyFn(c);
		if (!groups.has(key)) groups.set(key, c);
	}
	const distinct = [...groups.values()];
	return { distinct, agreed: distinct.length === 1 ? distinct[0] : null, conflicting: distinct.length > 1 };
}


export function schemeTypeFromTitle(title) {
	if (/\(\s*Merit Based Scheme\s*\)/i.test(title)) return "Merit based";
	if (/\(\s*Welfare Based Scheme\s*\)/i.test(title)) return "Welfare based";
	return null;
}

export function genderFromTitle(title) {
	if (/\b(girl|girls|women|woman|female)\b/i.test(title)) return "Female";
	return null;
}

export function levelFromTitle(title) {
	const t = String(title);
	if (/technical\s+diploma/i.test(t)) return "Diploma";
	if (/technical\s+degree/i.test(t)) return "UG";
	if (/under\s*graduate\s+and\s+post\s*graduate/i.test(t)) return null;
	if (/\bunder\s*graduate\b|\bundergrad\b/i.test(t)) return "UG";
	if (/\bnts-?ug\b/i.test(t)) return "UG";
	if (/\bnts-?pg\b|post\s*graduate/i.test(t)) return "PG";
	if (/\bdoctoral\b|\bpost[\s-]?doctoral\b/i.test(t)) return "PhD";
	if (/\bcsss\b|college\s+and\s+university\s+students/i.test(t)) return "UG";
	if (/\bpre[\s-]matric\b/i.test(t)) return "Class 10";
	if (/\bjrf\b|\bsrf\b|junior\s+research\s+fellowships?/i.test(t)) return "PhD";
	return null;
}

export function disabilityFromTitle(title) {
	return /specially\s+abled|with\s+disabilities|disabilit/i.test(title);
}

/**
 * Converts cited eligibility clauses into structured rules.
 *
 * Clauses are read by the same parser the Navigator uses. A clause becomes a rule only when it
 * is a plain requirement: mentions of a category in a relaxation, alternatives joined by "or",
 * limits that apply to one course level and limits that sources disagree on are left for the
 * evidence view instead of turning into a restriction.
 */
export function extractRulesFromEvidence(fieldEvidence = [], schemeKey = "scheme") {
	const cited = (fieldEvidence || []).filter((e) => e && (e.field === "eligibility" || e.field === "eligibility.exclusions") && typeof e.quote === "string" && e.quote.trim());
	const clauses = readClauses(cited.map((reference) => ({ quote: reference.quote, reference })));
	const inr = (value) => `₹${value.toLocaleString("en-IN")}`;
	const loosened = new Set(clauses.flatMap((clause) => clause.read?.loosens ?? []));
	const found = new Map(), tracks = new Set(clauses.map((clause) => clause.track).filter(Boolean));
	const inEveryTrack = (field) => tracks.size < 2 || new Set(clauses.filter((clause) => clause.track && clause.read?.criteria.some((criterion) => criterion.field === field)).map((clause) => clause.track)).size === tracks.size;
	for (const { kind, read, alternative, scope, reference } of clauses) {
		if (kind !== "requirement" || alternative || scope || reference.field !== "eligibility") continue;
		for (const criterion of read.criteria) {
			if (loosened.has(criterion.field) || criterion.communities?.length || criterion.alternative || !inEveryTrack(criterion.field)) continue;
			found.set(criterion.field, [...(found.get(criterion.field) ?? []), { criterion, reference }]);
		}
	}
	const describe = {
		familyIncome: ({ operator, value }) => ({ operator, targetValue: value,
			description: operator === "LT" ? `Annual family income must be below ${inr(value)}` : `Annual family income must not exceed ${inr(value)}`,
			failMessage: `Family income exceeds the official limit of ${inr(value)}` }),
		casteCategory: ({ value }) => ({ operator: "IN", targetValue: value, description: `Eligible categories stated in source: ${value.join(", ")}` }),
		state: ({ value }) => value.length === 1 ? { operator: "EQ", targetValue: value[0] === "Uttar Pradesh" ? "UP" : value[0], description: `${value[0]} domicile/residency required as stated in source` } : null,
		hasDisability: ({ value }) => value ? { operator: "BOOLEAN_MATCH", targetValue: true, description: "Documented disability status required as stated in source" } : null,
		gender: ({ value }) => value === "Female" ? { operator: "EQ", targetValue: "Female", description: "Restricted to female candidates as stated in source" } : null,
	};
	const rules = [], provenanceQuotes = [];
	for (const [field, matches] of found) {
		const variants = new Set(matches.map(({ criterion }) => JSON.stringify([criterion.operator, criterion.value])));
		const [{ criterion, reference }] = matches;
		if (variants.size > 1 || !describe[field] || (field === "familyIncome" && !["LT", "LTE"].includes(criterion.operator))) continue;
		const rule = describe[field](criterion);
		if (!rule) continue;
		const id = `${schemeKey}#clause_${field}`;
		rules.push({ id, field, ...rule, isMandatory: true, evidenceSnapshotId: reference.snapshotId ?? null });
		provenanceQuotes.push({ ruleId: id, sourceUrl: reference.url ?? null, quote: reference.quote, clause: reference.locator ?? null, page: reference.page ?? null, snapshotId: reference.snapshotId ?? null, verifiedAt: reference.fetchedAt ?? null });
	}
	return { rules, provenanceQuotes };
}

export function casteGroupsFromTitle(title) {
	const t = String(title);
	if (/\bfor\s+SC\s+students\b/i.test(t)) return ["SC"];
	if (/\bof\s+ST\s+students\b|schedule\s+tribe/i.test(t)) return ["ST"];
	return null;
}

export function tagsFromTitle(title) {
	const tags = new Set();
	if (genderFromTitle(title)) tags.add("Women");
	if (disabilityFromTitle(title)) tags.add("Disability");
	if (/\b(SC|ST|OBC|EBC|DNT)\b/i.test(title) || /schedule\s+tribe/i.test(title)) {
		tags.add("SC/ST/OBC");
		tags.add("SC / ST / OBC");
	}
	if (/\bNER\b|north\s+eastern/i.test(title)) tags.add("North East");
	if (/\bAICTE\b|technical|degree|diploma|engineering|energy/i.test(title)) {
		tags.add("Technical");
		tags.add("STEM");
		tags.add("Engineering");
	}
	if (/fellowship/i.test(title)) tags.add("Fellowship");
	if (/minority/i.test(title)) tags.add("Minority");
	if (/means|welfare|pre[\s-]matric|post[\s-]matric/i.test(title)) tags.add("Need based");
	if (/pre[\s-]matric/i.test(title)) tags.add("Class 10");
	if (/post[\s-]matric/i.test(title)) tags.add("Class 12");
	return [...tags];
}

const SCHEME_TYPE_SUFFIX = /\s*\(\s*(?:Merit|Welfare)\s+Based\s+Scheme\s*\)\s*$/i;

export function cleanTitle(title) {
	return String(title || "")
		.replace(SCHEME_TYPE_SUFFIX, "")
		.replace(/\s+/g, " ")
		.replace(/\(\s+/g, "(")
		.replace(/'S\b/g, "'s")
		.trim();
}
