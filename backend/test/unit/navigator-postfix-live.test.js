import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { applyEvidenceAnswer, answerContext } from '../../src/agents/navigator/evidenceAnswer.js';
import { compileResearchIntent } from '../../src/agents/navigator/researchIntent.js';
import { parseRun, planText } from '../../../frontend/src/navigator/contracts.js';
import { PRAGATI, loadStudentCorpus } from '../../evaluations/studentQuestions.js';
import { verifyEvidence } from '../../src/pipeline/core/evidence.js';

const live = JSON.parse(fs.readFileSync(new URL('../../evaluations/results/2026-11-01-gemini-postfix-observation.json', import.meta.url)));
const messages = live.packets.find(p => p.mode === 'evidence_answer').messages;
const packet = { context: JSON.parse(messages.at(-1).content), messages, fingerprint: live.run.plan.answer.fingerprint };
const original = JSON.parse(live.modelResponses.at(-1).message.content).assessments;
const apply = rows => applyEvidenceAnswer(live.run.plan, packet, { message: { content: JSON.stringify({ assessments: rows }) } });
const main = plan => plan.entries.find(e => e.schemeId === PRAGATI).answer.conditions.find(c => c.requirementId === 'q0');

test('the identical live input packet no longer hits the old partial-answer cache key', () => {
  const intent = JSON.parse(live.modelResponses[0].message.content), { retrieval } = compileResearchIntent(intent);
  const current = answerContext({ goal: live.question, intent, retrieval }, live.run.plan);
  assert.deepEqual(current.context, packet.context, 'only the validation policy changed, not the supplied question/evidence');
  assert.notEqual(current.fingerprint, live.run.plan.answer.fingerprint, 'old partial caches must not hide the recovered explanation');
});

test('the unchanged fresh Gemini uncertainty explanation survives a documented unknown dependency', () => {
  assert.equal(main(live.run.plan).validationCode, 'DEPENDENCY_UNRESOLVED', 'reproduce the actual live regression');
  const after = apply(original);
  assert.equal(after.answer.acceptedAssessments, 5); assert.equal(after.answer.rejectedAssessments, 0);
  assert.equal(main(after).status, 'unknown'); assert.equal(main(after).basis, 'source_interpretation');
  assert.ok(main(after).explanation.startsWith(original.find(r => r.requirementId === 'q0').explanation));
  assert.equal(main(after).evidence.length, 1);
  const run = parseRun({ ...live.run, plan: after });
  assert.match(planText(run), /Continuation depends on your promotion.*remains uncertain for this current year/);
  assert.equal(after.entries.find(e => e.schemeId === PRAGATI).matching.status, 'unknown');
  const snapshots = loadStudentCorpus().snapshots;
  for (const entry of after.entries) for (const condition of entry.answer.conditions) for (const proof of condition.evidence) {
    const citation = entry.citations.find(c => c.id === proof.evidenceId), snapshot = snapshots.find(s => s._id === citation.evidence.snapshotId);
    assert.equal(verifyEvidence(citation.evidence, { ...snapshot, id: snapshot._id }).ok, true);
    assert.equal(snapshot.text.slice(proof.span.charStart, proof.span.charEnd), proof.quote);
  }
});

test('unknown dependencies still cannot establish a positive or negative conclusion', () => {
  for (const status of ['supported', 'contradicted']) {
    const rows = structuredClone(original), row = rows.find(r => r.requirementId === 'q0');
    row.status = status;
    // Supply both scope topics so the test reaches dependency validation.
    row.evidence.push(...rows.find(r => r.requirementId === 'c2').evidence);
    row.evidence.forEach(p => { p.relation = status === 'supported' ? 'supports' : 'contradicts'; });
    assert.equal(main(apply(rows)).validationCode, 'DEPENDENCY_UNRESOLVED');
  }
});

test('missing, rejected, uncited, conflicting and circular premises remain invalid for uncertain dependents', () => {
  const variants = [];
  variants.push(original.filter(r => r.requirementId !== 'c2'));
  const rejected = structuredClone(original); rejected.find(r => r.requirementId === 'c2').evidence[0].quote = 'Invented duration policy.'; variants.push(rejected);
  const uncited = structuredClone(original); uncited.find(r => r.requirementId === 'c2').evidence = []; variants.push(uncited);
  const conflicting = structuredClone(original), premise = conflicting.find(r => r.requirementId === 'c2'); premise.evidence.push({ ...premise.evidence[0], relation: 'contradicts' }); variants.push(conflicting);
  const circular = structuredClone(original); circular.find(r => r.requirementId === 'c2').dependsOn = ['q0']; variants.push(circular);
  for (const rows of variants) {
    const condition = main(apply(rows));
    assert.equal(condition.status, 'unknown'); assert.equal(condition.basis, 'unresolved');
    assert.ok(['DEPENDENCY_UNRESOLVED', 'DEPENDENCY_INVALID'].includes(condition.validationCode));
  }
});
