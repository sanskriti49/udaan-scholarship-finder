import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runStudentCase } from '../../evaluations/studentRunner.js';
import { loadStudentCorpus, PRAGATI, policyFacts } from '../../evaluations/studentQuestions.js';
import { parseResearchIntent, intentMessages, INTENT_CORRECTION_PROMPT } from '../../src/agents/navigator/researchIntent.js';
import { NavigatorError } from '../../src/agents/navigator/contracts.js';

const read = phase => JSON.parse(fs.readFileSync(new URL(`../../evaluations/results/2026-11-02-intent-reliability-${phase}.json`, import.meta.url)));
const failed = read('verify'), repaired = read('repair');
const bad = failed.modelResponses[0], good = repaired.modelResponses.find(r => r.message && !r.provenance);
const config = { maxModelCalls: 3, maxToolCalls: 8, maxResearchDecisions: 1, maxResearchCandidates: 5, answerContextChars: 16000 };
async function journey({ again = false, outage = false, malformed = false, budget = 3, policyAnswer = false } = {}) {
  const calls = []; let intents = 0;
  const result = await runStudentCase({ item: { id: 'actual-source-anchor-failure', question: failed.question }, corpus: loadStudentCorpus(), config: { ...config, maxModelCalls: budget },
    provider: { name: 'offline-real-output-replay', model: failed.run.model, async complete({ mode, messages }) {
      calls.push(mode);
      if (mode === 'research_intent') {
        intents++;
        if (outage) throw new NavigatorError('PROVIDER_TIMEOUT', 'Synthetic timeout');
        if (intents === 1 && malformed) return { intentFormat: 'json_schema', message: { content: '{' } };
        if (intents > 1) {
          assert.ok(messages.some(m => m.role === 'system' && m.content.startsWith(INTENT_CORRECTION_PROMPT)));
          assert.deepEqual(messages.filter(m => m.role === 'user'), intentMessages(failed.question));
          assert.ok(!messages.some(m => m.content.includes('received...')), 'rejected provider text is not replayed as an instruction');
        }
        return structuredClone(intents === 1 || again ? bad : good);
      }
      assert.equal(mode, 'evidence_answer');
      if (policyAnswer) {
        const packet=JSON.parse(messages.at(-1).content), candidate=packet.candidates.find(c=>c.schemeId===PRAGATI);
        const duration=candidate.passages.find(p=>p.quote.includes('maximum 4 years'));
        const progression=candidate.passages.find(p=>p.quote.includes(policyFacts.progress.quote));
        const documents=candidate.passages.find(p=>p.quote.includes(policyFacts.renewal.quote));
        const year=packet.requirements.find(r=>r.field==='studyYear').id;
        const proof=(p,quote=p.quote)=>({evidenceId:p.id,quote,relation:'supports'});
        return {message:{content:JSON.stringify({assessments:[
          {schemeId:PRAGATI,requirementId:year,status:'unknown',dependsOn:[],explanation:'The recorded duration is up to four years for first-year entrants; admission route and current-year applicability remain unverified.',evidence:[proof(duration)]},
          {schemeId:PRAGATI,requirementId:'q0',status:'unknown',dependsOn:[year,'q1'],explanation:'Continuation is conditional on the recorded duration and promotion rules. Full eligibility and current-year applicability remain unverified.',evidence:[proof(duration),proof(progression,policyFacts.progress.quote)]},
          {schemeId:PRAGATI,requirementId:'q1',status:'supported',dependsOn:[],explanation:'The recorded policy says failing to get promoted forfeits the scholarship.',evidence:[proof(progression,policyFacts.progress.quote)]},
          {schemeId:PRAGATI,requirementId:'q2',status:'supported',dependsOn:[],explanation:'The recorded renewal provision requires a passing certificate or marksheet and a letter from the Head of the Institution through NSP.',evidence:[proof(documents,policyFacts.renewal.quote)]},
        ]})}};
      }
      // No scripted eligibility claim: this test checks recovery/execution,
      // not fresh answer quality. Missing synthesis stays explicitly unknown.
      return { message: { content: '{"assessments":[]}' } };
    } } });
  return { ...result, calls };
}

