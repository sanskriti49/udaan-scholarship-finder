/**
 * Deterministic selection and ordering. Every component is returned with the result so the
 * order can be explained and tested; no model is involved.
 *
 * Selection comes first and is not a matter of points. A scheme is recommended only when it can
 * be applied for in the present round, nothing rules the applicant out, and it states at least one
 * condition of its own that fits or that one more answer would settle. No score can lift a closed or older round back into the list.
 */
const TIER = { eligible: 100, needs_info: 50, ineligible: 0 };
/** How far a listing supports applying in the current session. */
const ROUND = { open: 30, upcoming: 18, announced: 12, undated: 0, closed: -60, previous: -60 };
/** How strongly meeting a condition shows a scheme was meant for this applicant. */
const SPECIFIC = { casteCategory: 9, hasDisability: 9, isMinority: 9, circumstances: 9, gender: 6, state: 6, stream: 8, educationLevel: 6, familyIncome: 4, percentage: 3, cgpa: 3, studyYear: 5, age: 1 };
/** Conditions that reserve a scheme for a group. Until the applicant says they belong to it, the scheme is a possibility, not a match. */
const RESERVED = new Set(['casteCategory', 'hasDisability', 'isMinority', 'circumstances', 'gender']);
const PROVIDER_OF = { Government: 'government', 'University or institution': 'institution', Company: 'company', 'Foundation or trust': 'foundation' };

/** Groups a scheme is reserved for that the applicant has not confirmed belonging to. */
const RENEWAL = { field: 'renewal', label: 'Renewals only', requirement: 'You already receive this scholarship. This round only accepts renewals' };
export function dependsOn(assessment, cycle = null) {
	const seen = new Set();
	const groups = assessment.checks.filter(item => item.status === 'unknown' && (RESERVED.has(item.field) && !item.indicative || item.kind === 'institution' || item.field === 'studyYear' && item.yours))
		.filter(item => !seen.has(item.requirement) && seen.add(item.requirement))
		.map(item => ({ field: item.field, label: item.name, requirement: item.requirement }));
	return cycle?.renewalOnly ? [RENEWAL, ...groups] : groups;
}

/** Why a scheme is or is not put forward. `reason` is null for a recommendation. */
export function selectResult(record, assessment, needs = {}) {
	if (assessment.status === 'ineligible') return { recommended: false, reason: 'not_eligible' };
	if (!record.cycle.available) return { recommended: false, reason: record.cycle.phase === 'closed' ? 'closed' : 'older_edition' };
	// Someone who asked for what is open now is not offered a listing that nothing ties to this session.
	if (needs?.openNow && record.cycle.phase === 'undated') return { recommended: false, reason: 'not_confirmed' };
	// Being listed on a state's portal says little about this applicant, and a bare name says nothing at all. A region named in the title does.
	const speaks = assessment.coverage === 'conditions_read' && assessment.checks.some(item => item.status === 'passed') || assessment.checks.some(item => item.field === 'state' && item.status === 'passed' && item.basis === 'title') || assessment.checks.some(item => !['state', 'eligibility'].includes(item.field) && (item.status === 'passed' || item.status === 'unknown' && item.missing === 'applicant' && !item.indicative));
	if (!speaks) return { recommended: false, reason: 'too_little_known' };
	return { recommended: true, reason: null };
}

/** How much of what the applicant said the official conditions actually ask for and accept. */
export function fitScore(assessment) {
	const passed = new Set(assessment.checks.filter(item => item.status === 'passed').map(item => item.field));
	return Math.min(36, [...passed].reduce((sum, field) => sum + (SPECIFIC[field] ?? 1), 0));
}

export function scoreResult(record, assessment, needs = {}) {
	const unknown = assessment.checks.filter(item => item.status === 'unknown'), reserved = dependsOn(assessment, record.cycle);
	const fit = fitScore(assessment);
	const personal = unknown.filter(item => item.unlikely || ['circumstance', 'institution', 'notified_institution'].includes(item.kind)).length;
	const certainty = { conditions_read: 10, recorded_rules: 6, headline_only: 0 }[assessment.coverage] - Math.min(14, personal * 7 + (unknown.length - personal) * 2);
	const source = Math.max(0, 6 - 2 * ((record.source.tier ?? 3) - 1)) - (record.source.stale ? 2 : 0);
	const round = ROUND[record.cycle.phase];
	const text = `${record.title} ${record.englishSummary ?? ''} ${record.description ?? ''} ${record.provider}`.toLowerCase();
	const asked = (needs.benefit && record.benefit === needs.benefit ? 8 : 0)
		+ (needs.providers?.length && needs.providers.includes(PROVIDER_OF[record.providerType]) ? 8 : 0)
		+ Math.min(6, (needs.terms ?? []).filter(term => text.includes(term)).length * 2);
	const components = { eligibility: TIER[assessment.status], fit, certainty, reserved: reserved.length ? -30 : 0, round, source, asked };
	return { score: Object.values(components).reduce((sum, value) => sum + value, 0), components, dependsOn: reserved, ...selectResult(record, assessment, needs) };
}

/** Fits what the applicant said, then schemes that hang on something they have not said, then those held back. */
const place = item => item.recommended ? (item.dependsOn?.length ? 1 : 0) : item.reason === 'not_eligible' ? 3 : 2;
export function rankResults(entries) {
	return [...entries].sort((a, b) => place(a) - place(b) || b.score - a.score
		|| new Date(a.record.deadline.closesAt ?? '9999-01-01') - new Date(b.record.deadline.closesAt ?? '9999-01-01')
		|| (b.record.amount?.yearly ?? 0) - (a.record.amount?.yearly ?? 0)
		|| a.record.title.localeCompare(b.record.title) || (a.record.id < b.record.id ? -1 : 1));
}
