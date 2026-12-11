import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { findPassages, findPassagesHybrid, preparePassages, answerablePassage } from '../../src/agents/navigator/passages.js';
import { verifyEvidence } from '../../src/pipeline/core/evidence.js';
import { createLocalEncoder, semanticQuery } from '../../src/agents/navigator/semanticModel.js';
import { packVector, reciprocalRankFusion, semanticRank } from '../../src/agents/navigator/semanticRanking.js';
import { calibratedDiscovery, orderDiscovery } from '../../src/agents/navigator/discoveryPolicy.js';

const unit = dimension => Array.from({ length: 384 }, (_, i) => Number(i === dimension));

test('semantic ranking validates vectors, rejects weak matches and reads BSON binary values', () => {
  assert.throws(() => packVector(Array(384).fill(0)));
  assert.throws(() => packVector([NaN]));
  const good = packVector(unit(1));
  assert.deepEqual(semanticRank(unit(1), [
    { id: 'z', vector: good }, { id: 'a', vector: { value: () => new Uint8Array(good) } },
    { id: 'irrelevant', vector: packVector(unit(2)) }, { id: 'broken', vector: Buffer.from([0]) },
  ]), ['a', 'z']);
  assert.deepEqual(reciprocalRankFusion([['a', 'c', 'c'], ['b', 'c']]), ['c', 'a', 'b']);
});

test('encoder prefixes search text and policy correctly, strips contact numbers and bounds concurrent inference', async () => {
  assert.equal(semanticQuery('तकनीकी छात्रवृत्ति admin@example.com 900000'), 'तकनीकी छात्रवृत्ति');
  let release;
  const block = new Promise(resolve => { release = resolve; });
  const calls = [];
  const encoder = createLocalEncoder({ load: async () => async texts => {
    calls.push(...texts);
    if (texts[0].startsWith('passage:')) await block;
    return texts.map(() => unit(0));
  } });
  await assert.rejects(encoder.query('engineering'), /warming/);
  await encoder.warm();
  const run = encoder.passages(['Technical degree aid']);
  await assert.rejects(encoder.query('engineering'), /busy/);
  release();
  await run;
  await encoder.query('engineering 900000');
  assert.deepEqual(calls, ['query: scholarship', 'passage: Technical degree aid', 'query: engineering']);
});

test('semantic evidence can add an exact scoped clause and ignores unrelated or stale embedding IDs', async () => {
  const fixture = JSON.parse(await readFile(new URL('../fixtures/navigator-saved-replay.json', import.meta.url)));
  const scheme = fixture.schemes.find(scheme => scheme._id === '6aa58e923d52461bb6eb9e9a');
  const query = 'submarine';
  const options = {};
  const baseline = findPassages(scheme, fixture.snapshots, query, options);
  assert.equal(baseline.length, 0);
  const { ranked } = preparePassages(scheme, fixture.snapshots, query, { collectUnmatched: true });
  const clause = ranked.find(passage => answerablePassage(passage) && /8 lakh per annum/i.test(passage.evidence.quote));
  assert.ok(clause);
  const retrieved = await findPassagesHybrid(scheme, fixture.snapshots, query, options, async () => ['ev_stale', clause.id]);
  assert.deepEqual(retrieved.map(p => p.id), [clause.id]);
  const snapshot = fixture.snapshots.find(s => String(s._id ?? s.id) === String(clause.evidence.snapshotId));
  assert.equal(verifyEvidence(retrieved[0].evidence, { ...snapshot, id: String(snapshot._id ?? snapshot.id) }).ok, true);
  assert.deepEqual(await findPassagesHybrid(scheme, fixture.snapshots, query, options, async () => null), baseline);
  assert.deepEqual(await findPassagesHybrid(scheme, fixture.snapshots, query, { excludeEvidenceIds: [clause.id] }, async () => [clause.id]), []);
});

test('calibrated discovery distinguishes abstention from lexical failover and maintains rank order', () => {
  const hits = [{ id: 'relevant', score: .93 }, { id: 'incidental', score: .82 }];
  const decide = calibratedDiscovery({ feature: 'absolute', cutoff: .88, ranking: { weight: 0 } });
  assert.equal(decide({ complete: false, hits }, [], 5), null);
  assert.deepEqual(decide({ complete: true, hits: hits.slice(1) }, ['incidental'], 5), []);
  assert.deepEqual(decide({ complete: true, hits }, ['incidental'], 5), hits);
  assert.deepEqual(orderDiscovery(hits, ['out-of-scope', 'incidental'], { weight: .35 }, 5).map(hit => hit.id), ['incidental', 'relevant']);
});

test('local runtime shares an initialization, coalesces repeated queries and bounds a burst', async () => {
  let loaded = 0, inferences = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const encoder = createLocalEncoder({ efficient: true, load: async () => {
    loaded++;
    return async texts => { inferences++; await gate; return texts.map(() => unit(0)); };
  } });
  const warm = encoder.warm();
  const first = encoder.query('income assistance');
  const repeated = encoder.query('income assistance');
  const qualified = ['diploma', 'domicile', 'renewal'].map(text => encoder.query(text));
  await assert.rejects(encoder.query('award'), /queue is full/);
  release();
  await Promise.all([warm, first, repeated, ...qualified]);
  await encoder.query('income assistance');
  assert.equal(loaded, 1);
  assert.equal(inferences, 5);
});
