import Scholarship from '../../models/Scholarship.js';
import { createMongoResearchRepository } from './mongoRepository.js';
import { createSemanticIndex } from './semanticIndex.js';
import { createLocalEncoder } from './semanticModel.js';
let processEncoder;

export function navigatorSemanticIndex(db, encoder, onFallback, options) {
  return createSemanticIndex({ db, encoder, ScholarshipModel: Scholarship,
    loadSnapshots: createMongoResearchRepository().getSnapshots, onFallback, ...options });
}

export function startSemanticRetrieval(db, { logger = console, intervalMs = 10 * 60_000 } = {}) {
  const encoder = processEncoder ??= createLocalEncoder({ efficient: true });
  const index = navigatorSemanticIndex(db, encoder, stage => logger.warn(`[Navigator retrieval] ${stage} unavailable; lexical retrieval remains available.`),
    { preserveLongPassages: true });
  const shutdown = new AbortController();
  let timer, running, warmed = false;
  const tick = () => {
    running = (async () => {
      try {
        if (!warmed) {
          await encoder.warm();
          warmed = true;
        }
        const result = await index.reconcile({ signal: shutdown.signal });
        if (result.indexed || result.pruned || result.failed) logger.info('[Navigator retrieval] Index reconciliation', result);
      } catch { index.reportFallback('indexing'); }
      if (!shutdown.signal.aborted) {
        timer = setTimeout(tick, warmed ? intervalMs : 60_000);
        timer.unref();
      }
    })();
  };
  timer = setTimeout(tick, 1000);
  timer.unref();
  return { index, async close() { shutdown.abort(); clearTimeout(timer); await running; } };
}
