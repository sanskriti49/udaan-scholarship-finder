import test from 'node:test';
import assert from 'node:assert/strict';
import { INTENT_PROMPT, parseResearchIntent, compileResearchIntent, intentMessages } from '../../src/agents/navigator/researchIntent.js';
import { researchFixture } from '../navigatorHelpers.js';
import { memoryJourney } from '../adaptiveFixture.js';

// Fictional awards and scripted extractions test provenance, not model fluency
// or any real award's policy. Question labels may paraphrase; anchors may not.
const question = (text, quote, messageIndex = 0) => ({ text, source: { quote, messageIndex } });
const decode = (goal, questions, constraints = [], conversation = []) => {
  const raw = { objective: 'Investigate the requested award conditions', searchQuery: '', constraints, questions, ambiguities: [] };
  return parseResearchIntent({ intentFormat: 'json_schema', message: { content: JSON.stringify(raw) } }, intentMessages(goal, conversation));
};

const cases = [
  { name: 'arts funding with comma-separated questions',
    goal: 'For the Riverbank Arts Bursary, how much support is available, and which expenses are excluded?',
    questions: [question('What amount does the bursary provide?', 'how much support is available?'), question('Which costs are outside its scope?', 'which expenses are excluded?')] },
  { name: 'research travel with a colon, semicolons and exclamation mark',
    goal: 'Research Travel Grant: when can I apply; how are recipients selected; is conference travel covered!',
    questions: [question('What is the application window?', 'when can I apply?'), question('How is selection decided?', 'how are recipients selected.'), question('Does support include conference travel?', 'is conference travel covered?')] },
  { name: 'short independent question without a word-count heuristic',
    goal: 'Can I apply; which fees are covered?',
    questions: [question('Could I submit an application?', 'Can I apply?'), question('What fees does the award cover?', 'which fees are covered?')] },
  { name: 'hostel aid over multiple lines with whitespace-equivalent anchors',
    goal: 'Hostel Support Fund\nWhere can\n  I apply.\nWhich documents\tare needed?',
    questions: [question('Where is the application submitted?', 'Where can I apply?'), question('What paperwork is required?', 'Which documents are needed?')] },
  { name: 'numbered subquestions retain every independent question',
    goal: 'Community Science Award:\n1) Who can apply?\n2) Is it means-tested?\n3) Which forms must I submit?',
    questions: [question('Who is eligible to apply?', 'Who can apply?'), question('Does household income matter?', 'Is it means-tested?'), question('What application forms are required?', 'Which forms must I submit?')] },
  { name: 'Unicode sentence endings and an emoji preserve original offsets',
    goal: '🎓 Is it open？ Which programme is covered。',
    questions: [question('Is the application window open?', 'Is it open?'), question('Which programmes receive support?', 'Which programme is covered?')] },
  { name: 'internal decimal punctuation stays exact',
    goal: 'Merit Award: is a GPA of 3.5 sufficient, and can part-time students apply?',
    questions: [question('Does the recorded minimum include a GPA of 3.5?', 'is a GPA of 3.5 sufficient?'), question('Does the guidance cover part-time study?', 'can part-time students apply?')] },
  { name: 'parenthetical content and exclusions survive paraphrased labels',
    goal: 'Access Bursary: do they cover equipment (excluding laptops); is there a separate disability certificate requirement?',
    questions: [question('What equipment is covered, with laptops excluded?', 'do they cover equipment (excluding laptops)?'), question('Is disability certification required?', 'is there a separate disability certificate requirement?')] },
];

for (const item of cases) test(`generic request anchoring: ${item.name}`, () => {
  const parsed = decode(item.goal, item.questions), compiled = compileResearchIntent(parsed);
  assert.equal(parsed.questions.length, item.questions.length);
  assert.deepEqual(parsed.questions.map(q => q.text), item.questions.map(q => q.text));
  for (const q of parsed.questions) assert.ok(item.goal.includes(q.source.quote), 'stored anchors are exact original substrings');
  for (const [index, q] of item.questions.entries()) {
    const requirement = compiled.retrieval.requirements.find(r => r.id === `q${index}`);
    assert.equal(requirement.text, q.text);
    assert.equal(requirement.field, 'question');
  }
});

