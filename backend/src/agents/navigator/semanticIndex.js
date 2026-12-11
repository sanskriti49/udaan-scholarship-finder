import { createHash, randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { answerablePassage, preparePassages, schemeEvidenceReferences } from './passages.js';
import { EMBEDDING_VERSION } from './semanticModel.js';
import { packVector, scoreVectors, semanticRank } from './semanticRanking.js';

export const EMBEDDINGS_COLLECTION = 'navigator_embeddings';
const MAX_CATALOGUE = 1000;
const MAX_PASSAGES = 64;
const BATCH = 4;
export const EMBEDDING_FIELDS = 'title officialTitle organization description summary tags eligibility level state fieldEvidence officialLinks currentCycle requiredDocuments';
const fields = EMBEDDING_FIELDS.split(' ');
const publicRecord = { 'publication.state': 'published', legacy: { $ne: true } };
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const section = (value, max) => typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim().slice(0, max) : '';

export function catalogueMaterial(scheme) {
  const eligibility = scheme.eligibility ?? {};
  const excerpts = (scheme.fieldEvidence ?? []).filter(ref => /^(?:eligibility|rules|description|summary|objective|familyIncome|casteGroups|gender|amount)/iu.test(ref.field ?? ''))
    .map(ref => section(ref.quote, 220)).filter(Boolean);
  const text = [section(scheme.title, 240), section(scheme.officialTitle, 240), section(scheme.organization, 100),
    section(scheme.description, 450), section(scheme.summary, 240),
    section([scheme.level, scheme.state, ...(scheme.tags ?? []), ...(eligibility.eligibleStreams ?? []),
      ...(eligibility.casteCategories ?? []), eligibility.gender === 'Any' ? null : eligibility.gender].filter(Boolean).join(' '), 160),
    ...excerpts.slice(0, 4)].filter(Boolean).filter((item, index, all) => all.indexOf(item) === index).join('\n').slice(0, 1800);
  return { text, hash: digest(text) };
}

const snapshotIds = scheme => [...new Set(schemeEvidenceReferences(scheme).map(ref => String(ref.snapshotId)))]
  .filter(id => /^[a-f0-9]{24}$/iu.test(id)).slice(0, 12);
const evidenceHash = scheme => digest([scheme.officialLinks, scheme.officialTitle || scheme.title,
  schemeEvidenceReferences(scheme).map(ref => [String(ref.snapshotId), ref.field, ref.charStart, ref.charEnd, ref.textHash, ref.quote])]);

export function createSemanticIndex({ db, ScholarshipModel, loadSnapshots, encoder, preserveLongPassages = false, onFallback = () => {} }) {
  const entries = db.collection(EMBEDDINGS_COLLECTION);
  const currentVersion = { version: preserveLongPassages ? `${EMBEDDING_VERSION}:passage-windows-v2` : EMBEDDING_VERSION };
  const projection = Object.fromEntries(fields.map(field => [field, 1]));
  const findById = id => ScholarshipModel.findOne({ ...publicRecord, _id: id }).select(EMBEDDING_FIELDS).maxTimeMS(3000).lean();
  const attempts = new Map();
  const scans = new Map();
  function loadCatalogue(conditions, share) {
    const read = () => ScholarshipModel.aggregate([
      { $match: { $and: conditions } }, { $limit: MAX_CATALOGUE + 1 },
      { $project: projection },
      { $lookup: { from: EMBEDDINGS_COLLECTION, localField: '_id', foreignField: '_id',
        pipeline: [{ $match: currentVersion }, { $project: { vector: 1, catalogueHash: 1 } }], as: '_vector' } },
    ]).option({ maxTimeMS: 500 }).exec();
    if (!share) return read();
    // Concurrent requests with identical database filters can share the same
    // read. Per-request entity scope and hydration still run independently.
    const key = mongoose.mongo.BSON.EJSON.stringify(conditions);
    if (scans.has(key)) return scans.get(key);
    if (scans.size >= 8) throw new Error('Too many concurrent catalogue scans');
    const pending = read().finally(() => scans.delete(key));
    scans.set(key, pending);
    return pending;
  }
  const fallback = stage => {
    if (Date.now() - (attempts.get(stage) ?? 0) < 30_000) return;
    attempts.set(stage, Date.now());
    onFallback(stage);
  };
  async function rank(stage, task) {
    let timer;
    try {
      return await Promise.race([task(), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Semantic retrieval deadline')), 800);
      })]);
    } catch {
      fallback(stage);
      return null;
    } finally { clearTimeout(timer); }
  }

  async function update(scheme) {
    const material = catalogueMaterial(scheme);
    const sourceHash = evidenceHash(scheme);
    const prior = await entries.findOne({ _id: scheme._id }, { maxTimeMS: 3000 });
    const compatible = prior?.version === currentVersion.version || prior?.version === EMBEDDING_VERSION ? prior : null;
    const sameEvidence = compatible?.version === currentVersion.version && compatible.evidenceHash === sourceHash;
    if (compatible?.catalogueHash === material.hash && sameEvidence) return 'unchanged';
    const vector = compatible?.catalogueHash === material.hash ? compatible.vector : packVector((await encoder.passages([material.text]))[0]);
    let passages = compatible?.version === currentVersion.version ? compatible.passages ?? [] : [], complete = true;
    if (!sameEvidence) {
      const ids = snapshotIds(scheme);
      const snapshots = ids.length ? await loadSnapshots(ids) : [];
      complete = snapshots.length === ids.length;
      const candidates = preparePassages(scheme, snapshots, '', { includeContext: true }).ranked
        .filter(answerablePassage).slice(0, MAX_PASSAGES);
      const existing = new Map(passages.map(passage => [passage.id, passage]));
      const needed = candidates.filter(passage => !existing.has(passage.id));
      for (let i = 0; i < needed.length; i += BATCH) {
        const batch = needed.slice(i, i + BATCH);
        const texts = batch.map(p => [p.sectionTitle, p.evidence.quote].filter(Boolean).join('\n'));
        if (preserveLongPassages) {
          const windows = await encoder.passageWindows(texts);
          batch.forEach((p, index) => existing.set(p.id, { id: p.id, windows: windows[index].map(packVector) }));
        } else {
          const vectors = await encoder.passages(texts);
          batch.forEach((p, index) => existing.set(p.id, { id: p.id, vector: packVector(vectors[index]) }));
        }
      }
      passages = candidates.map(passage => existing.get(passage.id));
    }
    const latest = await findById(scheme._id);
    if (!latest || catalogueMaterial(latest).hash !== material.hash || evidenceHash(latest) !== sourceHash) return 'superseded';
    try {
      const write = await entries.updateOne({ _id: scheme._id, generation: prior?.generation ?? { $exists: false } },
        { $set: { ...currentVersion, generation: randomUUID(), catalogueHash: material.hash, evidenceHash: complete ? sourceHash : null, vector, passages } },
        { upsert: !prior });
      return write.matchedCount || write.upsertedCount ? 'indexed' : 'superseded';
    } catch (error) {
      if (error.code === 11000) return 'superseded';
      throw error;
    }
  }

  return {
    reportFallback: fallback,
    async reconcile({ signal } = {}) {
      const counts = { indexed: 0, unchanged: 0, superseded: 0, failed: 0, pruned: 0 };
      const cursor = ScholarshipModel.find(publicRecord).select(EMBEDDING_FIELDS).sort({ _id: 1 }).lean().cursor({ batchSize: 20 });
      for await (const scheme of cursor) {
        if (signal?.aborted) return counts;
        try { counts[await update(scheme)]++; }
        catch { counts.failed++; fallback('indexing'); }
      }
      for await (const entry of entries.find({}, { projection: { generation: 1 }, batchSize: 50 })) {
        if (signal?.aborted) break;
        if (!(await findById(entry._id))) {
          counts.pruned += (await entries.deleteOne({ _id: entry._id, generation: entry.generation })).deletedCount;
        }
      }
      return counts;
    },
    discovery({ conditions, text, inScope, scored = false }) {
      return rank('discovery', async () => {
        const rows = await loadCatalogue(conditions, scored);
        if (rows.length > MAX_CATALOGUE) throw new Error('Catalogue exceeds exact scan limit');
        const scoped = rows.filter(inScope);
        if (scored && !scoped.length) return { complete: true, hits: [] };
        const candidates = scoped.filter(row => row._vector[0]?.catalogueHash === catalogueMaterial(row).hash);
        if (!candidates.length) return null;
        const query = await encoder.query(text);
        if (!query) return scored ? null : [];
        const hashes = new Map(candidates.map(row => [String(row._id), row._vector[0].catalogueHash]));
        if (scored) {
          const hits = scoreVectors(query, candidates.map(row => ({ id: row._id, vector: row._vector[0].vector })))
            .map(hit => ({ ...hit, hash: hashes.get(hit.id) }));
          return { hits, complete: hits.length === scoped.length };
        }
        return semanticRank(query, candidates.map(row => ({ id: row._id, vector: row._vector[0].vector })))
          .map(id => ({ id, hash: hashes.get(id) }));
      });
    },
    rankPassages(scheme, candidates, text) {
      if (!candidates.length) return null;
      return rank('passages', async () => {
        const row = await entries.findOne({ _id: scheme._id, ...currentVersion }, { projection: { passages: 1 }, maxTimeMS: 500 });
        if (!row?.passages?.length) return null;
        const ids = new Set(candidates.map(passage => passage.id));
        const scoped = row.passages.filter(passage => ids.has(passage.id));
        if (!scoped.length) return null;
        const query = await encoder.query(text);
        const vectors = preserveLongPassages
          ? scoped.flatMap(passage => passage.windows.map(vector => ({ id: passage.id, vector })))
          : scoped;
        return query ? [...new Set(semanticRank(query, vectors))] : [];
      });
    },
    async storageBytes() {
      let bytes = 0;
      for await (const row of entries.find()) bytes += mongoose.mongo.BSON.calculateObjectSize(row);
      return bytes;
    },
  };
}
