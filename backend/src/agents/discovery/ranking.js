/**
 * Deterministic ordering. Every component is returned with the result so the order can be
 * explained and tested; no model is involved.
 */
const TIER = { eligible: 100, needs_info: 50, ineligible: 0 };
const DEADLINE = { closing_soon: 15, open: 15, upcoming: 10, unknown: 5, closed: -60 };
/** How strongly meeting a condition shows a scheme was meant for this applicant. */
const SPECIFIC = { casteCategory: 9, hasDisability: 9, isMinority: 9, circumstances: 9, gender: 6, state: 6, stream: 6, educationLevel: 5, familyIncome: 4, percentage: 3, cgpa: 3, studyYear: 2, age: 1 };

export function scoreResult(record, assessment, needs = {}) {
	const passed = [...new Set(assessment.checks.filter(item => item.status === 'passed').map(item => item.field))];
	const unknown = assessment.checks.filter(item => item.status === 'unknown');
	const fit = Math.min(30, passed.reduce((sum, field) => sum + (SPECIFIC[field] ?? 1), 0));
	const personal = unknown.filter(item => item.unlikely || ['circumstance', 'institution', 'notified_institution'].includes(item.kind)).length;
	const certainty = { conditions_read: 10, recorded_rules: 6, headline_only: 0 }[assessment.coverage] - Math.min(14, personal * 7 + (unknown.length - personal) * 2);
	const source = Math.max(0, 6 - 2 * ((record.source.tier ?? 3) - 1)) - (record.source.stale ? 2 : 0);
	const deadline = DEADLINE[record.deadline.status] - (record.deadline.olderRound ? 10 : 0) - (record.deadline.renewalOnly ? 5 : 0);
	const text = `${record.title} ${record.englishSummary ?? ''} ${record.description ?? ''} ${record.provider}`.toLowerCase();
	const asked = (needs.benefit && record.benefit === needs.benefit ? 8 : 0)
		+ (needs.providers?.includes('company') && record.providerType === 'Company' || needs.providers?.includes('foundation') && record.providerType === 'Foundation or trust' ? 8 : 0)
		+ Math.min(6, (needs.terms ?? []).filter(term => text.includes(term)).length * 2);
	const components = { eligibility: TIER[assessment.status], fit, certainty, deadline, source, asked };
	return { score: Object.values(components).reduce((sum, value) => sum + value, 0), components };
}

export function rankResults(entries) {
	return [...entries].sort((a, b) => b.score - a.score
		|| new Date(a.record.deadline.closesAt ?? '9999-01-01') - new Date(b.record.deadline.closesAt ?? '9999-01-01')
		|| (b.record.amount?.yearly ?? 0) - (a.record.amount?.yearly ?? 0)
		|| a.record.title.localeCompare(b.record.title) || (a.record.id < b.record.id ? -1 : 1));
}
