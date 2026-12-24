import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { createDiscoveryCatalogue } from '../../src/agents/discovery/catalogue.js';
import { createDiscoveryService } from '../../src/agents/discovery/service.js';
import { createSearchStore } from '../../src/agents/discovery/searchStore.js';
import { NOW, scheme } from '../discoveryFixture.js';

const uri = process.env.NAVIGATOR_TEST_MONGO;
if (!uri) throw new Error('NAVIGATOR_TEST_MONGO must name an isolated test server.');
const eligibility = ['Must be pursuing an undergraduate degree course.'];
let db;
before(async () => {
	await mongoose.connect(uri, { dbName: `udaan_discovery_test_${randomUUID().slice(0, 8)}` });
	db = mongoose.connection.db;
	const { ObjectId } = mongoose.Types;
	const document = options => ({ ...scheme(options), _id: new ObjectId() });
	await db.collection('scholarships').insertMany([
		...Array.from({ length: 6 }, (_, index) => document({ title: `National ${index}`, eligibility })),
		document({ title: 'Karnataka code', state: 'KA', eligibility }), document({ title: 'No state recorded', state: null, eligibility }), document({ title: 'Region', state: 'North Eastern Region', eligibility }),
		{ ...document({ title: 'Unpublished', eligibility }), publication: { state: 'needs_review' } }, { ...document({ title: 'Legacy', eligibility }), legacy: true },
		document({ title: 'From guideline', officialLinks: { guidelinesUrl: 'https://provider.gov.in/g.pdf' } }),
	]);
	const snapshot = (text, lastSeenAt) => ({ url: 'https://provider.gov.in/g.pdf', finalUrl: 'https://provider.gov.in/g.pdf', text, textHash: randomUUID(), htmlHash: '', lastSeenAt });
	await db.collection('sourcesnapshots').insertMany([snapshot('Eligibility:\n1. Family income should not exceed Rs. 1,00,000 per annum.\n2. Must be pursuing an undergraduate degree course.\n', new Date('2026-01-01')), snapshot('Eligibility:\n1. Family income should not exceed Rs. 3,00,000 per annum.\n2. Must be pursuing an undergraduate degree course.\n', new Date('2026-11-01'))]);
});
after(async () => { await db?.dropDatabase(); await mongoose.disconnect(); });

const owner = () => randomUUID();
const service = (options = {}) => createDiscoveryService({ catalogue: createDiscoveryCatalogue(), store: createSearchStore({ db }), clock: () => NOW, retryDelayMs: 1, ...options });
const applicant = { educationLevel: 'UG', state: 'Karnataka', familyIncome: 200000 };
const titles = search => search.results.map(card => card.title);

test('Mongo retrieval sees published schemes for the state and country and the latest guideline', async () => {
	const search = await service().search({ body: { applicant } });
	assert.ok(['Karnataka code', 'No state recorded', 'National 0', 'From guideline'].every(title => titles(search).includes(title)));
	assert.ok(!['Unpublished', 'Legacy', 'Region'].some(title => titles(search).includes(title)));
	const income = search.results.find(card => card.title === 'From guideline').eligibility.checks.find(item => item.field === 'familyIncome');
	assert.deepEqual([income.status, income.requirement], ['passed', 'Annual family income up to ₹3,00,000']);
});

test('a saved search reopens, lists and deletes for its owner only', async () => {
	const ownerId = owner(), api = service(), created = await api.search({ ownerId, body: { applicant, goal: 'help with fees' } });
	assert.ok(created.id);
	const reopened = await service().get({ ownerId, id: created.id });
	assert.deepEqual(titles(reopened), titles(created));
	assert.equal(reopened.goal, 'help with fees');
	assert.deepEqual((await api.list({ ownerId })).map(item => [item.id, item.summary.counts.eligible]), [[created.id, created.counts.eligible]]);
	await assert.rejects(api.get({ ownerId: owner(), id: created.id }), { code: 'SEARCH_NOT_FOUND' });
	await assert.rejects(api.continue({ ownerId: owner(), id: created.id, body: {} }), { code: 'SEARCH_NOT_FOUND' });
	await api.remove({ ownerId, id: created.id });
	await assert.rejects(api.get({ ownerId, id: created.id }), { code: 'SEARCH_NOT_FOUND' });
});

test('a pending question survives a restart and its answer continues the same search', async () => {
	const ownerId = owner(), asked = await service().search({ ownerId, body: { applicant: { gender: 'Female' } } });
	assert.equal(asked.status, 'needs_details');
	assert.equal((await service().get({ ownerId, id: asked.id })).status, 'needs_details');
	const answered = await service().continue({ ownerId, id: asked.id, body: { applicant: { educationLevel: 'UG' } } });
	assert.equal(answered.id, asked.id);
	assert.equal(answered.applicant.gender, 'Female');
	assert.ok(answered.results.length > 5);
});

test('an interrupted search resumes from Mongo without repeating finished searches', async () => {
	const ownerId = owner(), real = createDiscoveryCatalogue(), searches = [];
	const broken = { ...real, search: (...args) => { searches.push(args[0].id); return real.search(...args); }, load: async () => { throw new Error('connection lost'); } };
	await assert.rejects(service({ catalogue: broken }).search({ ownerId, body: { applicant } }), { code: 'SEARCH_UNAVAILABLE' });
	const { _id } = await db.collection('discovery_searches').findOne({ ownerId });
	assert.equal((await service().get({ ownerId, id: _id })).status, 'interrupted');
	const again = [], recovered = { ...real, search: (...args) => { again.push(args[0].id); return real.search(...args); } };
	const search = await service({ catalogue: recovered }).continue({ ownerId, id: _id, body: {} });
	assert.ok(search.results.length > 5 && searches.length > 4);
	assert.deepEqual(again, []);
});

test('refining keeps one saved search and two requests cannot advance it together', async () => {
	const ownerId = owner(), api = service(), created = await api.search({ ownerId, body: { applicant } });
	const outcomes = await Promise.allSettled([1, 2].map(() => service().continue({ ownerId, id: created.id, body: { applicant: { ...applicant, casteCategory: 'SC' } } })));
	assert.deepEqual(outcomes.map(item => item.status).sort(), ['fulfilled', 'rejected']);
	assert.equal(outcomes.find(item => item.status === 'rejected').reason.code, 'SEARCH_BUSY');
	assert.equal((await api.get({ ownerId, id: created.id })).applicant.casteCategory, 'SC');
	assert.equal((await api.list({ ownerId })).length, 1);
});

test('an expired lease can be taken over', async () => {
	const ownerId = owner(), store = createSearchStore({ db }), lease = await store.create(ownerId);
	await assert.rejects(store.acquire(ownerId, lease.runId), { code: 'SEARCH_BUSY' });
	await db.collection('discovery_searches').updateOne({ _id: lease.runId }, { $set: { 'lease.until': new Date(0) } });
	const taken = await store.acquire(ownerId, lease.runId);
	await assert.rejects(store.mutate(lease, () => ({ status: 'stolen' })), { code: 'SEARCH_BUSY' });
	assert.notEqual(taken.lease.token, lease.token);
});
