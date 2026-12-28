/**
 * The reported failure, end to end, on the frozen copy of the real catalogue.
 * Scheme names appear here only to check the outcome. Application code knows none of them.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { STATES, STREAM_NAMES } from '../../src/engine/eligibilityLexicon.js';
import { ask, catalogue, find, IN_SEASON, LATE, REPORTED_PROMPT } from '../opportunityFixture.js';

const OLD_EDITION = /\b(?:19|20[01])\d\d\b|\b202[0-5]\b/, OTHER_REGION = /jammu|kashmir|ladakh|north[\s-]*east|\bNER\b/i;
const put = search => search.results.filter(item => item.recommended);
const nothingUnsuitable = (items, applicant) => {
	for (const item of items) {
		assert.ok(['open', 'upcoming', 'announced', 'undated'].includes(item.cycle.phase), `${item.title}: ${item.cycle.phase}`);
		assert.ok(item.eligibility.checks.every(check => check.status !== 'failed'), item.title);
		if (applicant.state && item.states) assert.ok(item.states.includes(applicant.state), `${item.title} is only for ${item.states}`);
		if (applicant.educationLevel && item.levels) assert.ok(item.levels.includes(applicant.educationLevel), `${item.title} is only for ${item.levels}`);
	}
};

test('the catalogue still holds the records behind the report, so these checks mean something', () => {
	const titles = catalogue().schemes.map(item => item.title);
	assert.ok(titles.some(title => /YASHASVI.*2024/.test(title))); assert.ok(titles.some(title => /SSS J&K AND LADAKH/.test(title)));
	assert.equal(catalogue().schemes.find(item => /SSS J&K AND LADAKH/.test(item.title)).state, 'All India', 'the listing itself claims to be national');
});

for (const [season, now] of [['in season', IN_SEASON], ['after most windows closed', LATE]]) test(`search answers the reported question with current, eligible schemes only (${season})`, async () => {
	const search = await find({ goal: REPORTED_PROMPT, now }), shown = put(search);
	assert.equal(search.session.current, '2026-27'); assert.ok(shown.length > 0);
	nothingUnsuitable(shown, search.applicant);
	assert.ok(shown.every(item => !OLD_EDITION.test(item.title) && !OTHER_REGION.test(item.title)), shown.map(item => item.title).join('; '));
	assert.ok(shown.every(item => item.cycle.session?.startsWith('2026')), 'every scheme put forward is tied to this session');
	const old = search.results.find(item => /YASHASVI.*2024/.test(item.title)), region = search.results.find(item => /SSS J&K AND LADAKH/.test(item.title));
	assert.deepEqual([old.recommended, old.heldBack, old.cycle.notice], [false, 'older_edition', 'No 2026-27 notification is on record. The latest edition Udaan has is 2024.']);
	assert.deepEqual([region.eligibility.status, region.eligibility.checks.find(check => check.status === 'failed').field], ['ineligible', 'state']);
	// What was held back comes after everything put forward, and what is ruled out comes last.
	const place = search.results.map(item => item.recommended ? 0 : item.eligibility.status === 'ineligible' ? 2 : 1);
	assert.deepEqual(place, [...place].sort());
	assert.equal(search.counts.eligible + search.counts.needsInfo, shown.length);
});

test('conditions stated only in official descriptions and guidelines are applied', async () => {
	const { results } = await find({ goal: REPORTED_PROMPT }), failed = pattern => results.find(item => pattern.test(item.title)).eligibility.checks.filter(check => check.status === 'failed').map(check => check.field).sort();
	assert.deepEqual(failed(/^Reliance Foundation Undergraduate/), ['studyYear'], 'first-year scheme, second-year student');
	assert.deepEqual(failed(/^ONGC.*General/), ['familyIncome', 'studyYear'], 'income under ₹2 lakh, stated in the description alone');
	const first = await find({ goal: REPORTED_PROMPT.replace('2nd-year', '1st-year') });
	assert.ok(put(first).some(item => /^Reliance Foundation Undergraduate/.test(item.title)), 'the same scheme is offered to a first-year student');
});

test('schemes that hang on an unstated group come after those that fit, and say what they depend on', async () => {
	const shown = put(await find({ goal: REPORTED_PROMPT })), certain = shown.filter(item => !item.match.dependsOn.length);
	assert.ok(certain.length > 0); assert.deepEqual(shown.slice(0, certain.length), certain);
	assert.ok(shown.filter(item => /Girl Students/i.test(item.title)).every(item => item.match.dependsOn.some(group => group.field === 'gender')));
});

test('every scheme put forward carries the facts asked for, or says they are missing', async () => {
	for (const item of put(await find({ goal: REPORTED_PROMPT }))) {
		assert.ok(item.title && item.provider && item.providerType && item.cycle.currentSession);
		assert.ok(item.amount === null || item.amount.display && 'frequency' in item.amount);
		assert.ok(item.eligibility.checks.length && item.eligibility.summary && item.deadline.label);
		assert.ok(['apply', 'portal'].includes(item.source.apply.kind) && item.source.apply.official, item.source.apply?.url);
		assert.ok(!/\/institutes?\//.test(item.source.applyUrl), 'never an institute sign-in');
		assert.ok(item.source.verification.url && item.source.verification.checkedAt);
		assert.ok(item.match.reasons.length || item.eligibility.checks.some(check => check.status === 'unknown'));
	}
});

for (const noAI of [false, true]) test(`question research gives the same protection${noAI ? ' without a model' : ' from an unhelpful interpretation'}`, async () => {
	const { plan, session } = await ask({ noAI }), shown = [...plan.entries, ...plan.leads];
	assert.ok(plan.entries.length > 0 && plan.selection.currentOnly);
	assert.ok(shown.every(item => !OLD_EDITION.test(item.title) && !OTHER_REGION.test(item.title)), shown.map(item => item.title).join('; '));
	assert.ok(shown.every(item => item.cycle.session?.startsWith('2026')), shown.map(item => `${item.title}: ${item.cycle.session}`).join('; '));
	assert.ok(shown.every(item => item.criteria.every(check => check.status !== 'failed')));
	assert.ok(plan.entries.every(item => item.qualification.status !== 'excluded' && item.applyLink.official && item.verifiedFrom.url && 'frequency' in (item.benefit ?? { frequency: null })));
	const reasons = Object.fromEntries(plan.coverage.excluded.map(item => [item.title, item.qualification.reasons]));
	assert.ok(Object.entries(reasons).some(([title, why]) => /YASHASVI.*2024/.test(title) && why.some(text => /No 2026-27 notification is on record/.test(text))));
	assert.equal(session.retrieval.facts.state, 'Uttar Pradesh'); assert.deepEqual(plan.applicant.assumed, ['state']);
});

test('schemes for the course the student named come before general ones', async () => {
	const { plan } = await ask(), course = item => item.criteria.some(check => check.field === 'stream' && check.status === 'passed');
	const order = plan.entries.map(item => course(item) ? 0 : 1);
	assert.ok(order.includes(0)); assert.deepEqual(order, [...order].sort(), plan.entries.map(item => item.title).join('; '));
	assert.ok(plan.leads.every(item => item.cycle.phase !== 'open' || item.deadline), 'an open lead shows its last date');
});

test('late in the year the answer says what closed instead of offering it', async () => {
	const { plan } = await ask({ now: LATE });
	assert.ok(![...plan.entries, ...plan.leads].some(item => item.cycle.phase === 'closed' || item.cycle.phase === 'previous'));
	assert.ok(plan.coverage.excluded.some(item => item.qualification.reasons.some(reason => /closed on \d\d-\d\d-2026/.test(reason))));
});

const STUDENTS = [
	['a postgraduate in Assam', 'I am an MA student from Assam, general category, income 4 lakh. Which scholarships are open now?', { educationLevel: 'PG', state: 'Assam' }],
	['a Class 9 girl in Karnataka', 'My daughter studies in class 9 in Karnataka and belongs to a Scheduled Tribe. Family income is 1.8 lakh. Find scholarships.', { educationLevel: 'Class 10', state: 'Karnataka' }],
	['a diploma student in Bihar with a disability', 'Diploma engineering student with a disability from Bihar, family income 6 lakh. Suggest scholarships.', { educationLevel: 'Diploma', state: 'Bihar' }],
	['a PhD scholar in Maharashtra', 'PhD scholar, SC, resident of Maharashtra, income 7 lakh. Find fellowships.', { educationLevel: 'PhD', state: 'Maharashtra' }],
	['a medical student in West Bengal', 'MBBS 3rd year student from West Bengal, OBC, income 2 lakh. Any private or government scholarships?', { educationLevel: 'UG', state: 'West Bengal' }],
	['a first-year commerce student in Kerala', 'First year B.Com student, domicile of Kerala, minority community, family income 90000. Find scholarships.', { educationLevel: 'UG', state: 'Kerala' }],
	['a student from the region the reported scheme is for', 'I am a B.Sc student from Ladakh with family income 3 lakh. Find scholarships.', { educationLevel: 'UG', state: 'Ladakh' }],
];
for (const [who, goal, expected] of STUDENTS) test(`the same rules hold for ${who}`, async () => {
	const search = await find({ goal }), shown = put(search);
	for (const [field, value] of Object.entries(expected)) assert.equal(search.applicant[field], value);
	assert.ok(shown.length > 0); nothingUnsuitable(shown, search.applicant);
	assert.ok(shown.every(item => !OLD_EDITION.test(item.title)));
});

test('a regional scheme is kept for the people it is for', async () => {
	const { results } = await find({ goal: 'I am a B.Sc student from Ladakh with family income 3 lakh. Find scholarships.' });
	assert.ok(results.filter(item => OTHER_REGION.test(item.title) && /ladakh/i.test(item.title)).every(item => item.eligibility.status !== 'ineligible'));
	assert.ok(results.some(item => item.recommended && /ladakh/i.test(item.title)));
});

test('the session moves with the clock: last year\'s notices stop being offered without a code change', async () => {
	const next = await find({ goal: REPORTED_PROMPT, now: new Date('2027-08-10T06:30:00Z') });
	assert.equal(next.session.current, '2027-28'); assert.deepEqual(put(next), []);
	assert.ok(next.results.filter(item => item.cycle.session?.startsWith('2026') && item.eligibility.status !== 'ineligible').every(item => item.heldBack === 'older_edition' && /No 2027-28 notification/.test(item.cycle.notice)));
	const past = await find({ goal: REPORTED_PROMPT, now: new Date('2024-09-10T06:30:00Z') });
	assert.equal(past.results.find(item => /YASHASVI.*2024/.test(item.title)).cycle.phase, 'announced', 'the 2024 edition was current in 2024');
});

test('selection code names no scheme, state, course or income', () => {
	const folder = new URL('../../src/', import.meta.url), files = ['engine/academicCycle.js', 'engine/officialLink.js', 'engine/eligibilityAssessment.js', 'agents/navigator/opportunityCheck.js', 'agents/navigator/opportunityRequest.js', 'agents/navigator/candidateQualification.js',
		...readdirSync(new URL('agents/discovery/', folder)).filter(name => !['searchPlan.js'].includes(name)).map(name => `agents/discovery/${name}`)];
	const names = [...STATES.filter(name => name.length > 4), ...STREAM_NAMES.filter(name => ['Engineering', 'Medical', 'Commerce', 'Agriculture'].includes(name)), 'YASHASVI', 'Pragati', 'Reliance', 'ONGC', '300000', '3 lakh'];
	for (const file of files) {
		const code = readFileSync(new URL(file, folder), 'utf8').replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/.*$/gm, '').replace(/const PROFILE_STREAMS = .*$/m, '');
		for (const name of names) assert.ok(!code.includes(name), `${file} mentions ${name}`);
	}
});
