import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compileResearchIntent } from '../../src/agents/navigator/researchIntent.js';
import { evidenceTargets } from '../../src/agents/navigator/retrievalCoverage.js';
import { researchActions, initialResearch } from '../../src/agents/navigator/adaptiveResearch.js';
import { passageTargets } from '../../src/agents/navigator/passages.js';
import { applyEvidenceAnswer, answerContext } from '../../src/agents/navigator/evidenceAnswer.js';
import { agenticScenarios, runAgenticScenarios } from '../../evaluations/agenticCoverage.js';
import { runStudentCase } from '../../evaluations/studentRunner.js';
import { studentQuestions, loadStudentCorpus } from '../../evaluations/studentQuestions.js';
import { studentFindings } from '../../../frontend/src/navigator/studentFindings.js';
import { parseRun } from '../../../frontend/src/navigator/contracts.js';

const config = { maxModelCalls: 2, maxToolCalls: 10, maxResearchDecisions: 0, maxResearchCandidates: 5, answerContextChars: 16000 };
const runFresh = runAgenticScenarios();
const response = assessments => ({ message: { content: JSON.stringify({ assessments }) } });

test('compound renewal reuses study-year scope and tracks progression/documents within the existing ledger', () => {
  const item = agenticScenarios()[0], { retrieval } = compileResearchIntent(item.intent);
  const question = retrieval.requirements.find(r => r.id === 'q0');
  assert.equal(question.text, item.question);
  assert.deepEqual(question.parts, ['c1', 'q1', 'q2']);
  assert.deepEqual(retrieval.requirements.filter(r => r.topic).map(r => r.topic), ['progression', 'documents']);
  assert.ok(retrieval.requirements.filter(r => r.topic).every(r => r.source.quote === item.question));
  assert.equal(retrieval.requirements.filter(r => r.field === 'studyYear').length, 1);
  assert.equal(evidenceTargets(null, retrieval).some(t => t.id === 'q0'), false, 'aggregate question is not another independent retrieval target');
  const breakIntent = structuredClone(item.intent);
  breakIntent.questions = [{ text: 'Can the award continue after a study break?', source: { messageIndex: 0, quote: 'study break' } }];
  assert.equal(compileResearchIntent(breakIntent).retrieval.requirements.find(r => r.id === 'q0').topic, undefined, 'do not reinterpret a study break as academic promotion');
  breakIntent.questions[0].text = 'What are the renewal requirements?';
  assert.equal(compileResearchIntent(breakIntent).retrieval.requirements.find(r => r.id === 'q0').topic, undefined, 'do not narrow general renewal requirements to promotion');
  for (const text of ['Which renewal documents are needed and what is the deadline?', 'Can I renew in fourth year, which documents are needed and what is the income limit?']) {
    breakIntent.questions[0].text = text;
    const question = compileResearchIntent(breakIntent).retrieval.requirements.find(r => r.id === 'q0');
    assert.equal(question.topic, undefined); assert.equal(question.parts, undefined, 'preserve material topics outside the targeted renewal expansion');
  }
});

test('separately extracted renewal questions are retained without duplicate expansion or changed IDs', () => {
  const item = agenticScenarios()[0], intent = structuredClone(item.intent);
  intent.questions = ['What renewal duration covers fourth year?', 'What academic progression conditions apply to renewal?', 'Which documents must I submit for renewal?']
    .map(text => ({ text, source: { messageIndex: 0, quote: item.question } }));
  const { retrieval } = compileResearchIntent(intent);
  assert.equal(retrieval.requirements.filter(r => r.field === 'question').length, 3);
  assert.deepEqual(retrieval.requirements.filter(r => r.field === 'question').map(r => r.id), ['q0', 'q1', 'q2']);
});

test('the six-question limit preserves overflow as explicit unresolved work', async () => {
  const item = agenticScenarios()[0], intent = structuredClone(item.intent);
  intent.questions.push(...Array.from({ length: 5 }, (_, i) => ({ text: `What is condition ${i}?`, source: { messageIndex: 0, quote: item.question } })));
  const { retrieval } = compileResearchIntent(intent), root = retrieval.requirements.find(r => r.id === 'q0');
  assert.equal(retrieval.requirements.filter(r => r.field === 'question').length, 6);
  assert.deepEqual(root.untrackedParts, ['progression', 'documents']);
  assert.ok(evidenceTargets(null, retrieval).some(t => t.id === 'q0'), 'overflow still receives bounded research under its original question');
  const fresh = (await runFresh)[0], plan = structuredClone(fresh.plan);
  plan.entries[0].retrieval.conditions = retrieval.requirements.map(r => ({ id: r.id, label: r.label, status: 'unknown', evidenceIds: [] }));
  const packet = answerContext({ goal: item.question, retrieval }, plan);
  const result = applyEvidenceAnswer(plan, packet);
  assert.equal(result.entries[0].answer.conditions.find(c => c.requirementId === 'q0').status, 'unknown');
  assert.match(result.entries[0].answer.conditions.find(c => c.requirementId === 'q0').explanation, /progression.*documents/);
});

