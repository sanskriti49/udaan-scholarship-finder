import test from 'node:test';
import assert from 'node:assert/strict';
import { aiRequirement, applicantContext, applicantReport, effectiveApplicant, isOpenRequest, publicRequirement, readSavedProfile, resolveApplicant, withApplicant } from '../../src/agents/navigator/applicantProfile.js';
import { compileResearchIntent } from '../../src/agents/navigator/researchIntent.js';
import { prioritizeCandidates, qualifyCandidate } from '../../src/agents/navigator/candidateQualification.js';

const said = (field, value, role) => ({ field, value, role, operator: 'include', source: { messageIndex: 0, quote: 'fixture' } });
const asked = text => ({ text, source: { messageIndex: 0, quote: text } });
const planFor = ({ constraints = [], questions = [], searchQuery = '' } = {}) => compileResearchIntent({ objective: 'Research', searchQuery, constraints, questions, ambiguities: [] }).retrieval;
const saved = { educationLevel: 'UG', stream: 'Engineering', state: 'Karnataka', casteCategory: 'SC', gender: 'Female', familyIncome: 200000, updatedAt: new Date('2026-10-01') };
const now = new Date('2026-10-22');

test('saved details fill the gaps and submitted details win, with each source and conflict recorded', () => {
	const { profile, summary } = resolveApplicant({ saved, submitted: { state: 'Kerala', cgpa: 8, casteCategory: 'SC' }, now });
	assert.equal(profile.state, 'Kerala'); assert.equal(profile.educationLevel, 'UG'); assert.equal(profile.cgpa, 8);
	assert.deepEqual([summary.sources.state, summary.sources.cgpa, summary.sources.educationLevel, summary.sources.casteCategory], ['entered', 'entered', 'saved', 'saved']);
	assert.deepEqual(summary.conflicts, [{ field: 'state', used: 'entered', over: 'saved' }]);
	assert.deepEqual(summary.outdated, []);
	assert.ok(!JSON.stringify(summary).includes('Kerala') && !JSON.stringify(summary).includes('200000'), 'the account of sources carries no values');
});

test('switching the saved profile off uses only what was submitted', () => {
	assert.deepEqual(resolveApplicant({ saved, submitted: { gender: 'Male' }, useSaved: false, now }).profile, { gender: 'Male' });
	assert.deepEqual(resolveApplicant({ saved: null, submitted: {}, now }).profile, {});
});

test('an income recorded by joining both ends of a range is left out and reported', () => {
	const read = readSavedProfile({ ...saved, familyIncome: 150000250000 });
	assert.deepEqual(read.ignored, ['familyIncome']);
	assert.equal('familyIncome' in read.profile, false); assert.equal(read.profile.state, 'Karnataka');
});

test('one unreadable saved value is reported and never discards the others; false and zero are answers', () => {
	const read = readSavedProfile({ ...saved, state: 'Atlantis', familyIncome: 0, hasDisability: false });
	assert.deepEqual(read.ignored, ['state']);
	assert.equal(read.profile.familyIncome, 0); assert.equal(read.profile.hasDisability, false); assert.equal(read.profile.stream, 'Engineering');
	assert.equal(readSavedProfile({ courseStream: 'Medical', income: 5 }).profile.stream, 'Medical');
});

test('only details that change each year are marked for a second look when the profile is old', () => {
	const { summary } = resolveApplicant({ saved: { ...saved, updatedAt: new Date('2025-10-01') }, submitted: { stream: 'Medical' }, now });
	assert.deepEqual(summary.outdated, ['educationLevel', 'familyIncome']);
});

test('what the question says replaces an older saved answer and is reported as a conflict', () => {
	const plan = planFor({ constraints: [said('educationLevel', 'PG', 'applicant_current'), said('state', 'Kerala', 'applicant_domicile')], searchQuery: 'fellowship' });
	const result = effectiveApplicant(saved, plan);
	assert.equal(result.profile.educationLevel, 'PG'); assert.equal(result.profile.state, 'Kerala'); assert.equal(result.profile.gender, 'Female');
	assert.deepEqual(result.conflicts, ['educationLevel', 'state']);
	const report = applicantReport({ sources: { educationLevel: 'saved', state: 'saved', gender: 'saved' }, conflicts: [] }, saved, plan);
	assert.equal(report.sources.educationLevel, 'question'); assert.equal(report.sources.gender, 'saved');
	assert.deepEqual(report.conflicts[0], { field: 'educationLevel', used: 'question', over: 'saved' });
});