test('ordered corrections, exact income, exclusions and partial profiles keep their existing contracts', () => {
  const conversation = [{ role: 'user', content: 'Only postgraduate funding; exclude national awards.' }];
  const goal = 'Actually undergraduate funding. Our annual income is\n  3,12,450. What is covered, and what is excluded?';
  const constraint = (field, operator, value, quote, role, messageIndex = 1) => ({ field, operator, value, role, source: { quote, messageIndex } });
  const parsed = decode(goal, [question('What costs can be supported?', 'What is covered?', 1), question('Which costs are excluded?', 'what is excluded?', 1)], [
    constraint('educationLevel', 'include', 'UG', 'undergraduate funding', 'funding'),
    constraint('state', 'exclude', 'All India', 'exclude national awards', 'funding', 0),
    constraint('incomeCeiling', 'include', 312450, 'annual income is 3,12,450', 'applicant_current'),
  ], conversation);
  const compiled = compileResearchIntent(parsed);
  assert.deepEqual(compiled.search.levels, ['UG']);
  assert.deepEqual(compiled.search.excludeStates, ['All India']);
  assert.equal(parsed.constraints[2].value, 312450);
  assert.equal(parsed.constraints[2].operator, 'include');
  assert.equal(parsed.constraints[2].source.quote, 'annual income is\n  3,12,450');
  assert.equal(compiled.search.familyIncome, undefined, 'AI extraction cannot fabricate private matching inputs');
  assert.equal(parsed.constraints.some(c => c.field === 'gender' || c.field === 'category'), false);
});

test('outer punctuation recovery works across clause delimiters and unpunctuated question lines', () => {
  for (const delimiter of [',', ';', ':', '.', '!', '?', '？', '\n', '\r\n', '\u2028']) for (const ending of ['?', '.', '!', '？']) {
    const goal = `Can I apply${delimiter} Which fees are covered?`;
    const parsed = decode(goal, [question('Could I submit an application?', `Can I apply${ending}`), question('Which costs can be supported?', 'Which fees are covered?')]);
    assert.ok(goal.includes(parsed.questions[0].source.quote));
    assert.deepEqual(parsed.questions.map(q => q.text), ['Could I submit an application?', 'Which costs can be supported?']);
  }
});

