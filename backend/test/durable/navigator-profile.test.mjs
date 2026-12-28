import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import Scholarship from '../../src/models/Scholarship.js';
import SourceSnapshot from '../../src/models/SourceSnapshot.js';
import UserProfile from '../../src/models/UserProfile.js';
import { createDurableNavigator } from '../../src/agents/navigator/durableNavigator.js';
import { createMongoResearchRepository } from '../../src/agents/navigator/mongoRepository.js';
import { createMongoRunStore } from '../../src/agents/navigator/mongoRunStore.js';
import { makeEvidence } from '../../src/pipeline/core/evidence.js';
import { parseRun } from '../../../frontend/src/navigator/contracts.js';

/** The whole journey against a real MongoDB: saved profile, search, rule checks, AI packets and saved results. */
const uri = process.env.NAVIGATOR_TEST_MONGO;
if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/\?directConnection=true$/.test(uri ?? '')) throw new Error('Run test:navigator:durable to create an isolated local database.');
const NOW = new Date('2026-10-22T08:00:00.000Z'), GOAL = "Help me find scholarships I'm eligible for.";
let connection, Scheme, Snapshot, Profile, count = 0;
before(async () => {
	connection = await mongoose.createConnection(uri, { dbName: `navigator_profile_${randomUUID().replaceAll('-', '')}`, autoIndex: false }).asPromise();
	Scheme = connection.model('Scholarship', new mongoose.Schema({}, { strict: false, collection: Scholarship.collection.name }));
	Snapshot = connection.model('SourceSnapshot', new mongoose.Schema({}, { strict: false, collection: SourceSnapshot.collection.name }));
	Profile = connection.model('UserProfile', UserProfile.schema);
	await catalogue();
});
after(async () => { await connection.dropDatabase(); await connection.close(); });

async function scheme(title, { rules = [], ...fields }, clause) {
	const text = `SYNTHETIC TEST ONLY. ${title}. ${clause}`, url = `https://example.invalid/${++count}`;
	const base = { sourceId: 'synthetic', kind: 'html', url, text, textHash: createHash('sha256').update(text).digest('hex'), fetchedAt: NOW, pages: [] };
	const [snapshot] = await Snapshot.create([base]);
	await Scheme.create({ title, organization: `Issuer ${count}`, publication: { state: 'published' }, applicationLink: `${url}/apply`, officialLinks: { detailUrl: url }, state: 'All India', level: 'UG', eligibility: {},
		currentCycle: { academicYear: '2026-27', opensAt: '2026-10-01', closesAt: '2026-12-01T23:59:59+05:30', evidence: [] }, freshness: { lastVerifiedAt: NOW, staleAfterHours: 72 },
		requiredDocuments: [{ code: 'income_certificate', name: 'Income certificate', mandatory: true }], amount: { value: 25000, period: 'yearly' },
		fieldEvidence: [makeEvidence({ ...base, id: String(snapshot._id) }, clause, { field: 'eligibility' })], ...fields,
		rules: rules.map(([field, operator, targetValue]) => ({ id: field, field, operator, targetValue })) });
}

async function catalogue() {
	// The generic award sorts first by deadline, so only the profile can lift the fitting one above it.
	await scheme('General merit award', { sortDeadline: new Date('2026-10-25') }, 'Undergraduate students may apply.');
	await scheme('Karnataka SC engineering award', { state: 'Karnataka', eligibility: { casteCategories: ['SC'], eligibleStreams: ['Engineering'], familyIncome: { max: 250000 } }, sortDeadline: new Date('2026-12-01'),
		rules: [['casteCategory', 'EQ', 'SC'], ['familyIncome', 'LTE', 250000], ['state', 'EQ', 'Karnataka']] }, 'Only SC students of Karnataka whose family income is below Rs 250000 may apply.');
	await scheme('Low income award', { eligibility: { familyIncome: { max: 100000 } }, rules: [['familyIncome', 'LTE', 100000]] }, 'Family income must not exceed Rs 100000.');
	await scheme('ST only award', { eligibility: { casteCategories: ['ST'] }, rules: [['casteCategory', 'EQ', 'ST']] }, 'Only ST students may apply.');
	await scheme('Maharashtra award', { state: 'Maharashtra', rules: [['state', 'EQ', 'Maharashtra']] }, 'Only residents of Maharashtra may apply.');
	await scheme('Doctoral award', { level: 'PhD' }, 'Doctoral scholars may apply.');
}

