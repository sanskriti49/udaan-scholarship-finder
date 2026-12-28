import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { runStudentCase } from '../../evaluations/studentRunner.js';
import { loadStudentCorpus, PRAGATI, policyFacts } from '../../evaluations/studentQuestions.js';
import { applyEvidenceAnswer } from '../../src/agents/navigator/evidenceAnswer.js';
import { verifyEvidence } from '../../src/pipeline/core/evidence.js';
import { studentFindings } from '../../../frontend/src/navigator/studentFindings.js';
import { compileResearchIntent } from '../../src/agents/navigator/researchIntent.js';

const read = name => JSON.parse(fs.readFileSync(new URL(`../../evaluations/results/${name}`, import.meta.url)));
const live = read('2026-11-01-gemini-agentic-observation.json'), receipt = read('2026-11-01-gemini-agentic-receipt.json');
const packets = [], calls = [];
const replay = runStudentCase({ item: { id: 'frozen-live-agentic', question: live.question }, corpus: loadStudentCorpus(), config: receipt.budgets,
  provider: { name: 'frozen-live-replay', model: receipt.model, async complete({ mode, messages }) {
    calls.push(mode); if (mode === 'evidence_answer') packets.push(JSON.parse(messages.at(-1).content));
    return structuredClone(live.modelResponses.find(r => r.mode === mode));
  } } });

test('the actual live result retains five original source proofs and an exhausted separate receipt', () => {
  assert.equal(receipt.actualAttemptCount, 3);
  assert.deepEqual(receipt.attempts.map(a => a.mode), ['research_intent', 'research_decision', 'evidence_answer']);
  assert.ok(receipt.attempts.every(a => a.httpStatus === 200));
  assert.equal(live.run.plan.answer.acceptedAssessments, 5);
  const snapshots = loadStudentCorpus().snapshots;
  const entry = live.run.plan.entries.find(e => e.schemeId === PRAGATI);
  for (const condition of entry.answer.conditions) for (const proof of condition.evidence) {
    const citation = entry.citations.find(c => c.id === proof.evidenceId), snapshot = snapshots.find(s => s._id === citation.evidence.snapshotId);
    assert.equal(verifyEvidence(citation.evidence, { ...snapshot, id: snapshot._id }).ok, true);
    assert.equal(snapshot.text.slice(proof.span.charStart, proof.span.charEnd), proof.quote);
  }
  const hash = createHash('sha256').update(fs.readFileSync(new URL('../../evaluations/results/2026-11-01-gemini-agentic-receipt.json', import.meta.url))).digest('hex');
  assert.equal(hash, 'ccbf83028103db775d99c066e7d86821122d0d52464ded3f858b02247b364739');
});

test('separate continuation and academic questions reuse typed renewal context without adding questions or profile facts', async () => {
  const result = await replay, requirements = result.plan.intent.requirements;
  assert.equal(requirements.filter(r => r.field === 'question').length, 3);
  assert.deepEqual(requirements.find(r => r.id === 'q0').parts, ['c2', 'q1']);
  assert.equal(requirements.find(r => r.id === 'q1').topic, 'progression');
  assert.equal(result.intent.constraints.length, JSON.parse(live.modelResponses[0].message.content).constraints.length);
  assert.deepEqual(calls, ['research_intent', 'evidence_answer']);
  // The question says the student is on a B.Tech, so the Diploma scheme is ruled out instead of read.
  assert.deepEqual(result.plan.entries.map(e => e.schemeId), [PRAGATI]);
  assert.equal(result.events.filter(e => e.type === 'tool_completed' && e.tool === 'findGuidelinePassages').length, 1);
  assert.equal(result.usage.toolCalls, 4);
  const originalPacket = JSON.parse(live.packets.find(p => p.mode === 'evidence_answer').messages.at(-1).content);
  assert.ok(live.retrievedPassages.some(p => p.schemeId === PRAGATI && p.evidence.quote.includes(policyFacts.progress.quote)));
  assert.equal(originalPacket.candidates.find(c => c.schemeId === PRAGATI).passages.some(p => p.quote.includes(policyFacts.progress.quote)), false,
    'reproduce the actual retrieved-but-omitted promotion clause');
  assert.ok(packets[0].candidates.find(c => c.schemeId === PRAGATI).passages.some(p => p.quote.includes(policyFacts.progress.quote)));
  const distinctGap = JSON.parse(live.modelResponses[0].message.content);
  distinctGap.questions[0] = { text: 'Can I continue the award after a study break?', source: { messageIndex: 0, quote: 'Can I continue the award after a study break?' } };
  assert.equal(compileResearchIntent(distinctGap).retrieval.requirements.find(r => r.id === 'q0').parts, undefined,
    'typed renewal/year context must not erase an additional study-break condition');
});

test('unchanged duration-only continuation claim is withheld; unrelated old evidence IDs are not repaired', async () => {
  const result = await replay, entry = result.plan.entries.find(e => e.schemeId === PRAGATI);
  const main = entry.answer.conditions.find(c => c.requirementId === 'q0');
  assert.equal(main.status, 'unknown'); assert.equal(main.validationCode, 'QUESTION_SCOPE_MISSING');
  assert.ok(!main.explanation.includes('You can continue receiving'));
  assert.equal(entry.answer.conditions.find(c => c.requirementId === 'q1').validationCode, 'EVIDENCE_MISSING');
  assert.match(entry.answer.scopeNotice, /applies this year.*you’re eligible/);
  assert.equal(studentFindings(entry, result.plan.intent.requirements).visible[0].requirementId, 'q0');
  assert.equal(entry.matching.status, 'unknown');
});

test('a separately controlled complete response can cite duration plus progression without weakening source checks', async () => {
  const result = await replay, context = packets[0], candidate = context.candidates.find(c => c.schemeId === PRAGATI);
  const duration = candidate.passages.find(p => p.quote.includes('maximum 4 years'));
  const progress = candidate.passages.find(p => p.quote.includes(policyFacts.progress.quote));
  const documents = candidate.passages.find(p => p.quote.includes(policyFacts.renewal.quote));
  const proof = p => ({ evidenceId: p.id, quote: p.quote, relation: 'supports' });
  const row = (id, explanation, evidence, dependsOn = []) => ({ schemeId: PRAGATI, requirementId: id, status: 'supported', explanation, evidence, dependsOn });
  const response = { message: { content: JSON.stringify({ assessments: [
    row('c2', 'Recorded support lasts up to four years for first-year entrants.', [proof(duration)]),
    row('q1', 'Failing to progress forfeits the scholarship.', [proof(progress)]),
    row('q0', 'Recorded guidance supports four years for first-year entrants, subject to promotion. Confirm current-year instructions and personal eligibility with the institution.', [proof(duration), proof(progress)], ['c2', 'q1']),
    row('q2', 'Submit a passing certificate/marksheet and head-of-institution letter through NSP.', [proof(documents)]),
  ] }) } };
  const answered = applyEvidenceAnswer(result.plan, { context, fingerprint: 'controlled', messages: [] }, response);
  assert.equal(answered.answer.rejectedAssessments, 0);
  const entry = answered.entries.find(e => e.schemeId === PRAGATI);
  assert.equal(entry.answer.conditions.find(c => c.requirementId === 'q0').status, 'supported');
  assert.equal(entry.matching.status, 'unknown', 'policy interpretation never promotes full eligibility');
});