test('the real live abbreviated quote remains invalid, never accepted by formatting repair', () => {
  assert.throws(() => parseResearchIntent(bad, intentMessages(failed.question)), e => e.intentDiagnostics[0].code === 'INTENT_SOURCE_MISMATCH');
});

test('a completed invalid extraction is corrected once on a later checkpoint before tools run', async () => {
  const result = await journey({policyAnswer:true});
  assert.equal(result.status, 'completed'); assert.equal(result.error, null);
  assert.deepEqual(result.calls, ['research_intent', 'research_intent', 'evidence_answer']);
  assert.equal(result.usage.modelCalls, 3); assert.ok(result.usage.toolCalls > 0 && result.usage.toolCalls <= 8);
  const failedIndex = result.events.findIndex(e => e.type === 'model_failed');
  const correctedIndex = result.events.findIndex(e => e.type === 'model_completed' && e.action === 'correct_intent');
  const toolIndex = result.events.findIndex(e => e.type === 'tool_started');
  assert.equal(result.events[failedIndex].correctionScheduled, true);
  assert.ok(correctedIndex > failedIndex && toolIndex > correctedIndex);
  for (const id of ['q0', 'q1', 'q2']) assert.ok(result.plan.intent.requirements.some(r => r.id === id));
  assert.ok(result.retrievedPassages.length > 0);
  assert.equal(result.plan.answer.acceptedAssessments,4); assert.equal(result.plan.answer.rejectedAssessments,0);
  const entry=result.plan.entries.find(e=>e.schemeId===PRAGATI);
  assert.equal(entry.answer.conditions.find(c=>c.requirementId==='q0').status,'unknown');
  for(const id of ['q0','q1','q2']) assert.ok(entry.answer.conditions.find(c=>c.requirementId===id).evidence.length>0);
  assert.equal(entry.matching.status,'unknown');
});

test('a second invalid response stops with no search and no third extraction', async () => {
  const result = await journey({ again: true });
  assert.equal(result.status, 'failed'); assert.equal(result.error, 'INVALID_RESEARCH_INTENT');
  assert.deepEqual(result.calls, ['research_intent', 'research_intent']);
  assert.equal(result.usage.toolCalls, 0);
  assert.equal(result.events.filter(e => e.correctionScheduled).length, 1);
});

test('transport/timeouts do not trigger correction or ambiguous retries', async () => {
  const result = await journey({ outage: true });
  assert.equal(result.error, 'PROVIDER_TIMEOUT'); assert.deepEqual(result.calls, ['research_intent']);
  assert.equal(result.usage.toolCalls, 0); assert.ok(!result.events.some(e => e.correctionScheduled));
});

test('a completed malformed JSON response gets one fresh extraction, never brace guessing', async () => {
  const result = await journey({ malformed: true });
  assert.equal(result.status, 'completed'); assert.equal(result.events.find(e => e.type === 'model_failed').validation[0].code, 'MALFORMED_INTENT');
  assert.deepEqual(result.calls, ['research_intent', 'research_intent', 'evidence_answer']);
});

test('per-run allowance is never increased to perform correction or answer generation', async () => {
  const one = await journey({ budget: 1 });
  assert.equal(one.error, 'INVALID_RESEARCH_INTENT'); assert.equal(one.usage.modelCalls, 1); assert.equal(one.usage.toolCalls, 0);
  const two = await journey({ budget: 2 });
  assert.equal(two.status, 'completed'); assert.equal(two.usage.modelCalls, 2);
  assert.equal(two.plan.answer.reason, 'MODEL_LIMIT'); assert.ok(two.retrievedPassages.length > 0);
  assert.deepEqual(two.calls, ['research_intent', 'research_intent']);
});