test('a course wanted next replaces the saved course only when the question does not explain both', () => {
	assert.equal(effectiveApplicant({ educationLevel: 'Class 12' }, planFor({ constraints: [said('educationLevel', 'UG', 'funding')] })).profile.educationLevel, 'UG');
	assert.equal(effectiveApplicant({ educationLevel: 'Class 12' }, planFor({ constraints: [said('educationLevel', 'UG', 'funding'), said('educationLevel', 'Class 12', 'applicant_current')] })).profile.educationLevel, 'Class 12');
});

test('"scholarships I am eligible for" becomes the applicant\'s own conditions', () => {
	for (const source of [planFor(), planFor({ searchQuery: 'scholarships' }), planFor({ questions: [asked("Help me find scholarships I'm eligible for.")] })]) {
		assert.equal(isOpenRequest(source), true);
		const plan = withApplicant(source, saved);
		assert.equal(plan.open, true);
		assert.deepEqual(plan.requirements.map(item => [item.field, item.value]), [['educationLevel', 'UG'], ['state', 'Karnataka'], ['category', 'SC'], ['incomeCeiling', 200000], ['stream', 'Engineering'], ['gender', 'Female']]);
		assert.ok(plan.requirements.every(item => /^c\d$/.test(item.id) && item.origin === 'profile' && item.stage === 'rules'));
		assert.deepEqual(withApplicant(plan, saved), plan, 'applying it twice changes nothing');
	}
	assert.equal(isOpenRequest(planFor({ searchQuery: 'hostel support' })), false);
});

test('profile conditions join a specific search without repeating what it already says', () => {
	const plan = withApplicant(planFor({ searchQuery: 'hostel support', constraints: [said('category', 'ST', 'applicant_current'), said('state', 'Kerala', 'funding')] }), saved);
	assert.ok(plan.requirements.some(item => item.id === 't0'));
	assert.deepEqual(plan.requirements.filter(item => item.origin === 'profile').map(item => item.field), ['educationLevel', 'incomeCeiling', 'stream', 'gender']);
	assert.equal(new Set(plan.requirements.map(item => item.id)).size, plan.requirements.length);
});

test('a policy question is left as asked, and an empty profile changes nothing', () => {
	const policy = planFor({ questions: [asked('Which documents are required for renewal?')] });
	assert.deepEqual(withApplicant(policy, saved), policy);
	const open = planFor(); assert.deepEqual(withApplicant(open, {}).requirements, open.requirements);
});

test('saved results drop the value, and the AI receives an income range instead of the exact figure', () => {
	const income = withApplicant(planFor(), { familyIncome: 218765 }).requirements[0];
	assert.ok(!('value' in publicRequirement(income)));
	assert.equal(aiRequirement(income).value, 'between INR 2,00,000 and INR 2,50,000 a year');
	assert.deepEqual(applicantContext({ familyIncome: 218765, gender: 'Female' }), { familyIncome: 'between INR 2,00,000 and INR 2,50,000 a year', gender: 'Female' });
	assert.equal(applicantContext({ gender: '', state: null }), null);
});

test('a scheme from another state is explained and read last, while a state named in the question is respected', () => {
	const scheme = { title: 'Kerala award', state: 'Kerala', level: 'UG', rules: [], eligibility: {} }, coverage = { conditions: [{ id: 'c1', origin: 'profile', status: 'unknown' }] };
	const away = qualifyCandidate(scheme, { state: 'Karnataka' }, coverage), home = qualifyCandidate({ ...scheme, state: 'Karnataka' }, { state: 'Karnataka' }, coverage);
	assert.notEqual(away.status, 'excluded'); assert.match(away.unresolved[0], /recorded under Kerala, which is not your home state/);
	assert.ok(!home.unresolved.some(reason => /home state/.test(reason)));
	assert.ok(!qualifyCandidate(scheme, { state: 'Karnataka' }, coverage, [], planFor({ constraints: [said('state', 'Kerala', 'funding')] })).unresolved.some(reason => /home state/.test(reason)));
	const card = (schemeId, qualification) => ({ schemeId, qualification, retrieval: coverage });
	assert.deepEqual(prioritizeCandidates([card('away', away), card('home', home)]).map(item => item.schemeId), ['home', 'away']);
});
