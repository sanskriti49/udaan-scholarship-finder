import { reciprocalRankFusion } from './semanticRanking.js';

// Trained on the frozen tuning split. The wider ranking comparison favored
// vector discovery for the opt-in path while lexical remains its failover.
export const NAVIGATOR_DISCOVERY_POLICY = Object.freeze({
  feature: 'absolute',
  cutoff: 0.8323697327465882,
  ranking: Object.freeze({ weight: 0 }),
});

export function relevanceStatistic(hits, feature) {
  if (!hits.length) return -Infinity;
  if (feature === 'contrast' && hits.length >= 5) return hits[0].score - hits[Math.floor(hits.length / 2)].score;
  return feature === 'contrast' ? null : hits[0].score;
}

export function orderDiscovery(hits, lexical, { weight = 0, k = 20, lexicalDepth = 12 } = {}, limit = 48) {
  if (!weight) return hits.slice(0, limit);
  const byId = new Map(hits.map(hit => [hit.id, hit]));
  const lexicalIds = lexical.filter(id => byId.has(id)).slice(0, lexicalDepth);
  return reciprocalRankFusion([lexicalIds, hits.slice(0, limit).map(hit => hit.id)], k, [weight, 1])
    .slice(0, limit).map(id => byId.get(id));
}

export function calibratedDiscovery(policy) {
  const select = ({ hits, complete }, lexical, limit) => {
    // Partial indexing, timeouts and stale records are availability failures.
    // They cannot establish that there is no plausible match in the catalogue.
    if (!complete) return null;
    const relevance = relevanceStatistic(hits, policy.feature);
    if (!hits.length || (relevance != null && relevance < policy.cutoff)) return [];
    if (relevance == null && hits[0].score < policy.absoluteFallback) return [];
    return orderDiscovery(hits, lexical, policy.ranking, limit);
  };
  return Object.assign(select, { usesLexical: Boolean(policy.ranking?.weight) });
}
