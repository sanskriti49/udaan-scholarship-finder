/** The reported question against a real MongoDB holding the frozen catalogue: both Navigator surfaces, real queries. */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { createDiscoveryCatalogue } from '../../src/agents/discovery/catalogue.js';
import { createDiscoveryService } from '../../src/agents/discovery/service.js';
import { createSearchStore } from '../../src/agents/discovery/searchStore.js';
import { createMongoResearchRepository } from '../../src/agents/navigator/mongoRepository.js';
import { ask, catalogue, IN_SEASON, LATE, REPORTED_PROMPT } from '../opportunityFixture.js';

const uri = process.env.NAVIGATOR_TEST_MONGO;
if (!uri) throw new Error('NAVIGATOR_TEST_MONGO must name an isolated test server.');
const OLD_EDITION = /\b202[0-5]\b/, OTHER_REGION = /jammu|kashmir|ladakh|north[\s-]*east/i;
let db;
before(async () => {
	await mongoose.connect(uri, { dbName: `udaan_opportunity_test_${randomUUID().slice(0, 8)}` });
	db = mongoose.connection.db;
	const { schemes, snapshots } = catalogue();
	await db.collection('scholarships').insertMany(schemes.map(item => ({ ...item, _id: new mongoose.Types.ObjectId(String(item._id)) })));
	await db.collection('sourcesnapshots').insertMany(snapshots.map(item => ({ ...item, _id: new mongoose.Types.ObjectId(String(item._id)) })));
});
after(async () => { await db?.dropDatabase(); await mongoose.disconnect(); });

for (const now of [IN_SEASON, LATE]) {
	const day = now.toISOString().slice(0, 10);
	test(`Find scholarships answers the reported question from MongoDB (${day})`, async () => {
		const service = createDiscoveryService({ catalogue: createDiscoveryCatalogue(), store: createSearchStore({ db }), clock: () => now, retryDelayMs: 1 });
		const shown = (await service.search({ body: { goal: REPORTED_PROMPT } })).results.filter(item => item.recommended);
		assert.ok(shown.length > 0);
		assert.ok(shown.every(item => item.cycle.session?.startsWith('2026') && !OLD_EDITION.test(item.title) && !OTHER_REGION.test(item.title)), shown.map(item => item.title).join('; '));
	});
	for (const noAI of [false, true]) test(`Ask a question answers it from MongoDB (${day}${noAI ? ', no model' : ''})`, async () => {
		const { plan } = await ask({ now, noAI, repository: createMongoResearchRepository({ now: () => now }) }), shown = [...plan.entries, ...plan.leads];
		assert.ok(shown.length > 0);
		assert.ok(shown.every(item => item.cycle.session?.startsWith('2026') && !OLD_EDITION.test(item.title) && !OTHER_REGION.test(item.title)), shown.map(item => `${item.title}: ${item.cycle.session}`).join('; '));
	});
}

test('a saved search reopened after a last date has passed is run again, not shown as open', async () => {
	let now = IN_SEASON;
	const service = createDiscoveryService({ catalogue: createDiscoveryCatalogue(), store: createSearchStore({ db }), clock: () => now, retryDelayMs: 1 }), ownerId = randomUUID();
	const created = await service.search({ ownerId, body: { goal: REPORTED_PROMPT } });
	assert.equal((await service.get({ ownerId, id: created.id })).results.length, created.results.length);
	now = LATE;
	assert.equal((await service.get({ ownerId, id: created.id })).status, 'outdated');
	const again = await service.continue({ ownerId, id: created.id, body: {} });
	assert.ok(again.results.every(item => !item.recommended || item.cycle.phase !== 'open' || new Date(item.deadline.closesAt) > now));
	assert.ok(again.results.some(item => item.heldBack === 'closed'));
});
