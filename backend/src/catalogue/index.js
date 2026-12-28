/** The one catalogue view this server process shares. */
import { createCatalogueIndex } from './catalogueIndex.js';

// Answers cached before English titles or link checks arrived would keep showing the old ones.
const clearAnswers = async () => { const { clearScholarshipCache } = await import('../middlewares/cacheMiddleware.js'); await clearScholarshipCache(); };
const shared = createCatalogueIndex({ onChange: clearAnswers });
export const getCatalogue = shared.get;
export const refreshCatalogue = async () => { await shared.rebuild(); await clearAnswers(); };
