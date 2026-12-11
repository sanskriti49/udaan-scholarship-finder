import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import mongoose from 'mongoose';
import Scholarship from '../src/models/Scholarship.js';
import SourceSnapshot from '../src/models/SourceSnapshot.js';
import { createMongoResearchRepository } from '../src/agents/navigator/mongoRepository.js';
import { findPassages, findPassagesHybrid, schemeEvidenceReferences } from '../src/agents/navigator/passages.js';
import { createLocalEncoder, EMBEDDING_VERSION } from '../src/agents/navigator/semanticModel.js';
import { navigatorSemanticIndex } from '../src/agents/navigator/semanticRuntime.js';
import { createResearchTools } from '../src/agents/navigator/researchTools.js';
import { verifyEvidence } from '../src/pipeline/core/evidence.js';
import { createPipeline } from '../src/pipeline/service.js';
import { getSource } from '../src/pipeline/sources.js';
import { MemoryStore } from '../src/pipeline/store/memoryStore.js';

const read = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const cases = await read('./retrieval-cases.json');
const fixturePaths = ['navigator-saved-replay.json', 'navigator-named-source-replay.json'];
const corpus = await Promise.all(fixturePaths.map(file => read(`../test/fixtures/${file}`)));
const store = new MemoryStore();
await createPipeline({ replay: true, notify: false, store }).runAll([getSource('nsp_central_sector')]);
const schemes = corpus.flatMap(fixture => fixture.schemes);
const titles = new Set(schemes.map(scheme => scheme.title.trim().toLowerCase()));
const oid = value => new mongoose.Types.ObjectId(value);
for (const scheme of await store.listScholarships()) {
  if (scheme.publication.state !== 'published' || titles.has(scheme.title.trim().toLowerCase())) continue;
  schemes.push({ ...scheme, _id: createHash('sha256').update(scheme.schemeKey).digest('hex').slice(0, 24) });
}
const snapshots = new Map([...corpus.flatMap(fixture => fixture.snapshots), ...store.snapshots.values()]
  .map(s => [String(s._id ?? s.id), s]));

const ms = (values, p) => [...values].sort((a, b) => a - b)[Math.ceil(values.length * p) - 1];
const time = values => ({ p50: ms(values, .5), p95: ms(values, .95) });
const norm = text => text.toLowerCase().replace(/\s+/g, ' ');
const plan = ({ query, target, filters }) => ({
  discovery: [query],
  targets: target ? [{ id: 's0', name: target, operator: 'include' }] : [],
  requirements: filters?.states ? [{ id: 'c0', stage: 'metadata', field: 'state', operator: 'include', value: filters.states }] : [],
});

async function measure(repository, passages = async (scheme, snapshots, query) => findPassages(scheme, snapshots, query, { includeContext: true })) {
  const discovery = [], evidence = [], discoveryMs = [], evidenceMs = [];
  for (let repeat = 0; repeat < 4; repeat++) {
    for (const item of cases.discovery) {
      const start = performance.now();
      const found = (await repository.searchPublished({ query: item.query, ...item.filters, retrieval: plan(item), limit: 48 })).slice(0, 10);
      if (repeat) discoveryMs.push(performance.now() - start);
      else discovery.push({ id: item.id, expected: item.expected, returned: found.map(scheme => String(scheme._id)) });
    }
    for (const item of cases.evidence) {
      const start = performance.now();
      const [scheme] = await repository.getPublished([item.schemeId]);
      const ids = [...new Set(schemeEvidenceReferences(scheme).map(ref => String(ref.snapshotId)))];
      const sources = await repository.getSnapshots(ids);
      const found = await passages(scheme, sources, item.query);
      if (repeat) evidenceMs.push(performance.now() - start);
      else evidence.push({ id: item.id, hit: found.some(p => norm(p.evidence.quote).includes(norm(item.contains))),
        verified: found.filter(p => verifyEvidence(p.evidence, { ...sources.find(s => String(s._id) === String(p.evidence.snapshotId)), id: String(p.evidence.snapshotId) }).ok).length,
        total: found.length, returned: found.map(p => p.id) });
    }
  }
  const positive = discovery.filter(item => item.expected?.length);
  const hits = (item, k) => item.returned.slice(0, k).filter(id => item.expected.includes(id)).length;
  const avg = (items, fn) => items.reduce((sum, item) => sum + fn(item), 0) / items.length;
  return { recall5: avg(positive, item => hits(item, 5) / item.expected.length),
    recall10: avg(positive, item => hits(item, 10) / item.expected.length),
    precision5: avg(positive, item => hits(item, 5) / 5),
    mrr10: avg(positive, item => { const rank = item.returned.findIndex(id => item.expected.includes(id)); return rank < 0 ? 0 : 1 / (rank + 1); }),
    negativeCasesWithResults: discovery.filter(item => item.expected?.length === 0 && item.returned.length).length,
    evidenceHits: evidence.filter(item => item.hit).length, evidenceCases: evidence.length,
    citationsVerified: evidence.reduce((n, item) => n + item.verified, 0), citations: evidence.reduce((n, item) => n + item.total, 0),
    discoveryMs: time(discoveryMs), evidenceMs: time(evidenceMs), discovery, evidence };
}