for (const [name, goal, anchor] of [
  ['a synonym inside an anchor', 'Who can qualify, and why?', 'Who can apply?'],
  ['an omitted negation', 'Can I not apply, and why?', 'Can I apply?'],
  ['an omitted exclusion', 'Is postgraduate study excluded, and which programmes qualify?', 'Is postgraduate study included?'],
  ['a changed decimal', 'Is a GPA of 3.5 sufficient, and why?', 'Is a GPA of 3.6 sufficient?'],
  ['a shortened decimal', 'Is the minimum GPA 3.5, and why?', 'Is the minimum GPA 3?'],
  ['a shortened grouped number', 'Do they cover fees of 500,000, and which costs are excluded?', 'Do they cover fees of 500?'],
  ['an exact substring that truncates a number', 'Do they cover fees of 500,000, and which costs are excluded?', 'Do they cover fees of 500'],
  ['an exact substring ending inside a grouped number', 'Do they cover fees of 500,000, and which costs are excluded?', 'Do they cover fees of 500,'],
  ['an exact substring starting inside a grouped number', 'Do they cover fees of 500,000, and which costs are excluded?', ',000'],
  ['a shortened spaced grouped number', 'Do they cover fees of 500, 000, and which costs are excluded?', 'Do they cover fees of 500?'],
  ['a number split by a line break', 'Do they cover fees of 500\n000, and which costs are excluded?', 'Do they cover fees of 500?'],
  ['a number fragment', 'Can support reach 500,000, and which costs are covered?', '000?'],
  ['a shortened year range', 'Does it cover 2026-27, and when does it close?', 'Does it cover 2026?'],
  ['a shortened year range with a typographic dash', 'Does it cover 2026–27, and when does it close?', 'Does it cover 2026?'],
  ['a missing percentage unit', 'Is the requirement 75%, and can results be provisional?', 'Is the requirement 75?'],
  ['a missing restriction after the proposed ending', 'Can I apply only if my institution is notified?', 'Can I apply?'],
  ['joined noncontiguous fragments', 'Who can apply, when do decisions arrive, and what is covered?', 'Who can apply and what is covered?'],
  ['an ambiguous recovered clause', 'is it open, or is it open;', 'is it open?'],
  ['changed internal punctuation', 'Can a part-time student apply, and why?', 'Can a part time student apply?'],
]) test(`source anchors reject ${name}`, () => {
  assert.throws(() => decode(goal, [question('Investigate the requested condition', anchor)]), error => {
    assert.equal(error.code, 'INVALID_RESEARCH_INTENT');
    assert.equal(error.intentDiagnostics[0].code, 'INTENT_SOURCE_MISMATCH');
    assert.doesNotMatch(JSON.stringify(error.intentDiagnostics), /500|GPA|notified|PRIVATE/);
    return true;
  });
});

test('a valid quote from the wrong user turn is not reassigned to make extraction pass', () => {
  assert.throws(() => decode('Which forms are required?', [question('When are applications due?', 'When is the deadline?', 1)], [],
    [{ role: 'user', content: 'When is the deadline?' }]), error => error.code === 'INVALID_RESEARCH_INTENT');
});

for (const item of [cases[0], cases[1]]) test(`unrelated compound request enters bounded research without fabricating an answer: ${item.name}`, async () => {
  const calls = [], fixture = researchFixture();
  const provider = { name: 'offline-fixture', model: 'scripted', async complete({ mode, messages }) {
    calls.push(mode);
    if (mode === 'research_intent') return { intentFormat: 'json_schema', message: { content: JSON.stringify({ objective: 'Investigate the requested award conditions', searchQuery: '', constraints: [], questions: item.questions, ambiguities: [] }) } };
    if (mode === 'research_decision') {
      const packet = JSON.parse(messages.at(-1).content);
      return { message: { content: JSON.stringify({ actionId: packet.actions[0]?.id ?? 'stop', query: '', focus: [] }) } };
    }
    assert.equal(mode, 'evidence_answer');
    // The generic synthetic catalogue contains no travel/arts policy proof.
    return { message: { content: JSON.stringify({ assessments: [] }) } };
  } };
  const { session, run } = await memoryJourney({ goal: item.goal, repository: fixture.repository }, { provider, tools: 8 });
  assert.equal(session.status, 'completed');
  assert.equal(calls[0], 'research_intent');
  assert.ok(run.events.some(e => e.type === 'tool_started' && e.tool === 'searchScholarships'));
  assert.ok(run.usage.modelCalls <= 3); assert.ok(run.usage.toolCalls <= 8);
  assert.deepEqual(run.privateProfile, {});
  for (const [index, q] of item.questions.entries()) {
    assert.equal(session.plan.intent.requirements.find(r => r.id === `q${index}`).text, q.text);
    for (const entry of session.plan.entries) {
      const finding = entry.answer?.conditions.find(c => c.requirementId === `q${index}`);
      if (finding) assert.equal(finding.status, 'unknown');
    }
  }
});

test('the production extractor instructions contain no example-specific prompt or scholarship', () => {
  assert.doesNotMatch(INTENT_PROMPT, /Pragati|AICTE|What academic conditions apply|B\.Tech|fourth year/iu);
  assert.match(INTENT_PROMPT, /each independent question separately/);
});
