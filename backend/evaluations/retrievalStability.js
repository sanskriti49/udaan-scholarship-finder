import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import mongoose from 'mongoose';
import Scholarship from '../src/models/Scholarship.js';
import SourceSnapshot from '../src/models/SourceSnapshot.js';
import { createMongoResearchRepository } from '../src/agents/navigator/mongoRepository.js';
import { createLocalEncoder } from '../src/agents/navigator/semanticModel.js';
import { relevanceStatistic, calibratedDiscovery, NAVIGATOR_DISCOVERY_POLICY } from '../src/agents/navigator/discoveryPolicy.js';
import { reciprocalRankFusion } from '../src/agents/navigator/semanticRanking.js';
import { navigatorSemanticIndex } from '../src/agents/navigator/semanticRuntime.js';
import { findPassages, findPassagesHybrid, schemeEvidenceReferences } from '../src/agents/navigator/passages.js';
import { verifyEvidence } from '../src/pipeline/core/evidence.js';

const args = Object.fromEntries(process.argv.slice(2).map(arg => arg.replace(/^--/, '').split('=')));
const port = Number(args.port ?? 27017);
if (!args.output || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Supply --output=<file> and a valid loopback MongoDB port.');
const read = file => readFile(new URL(file, import.meta.url));
const labels = JSON.parse(await read('./retrieval-stability-cases.json'));
const archive = await read('./retrieval-catalogue-2026-12-11.json.gz');
assert.equal(createHash('sha256').update(archive).digest('hex'), labels.catalogueSha256);
const { capturedAt, schemes, snapshots } = mongoose.mongo.BSON.EJSON.parse(gunzipSync(archive).toString());
const resolveId = suffix => {
  const matching = schemes.filter(scheme => String(scheme._id).endsWith(suffix));
  assert.equal(matching.length, 1, `Label ID ${suffix}`);
  return String(matching[0]._id);
};
const queryCases = rows => rows.map(([id, query, expected, options = {}]) => ({ id, expected: expected?.map(resolveId) ?? null, named: options.named,
  input: { query, limit: 48, level: options.level,
    retrieval: { discovery: [query], targets: options.named ? [{ id: 's0', name: query, operator: 'include' }] : [],
      requirements: options.state ? [{ id: 'c0', stage: 'metadata', field: 'state', operator: 'include', value: options.state }] : [] } } }));
const tuning = queryCases(labels.tuning), heldOut = queryCases(labels.heldOut);
const confirmation = args.confirm === 'true' ? queryCases(labels.confirmation) : [];
const timings = values => Object.fromEntries([.5, .95].map(p => [`p${p * 100}`, [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1]]));
const average = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const ids = rows => rows.map(row => String(row._id));
const rss = () => process.memoryUsage().rss;
const positives = rows => rows.filter(row => row.expected?.length);
const negatives = rows => rows.filter(row => row.expected?.length === 0);
const metrics = (rows, ranking) => {
  const positive = positives(rows).map(row => ({ ...row, result: ranking(row) }));
  const hits = row => row.result.slice(0, 5).filter(id => row.expected.includes(id)).length;
  return { recall5: average(positive.map(row => hits(row) / row.expected.length)),
    precision5: average(positive.map(row => hits(row) / 5)),
    mrr: average(positive.map(row => { const first = row.result.findIndex(id => row.expected.includes(id)); return first < 0 ? 0 : 1 / (first + 1); })),
    noMatchAccuracy: average(negatives(rows).map(row => Number(!ranking(row).length))),
    falseRejectionRate: average(positive.map(row => Number(row.result.length === 0))) };
};
const variants = {
  vector: { weight: 0 },
  rrfTop48: { weight: 1, k: 20, lexicalDepth: 48 },
  weightedTop48: { weight: .35, k: 20, lexicalDepth: 48 },
  weightedTop12: { weight: .35, k: 20, lexicalDepth: 12 },
  weightedTop12K5: { weight: .35, k: 5, lexicalDepth: 12 },
};

function fit(rows, feature) {
  const examples = rows.filter(row => !row.named && row.expected != null && row.scan?.hits.length)
    .map(row => ({ y: Boolean(row.expected.length), score: relevanceStatistic(row.scan.hits, feature) })).filter(row => row.score != null);
  const xs = [...new Set(examples.map(row => row.score))].sort((a, b) => a - b);
  const thresholds = [xs[0] - .001, ...xs.slice(1).map((x, i) => (x + xs[i]) / 2), xs.at(-1) + .001];
  return thresholds.map(cutoff => {
    const falseReject = average(examples.filter(row => row.y).map(row => Number(row.score < cutoff)));
    const trueReject = average(examples.filter(row => !row.y).map(row => Number(row.score < cutoff)));
    return { feature, cutoff, falseReject, trueReject, positiveCount: examples.filter(row => row.y).length,
      negativeCount: examples.filter(row => !row.y).length };
  }).filter(row => row.falseReject <= .1)
    .sort((a, b) => b.trueReject - a.trueReject || a.falseReject - b.falseReject || a.cutoff - b.cutoff)[0];
}

const oldVectors = row => row.scan.hits.filter(item => item.score >= .8).slice(0, 48).map(item => item.id);
const oldVector = row => row.scan ? oldVectors(row) : row.lexical;
const oldHybrid = row => row.scan ? reciprocalRankFusion([row.lexical, oldVectors(row)]).slice(0, 48) : row.lexical;
const rankWith = (row, policy) => row.scan
  ? calibratedDiscovery(policy)(row.scan, row.lexical, 48)?.map(hit => hit.id) ?? row.lexical
  : row.lexical;
const norm = text => text.toLowerCase().replace(/\s+/g, ' ');

async function evaluateEvidence(repository, index) {
  const result = [];
  for (const [id, suffix, query, clause] of labels.evidence) {
    const [scheme] = await repository.getPublished([resolveId(suffix)]);
    const sources = await repository.getSnapshots([...new Set(schemeEvidenceReferences(scheme).map(ref => String(ref.snapshotId)))]);
    const options = { includeContext: true };
    const check = passages => ({
      hit: passages.some(p => norm(p.evidence.quote).includes(norm(clause))),
      count: passages.length,
      verified: passages.every(p => {
        const source = sources.find(s => String(s._id) === String(p.evidence.snapshotId));
        return verifyEvidence(p.evidence, { ...source, id: String(source?._id) }).ok;
      }),
    });
    result.push({ id, availableInFrozenSource: sources.some(s => norm(s.text).includes(norm(clause))),
      existing: check(findPassages(scheme, sources, query, options)),
      revised: check(await findPassagesHybrid(scheme, sources, query, options, index.rankPassages)) });
  }
  return result;
}

await mongoose.connect(`mongodb://127.0.0.1:${port}/udaan_stability_${randomUUID().replaceAll('-', '')}`,
  { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 3000 });
try {
  await Scholarship.collection.insertMany(schemes);
  await SourceSnapshot.collection.insertMany(snapshots);
  const baseline = createMongoResearchRepository();
  const memory = { baseline: rss() };
  const all = [...tuning, ...heldOut, ...confirmation];
  const latency = async (repository, subset = all) => {
    const values = [];
    for (const row of subset) {
      const started = performance.now();
      await repository.searchPublished(row.input);
      values.push(performance.now() - started);
    }
    return timings(values);
  };
  const baselineCold = await latency(baseline, all.slice(1, 2));
  const baselineWarm = await latency(baseline);
  memory.baselineWarm = rss();
  const old = args.runtime === 'original';
  const encoder = createLocalEncoder({ efficient: !old });
  const started = performance.now();
  await encoder.warm();
  const modelColdMs = performance.now() - started;
  memory.modelWarm = rss();
  const events = [];
  const index = navigatorSemanticIndex(mongoose.connection.db, encoder, stage => events.push(stage), { preserveLongPassages: !old });
  const indexingStarted = performance.now();
  const backfill = await index.reconcile();
  assert.equal(backfill.indexed, schemes.length, JSON.stringify(backfill));
  const indexingMs = performance.now() - indexingStarted;
  memory.afterIndex = rss();
  const burstCases = heldOut.filter(row => !row.named && row.expected?.length).slice(0, 8);
  const burst = async repository => {
    const times = [];
    await Promise.all(burstCases.map(async row => {
      const at = performance.now();
      await repository.searchPublished(row.input);
      times.push(performance.now() - at);
    }));
    return timings(times);
  };
  if (old) {
    const repo = createMongoResearchRepository({ semantic: index });
    let fallbacks = 0;
    const measured = createMongoResearchRepository({ semantic: { discovery: async input => {
      const result = await index.discovery(input);
      if (result == null) fallbacks++;
      return result;
    } } });
    const concurrent = { timing: await burst(measured), fallbacks };
    const warm = await latency(repo);
    memory.afterQueries = rss();
    const result = { memory, modelColdMs, indexingMs, backfill, baselineCold, baselineWarm, warm, concurrent, events,
      evidence: (await evaluateEvidence(baseline, index)).map(item => ({ id: item.id, originalHybrid: item.revised })) };
    await writeFile(args.output, JSON.stringify(result, null, 2));
  } else {
    let fallbacks = 0;
    const optIn = createMongoResearchRepository({ selectDiscovery: calibratedDiscovery(NAVIGATOR_DISCOVERY_POLICY), semantic: {
      ...index,
      async discovery(inputs) {
        const scan = await index.discovery(inputs);
        if (scan == null || !scan.complete) fallbacks++;
        return scan;
      },
    } });
    const uncachedTiming = await burst(optIn);
    const uncached = { timing: uncachedTiming, fallbacks };
    fallbacks = 0;
    const cachedTiming = await burst(optIn);
    const concurrent = { baseline: await burst(baseline), cached: { timing: cachedTiming, fallbacks }, uncached };
    for (const row of all) {
      const repository = createMongoResearchRepository({ semantic: { discovery: async inputs => {
        row.scan = await index.discovery({ ...inputs, scored: true });
        assert.ok(row.scan?.complete, `Incomplete scan for ${row.id}`);
        return null;
      } } });
      row.lexical = ids(await repository.searchPublished(row.input));
    }
    const calibration = ['absolute', 'contrast'].map(feature => fit(tuning, feature));
    const best = [...calibration].sort((a, b) => (b.trueReject - b.falseReject) - (a.trueReject - a.falseReject))[0];
    const common = { feature: best.feature, cutoff: best.cutoff, absoluteFallback: calibration[0].cutoff };
    const candidateRanks = Object.fromEntries(Object.entries(variants).map(([name, ranking]) =>
      [name, metrics(tuning.filter(row => !row.named), row => rankWith(row, { ...common, ranking }))]));
    const selected = Object.keys(variants).sort((a, b) => candidateRanks[b].recall5 - candidateRanks[a].recall5 || candidateRanks[b].mrr - candidateRanks[a].mrr)[0];
    const policy = { ...common, ranking: variants[selected] };
    const compare = rows => Object.fromEntries(Object.entries({
      lexical: row => row.lexical, oldVector, oldHybrid,
      ...Object.fromEntries(Object.entries(variants).map(([name, ranking]) => [name, row => rankWith(row, { ...common, ranking })])),
    }).map(([name, rank]) => [name, metrics(rows, rank)]));
    for (const row of all) {
      row.selected = ids(await optIn.searchPublished(row.input));
      assert.deepEqual(row.selected, rankWith(row, NAVIGATOR_DISCOVERY_POLICY), `Policy mismatch for ${row.id}`);
    }
    const warm = await latency(optIn);
    memory.afterQueries = rss();
    const evidence = await evaluateEvidence(baseline, index);
    const renderRows = rows => rows.map(row => ({ id: row.id, expected: row.expected, named: row.named, lexical: row.lexical,
      vector: row.scan?.hits.map(({ id, score }) => [id, score]), originalRrf: oldHybrid(row), selected: row.selected }));
    const result = { capturedAt, scholarships: schemes.length, snapshots: snapshots.length, memory, modelColdMs, indexingMs,
      bsonBytes: await index.storageBytes(), baselineCold, baselineWarm, warm, concurrent, events,
      calibration, candidateRanks, selected, policy, optInPolicy: NAVIGATOR_DISCOVERY_POLICY,
      tuning: compare(tuning), heldOut: compare(heldOut), ...(confirmation.length ? { confirmation: { lexical: metrics(confirmation, row => row.lexical),
        deployedOptIn: metrics(confirmation, row => row.selected) } } : {}), evidence,
      rankings: { tuning: renderRows(tuning), heldOut: renderRows(heldOut), confirmation: renderRows(confirmation) } };
    await writeFile(args.output, JSON.stringify(result, null, 2));
    console.log(JSON.stringify({ selected, policy, heldOut: result.heldOut, memory, modelColdMs, indexingMs, events }));
  }
} finally {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
