/**
 * Converts catalogue documents into one consistent record: identity, amount, dates, source
 * and criteria, each traceable to official text. Nothing is filled in when a source is silent.
 */
import { createHash } from 'node:crypto';
import { computeStatus } from '../../pipeline/core/status.js';
import { formatIstDate } from '../../pipeline/core/time.js';
import { CRITERIA_VERSION, deriveCriteria } from '../../engine/eligibilityCriteria.js';
import { departmentInEnglish } from '../../engine/eligibilityLexicon.js';
import { schemeIdentity } from '../navigator/candidateQualification.js';
import { assessCycle } from '../../engine/academicCycle.js';
import { isGone, linkRevision } from '../../links/goneLinks.js';
import { applicationLink, isOfficialHost, safeUrl, verificationSource } from '../../engine/officialLink.js';
export { safeUrl };

const compact = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim();
const inr = value => `₹${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** How often the money is paid, in the applicant's terms. */
export const FREQUENCY = { yearly: 'Every year', monthly: 'Every month', 'one-time': 'Once', total: 'In total, over the course' };
const PERIOD_WORDS = { yearly: ' a year', monthly: ' a month', 'one-time': ', one time', total: ' in total' };
const MONEY = /(?:(?:\brs\.?|₹|\binr)\s*([\d][\d,]*(?:\.\d+)?)\s*(?:\/-)?|\b([\d][\d,]*(?:\.\d+)?)\s*\/-)\s*(lakhs?|lacs?|crores?)?/gi;
function periodNear(text, start, end) {
	const after = text.slice(end, end + 55).split(/[;]|(?:\brs\.?|₹)/i)[0], before = text.slice(Math.max(0, start - 30), start);
	for (const part of [after, before]) {
		if (/\bper\s+month\b|\/\s*month\b|\bp\.?\s?m\b\.?|\bmonthly\b|\ba\s+month\b/i.test(part)) return 'monthly';
		if (/\bper\s+(?:annum|year)\b|\bannum\b|\bannual(?:ly)?\b|\bp\.?\s?a\b\.|\byearly\b|\/\s*year\b|\b(?:a|each|every)\s+year\b/i.test(part)) return 'yearly';
		if (/\bone[\s-]*time\b|\blump\s?sum\b|\bonce\b/i.test(part)) return 'one-time';
	}
	return null;
}

/** Money figures in official benefit wording. Income limits quoted alongside are not awards. */
export function readAwardFigures(quotes) {
	const monthlyTable = quotes.some(item => /(?:rs\.?|₹)\s*\/\s*month/i.test(item.quote)), figures = [];
	for (const item of quotes) {
		const text = compact(item.quote);
		for (const match of text.matchAll(MONEY)) {
			const before = text.slice(Math.max(0, match.index - 70), match.index);
			if (/\b(?:income|ceiling|earning)s?\b[^.;]*$/i.test(before)) continue;
			const unit = /^l/i.test(match[3] ?? '') ? 1e5 : /^c/i.test(match[3] ?? '') ? 1e7 : 1;
			const value = Number((match[1] ?? match[2]).replaceAll(',', '')) * unit;
			if (!(value >= 50 && value <= 1e8)) continue;
			figures.push({ value, period: periodNear(text, match.index, match.index + match[0].length) ?? (monthlyTable ? 'monthly' : null), item });
		}
	}
	return figures;
}

const yearlyValue = (value, period, months) => period === 'monthly' ? value * (months || 12) : value;
const award = ({ min, max, period, months = null, display, basis, evidence = null, varies = false }) => ({ min, max, period, frequency: FREQUENCY[period] ?? null, display, varies, basis, evidence, yearly: yearlyValue(max, period, months), ...(months ? { months } : {}) });

export function describeAmount(scheme) {
	const evidenceFor = item => item ? { quote: compact(item.quote).slice(0, 400), url: item.url ?? null, page: item.page ?? null, section: item.locator ?? null, checkedAt: item.fetchedAt ?? null, snapshotId: item.snapshotId ? String(item.snapshotId) : null, authorityTier: item.authorityTier ?? null } : null;
	const quotes = (scheme.fieldEvidence ?? []).filter(item => ['amount', 'benefits'].includes(item.field) && compact(item.quote));
	const stored = scheme.amount;
	if (stored) {
		const options = (stored.options ?? []).filter(item => item.value > 0), values = options.length ? options.map(item => item.value) : stored.value > 0 ? [stored.value] : [];
		const periods = [...new Set(options.map(item => item.period))], period = periods.length > 1 ? null : periods[0] ?? stored.period ?? null;
		const display = stored.displayString || (values.length ? `${[...new Set([Math.min(...values), Math.max(...values)])].map(inr).join('–')}${PERIOD_WORDS[period] ?? ''}` : null);
		if (display) return award({ min: values.length ? Math.min(...values) : null, max: values.length ? Math.max(...values) : null, period, months: stored.months ?? null, display: compact(display).slice(0, 160), varies: values.length > 1, basis: 'recorded', evidence: evidenceFor(quotes[0]) });
	}
	const source = quotes.some(item => item.field === 'amount') ? quotes.filter(item => item.field === 'amount') : quotes;
	const figures = readAwardFigures(source);
	if (!figures.length) return null;
	const periods = [...new Set(figures.map(item => item.period))];
	const values = [...new Set(figures.map(item => item.value))].sort((a, b) => a - b), one = values.length === 1;
	const named = periods.filter(Boolean), period = named.length === 1 && (one || periods.length === 1) ? named[0] : null;
	const months = period === 'monthly' ? Number(compact(figures[0].item.quote).match(/\b(?:for|x)\s*\(?(\d{1,2})\)?\s*months?\b/i)?.[1]) || null : null;
	const comparable = one || periods.length === 1;
	const display = one ? `${inr(values[0])}${PERIOD_WORDS[period] ?? ''}` : comparable ? `${inr(values[0])}–${inr(values.at(-1))}${PERIOD_WORDS[period] ?? ''}` : 'Several rates, see the official text';
	const largest = figures.reduce((best, item) => yearlyValue(item.value, item.period, months) > yearlyValue(best.value, best.period, months) ? item : best);
	return { ...award({ min: values[0], max: values.at(-1), period, months, display, varies: !one, basis: 'official_text', evidence: evidenceFor(largest.item) }), yearly: yearlyValue(largest.value, largest.period, months) };
}

export function describeDeadline(scheme, now) {
	const cycle = scheme.currentCycle ?? null, status = computeStatus(scheme, now), session = assessCycle(scheme, now);
	const olderRound = session.phase === 'previous' ? session.session : null;
	const label = olderRound ? `No ${session.currentSession} notice found` : { open: 'Open', closing_soon: 'Closing soon', upcoming: 'Opens soon', closed: 'Closed', unknown: 'Dates not confirmed' }[status.status];
	return { status: status.status, label, opensAt: cycle?.opensAt ?? null, closesAt: cycle?.closesAt ?? null,
		daysLeft: ['open', 'closing_soon'].includes(status.status) && cycle?.closesAt ? Math.max(0, Math.ceil((new Date(cycle.closesAt) - now) / 86400000)) : null,
		text: cycle?.closesAt ? formatIstDate(new Date(cycle.closesAt)) : null,
		reason: ['previous', 'announced', 'undated'].includes(session.phase) && !cycle?.hasConflict ? session.notice : status.reason, olderRound,
		renewalOnly: cycle?.applicationType === 'renewal', conflict: cycle?.hasConflict === true, academicYear: cycle?.academicYear ?? null };
}

const PROVIDER_TYPES = { Government: 'Government', Institution: 'University or institution', 'NGO / Trust': 'Foundation or trust', Corporate: 'Company', 'Corporate CSR': 'Company' };
const SHORT_LEVEL = { 'Class 10': 'school', 'Class 12': 'Class 11–12', Diploma: 'diploma', UG: 'undergraduate', PG: 'postgraduate', PhD: 'research' };

/** A short English line for titles published only in a regional script, built from recognised facts. */
function englishSummary(title, derived) {
	const letters = title.match(/\p{L}/gu) ?? [];
	if (letters.filter(letter => /\p{Script=Latin}/u.test(letter)).length > letters.length / 2) return null;
	const value = field => derived.criteria.find(item => item.field === field && !item.indicative), parts = [];
	const category = value('casteCategory'), level = value('educationLevel'), income = value('familyIncome');
	if (category) parts.push([...category.value, ...(category.communities ?? [])].join(', '));
	if (value('isMinority')) parts.push('minority community');
	if (value('gender')?.value === 'Female') parts.push('women');
	if (value('hasDisability')?.value) parts.push('students with a disability');
	if (level) parts.push(level.value.length > 3 ? (level.value.includes('Class 12') ? 'post-matric' : 'college and higher study') : level.value.map(item => SHORT_LEVEL[item]).join('/'));
	const circumstances = derived.confirm.filter(item => item.kind === 'circumstance').map(item => item.label.toLowerCase());
	const detail = [...parts, ...circumstances, ...(income ? [income.label.toLowerCase()] : [])];
	if (!detail.length && !derived.benefit) return null;
	return `${derived.benefit ?? 'Support'}${derived.merit ? ' for high-scoring students' : ''}${detail.length ? `: ${detail.join(', ')}` : ''}`;
}

/** Moves repeated quotations into one table and leaves positions behind. */
function internEvidence(derived, extra) {
	const table = [], keys = new Map();
	const intern = evidence => {
		if (!evidence || typeof evidence === 'number') return evidence ?? null;
		const key = `${evidence.url}|${evidence.quote}`;
		if (!keys.has(key)) { keys.set(key, table.length); table.push({ ...evidence, quote: evidence.quote.slice(0, 420) }); }
		return keys.get(key);
	};
	const walk = item => ({ ...item, evidence: intern(item.evidence), ...(item.relaxation ? { relaxation: intern(item.relaxation) } : {}), ...(item.variants ? { variants: item.variants.map(walk) } : {}) });
	const { tree, ...rest } = derived;
	return { derived: { ...rest, criteria: derived.criteria.map(walk), confirm: derived.confirm.map(walk), notes: derived.notes.map(({ kind, text, evidence }) => ({ kind, text, page: evidence?.page ?? null })), tree: Boolean(tree) }, amount: extra ? { ...extra, evidence: intern(extra.evidence) } : null, evidence: table };
}

export function buildRecord(scheme, snapshot, now) {
	const derived = deriveCriteria(scheme, snapshot), title = compact(scheme.title);
	const { derived: criteria, amount, evidence } = internEvidence(derived, describeAmount(scheme));
	const value = field => derived.criteria.find(item => item.field === field && !item.indicative)?.value ?? null;
	const links = scheme.officialLinks ?? {}, apply = applicationLink(scheme);
	const pages = [links.detailUrl, scheme.sourceUrl, links.listingUrl].map(safeUrl).filter(Boolean), detailUrl = pages.find(url => !isGone(url)) ?? pages[0] ?? null;
	return {
		id: String(scheme._id), slug: scheme.slug ?? null, title, englishSummary: englishSummary(title, derived), provider: compact(scheme.organization) || 'Provider not recorded', providerEnglish: departmentInEnglish(scheme.organization),
		providerType: PROVIDER_TYPES[scheme.sourceType] ?? 'Government', states: value('state'), levels: value('educationLevel'), benefit: derived.benefit, merit: derived.merit,
		description: compact(scheme.summary || scheme.description).slice(0, 500) || null, amount, deadline: describeDeadline(scheme, now), cycle: assessCycle(scheme, now), criteria, evidence,
		documents: (scheme.requiredDocuments ?? []).map(item => ({ name: item.name, mandatory: item.mandatory !== false, cited: item.verificationStatus === 'source_cited' })).slice(0, 20),
		source: { tier: scheme.authorityTier ?? null, verifiedAt: scheme.freshness?.lastVerifiedAt ?? null, stale: computeStatus(scheme, now).stale, detailUrl, guidelinesUrl: isGone(links.guidelinesUrl) ? null : safeUrl(links.guidelinesUrl), applyUrl: apply?.url ?? null, apply, verification: verificationSource(scheme) },
		identity: schemeIdentity(scheme), alternates: [], conflicts: [],
		...(scheme.ruleTree ? { reviewed: { ruleTree: scheme.ruleTree, provenanceQuotes: scheme.provenanceQuotes ?? [], title: scheme.title, state: scheme.state } } : {}),
	};
}

/** In-process cache. Keys include the scheme version, the guideline text and the derivation version. */
export function createRecordCache(limit = 1500) {
	const entries = new Map();
	return {
		key(scheme, version, now) {
			// Dates move a record between open and closed, so the day is part of the key.
			return createHash('sha1').update([scheme._id, scheme.dataHash ?? '', scheme.reviewVersion ?? 0, scheme.updatedAt ? new Date(scheme.updatedAt).getTime() : '', scheme.freshness?.lastVerifiedAt ? new Date(scheme.freshness.lastVerifiedAt).getTime() : '', version?.textHash ?? '', CRITERIA_VERSION, linkRevision(), Math.floor(now.getTime() / 3600000)].join('|')).digest('hex');
		},
		get(key) { const value = entries.get(key); if (value) { entries.delete(key); entries.set(key, value); } return value ? structuredClone(value) : null; },
		set(key, value) { entries.set(key, structuredClone(value)); if (entries.size > limit) entries.delete(entries.keys().next().value); },
		get size() { return entries.size; },
	};
}

const COVERAGE = { conditions_read: 2, recorded_rules: 1, headline_only: 0 };
const richness = record => COVERAGE[record.criteria.coverage] * 20 + record.criteria.criteria.length * 2 + (record.amount ? 5 : 0) + (record.deadline.status === 'unknown' ? 0 : 8) + Math.max(0, 5 - (record.source.tier ?? 5)) + (record.source.stale ? 0 : 1);
const overlap = (a, b) => !a || !b || a.some(value => b.includes(value));
/** How much a record says about the present round. A listing with live dates speaks for the same scheme listed elsewhere without them. */
const currency = record => ({ open: 5, upcoming: 4, closed: 3, announced: 2, undated: 1, previous: 0 }[record.cycle.phase] ?? 0);
const alternate = record => ({ id: record.id, title: record.title, provider: record.provider, url: record.source.applyUrl, guidelinesUrl: record.source.guidelinesUrl });

function absorb(winner, other) {
	winner.alternates.push(alternate(other), ...other.alternates);
	if (!winner.amount && other.amount) { winner.evidence.push(...(other.amount.evidence === null ? [] : [other.evidence[other.amount.evidence]])); winner.amount = { ...other.amount, evidence: other.amount.evidence === null ? null : winner.evidence.length - 1 }; }
	const a = winner.deadline.closesAt, b = other.deadline.closesAt;
	if (a && b && Math.abs(new Date(a) - new Date(b)) > 36e5) winner.conflicts.push({ field: 'deadline', label: 'Closing date', values: [formatIstDate(new Date(a)), formatIstDate(new Date(b))] });
	else if (currency(other) > currency(winner)) { winner.deadline = other.deadline; winner.cycle = other.cycle; if (other.source.apply?.kind === 'apply') Object.assign(winner.source, { apply: other.source.apply, applyUrl: other.source.applyUrl }); }
	const income = record => record.criteria.criteria.find(item => item.field === 'familyIncome');
	const own = income(winner), theirs = income(other);
	if (own && theirs && (own.value !== theirs.value || own.operator !== theirs.operator)) winner.conflicts.push({ field: 'familyIncome', label: 'Income limit', values: [own.label, theirs.label] });
}

/**
 * Merges listings of the same scheme. Two records match only when provider, name and state agree.
 * A listing without a level joins every level-specific record of the same scheme.
 */
export function mergeDuplicates(records) {
	const groups = new Map();
	for (const record of records) {
		const { provider, core } = record.identity;
		const key = core ? `${provider}|${core}` : record.id;
		groups.set(key, [...(groups.get(key) ?? []), record]);
	}
	const merged = [];
	for (const group of groups.values()) {
		if (group.length === 1) { merged.push(group[0]); continue; }
		const kept = [];
		for (const record of [...group].sort((a, b) => Number(a.identity.level === 'any') - Number(b.identity.level === 'any') || richness(b) - richness(a) || (a.id < b.id ? -1 : 1))) {
			const same = kept.filter(other => (other.identity.level === record.identity.level || record.identity.level === 'any') && overlap(other.levels, record.levels) && overlap(other.states, record.states));
			if (same.length) for (const other of same) absorb(other, record); else kept.push(record);
		}
		merged.push(...kept);
	}
	return merged;
}
