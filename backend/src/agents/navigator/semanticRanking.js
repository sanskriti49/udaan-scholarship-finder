export const DIMENSIONS = 384;
// Normalized E5 vectors use a dot product as cosine similarity.
export function packVector(values) {
  if (values.length !== DIMENSIONS || values.some(value => !Number.isFinite(value))
    || Math.abs(values.reduce((total, value) => total + value ** 2, 0) - 1) > .02) {
    throw new Error('Invalid embedding');
  }
  const buffer = Buffer.allocUnsafe(DIMENSIONS * 4);
  values.forEach((value, i) => buffer.writeFloatLE(value, i * 4));
  return buffer;
}

export function scoreVectors(query, entries) {
  return entries.flatMap(({ id, vector }) => {
    // The native driver returns BSON Binary; fixture and newly generated rows use Buffer.
    const bytes = Buffer.isBuffer(vector) ? vector : vector?.value?.();
    if (bytes?.length !== DIMENSIONS * 4) return [];
    const buffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    let score = 0;
    for (let i = 0; i < DIMENSIONS; i++) score += query[i] * buffer.readFloatLE(i * 4);
    return Number.isFinite(score) && Math.abs(score) <= 1.001 ? [{ id: String(id), score }] : [];
  }).sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}

export function semanticRank(query, entries, minimum = .8) {
  return scoreVectors(query, entries).filter(item => item.score >= minimum).map(item => item.id);
}

export function reciprocalRankFusion(lists, rankConstant = 20, weights = []) {
  const scores = new Map();
  lists.forEach((list, channel) => [...new Set(list)].forEach((id, index) => {
    scores.set(id, (scores.get(id) ?? 0) + (weights[channel] ?? 1) / (rankConstant + index + 1));
  }));
  return [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a));
}