const config = { enabled: true, adaptiveResearch: true, answerEvidence: true, maxModelCalls: 4, maxToolCalls: 12, globalDailyLimit: 100, userDailyLimit: 50 };
function journey({ intent = {}, options = {} } = {}) {
	const packets = [], searches = [], ownerId = randomUUID().replaceAll('-', '').slice(0, 24);
	const real = createMongoResearchRepository({ ScholarshipModel: Scheme, SnapshotModel: Snapshot });
	const repository = { ...real, async searchPublished(input) { searches.push(structuredClone(input)); return real.searchPublished(input); } };
	const provider = { name: 'fixture', model: 'scripted', async complete({ mode, messages }) {
		packets.push({ mode, system: messages[0].content, text: JSON.stringify(messages), body: mode === 'research_intent' ? null : JSON.parse(messages.at(-1).content) });
		const reply = value => ({ intentFormat: 'json_schema', message: { content: JSON.stringify(value) }, usage: { inputTokens: 10, outputTokens: 10 } });
		if (mode === 'research_intent') return reply({ objective: 'Find scholarships', searchQuery: '', constraints: [], questions: [], ambiguities: [], ...intent });
		if (mode === 'research_decision') return reply({ actionId: packets.at(-1).body.actions[0]?.id ?? 'stop', query: '', focus: [] });
		return reply({ assessments: [] });
	} };
	const store = createMongoRunStore({ db: connection.db });
	const agent = createDurableNavigator({ store, repository, provider, config, env: {}, step: true, now: () => NOW,
		loadProfile: id => Profile.findOne({ user: id }).lean(), ...options });
	return { ownerId, store, packets, searches,
		save: details => Profile.create({ user: ownerId, ...details }),
		start: async (input = {}) => { await store.initialize(); return agent.start(ownerId, { requestId: randomUUID(), goal: GOAL, profile: {}, ...input }); },
		async drive(run, answer = { skip: true, answers: {} }) {
			for (let i = 0; i < 40 && ['ready', 'awaiting_input'].includes(run.status); i++)
				run = await agent.advance(ownerId, { runId: run.runId, revision: run.revision, ...(run.status === 'awaiting_input' ? { clarification: answer } : {}) });
			assert.equal(run.status, 'completed', JSON.stringify(run.error)); return run;
		} };
}
const SAVED = { educationLevel: 'UG', stream: 'Engineering', state: 'Karnataka', casteCategory: 'SC', gender: 'Female', familyIncome: 218765 };
const titles = run => run.plan.entries.map(entry => entry.title);

test('a saved profile alone answers "scholarships I\'m eligible for", from retrieval to the final answer', async () => {
	const j = journey(); await j.save(SAVED);
	const started = await j.start(), run = await j.drive(started);
	assert.deepEqual(started.applicant.sources, Object.fromEntries(['educationLevel', 'stream', 'familyIncome', 'gender', 'casteCategory', 'state'].map(field => [field, 'saved'])));
	assert.equal(j.searches[0].applicant.state, 'Karnataka'); assert.equal(j.searches[0].applicant.familyIncome, 218765);
	assert.equal(titles(run)[0], 'Karnataka SC engineering award');
	assert.ok(titles(run).includes('General merit award'));
	for (const gone of ['ST only award', 'Low income award', 'Maharashtra award', 'Doctoral award']) assert.ok(!titles(run).includes(gone), gone);
	const excluded = run.plan.coverage.excluded.map(item => item.title);
	assert.ok(excluded.includes('ST only award') && excluded.includes('Low income award'), 'schemes ruled out by a recorded condition stay visible with the reason');
	const best = run.plan.entries[0];
	assert.equal(best.matching.status, 'passed'); assert.equal(best.benefit.text.includes('25,000'), true);
	assert.deepEqual(best.documents.map(item => item.name), ['Income certificate']);
	assert.ok(best.retrieval?.conditions ?? run.plan.coverage.reviewed);
	assert.equal(run.events.some(event => event.type === 'clarification_requested'), false, 'nothing already saved is asked again');
});

