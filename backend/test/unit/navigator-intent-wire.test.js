import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { z } from 'zod';
import { parseResearchIntent, validateResearchIntent, intentMessages, RESEARCH_INTENT_RESPONSE_FORMAT } from '../../src/agents/navigator/researchIntent.js';
import { createGeminiProvider } from '../../src/agents/navigator/geminiProvider.js';
import { jsonResponse } from '../navigatorHelpers.js';

const diagnosis = JSON.parse(fs.readFileSync(new URL('../../evaluations/results/2026-11-02-intent-reliability-diagnose.json', import.meta.url)));
const original = JSON.parse(diagnosis.modelResponses[0].message.content);
const messages = intentMessages(diagnosis.question);
const wire = z.fromJSONSchema(RESEARCH_INTENT_RESPONSE_FORMAT.json_schema.schema);
const parse = content => parseResearchIntent({ intentFormat: 'json_schema', message: { content } }, messages);
const changed = (field, value) => { const raw = structuredClone(original); raw.constraints.find(c => c.field === field).value = value; return raw; };

test('a real freshly generated intent remains unchanged through the typed/source boundary', () => {
  assert.deepEqual(parse(JSON.stringify(original)), original);
  assert.deepEqual(validateResearchIntent(original, messages), original);
});

for (const [field, value] of [['scheme', [original.constraints.find(c => c.field === 'scheme').value]], ['studyYear', '4'], ['studyYear', ['4']]]) {
  test(`wire-admitted ${field} representation is decoded losslessly: ${JSON.stringify(value)}`, async () => {
    const raw = changed(field, value), before = structuredClone(raw);
    assert.equal(wire.safeParse(raw).success, true, 'the provider was explicitly allowed to generate this encoding');
    assert.throws(() => validateResearchIntent(raw, messages), e => e.code === 'INVALID_RESEARCH_INTENT', 'reproduce the pre-decoding contract mismatch');
    let attempts = 0, reserved = 0;
    const provider = createGeminiProvider({ apiKey: 'offline-only', model: diagnosis.run.model, fetchImpl: async () => {
      attempts++; return jsonResponse({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(raw) }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10 } });
    } });
    const result = await provider.complete({ mode: 'research_intent', messages, reserveCall: async () => { reserved++; } });
    assert.deepEqual(parseResearchIntent(result, messages), original);
    assert.deepEqual(raw, before); assert.equal(attempts, 1); assert.equal(reserved, 1);
  });
}

test('only a complete JSON document in an optional outer JSON fence/BOM is decoded', () => {
  for (const wrap of [s => `\uFEFF${s}`, s => `\`\`\`json\n${s}\n\`\`\``, s => `\`\`\`\r\n${s}\r\n\`\`\``]) {
    assert.deepEqual(parse(wrap(JSON.stringify(original))), original);
  }
  for (const content of [JSON.stringify(original).slice(0, -2), `Explanation first\n${JSON.stringify(original)}`, `${JSON.stringify(original)} trailing`, `\`\`\`json\n${JSON.stringify(original)}\n\`\`\`\n\`\`\`json\n{}\n\`\`\``]) {
    assert.throws(() => parse(content), e => e.intentDiagnostics?.[0]?.code === 'MALFORMED_INTENT');
  }
});

test('income literal decoding preserves the exact amount and inequality without inferring private profile fields', () => {
  const goal = 'Our annual income is 312450; exclude awards restricted to postgraduate students.';
  const raw = { objective: 'Research the stated conditions', searchQuery: '', ambiguities: [], questions: [], constraints: [
    { field: 'incomeCeiling', role: 'applicant_current', operator: 'include', value: '312450', source: { messageIndex: 0, quote: 'annual income is 312450' } },
    { field: 'educationLevel', role: 'funding', operator: 'exclude', value: 'PG', source: { messageIndex: 0, quote: 'exclude awards restricted to postgraduate students' } },
  ] };
  const result = parseResearchIntent({ intentFormat: 'json_schema', message: { content: JSON.stringify(raw) } }, intentMessages(goal));
  assert.equal(result.constraints[0].value, 312450); assert.equal(result.constraints[0].operator, 'include');
  assert.equal(result.constraints[1].operator, 'exclude'); assert.equal(result.constraints[1].value, 'PG');
  assert.deepEqual(result.constraints.map(c => c.source), raw.constraints.map(c => c.source));
});

test('ambiguous values, units, invalid bounds and altered sources remain rejected rather than guessed', () => {
  for (const raw of [changed('scheme', ['Award A', 'Award B']), changed('studyYear', ['4', '5']), changed('studyYear', 'fourth'),
    changed('studyYear', '4 years'), changed('studyYear', '4.1'), changed('studyYear', '4e0'), changed('studyYear', '0004'),
    changed('studyYear', '9007199254740993'), changed('studyYear', '21')]) {
    assert.throws(() => parse(JSON.stringify(raw)), e => e.code === 'INVALID_RESEARCH_INTENT');
  }
  const altered = changed('studyYear', '4'); altered.constraints.find(c => c.field === 'studyYear').source.quote = 'promoted to fifth year';
  assert.throws(() => parse(JSON.stringify(altered)), e => e.intentDiagnostics[0].code === 'INTENT_SOURCE_MISMATCH');
  const role = changed('studyYear', '4'); role.constraints.find(c => c.field === 'studyYear').role = 'applicant_domicile';
  assert.throws(() => parse(JSON.stringify(role)), e => e.intentDiagnostics.some(d => d.property === 'role' && d.kind === 'invalid_value'));
});

test('remaining schema failures identify safe properties, never rejected text or values', () => {
  const raw = changed('scheme', ['PRIVATE_VALUE_A', 'PRIVATE_VALUE_B']);
  assert.throws(() => parse(JSON.stringify(raw)), e => {
    assert.ok(e.intentDiagnostics.some(d => d.section === 'constraints' && d.field === 'scheme' && d.property === 'value' && d.kind === 'invalid_type'));
    assert.doesNotMatch(JSON.stringify(e.intentDiagnostics), /PRIVATE|Pragati|B\.Tech/); return true;
  });
});
