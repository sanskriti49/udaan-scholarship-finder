import assert from 'node:assert/strict';
import { loadEncoder } from '../semantic-runtime/embed.js';
import { EMBEDDING_VERSION } from '../src/agents/navigator/semanticModel.js';

const [model, suffix] = EMBEDDING_VERSION.split('@');
const [revision] = suffix.split(':');
const encode = await loadEncoder({ model, revision, efficient: true });
const short = 'query: महाराष्ट्र में छात्रवृत्ति';
const tail = 'EXCEPTION: Students admitted through the management quota are excluded.';
const long = `${'आर्थिक सहायता पाठ्यक्रम अलगू विषय दिल्ली बदलाव '.repeat(115)}${tail}`;
const windows = encode.windows(long);
assert.ok(windows.length > 1);
assert.ok(windows.at(-1).includes(tail));
const [one] = await encode([short]);
const [padded, ...passages] = await encode([short, ...windows.map(text => `passage: ${text}`)]);
const dot = (a, b) => a.reduce((total, value, i) => total + value * b[i], 0);
for (const vector of [one, padded, ...passages]) {
  assert.equal(vector.length, 384);
  assert.ok(Math.abs(dot(vector, vector) - 1) < 1e-4);
}
// Quantized inference can change scales slightly with different batch padding.
assert.ok(dot(one, padded) > .995);
const [query] = await encode(['query: Are management quota applicants eligible for this programme?']);
const similarities = passages.map(vector => dot(query, vector));
assert.ok(similarities.at(-1) > similarities[0]);
console.log(JSON.stringify({ version: EMBEDDING_VERSION, windows: windows.length,
  paddingCosine: dot(one, padded), firstWindowCosine: similarities[0], lastWindowCosine: similarities.at(-1) }));
