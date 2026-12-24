import assert from 'node:assert/strict';
import test from 'node:test';
import { stateSpellings } from '../../src/engine/eligibilityLexicon.js';
import { formatRequirement } from '../../src/engine/ruleEvaluator.js';
import UserProfile from '../../src/models/UserProfile.js';
import { updateUserProfile } from '../../src/controllers/profileController.js';
import { mergeRecordFields } from '../../src/pipeline/core/changes.js';

const rule = (id, field, targetValue) => ({ id, field, operator: 'EQ', targetValue });
test('a refresh that re-reads eligibility drops restrictions the old reader guessed', () => {
	const stored = { rules: [rule('k#ev_caste', 'casteCategory', 'SC'), rule('k#income', 'familyIncome', 1)], provenanceQuotes: [{ ruleId: 'k#ev_caste' }, { ruleId: 'k#income' }], fieldEvidence: [] };
	const refresh = field => mergeRecordFields(stored, { rules: [], provenanceQuotes: [], fieldEvidence: [{ field }] }).merged;
	assert.deepEqual([refresh('eligibility').rules.map(item => item.id), refresh('eligibility').provenanceQuotes.length], [['k#income'], 1]);
	// Without a fresh reading there is nothing to replace them with.
	assert.equal(refresh('title').rules.length, 2);
});

test('state filters cover every spelling and the regions a state belongs to', () => {
	assert.ok(['Assam', 'AS', 'North Eastern Region'].every(value => stateSpellings('Assam').includes(value)));
	assert.ok(stateSpellings('UP').includes('Uttar Pradesh') && !stateSpellings('UP').includes('North Eastern Region'));
	assert.deepEqual(stateSpellings('Nowhere'), ['Nowhere']);
});

test('education rules read naturally', () => assert.equal(formatRequirement('educationLevel', 'IN', ['Class 12', 'UG']), 'For Class 12 or UG students'));

test('profile updates keep a zero income and keep paired fields in step', async t => {
	let saved;
	t.mock.method(UserProfile, 'findOneAndUpdate', async (_, update) => (saved = update.$set));
	const send = async body => { const res = { status() { return this; }, json(value) { this.body = value; } }; await updateUserProfile({ user: { _id: 'u' }, body }, res); assert.equal(res.body.success, true); return saved; };
	assert.deepEqual((({ income, familyIncome }) => [income, familyIncome])(await send({ familyIncome: 0 })), [0, 0]);
	assert.deepEqual((({ stream, courseStream, caste_category }) => [stream, courseStream, caste_category])(await send({ stream: 'Pharmacy', casteCategory: 'OBC' })), ['Pharmacy', 'Other', 'OBC']);
	assert.equal((await send({ courseStream: 'Science' })).stream, 'Science');
});
