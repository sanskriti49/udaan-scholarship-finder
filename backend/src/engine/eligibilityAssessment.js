/**
 * Compares one applicant with one derived criteria set.
 *
 * Verdicts: 'eligible' (every recorded condition is met and the provider's conditions
 * were actually read), 'ineligible' (a recorded condition is contradicted) and
 * 'needs_info' for everything else. Missing information never makes anyone ineligible.
 */
import { evaluateEligibility } from './ruleEvaluator.js';
import { circumstance, compareStream } from './eligibilityLexicon.js';

export const FIELD_LABELS = {
	educationLevel: 'Education level', studyYear: 'Year of study', stream: 'Course', state: 'Home state', gender: 'Gender', casteCategory: 'Category',
	isMinority: 'Minority community', familyIncome: 'Family income', percentage: 'Marks', cgpa: 'CGPA', age: 'Age', hasDisability: 'Disability', circumstances: 'Special circumstances', eligibility: 'Other conditions',
};
/** The examination an applicant has most recently completed, by current level. */
const LAST_EXAM = { 'Class 12': 'Class 10', Diploma: 'Class 10', UG: 'Class 12', PG: 'UG', PhD: 'PG' };
const present = value => value !== undefined && value !== null && value !== '';
const holds = (operator, actual, bound) => ({ LT: actual < bound, LTE: actual <= bound, GT: actual > bound, GTE: actual >= bound, EQ: actual === bound }[operator] ?? false);
const COMMUNITY_CATEGORIES = { DNT: ['OBC', 'SC', 'ST', 'General'], EBC: ['General', 'OBC'], Navbouddha: ['SC'], VJNT: ['OBC'], SBC: ['OBC'], SEBC: ['General', 'EWS', 'OBC'] };

export function formatApplicantValue(field, value) {
	if (!present(value)) return null;
	switch (field) {
		case 'familyIncome': return `₹${Number(value).toLocaleString('en-IN')} a year`;
		case 'percentage': return `${value}%`;
		case 'hasDisability': case 'isMinority': return value ? 'Yes' : 'No';
		case 'studyYear': return `Year ${value}`;
		case 'age': return `${value} years`;
		default: return String(value);
	}
}

function compareBound(criterion, actual) {
	const variants = criterion.variants ?? [criterion];
	const results = variants.map(item => holds(item.operator, actual, item.value));
	if (criterion.dependsOnLevel) return 'unknown';
	return results.every(Boolean) ? 'passed' : results.some(Boolean) ? 'unknown' : 'failed';
}

function compare(criterion, applicant) {
	const { field } = criterion, actual = applicant[field];
	if (field === 'casteCategory') {
		const communities = criterion.communities ?? [];
		if (communities.some(name => (applicant.communities ?? []).includes(name))) return { status: 'passed' };
		if (!present(actual)) return { status: 'unknown', missing: 'applicant' };
		if (criterion.value.includes(actual)) return { status: 'passed' };
		// A community certificate is separate from the category a profile records, so it is asked about, never assumed absent.
		if (communities.length && applicant.communitiesComplete !== true) {
			return { status: 'unknown', missing: 'applicant', communities, unlikely: !communities.some(name => COMMUNITY_CATEGORIES[name]?.includes(actual)), reason: `Confirm whether you hold a ${communities.join(' or ')} certificate.` };
		}
		return { status: 'failed' };
	}
	if (!present(actual)) return { status: 'unknown', missing: 'applicant' };
	switch (field) {
		case 'state':
			if (criterion.value.includes(actual)) return { status: 'passed' };
			return criterion.possible?.includes(actual) ? { status: 'unknown', missing: 'provider', reason: `The official wording also mentions ${criterion.possible.join(' and ')}. Check whether your area is covered.` } : { status: 'failed' };
		case 'educationLevel': return { status: criterion.value.includes(actual) ? 'passed' : 'failed' };
		case 'studyYear':
			if (criterion.lateral && actual === 2) return { status: 'unknown', missing: 'applicant', reason: 'Second-year students qualify only through lateral entry.' };
			return { status: criterion.value.includes(actual) ? 'passed' : 'failed' };
		case 'stream': return { status: { match: 'passed', mismatch: 'failed', unknown: 'unknown' }[compareStream(actual, criterion.value)], missing: 'applicant' };
		case 'percentage': {
			const exam = LAST_EXAM[applicant.educationLevel];
			if (criterion.exam && exam && criterion.exam !== exam) return { status: 'unknown', missing: 'applicant', reason: 'This limit is about a different examination from the marks you entered.' };
			return { status: compareBound(criterion, actual), missing: 'provider' };
		}
		case 'familyIncome': case 'cgpa': case 'age': return { status: compareBound(criterion, actual), missing: 'provider' };
		case 'gender': case 'hasDisability': case 'isMinority': return { status: actual === criterion.value ? 'passed' : 'failed' };
		default: return { status: 'unknown', missing: 'provider' };
	}
}