test('the AI receives the details it needs, never the exact income, and saved results hold no values', async () => {
	const j = journey(); await j.save(SAVED);
	const run = await j.drive(await j.start());
	const intent = j.packets.find(item => item.mode === 'research_intent'), answer = j.packets.find(item => item.mode === 'evidence_answer');
	assert.match(intent.system, /already supplied these details separately: education level, course, family income, gender, category, home state/);
	assert.deepEqual(answer.body.applicant, { educationLevel: 'UG', stream: 'Engineering', familyIncome: 'between INR 2,00,000 and INR 2,50,000 a year', gender: 'Female', casteCategory: 'SC', state: 'Karnataka' });
	assert.ok(answer.body.requirements.some(item => item.origin === 'profile' && item.field === 'category' && item.value === 'SC'));
	assert.ok(j.packets.every(item => !item.text.includes('218765')));
	const stored = await j.store.getOwned(j.ownerId, run.runId);
	assert.ok(!JSON.stringify(run).includes('218765') && !JSON.stringify(stored.plan).includes('218765'));
	assert.deepEqual(stored.privateProfile, {});
	assert.ok(run.plan.intent.requirements.filter(item => item.origin === 'profile').every(item => !('value' in item)));
});

test('the same question with a different profile gives different results', async () => {
	const j = journey(); await j.save({ ...SAVED, state: 'Maharashtra', casteCategory: 'ST', familyIncome: 90000 });
	const run = await j.drive(await j.start());
	assert.deepEqual(new Set(titles(run)), new Set(['Maharashtra award', 'ST only award', 'Low income award', 'General merit award']));
});

test('details typed with the question beat the saved profile, and switching it off ignores it', async () => {
	const j = journey(); await j.save(SAVED);
	const changed = await j.drive(await j.start({ profile: { state: 'Maharashtra' } }));
	assert.ok(titles(changed).includes('Maharashtra award') && !titles(changed).includes('Karnataka SC engineering award'));
	assert.deepEqual(changed.applicant.conflicts, [{ field: 'state', used: 'entered', over: 'saved' }]);
	const off = await j.start({ profile: { educationLevel: 'PhD' }, useSavedProfile: false });
	assert.deepEqual(off.applicant.sources, { educationLevel: 'entered' });
});

test('answers given part way through start a new search and are remembered to the end', async () => {
	const j = journey(), run = await j.start({ profile: { educationLevel: 'UG' } });
	const finished = await j.drive(run, { skip: false, answers: { state: 'Karnataka', casteCategory: 'SC', familyIncome: 218765 } });
	assert.equal(j.searches.length, 2); assert.equal(j.searches[1].applicant.state, 'Karnataka');
	assert.equal(titles(finished)[0], 'Karnataka SC engineering award');
	assert.equal(finished.applicant.sources.state, 'answered');
	const events = finished.events.filter(event => event.type === 'tool_completed').map(event => event.tool);
	assert.deepEqual(events.slice(0, 3), ['searchScholarships', 'requestClarification', 'searchScholarships'], 'the student is asked before any reading is spent');
});

test('skipping the questions still completes, with every unanswered detail left open', async () => {
	const j = journey(), run = await j.drive(await j.start());
	assert.ok(titles(run).length); assert.ok(run.plan.entries.every(entry => entry.matching.status !== 'failed'));
	assert.deepEqual(run.applicant.sources, {}); assert.ok(run.applicant.missing.includes('familyIncome'));
});

test('research still starts when the saved profile cannot be read, and says so', async () => {
	const j = journey({ options: { loadProfile: async () => { throw new Error('offline'); } } });
	const run = await j.drive(await j.start({ profile: { educationLevel: 'UG' } }));
	assert.equal(run.applicant.savedUnavailable, true); assert.ok(titles(run).length);
});

test('a finished personalised run is valid for the student\'s browser', async () => {
	const j = journey(); await j.save(SAVED);
	const run = await j.drive(await j.start());
	assert.equal(parseRun(JSON.parse(JSON.stringify(run))).plan.entries.length, run.plan.entries.length);
});
