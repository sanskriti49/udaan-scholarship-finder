import { packVector } from './semanticRanking.js';
import { createHash } from 'node:crypto';

const MODEL = 'Xenova/multilingual-e5-small';
const REVISION = '761b726dd34fb83930e26aab4e9ac3899aa1fa78';
export const EMBEDDING_VERSION = `${MODEL}@${REVISION}:q8:mean:l2:text-v1`;
const LOAD_RETRY_MS = 60_000;

// Only topical search text is passed here. Never pass the account/profile object.
export function semanticQuery(text) {
  return String(text ?? '').normalize('NFKC')
    .replace(/[^\s@]+@[^\s@]+\.[^\s@]+/gu, ' ')
    .replace(/\p{N}+/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, 600);
}

export function createLocalEncoder({ download = false, efficient = false, cacheSize = efficient ? 64 : 0, load = async () => {
  const { loadEncoder } = await import('../../../semantic-runtime/embed.js');
  return loadEncoder({ model: MODEL, revision: REVISION, download, efficient });
} } = {}) {
  let loaded, retryAt = 0, busy = false;
  let tail = Promise.resolve(), queued = 0;
  const cached = new Map(), pending = new Map();
  function initialized() {
    if (!loaded && Date.now() < retryAt) throw new Error('Encoder temporarily unavailable');
    loaded ??= Promise.resolve().then(load).catch(error => {
      loaded = null;
      retryAt = Date.now() + LOAD_RETRY_MS;
      throw error;
    });
    return loaded;
  }
  async function encode(texts, kind) {
    const encoder = await initialized();
    const vectors = await encoder(texts.map(text => `${kind}: ${text}`));
    if (vectors.length !== texts.length) throw new Error('Incomplete embedding batch');
    vectors.forEach(packVector);
    return vectors;
  }
  function schedule(work, expires = Infinity) {
    if (queued >= 5) throw new Error('Encoder queue is full');
    queued++;
    const job = tail.then(() => {
      if (Date.now() > expires) throw new Error('Encoder queue deadline');
      return work();
    });
    tail = job.catch(() => {}).finally(() => queued--);
    return job;
  }
  return {
    warm: () => efficient ? schedule(() => encode(['scholarship'], 'query')) : encode(['scholarship'], 'query'),
    async query(text) {
      const query = semanticQuery(text);
      if (!/\p{L}/u.test(query)) return null;
      if (efficient) {
        const key = createHash('sha256').update(query).digest('hex');
        const hit = cached.get(key);
        if (hit && hit.expires > Date.now()) {
          cached.delete(key);
          cached.set(key, hit);
          return hit.vector;
        }
        if (pending.has(key)) return pending.get(key);
        const job = schedule(async () => {
          const [vector] = await encode([query], 'query');
          if (cacheSize) {
            cached.set(key, { vector, expires: Date.now() + 300_000 });
            if (cached.size > cacheSize) cached.delete(cached.keys().next().value);
          }
          return vector;
        }, Date.now() + 550).finally(() => pending.delete(key));
        pending.set(key, job);
        return job;
      }
      // A backfill or another request may own the CPU slot. Let Navigator fall
      // back instead of queueing requests behind native inference.
      if (busy || !loaded) throw new Error('Encoder busy or warming');
      busy = true;
      try { return (await encode([query], 'query'))[0]; }
      finally { busy = false; }
    },
    async passages(texts) {
      if (efficient) return schedule(() => encode(texts, 'passage'));
      if (busy) throw new Error('Encoder busy');
      busy = true;
      try { return await encode(texts, 'passage'); }
      finally { busy = false; }
    },
    async passageWindows(texts) {
      // Share the same queue as student queries, including between windows
      // of a large source section.
      const encoder = await initialized();
      const windows = texts.map(text => encoder.windows(text));
      const flat = windows.flat();
      const vectors = [];
      for (let start = 0; start < flat.length; start += 4) {
        vectors.push(...await schedule(() => encode(flat.slice(start, start + 4), 'passage')));
      }
      let offset = 0;
      return windows.map(parts => {
        const end = offset + parts.length;
        const result = vectors.slice(offset, end);
        offset = end;
        return result;
      });
    },
  };
}