test('missing progression drives the next read; located independent clauses avoid a generic repeat', async () => {
  const fresh = (await runFresh)[0], item = agenticScenarios()[0], { retrieval } = compileResearchIntent(item.intent);
  const entry = fresh.plan.entries[0], progression = retrieval.requirements.find(r => r.topic === 'progression');
  const targets = evidenceTargets(null, retrieval);
  const documents = entry.citations.find(p => p.evidence.quote.includes('passing certificate/ marksheet'));
  assert.equal(passageTargets(documents, targets).includes(progression.id), false, 'a passing certificate is not a promotion/forfeiture clause');
  const stateFor = citations => ({ goal: item.question, retrieval, research: { ...initialResearch(), searches: 1,
    cards: [{ ...entry, research: { evidenceAvailable: true } }],
    attempts: [{ key: 'first', tool: 'findGuidelinePassages', schemeId: entry.schemeId, generation: '', resultCount: citations.length }] },
    context: { passages: citations.map(p => [p.id, p]), evaluations: [] } });
  const run = { limits: { maxToolCalls: 10 }, usage: { toolCalls: 2 }, sourceCheckAttempts: 0 };
  const withoutProgress = entry.citations.filter(p => !p.policyTopics.includes('progression'));
  const targeted = researchActions(stateFor(withoutProgress), run).find(a => a.tool === 'findGuidelinePassages');
  assert.ok(targeted.args.focus.includes(progression.id));
  assert.match(targeted.args.query, /progression/);
  assert.equal(researchActions(stateFor(entry.citations), run).some(a => a.tool === 'findGuidelinePassages'), false);
  assert.equal(researchActions(stateFor(withoutProgress), { ...run, usage: { toolCalls: 9 } }).length, 0, 'keep finalization allowance');
});

test('a citation from another renewal part cannot close progression; omitted parts keep the main answer open', async () => {
  const fresh = (await runFresh)[0], item = agenticScenarios()[0], { retrieval } = compileResearchIntent(item.intent);
  const plan = fresh.plan, packet = answerContext({ goal: item.question, retrieval }, plan), entry = plan.entries[0];
  const document = packet.context.candidates[0].passages.find(p => p.quote.includes('passing certificate/ marksheet'));
  const rows = [{ schemeId: entry.schemeId, requirementId: 'q0', status: 'supported', dependsOn: [], explanation: 'Submit renewal documents through NSP.', evidence: [{ evidenceId: document.id, quote: document.quote, relation: 'supports' }] },
    { schemeId: entry.schemeId, requirementId: 'q1', status: 'supported', dependsOn: [], explanation: 'Promotion is established.', evidence: [{ evidenceId: document.id, quote: document.quote, relation: 'supports' }] }];
  const result = applyEvidenceAnswer(plan, packet, response(rows)), conditions = result.entries[0].answer.conditions;
  assert.ok(result.answer.diagnostics.some(d => d.code === 'QUESTION_SCOPE_MISSING'));
  assert.equal(conditions.find(c => c.requirementId === 'q0').status, 'unknown');
  assert.match(conditions.find(c => c.requirementId === 'q0').explanation, /Full answer not established.*progression.*documents/);
  assert.ok(studentFindings(result.entries[0], retrieval.requirements).visible.some(c => c.requirementId === 'q0' && c.status === 'unknown'));

  // Ablate only the ledger additions: the old two-condition contract could
  // accept this same duration + documents response without accounting for
  // progression. This is an omission negative control, not fresh model output.
  const duration = packet.context.candidates[0].passages.find(p => p.quote.includes('maximum 4 years'));
  const partial = [rows[0], { ...rows[0], requirementId: 'c1', evidence: [{ evidenceId: duration.id, quote: duration.quote, relation: 'supports' }] }];
  const legacyPacket = structuredClone(packet), legacyPlan = structuredClone(plan);
  legacyPacket.context.requirements = legacyPacket.context.requirements.filter(r => ['q0', 'c1'].includes(r.id)).map(({ parts: ignored, ...r }) => r);
  legacyPacket.context.candidates[0].requirements = legacyPacket.context.candidates[0].requirements.filter(r => ['q0', 'c1'].includes(r.id));
  legacyPlan.entries[0].retrieval.conditions = legacyPlan.entries[0].retrieval.conditions.filter(r => ['q0', 'c1'].includes(r.id));
  assert.equal(applyEvidenceAnswer(legacyPlan, legacyPacket, response(partial)).answer.status, 'answered');
  assert.equal(applyEvidenceAnswer(plan, packet, response(partial)).entries[0].answer.conditions.find(c => c.requirementId === 'q0').status, 'unknown');
});