const BASIS = {
	recorded_rule: 'Official source, structured by Udaan', eligibility_text: 'Official eligibility wording', title: 'Official scheme title', description: 'Official description',
	organization: 'Administering department', catalogue: 'Official listing',
};

function checkCriterion(criterion, applicant) {
	const result = compare(criterion, applicant);
	let { status, missing, reason } = result;
	if (status === 'failed' && criterion.indicative) { status = 'unknown'; missing = 'provider'; result.unlikely = true; reason = 'Suggested by the department that runs it, not stated as a condition.'; }
	else if (status === 'failed' && criterion.alternative) { status = 'unknown'; missing = 'provider'; result.unlikely = true; reason = 'The official wording allows an alternative route. Check whether it covers you.'; }
	else if (status === 'failed' && criterion.relaxable) { status = 'unknown'; missing = 'provider'; result.unlikely = true; reason = 'You do not meet the general limit, but the official text mentions a relaxation or exemption.'; }
	else if (status === 'unknown' && criterion.conflict && present(applicant[criterion.field])) reason ??= criterion.dependsOnLevel ? 'The limit differs by class or course.' : 'Official sources state different limits.';
	return { field: criterion.field, name: FIELD_LABELS[criterion.field] ?? criterion.field, requirement: criterion.label, status,
		yours: formatApplicantValue(criterion.field, applicant[criterion.field]), basis: criterion.basis, basisLabel: BASIS[criterion.basis], evidence: criterion.evidence ?? null,
		...(status === 'unknown' ? { missing: missing ?? 'provider' } : {}), ...(reason ? { reason } : {}), ...(criterion.indicative ? { indicative: true } : {}), ...(status === 'unknown' && result.unlikely ? { unlikely: true } : {}), ...(status === 'unknown' && result.communities ? { communities: result.communities } : {}),
		...(criterion.conflict ? { conflict: (criterion.variants ?? []).map(({ operator, value, basis, evidence }) => ({ operator, value, basis: BASIS[basis], evidence: evidence ?? null })) } : {}) };
}

function checkConfirmation(item, applicant) {
	const base = { field: item.kind === 'circumstance' ? 'circumstances' : 'eligibility', name: item.kind === 'circumstance' ? FIELD_LABELS.circumstances : FIELD_LABELS.eligibility,
		kind: item.kind, requirement: item.label, basis: item.basis, basisLabel: BASIS[item.basis], evidence: item.evidence ?? null, yours: null };
	if (item.kind === 'studies_outside_state') {
		const { studyState, state } = applicant;
		if (!present(studyState) || !present(state)) return { ...base, name: 'Where you study', status: 'unknown', missing: 'applicant' };
		return { ...base, name: 'Where you study', status: studyState === state ? 'failed' : 'passed', yours: `Studying in ${studyState}` };
	}
	if (item.kind !== 'circumstance') return { ...base, status: 'unknown', missing: 'provider' };
	const own = applicant.circumstances ?? [];
	const matched = item.anyOf.find(key => own.includes(key));
	if (matched) return { ...base, status: 'passed', yours: circumstance(matched).label, anyOf: item.anyOf };
	return applicant.circumstancesComplete === true && item.basis !== 'organization' ? { ...base, status: 'failed', yours: 'Not selected', anyOf: item.anyOf } : { ...base, status: 'unknown', missing: 'applicant', anyOf: item.anyOf };
}

