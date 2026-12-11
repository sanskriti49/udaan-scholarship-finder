// Read-only export of Navigator's public catalogue and referenced official snapshots.
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import mongoose from 'mongoose';
import { schemeEvidenceReferences } from '../src/agents/navigator/passages.js';

const output = process.argv[2];
if (!output || !process.env.MONGO_URI) throw new Error('Set MONGO_URI and supply an output .json.gz path.');
const projection = fields => Object.fromEntries(fields.split(' ').map(field => [field, 1]));
const ids = mongoose.Types.ObjectId;
try {
  const { connection } = await mongoose.connect(process.env.MONGO_URI, {
    autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 12000,
  });
  const capturedAt = new Date().toISOString();
  const schemes = await connection.db.collection('scholarships').find({ 'publication.state': 'published', legacy: { $ne: true } }, {
    projection: projection('title officialTitle schemeKey organization description summary tags category sourceType authorityTier level state applicationLink officialLinks publication legacy currentCycle status freshness sortDeadline eligibility ruleTree rules requiredDocuments fieldEvidence dataQuality dataHash provenanceQuotes'),
    maxTimeMS: 15000,
  }).sort({ _id: 1 }).toArray();
  if (!schemes.length) throw new Error('Public catalogue is empty.');
  const references = [...new Set(schemes.flatMap(scheme => schemeEvidenceReferences(scheme).map(ref => String(ref.snapshotId))).filter(id => /^[0-9a-f]{24}$/i.test(id)))];
  const snapshots = await connection.db.collection('sourcesnapshots').find({ _id: { $in: references.map(id => new ids(id)) } }, {
    projection: projection('sourceId url kind fetchedAt textHash sha256 text pages quality documentDate fetchMethod capturedSourceType authorityTier'),
    maxTimeMS: 15000,
  }).sort({ _id: 1 }).toArray();
  const payload = mongoose.mongo.BSON.EJSON.stringify({ capturedAt, references: references.length, schemes, snapshots }, { relaxed: false });
  const archive = gzipSync(payload, { level: 9 });
  await writeFile(output, archive, { flag: 'wx' });
  console.log(JSON.stringify({ capturedAt, scholarships: schemes.length, sources: snapshots.length, references: references.length,
    bytes: archive.length, sha256: createHash('sha256').update(archive).digest('hex') }));
} finally { await mongoose.disconnect(); }
