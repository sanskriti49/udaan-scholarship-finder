/** The saved profile reaching a search, apart from anything the question says. */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readProfile, understandApplicant } from '../../src/agents/discovery/applicant.js';
import { applicantReport, effectiveApplicant, resolveApplicant, withApplicant } from '../../src/agents/navigator/applicantProfile.js';
import { completeRequest } from '../../src/agents/navigator/opportunityRequest.js';
import { compileResearchIntent } from '../../src/agents/navigator/researchIntent.js';
import { ask, awkwardIntent, find, REPORTED_PROMPT } from '../opportunityFixture.js';

const SAVED = { educationLevel: 'PG', courseStream: 'Humanities', state: 'Tamil Nadu', caste_category: 'SC', gender: 'Female', income: 180000, studyYear: 1, isMinority: false, updatedAt: new Date('2026-10-01') };
const NEUTRAL = 'Help with tuition fees';

test('a question that says nothing personal is answered for the saved profile', () => {
	const { applicant, interpretation } = understandApplicant({ goal: NEUTRAL, saved: readProfile(SAVED) });
	assert.deepEqual(applicant, { educationLevel: 'PG', stream: 'Arts', studyYear: 1, state: 'Tamil Nadu', gender: 'Female', casteCategory: 'SC', familyIncome: 180000, isMinority: false });
	assert.deepEqual(interpretation.fromProfile.map(item => item.field).sort(), Object.keys(applicant).sort());
	assert.deepEqual([interpretation.readFromText, interpretation.assumed, interpretation.conflicts], [[], [], []]);
});

test('one unusable saved answer is dropped alone, and older field names still work', () => {
	assert.deepEqual(readProfile({ educationLevel: 'Kindergarten', state: 'Atlantis', income: -5, courseStream: 'Technology', hasDisability: false }), { stream: 'Engineering', hasDisability: false });
	assert.deepEqual([readProfile(null), readProfile({})], [{}, {}]);
});

test('the form beats the question, the question beats the profile, and each clash is reported', () => {
	const saved = readProfile(SAVED), goal = 'I am a diploma student from Kerala';
	const typed = understandApplicant({ applicant: { state: 'Goa' }, goal, saved });
	assert.deepEqual([typed.applicant.state, typed.applicant.educationLevel, typed.applicant.casteCategory], ['Goa', 'Diploma', 'SC']);
	assert.deepEqual(typed.interpretation.conflicts.map(item => [item.field, item.source]).sort(), [['educationLevel', 'text'], ['state', 'form']]);
	// A form that merely repeats the profile was not typed for this search, so what the student wrote is newer.
	const repeated = understandApplicant({ applicant: { state: 'Tamil Nadu', educationLevel: 'PG' }, goal, saved, useSavedProfile: false });
	assert.deepEqual([repeated.applicant.state, repeated.applicant.educationLevel], ['Kerala', 'Diploma']);
	assert.ok(repeated.interpretation.conflicts.every(item => item.source === 'text'));
});

test('a detail cleared in the form stays cleared', () => {
	const { applicant } = understandApplicant({ applicant: { educationLevel: 'PG' }, goal: NEUTRAL, saved: readProfile(SAVED), useSavedProfile: false });
	assert.deepEqual(applicant, { educationLevel: 'PG' });
});

test('a saved home state replaces the guess made from where someone studies', () => {
	const { applicant, interpretation } = understandApplicant({ goal: REPORTED_PROMPT, saved: readProfile({ state: 'Bihar', caste_category: 'OBC' }) });
	assert.deepEqual([applicant.state, applicant.studyState, applicant.casteCategory, applicant.studyYear], ['Bihar', 'Uttar Pradesh', 'OBC', 2]);
	assert.deepEqual([interpretation.assumed, interpretation.conflicts], [[], []]);
});

test('search reads the profile on the server, and says when it could not', async () => {
	const search = await find({ goal: NEUTRAL, saved: SAVED });
	assert.equal(search.applicant.state, 'Tamil Nadu'); assert.equal(search.status, 'complete', 'nothing already saved is asked for again');
	assert.ok(search.results.filter(item => item.recommended).every(item => item.eligibility.checks.every(check => check.status !== 'failed')));
	const offline = await find({ goal: 'I am an undergraduate from Goa', saved: new Error('offline') });
	assert.equal(offline.interpretation.profileUnavailable, true); assert.equal(offline.applicant.state, 'Goa');
	const off = await find({ goal: 'I am an undergraduate from Goa', saved: SAVED, body: { useSavedProfile: false } });
	assert.deepEqual(off.applicant, { educationLevel: 'UG', state: 'Goa' });
});

test('question research applies the profile even when the question asks what to show', () => {
	const { profile, summary } = resolveApplicant({ saved: { ...SAVED, state: 'Bihar' }, submitted: {}, now: new Date('2026-11-10') });
	assert.equal(profile.studyYear, 1); assert.equal(profile.isMinority, false);
	const messages = [{ role: 'user', content: REPORTED_PROMPT }], intent = awkwardIntent();
	intent.questions = intent.questions.slice(1);
	const compiled = compileResearchIntent(intent).retrieval;
	assert.ok(!withApplicant(compiled, profile).requirements.some(item => item.origin === 'profile'), 'on its own, a plan whose only questions are about criteria, deadline and link leaves the profile out');
	const plan = withApplicant(completeRequest(compiled, messages), profile);
	assert.deepEqual(plan.requirements.filter(item => item.origin === 'profile').map(item => item.field).sort(), ['category', 'gender', 'state']);
	const effective = effectiveApplicant(profile, plan).profile;
	assert.deepEqual([effective.state, effective.educationLevel, effective.studyYear, effective.casteCategory], ['Bihar', 'UG', 2, 'SC'], 'the question wins where it speaks and the profile fills the rest');
	const report = applicantReport(summary, profile, plan);
	assert.deepEqual([report.sources.state, report.sources.studyYear, report.assumed], ['saved', 'question', undefined]);
});

test('two profiles asking the same question get different schemes, and no saved value leaks into the answer', async () => {
	const goal = "Help me find scholarships I'm eligible for.", intent = { objective: 'x', searchQuery: '', constraints: [], questions: [], ambiguities: [] };
	const shown = async profile => { const { plan } = await ask({ goal, intent, profile }); return { plan, titles: [...plan.entries, ...plan.leads].map(item => item.title) }; };
	const woman = await shown({ educationLevel: 'UG', stream: 'Engineering', state: 'Uttar Pradesh', gender: 'Female', casteCategory: 'General', familyIncome: 312345, hasDisability: false });
	const man = await shown({ educationLevel: 'UG', stream: 'Engineering', state: 'Uttar Pradesh', gender: 'Male', casteCategory: 'General', familyIncome: 312345, hasDisability: false });
	assert.ok(woman.titles.some(title => /Girl Students/i.test(title))); assert.ok(!man.titles.some(title => /Girl Students/i.test(title)));
	assert.ok(!JSON.stringify(woman.plan).includes('312345') && !JSON.stringify(woman.plan).includes('3,12,345'));
});