function treeChecks(scheme, applicant) {
	const result = evaluateEligibility(applicant, { ...scheme, rules: [], dataQuality: null });
	const convert = (rule, status) => ({ field: rule.field, name: FIELD_LABELS[rule.field] ?? 'Eligibility route', requirement: rule.required || rule.description, status, yours: rule.actual === 'Not specified' ? null : rule.actual,
		basis: 'recorded_rule', basisLabel: BASIS.recorded_rule, evidence: rule.citation?.quote && rule.citation?.sourceUrl ? { quote: rule.citation.quote, url: rule.citation.sourceUrl, page: rule.citation.page ?? null, section: rule.citation.clause ?? null, checkedAt: rule.citation.verifiedAt ?? null, snapshotId: null, authorityTier: null } : null,
		...(status === 'unknown' ? { missing: rule.field === 'eligibility' ? 'provider' : 'applicant' } : {}) });
	return { status: result.status, checks: [...result.failedRules.map(rule => convert(rule, 'failed')), ...result.unknownRules.map(rule => convert(rule, 'unknown')), ...result.passedRules.map(rule => convert(rule, 'passed'))] };
}

const ORDER = { failed: 0, unknown: 1, passed: 2 };

export function assessEligibility(applicant, derived, scheme = null) {
	const inScope = item => !item.scope || !applicant.educationLevel || item.scope.includes(applicant.educationLevel);
	const tree = derived.tree && scheme ? treeChecks(scheme, applicant) : null;
	const covered = new Set(tree?.checks.map(item => item.field));
	const criteria = derived.criteria.filter(item => inScope(item) && !covered.has(item.field));
	const checks = [...(tree?.checks ?? []), ...criteria.map(item => {
		const check = checkCriterion(item, applicant);
		return item.scope && !applicant.educationLevel ? { ...check, status: 'unknown', missing: 'applicant', reason: 'This limit applies to one course level only.' } : check;
	}), ...derived.confirm.filter(inScope).map(item => checkConfirmation(item, applicant))];
	// A text that never says which students it covers cannot confirm that it covers this one.
	if (!checks.some(item => ['educationLevel', 'studyYear'].includes(item.field)) && derived.coverage === 'conditions_read' && !checks.some(item => item.status === 'failed') && !tree) {
		checks.push({ field: 'educationLevel', name: FIELD_LABELS.educationLevel, requirement: 'Course level covered by the scheme', status: 'unknown', yours: formatApplicantValue('educationLevel', applicant.educationLevel), basis: 'eligibility_text', basisLabel: BASIS.eligibility_text, evidence: null, missing: 'provider', reason: 'The official text Udaan read does not name a course level.' });
	}
	const failed = tree?.status === 'failed' || checks.some(item => item.status === 'failed' && !tree?.checks.includes(item));
	const unsettled = tree?.status === 'unknown' || checks.some(item => item.status === 'unknown' && !tree?.checks.includes(item));
	const passed = checks.filter(item => item.status === 'passed');
	const status = failed ? 'ineligible' : !unsettled && passed.length && derived.coverage === 'conditions_read' ? 'eligible' : 'needs_info';
	const fromYou = [...new Set(checks.filter(item => item.status === 'unknown' && item.missing === 'applicant').map(item => item.field))];
	return { status, coverage: derived.coverage, checks: checks.sort((a, b) => ORDER[a.status] - ORDER[b.status]), notes: derived.notes,
		counts: { met: passed.length, unmet: checks.filter(item => item.status === 'failed').length, unknown: checks.filter(item => item.status === 'unknown').length },
		missingFromYou: fromYou, providerUnclear: checks.some(item => item.status === 'unknown' && item.missing === 'provider') };
}
