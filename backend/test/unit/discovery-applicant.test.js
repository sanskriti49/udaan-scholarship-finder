import test from 'node:test';
import assert from 'node:assert/strict';
import { clarificationFor, readGoal, understandApplicant } from '../../src/agents/discovery/applicant.js';
import { parseInput, searchSchema } from '../../src/agents/discovery/contracts.js';

const facts = goal => readGoal(goal).facts;

test('facts are read from plain sentences', () => {
	assert.deepEqual(facts("I'm a B.Tech student from Karnataka, OBC, family income is 2.4 lakh and I scored 82%."), { educationLevel: 'UG', state: 'Karnataka', casteCategory: 'OBC', stream: 'Engineering', familyIncome: 240000, percentage: 82 });
	assert.equal(facts('My daughter studies in class 9 in Assam. Income 15,000 per month').familyIncome, 180000);
	assert.equal(facts('My daughter studies in class 9 in Assam').educationLevel, 'Class 10');
	assert.equal(facts('I completed Class 12, now pursuing BA').educationLevel, 'UG');
	assert.equal(facts('PhD scholar with 8.2 CGPA').cgpa, 8.2);
});

test('negated, ambiguous and unitless statements are not guessed', () => {
	assert.equal(facts('I am not from an SC family').casteCategory, undefined);
	assert.equal(facts('income is 5').familyIncome, undefined);
	const both = readGoal('Scholarships for BA or MA students');
	assert.equal(both.facts.educationLevel, undefined);
	assert.deepEqual(both.ambiguous.find(item => item.field === 'educationLevel').values, ['UG', 'PG']);
	assert.equal(facts('Moving from Bihar to Delhi').state, undefined);
});

test('the form wins over the sentence and the difference is reported', () => {
	const { applicant, interpretation } = understandApplicant({ applicant: { state: 'Bihar', familyIncome: 0 }, goal: 'Student from Assam, family income 3 lakh, OBC' });
	assert.equal(applicant.state, 'Bihar');
	assert.equal(applicant.familyIncome, 0);
	assert.equal(applicant.casteCategory, 'OBC');
	assert.deepEqual(interpretation.conflicts.map(item => item.field).sort(), ['familyIncome', 'state']);
	assert.deepEqual(interpretation.readFromText.map(item => item.field), ['casteCategory']);
});

test('one question is asked only when neither level nor state is known', () => {
	assert.ok(clarificationFor(understandApplicant({ applicant: { gender: 'Female' } })));
	assert.equal(clarificationFor(understandApplicant({ applicant: { state: 'Goa' } })), null);
	assert.equal(clarificationFor(understandApplicant({ applicant: {}, goal: 'I am doing a diploma' })), null);
});

test('invalid input is rejected with the field name and unknown keys are refused', () => {
	assert.throws(() => parseInput(searchSchema, { applicant: { percentage: 140 } }), { code: 'INVALID_SEARCH_INPUT', field: 'percentage' });
	assert.throws(() => parseInput(searchSchema, { applicant: { state: 'Atlantis' } }), { code: 'INVALID_SEARCH_INPUT', field: 'state' });
	assert.throws(() => parseInput(searchSchema, { applicant: {}, ownerId: 'x' }), { code: 'INVALID_SEARCH_INPUT' });
});