const port = Number(process.argv.find(arg => arg.startsWith('--port='))?.slice(7) ?? 27017);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid local Mongo port');
const database = `udaan_retrieval_eval_${process.pid}_${Date.now()}`;
try {
  await mongoose.connect(`mongodb://127.0.0.1:${port}/${database}`, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 3000 });
  await Scholarship.collection.insertMany(schemes.map(scheme => ({ ...scheme, _id: oid(scheme._id ?? scheme.id) })));
  await SourceSnapshot.collection.insertMany([...snapshots].map(([id, snapshot]) => ({ ...snapshot, _id: oid(id) })));
  const baseline = createMongoResearchRepository();
  const result = { asOf: cases.asOf, schemes: schemes.length, snapshots: snapshots.size, baseline: await measure(baseline) };
  if (!process.argv.includes('--baseline')) {
    const encoder = createLocalEncoder();
    const modelStart = performance.now();
    await encoder.warm();
    const modelWarmMs = performance.now() - modelStart;
    const fallbacks = [];
    const index = navigatorSemanticIndex(mongoose.connection.db, encoder, stage => fallbacks.push(stage));
    const start = performance.now();
    const counts = await index.reconcile();
    result.index = { model: EMBEDDING_VERSION, modelWarmMs, indexingMs: performance.now() - start,
      bsonBytes: await index.storageBytes(), rssBytes: process.memoryUsage().rss, ...counts };
    if (counts.failed || counts.indexed !== schemes.length) throw new Error(`Incomplete backfill: ${JSON.stringify(counts)}`);
    for (const mode of ['vector', 'hybrid']) {
      result[mode] = await measure(createMongoResearchRepository({ semantic: index, mode }),
        (scheme, sources, query) => findPassagesHybrid(scheme, sources, query, { includeContext: true }, index.rankPassages, mode));
    }
    result.fallbackStages = fallbacks;
    result.toolChecks = {};
    for (const [mode, repository] of [['baseline', baseline], ['hybrid', createMongoResearchRepository({ semantic: index })]]) {
      const item = cases.discovery.find(row => row.id === 'exact-pragati');
      const tools = createResearchTools({ repository, profile: { gender: 'Male', familyIncome: 900000 }, retrieval: plan(item), includeContext: true, now: () => new Date(cases.asOf) });
      const search = await tools.execute('searchScholarships', { query: item.query });
      const [schemeId] = item.expected;
      const evaluation = await tools.execute('evaluateMatches', { schemeIds: [schemeId] });
      const evidence = await tools.execute('findGuidelinePassages', { schemeId, query: 'maximum annual earnings' });
      const finished = await tools.execute('finishInvestigation', { selections: [{ schemeId, evidenceIds: evidence.passages.slice(0, 2).map(p => p.id) }] });
      result.toolChecks[mode] = { matching: evaluation.matches[0].status, excludedFromShortlist: !search.schemes.some(item => item.schemeId === schemeId),
        qualification: finished.entries[0].qualification.status, recordedStatus: finished.entries[0].status,
        citationsAccepted: finished.entries[0].citations.length };
    }
  }
  console.log(JSON.stringify(result, null, 2));
} finally {
  if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
}
