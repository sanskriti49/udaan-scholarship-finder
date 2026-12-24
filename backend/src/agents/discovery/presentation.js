/** Turns ranked records into the response contract. Wording is assembled from checks, never generated. */
import { FIELD_LABELS } from '../../engine/eligibilityAssessment.js';
import { circumstance } from '../../engine/eligibilityLexicon.js';
import { LIMITS } from './contracts.js';

const REASON_ORDER = ['casteCategory', 'hasDisability', 'isMinority', 'circumstances', 'gender', 'state', 'stream', 'educationLevel', 'familyIncome', 'percentage', 'cgpa', 'studyYear', 'age'];
const joined = (items, limit) => items.slice(0, limit).join(', ') + (items.length > limit ? ` and ${items.length - limit} more` : '');
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

const ASKED_AS = { hasDisability: 'disability status', isMinority: 'minority status', circumstances: 'family circumstances', eligibility: 'answers to other conditions' };
function summarise(assessment) {
	const { checks, counts, coverage } = assessment;
	if (assessment.status === 'eligible') return `You meet ${counts.met === 1 ? 'the 1 condition' : `all ${counts.met} conditions`} Udaan could read from the official text.`;
	const names = status => [...new Set(checks.filter(item => item.status === status).map(item => item.name.toLowerCase()))];
	if (assessment.status === 'ineligible') return `Your details do not match: ${joined(names('failed'), 3)}.`;
	const met = counts.met ? `You meet ${plural(counts.met, 'condition')}. ` : '';
	const fromYou = [...new Set(checks.filter(item => item.status === 'unknown' && item.missing === 'applicant').map(item => ASKED_AS[item.field] ?? item.name.toLowerCase()))];
	if (fromYou.length) return `${met}To confirm, Udaan needs your ${joined(fromYou, 3)}.`;
	return coverage === 'headline_only' ? `${met}The full conditions are not available to Udaan, so check the official page.` : `${met}Some conditions need checking in the official text.`;
}

const reasonsFor = checks => REASON_ORDER.flatMap(field => checks.filter(item => item.field === field && item.status === 'passed').slice(0, 1)).slice(0, 4).map(item => ({ field: item.field, name: item.name, requirement: item.requirement, yours: item.yours }));

export function presentCard({ record, assessment, score, components }) {
	const evidence = [...record.evidence];
	const index = value => value && typeof value === 'object' ? evidence.push({ ...value, quote: String(value.quote).slice(0, 420) }) - 1 : value ?? null;
	const { identity, criteria, reviewed, evidence: table, ...rest } = record;
	const checks = assessment.checks.map(item => ({ ...item, evidence: index(item.evidence) }));
	return { ...rest, eligibility: { status: assessment.status, summary: summarise(assessment), coverage: assessment.coverage, counts: assessment.counts, checks, notes: assessment.notes, missingFromYou: assessment.missingFromYou },
		match: { score, components, reasons: reasonsFor(checks) }, evidence };
}

/** Which missing details would settle the most results, most useful first. */
export function usefulDetails(entries) {
	const fields = new Map(), circumstances = new Map(), communities = new Map();
	for (const { record, assessment } of entries) {
		if (assessment.status !== 'needs_info' || record.deadline.status === 'closed') continue;
		const missing = assessment.checks.filter(item => item.status === 'unknown' && item.missing === 'applicant');
		for (const field of new Set(missing.filter(item => item.yours === null && !['circumstances', 'eligibility'].includes(item.field)).map(item => item.field))) fields.set(field, (fields.get(field) ?? 0) + 1);
		for (const key of new Set(missing.flatMap(item => item.anyOf ?? []))) circumstances.set(key, (circumstances.get(key) ?? 0) + 1);
		for (const key of new Set(missing.flatMap(item => item.communities ?? []))) communities.set(key, (communities.get(key) ?? 0) + 1);
	}
	const sorted = map => [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
	return { fields: sorted(fields).map(([field, count]) => ({ field, label: FIELD_LABELS[field] ?? field, count })),
		circumstances: sorted(circumstances).map(([key, count]) => ({ key, label: circumstance(key).label, count })),
		communities: sorted(communities).map(([key, count]) => ({ key, label: key, count })) };
}

export function presentResponse({ applicant, interpretation, scope, lanes, entries, warnings, now, evaluated }) {
	const of = status => entries.filter(item => item.assessment.status === status);
	const relevant = [...of('eligible'), ...of('needs_info')].sort((a, b) => b.score - a.score), unsuitable = of('ineligible');
	const order = new Map(entries.map((entry, position) => [entry.record.id, position]));
	const shown = [...relevant.slice(0, LIMITS.results), ...unsuitable.slice(0, LIMITS.ineligibleResults)].sort((a, b) => order.get(a.record.id) - order.get(b.record.id));
	const failed = Object.values(lanes).filter(item => item.status === 'failed');
	return {
		status: failed.length || warnings.length ? 'partial' : 'complete', generatedAt: now.toISOString(), applicant, interpretation,
		counts: { eligible: of('eligible').length, needsInfo: of('needs_info').length, ineligible: unsuitable.length },
		results: shown.map(presentCard), hidden: { relevant: Math.max(0, relevant.length - LIMITS.results), ineligible: Math.max(0, unsuitable.length - LIMITS.ineligibleResults) },
		improve: usefulDetails(entries),
		coverage: { catalogueSize: scope?.catalogueSize ?? null, evaluated, otherStates: applicant.state ? scope?.otherStates ?? 0 : 0,
			searches: Object.values(lanes).map(({ id, label, status, count = 0, truncated = false }) => ({ id, label, status, count, truncated })) },
		warnings,
	};
}
