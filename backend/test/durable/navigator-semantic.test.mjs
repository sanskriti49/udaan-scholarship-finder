import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import Scholarship from '../../src/models/Scholarship.js';
import SourceSnapshot from '../../src/models/SourceSnapshot.js';
import { createMongoResearchRepository } from '../../src/agents/navigator/mongoRepository.js';
import { navigatorSemanticIndex } from '../../src/agents/navigator/semanticRuntime.js';
import { EMBEDDINGS_COLLECTION, catalogueMaterial } from '../../src/agents/navigator/semanticIndex.js';
import { findPassagesHybrid, preparePassages } from '../../src/agents/navigator/passages.js';
import { calibratedDiscovery } from '../../src/agents/navigator/discoveryPolicy.js';
import { makeEvidence, verifyEvidence } from '../../src/pipeline/core/evidence.js';

const unit = dimension => Array.from({ length: 384 }, (_, i) => Number(i === dimension));
const vectorFor = text => unit(text.includes('Technical') ? 0 : 1);
const address = /^mongodb:\/\/127\.0\.0\.1:(\d+)\/?(?:\?.*)?$/.exec(process.env.NAVIGATOR_TEST_MONGO ?? '');

test('hybrid retrieval uses the live catalogue, reindexes hashes idempotently and recovers from concurrent refreshes', async () => {
  assert.ok(address, 'Set NAVIGATOR_TEST_MONGO to an isolated loopback Mongo instance');
  const dbName = `navigator_semantic_${randomUUID().replace(/-/g, '')}`;
  await mongoose.connect(`mongodb://127.0.0.1:${address[1]}/${dbName}`, { autoCreate: false, autoIndex: false });
  try {
    let calls = 0, queryFails = false, indexingFails = false, block;
    const encoder = {
      async query() { if (queryFails) throw new Error('unavailable'); return unit(0); },
      async passages(texts) {
        calls++;
        if (indexingFails) throw new Error('unavailable');
        if (block && texts[0].includes('Older technical edit')) await block();
        return texts.map(vectorFor);
      },
    };
    const fallbacks = [];
    const index = navigatorSemanticIndex(mongoose.connection.db, encoder, stage => fallbacks.push(stage));
    const baseline = createMongoResearchRepository();
    const hybrid = createMongoResearchRepository({ semantic: index });
    const collection = Scholarship.collection;
    const indexRecords = mongoose.connection.db.collection(EMBEDDINGS_COLLECTION);
    const add = (title, state = 'Maharashtra', publicationState = 'published') => collection.insertOne({
      title, state, level: 'UG', publication: { state: publicationState },
    });
    const { insertedId: target } = await add('Technical Education Financial Aid');
    await add('Technical college grant', 'Goa');
    await add('Technical degree support', 'Maharashtra', 'needs_review');
    await add('Medical tuition grant');
    const search = { query: 'help paying for engineering studies', states: ['Maharashtra'], levels: ['UG'] };
    assert.deepEqual(await baseline.searchPublished(search), []);
    assert.equal((await index.reconcile()).indexed, 3);
    assert.equal((await index.reconcile()).unchanged, 3);
    assert.equal(calls, 3);
    assert.deepEqual((await hybrid.searchPublished(search)).map(row => String(row._id)), [String(target)]);
    assert.deepEqual(await hybrid.searchPublished({ ...search, excludeStates: ['Maharashtra'] }), []);
    const calibrated = createMongoResearchRepository({ semantic: index,
      selectDiscovery: calibratedDiscovery({ feature: 'absolute', cutoff: .5, ranking: { weight: 0 } }) });
    const aggregate = Scholarship.aggregate;
    let scans = 0;
    Scholarship.aggregate = function (pipeline) {
      if (pipeline.some(stage => stage.$lookup)) scans++;
      return aggregate.call(this, pipeline);
    };
    try {
      const together = await Promise.all([calibrated.searchPublished(search), calibrated.searchPublished(search)]);
      assert.equal(scans, 1);
      assert.ok(together.every(result => result[0]._id.equals(target)));
    } finally { Scholarship.aggregate = aggregate; }
    queryFails = true;
    const lexicalSearch = { query: 'technical', states: ['Maharashtra'] };
    assert.deepEqual(await hybrid.searchPublished(lexicalSearch), await baseline.searchPublished(lexicalSearch));
    assert.ok(fallbacks.includes('discovery'));
    queryFails = false;

    await collection.updateOne({ _id: target }, { $set: { title: 'Technical Education Older technical edit' } });
    assert.deepEqual(await hybrid.searchPublished(search), []);
    let release, entered;
    const gate = new Promise(resolve => { release = resolve; });
    const pending = new Promise(resolve => { entered = resolve; });
    block = () => { entered(); return gate; };
    const older = index.reconcile();
    await pending;
    await collection.updateOne({ _id: target }, { $set: { title: 'Technical Education Newer edit' } });
    assert.equal((await index.reconcile()).indexed, 1);
    release();
    assert.equal((await older).superseded, 1);
    const current = await collection.findOne({ _id: target });
    assert.equal((await indexRecords.findOne({ _id: target })).catalogueHash, catalogueMaterial(current).hash);
    await add('Technical new scheme');
    indexingFails = true;
    assert.equal((await index.reconcile()).failed, 1);
    indexingFails = false;
    assert.equal((await index.reconcile()).indexed, 1);
    await collection.deleteOne({ _id: target });
    assert.equal((await index.reconcile()).pruned, 1);
    assert.equal(await indexRecords.findOne({ _id: target }), null);

    const url = 'https://example.gov.in/policy';
    async function addSnapshot(quote) {
      const text = `Required documents\n\n${quote}`;
      const textHash = createHash('sha256').update(text).digest('hex');
      const raw = { text, url, textHash, kind: 'html', fetchedAt: new Date() };
      const { insertedId } = await SourceSnapshot.collection.insertOne(raw);
      return { ...raw, _id: insertedId, id: String(insertedId) };
    }
    const first = await addSnapshot('Technical students must provide a paper income certificate.');
    const next = await addSnapshot('Technical students must provide a signed admission certificate.');
    const { insertedId: policyId } = await add('Technical Restricted Aid');
    const bind = snapshot => collection.updateOne({ _id: policyId }, { $set: {
      officialLinks: { guidelinesUrl: url },
      requiredDocuments: [{ evidence: makeEvidence(snapshot, snapshot.text.split('\n\n')[1], { field: 'requiredDocuments' }) }],
    } });
    await bind(first);
    assert.equal((await index.reconcile()).indexed, 1);
    const previousIndex = await indexRecords.findOne({ _id: policyId });
    assert.ok(previousIndex.passages.length);
    await bind(next);
    const [scheme] = await hybrid.getPublished([String(policyId)]);
    const { ranked } = preparePassages(scheme, [first, next], '', { includeContext: true });
    assert.equal(await index.rankPassages(scheme, ranked, 'proof'), null);
    const before = calls;
    assert.equal((await index.reconcile()).indexed, 1);
    assert.equal(calls - before, 1, 'Only changed policy passages require encoding');
    const updatedIndex = await indexRecords.findOne({ _id: policyId });
    assert.notEqual(updatedIndex.evidenceHash, previousIndex.evidenceHash);
    assert.equal(updatedIndex.catalogueHash, previousIndex.catalogueHash);
    const evidence = await findPassagesHybrid(scheme, [first, next], 'proof', {}, index.rankPassages);
    assert.equal(evidence.length, 1);
    assert.equal(verifyEvidence(evidence[0].evidence, next).ok, true);
    assert.match(evidence[0].evidence.quote, /signed admission certificate/);
    await collection.updateOne({ _id: policyId }, { $set: { 'publication.state': 'retired' } });
    const named = { discovery: ['Technical Restricted Aid'], requirements: [],
      targets: [{ id: 's0', name: 'Technical Restricted Aid', operator: 'include' }] };
    assert.deepEqual(await hybrid.searchPublished({ retrieval: named }), []);
    assert.equal((await index.reconcile()).pruned, 1);
  } finally {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  }
});
