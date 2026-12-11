import mongoose from 'mongoose';
import { createLocalEncoder } from '../agents/navigator/semanticModel.js';
import { navigatorSemanticIndex } from '../agents/navigator/semanticRuntime.js';

const prepare = process.argv.includes('--prepare-model');
const encoder = createLocalEncoder({ download: prepare, efficient: true });
try {
  await encoder.warm();
  if (prepare) console.log('Navigator embedding model cached and verified.');
  else {
    if (!process.env.MONGO_URI) throw new Error('Set MONGO_URI for the database to backfill.');
    const { connection } = await mongoose.connect(process.env.MONGO_URI, { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 5000 });
    const index = navigatorSemanticIndex(connection.db, encoder, undefined, { preserveLongPassages: true });
    const result = await index.reconcile();
    console.log(JSON.stringify({ ...result, bsonBytes: await index.storageBytes() }, null, 2));
    if (result.failed) process.exitCode = 1;
  }
} catch (error) {
  console.error(`Embedding setup or indexing failed (${error.code ?? error.name}). Check the model cache, runtime installation and database access.`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