test('five fresh scripted scenarios preserve useful answers, uncertainty, alternatives, corrections and budgets', async () => {
  const results = await runFresh;
  assert.equal(results.length, 5);
  for (const result of results) {
    assert.equal(result.status, 'completed', result.caseId);
    assert.equal(result.error, null);
    assert.ok(result.usage.toolCalls <= 10 && result.usage.modelCalls <= 2);
    assert.equal(result.plan.answer.rejectedAssessments, 0, result.caseId);
    assert.ok(result.plan.entries.every(e => e.answer.conditions.every(c => c.basis !== 'source_interpretation' || c.evidence.length)));
    const publicResult = { runId: '00000000-0000-4000-8000-000000000001', revision: 1, status: result.status,
      goal: result.question, createdAt: '2026-10-31T00:00:00Z', expiresAt: '2026-11-01T00:00:00Z',
      limits: { maxModelCalls: 2, maxToolCalls: 10 }, usage: result.usage, events: result.events.map((e, i) => ({ ...e, sequence: i + 1 })),
      plan: result.plan, workflow: 'adaptive_v2' };
    assert.equal(parseRun(publicResult).status, 'completed', 'fresh findings retain the real frontend API contract');
    if (result.caseId === 'fresh-profile-correction') {
      const invalid = structuredClone(publicResult), condition = invalid.plan.entries[0].retrieval.conditions.find(c => c.id === 'q0');
      assert.equal(condition.evidenceIds.length, 5, 'reproduce the actual final-plan maximum');
      condition.evidenceIds[0] = `ev_${'0'.repeat(40)}`;
      assert.throws(() => parseRun(invalid), /unsupported research result/, 'all five IDs still require their own selected citation');
      condition.evidenceIds = Array(6).fill(result.plan.entries[0].citations[0].id);
      assert.throws(() => parseRun(invalid), /unsupported research result/, 'retain the bounded five-citation ceiling');
    }
  }
  const renewal = results[0], entry = renewal.plan.entries[0];
  assert.equal(renewal.events.filter(e => e.type === 'tool_completed' && e.tool === 'findGuidelinePassages').length, 1);
  for (const topic of ['progression', 'documents']) {
    const req = renewal.packetRequirements.find(r => r.topic === topic), condition = entry.answer.conditions.find(c => c.requirementId === req.id);
    assert.equal(condition.status, 'supported'); assert.ok(condition.evidence.length);
    assert.ok(condition.explanation.length < 240);
  }
  assert.notEqual(entry.matching.status, 'passed', 'policy support is not personal eligibility');
  assert.ok(results[1].visible.flat().some(c => c.status === 'unknown' && /part-time.*confirm/iu.test(c.explanation)));
  assert.equal(results[2].plan.entries[0].matching.status, 'passed', 'actual shared AND/OR evaluator checks the Diploma route');
  assert.equal(results[3].clarification, null);
  assert.equal(results[3].events.filter(e => e.type === 'tool_completed' && e.tool === 'findGuidelinePassages').length, 1);
  assert.match(results[3].visible.flat()[0].explanation, /saved date.*does not.*verify a current/iu);
  assert.equal(results[4].intent.constraints.find(c => c.field === 'category').value, 'SC');
  assert.ok(results[4].visible.flat().some(c => c.status === 'unknown' && /institution status remains unverified/iu.test(c.explanation)));
});

test('unchanged live renewal response now exposes the separately omitted progression requirement', async () => {
  const old = JSON.parse(fs.readFileSync(new URL('../../evaluations/results/2026-10-30-gemini-usefulness-observation.json', import.meta.url))).observations[0];
  const result = await runStudentCase({ item: studentQuestions.find(c => c.id === old.caseId), corpus: loadStudentCorpus(), config, cachedIntent: old.intent,
    provider: { name: 'historical-replay', model: 'frozen', async complete({ mode }) { return structuredClone(old.modelResponses.find(r => r.mode === mode)); } } });
  assert.equal(result.status, 'completed');
  const conditions = result.plan.entries[0].answer.conditions;
  assert.equal(conditions.find(c => c.label.includes('academic progression')).status, 'unknown');
  assert.equal(conditions.find(c => c.requirementId === 'q0').status, 'unknown');
  assert.match(conditions.find(c => c.requirementId === 'q0').explanation, /Full answer not established.*progression/);
});
