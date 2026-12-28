/** Reading the question. The saved profile is tested on its own in opportunity-profile.test.js. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { isPresentationRequest, readGoal, understandApplicant } from '../../src/agents/discovery/applicant.js';
import { completeRequest, isOpportunityRequest, planFromWords } from '../../src/agents/navigator/opportunityRequest.js';
import { compileResearchIntent } from '../../src/agents/navigator/researchIntent.js';
import { awkwardIntent, REPORTED_PROMPT } from '../opportunityFixture.js';

test('every fact, preference and constraint in the reported question is read', () => {
	const { applicant, needs, interpretation } = understandApplicant({ goal: REPORTED_PROMPT });
	assert.deepEqual(applicant, { educationLevel: 'UG', stream: 'Engineering', familyIncome: 300000, studyYear: 2, state: 'Uttar Pradesh', studyState: 'Uttar Pradesh' });
	assert.deepEqual([...needs.providers].sort(), ['company', 'foundation', 'government', 'institution']);
	assert.equal(needs.openNow, true);
	assert.deepEqual(needs.terms, [], 'words that only frame the request are not searched for');
	assert.deepEqual(interpretation.assumed.map(item => item.field), ['state'], 'a home state taken from where someone studies is an assumption, and says so');
});

test('other students, degrees, states and incomes are read the same way', () => {
	const cases = [
		['I am from Bihar and studying B.Sc in Kerala. SC category, family income 2,40,000.', { educationLevel: 'UG', stream: 'Science', state: 'Bihar', studyState: 'Kerala', casteCategory: 'SC', familyIncome: 240000 }],
		['M.A. first year student from Assam, OBC, looking for fellowships. Family earns 25000 per month', { educationLevel: 'PG', stream: 'Arts', state: 'Assam', casteCategory: 'OBC', familyIncome: 300000, studyYear: 1 }],
		['Female engineering student, 3rd sem, domicile of Odisha, income 2.5 LPA', { stream: 'Engineering', state: 'Odisha', gender: 'Female', familyIncome: 250000, studyYear: 2 }],
		["I'm in class 12 in Tamil Nadu. Find undergraduate medical scholarships.", { educationLevel: 'Class 12', state: 'Tamil Nadu', stream: 'Medical' }],
		['PhD scholar at a university in Telangana, resident of Andhra Pradesh', { educationLevel: 'PhD', state: 'Andhra Pradesh', studyState: 'Telangana' }],
		['I live in Delhi but my college is in Haryana, BCA year 2, general category, 78%, income 6 lakh', { educationLevel: 'UG', stream: 'Computer Applications', state: 'Delhi', studyState: 'Haryana', casteCategory: 'General', percentage: 78, familyIncome: 600000, studyYear: 2 }],
		['Diploma student in Punjab, not SC, wants help', { educationLevel: 'Diploma', state: 'Punjab' }],
		['MBBS 3rd year, Karnataka domicile, EWS, 4.5 lakh family income', { educationLevel: 'UG', stream: 'Medical', state: 'Karnataka', casteCategory: 'EWS', studyYear: 3 }],
	];
	for (const [goal, expected] of cases) assert.deepEqual(understandApplicant({ goal }).applicant, expected, goal);
});

test('an income limit is never mistaken for an exact income', () => {
	const read = goal => { const { applicant, interpretation } = understandApplicant({ goal }); return [applicant.familyIncome, interpretation.assumed.map(item => item.field)]; };
	assert.deepEqual(read('Diploma student, family income 4.5 lakh'), [450000, []]);
	assert.deepEqual(read('Diploma student, family income under 4.5 lakh'), [449999, ['familyIncome']]);
	assert.deepEqual(read('Diploma student, family income up to 4.5 lakh'), [450000, ['familyIncome']]);
	assert.deepEqual(read('Diploma student, family income above 4.5 lakh'), [undefined, []]);
});

test('what to show for each result is not a fact, a search term or a policy question', () => {
	for (const text of ['For each result, show the amount and deadline', 'Include the eligibility criteria and official link', 'For every scholarship tell me why I qualify']) assert.equal(isPresentationRequest(text), true, text);
	for (const text of ['Which documents are needed for renewal?', 'I am a student from Goa', 'My income is 2 lakh, show scholarships']) assert.equal(isPresentationRequest(text), false, text);
	assert.deepEqual(readGoal('Hostel support in Goa. For each, give the deadline and link.').needs.terms, ['hostel']);
});

test('requests for schemes are told apart from questions about rules', () => {
	for (const text of [REPORTED_PROMPT, 'Which government schemes can I get?', 'Scholarships for SC students in Bihar', 'Need financial help for my MBA', 'Suggest some fellowships for women']) assert.equal(isOpportunityRequest(text), true, text);
	for (const text of ['Which documents do scholarships for students like me usually ask for?', 'Can I renew my award after a gap year?', 'Do not show national schemes; only postgraduate opportunities.', 'Help me find scholarship guidelines and the conditions I should check.', 'What is the income limit for the merit scholarship?']) assert.equal(isOpportunityRequest(text), false, text);
});

test('a valid but unhelpful interpretation is completed from the student\'s own words', () => {
	const messages = [{ role: 'user', content: REPORTED_PROMPT }], compiled = compileResearchIntent(awkwardIntent()).retrieval, plan = completeRequest(compiled, messages);
	assert.ok(compiled.requirements.some(item => item.field === 'question'));
	assert.equal(plan.seeking, true); assert.equal(plan.currentOnly, true); assert.equal(plan.openNow, true);
	assert.ok(!plan.requirements.some(item => item.field === 'question' || item.id !== 't0' && item.field === 'other'), 'display instructions are not researched as rules');
	assert.equal(plan.facts.state, 'Uttar Pradesh'); assert.deepEqual(plan.assumed, ['state']);
	assert.deepEqual(completeRequest(plan, messages).requirements, plan.requirements, 'completing twice changes nothing');
});

test('named schemes, policy questions and past rounds keep their own handling', () => {
	const ask = (content, intent) => completeRequest(compileResearchIntent({ objective: 'x', searchQuery: '', constraints: [], questions: [], ambiguities: [], ...intent }).retrieval, [{ role: 'user', content }]);
	const named = 'Find out if the Horizon Award scholarship suits me';
	assert.equal(ask(named, { constraints: [{ field: 'scheme', operator: 'include', value: 'Horizon Award', source: { messageIndex: 0, quote: 'Horizon Award' } }] }).seeking, undefined);
	const policy = 'Which documents are required for renewal?';
	assert.equal(ask(policy, { questions: [{ text: policy, source: { messageIndex: 0, quote: policy } }] }).seeking, undefined);
	assert.equal(ask('Show scholarships from previous years for engineering', { searchQuery: 'engineering' }).currentOnly, false);
	assert.equal(planFromWords('Can I renew after a gap?'), null);
	assert.equal(planFromWords('Find scholarships for diploma students in Punjab').facts.state, 'Punjab');
});
