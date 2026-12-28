import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Types } from 'mongoose';
import { makeEvidence } from '../../src/pipeline/core/evidence.js';
import { parseResearchIntent, intentMessages, compileResearchIntent } from '../../src/agents/navigator/researchIntent.js';
import { createResearchTools } from '../../src/agents/navigator/researchTools.js';
import { targetName, preferredTargetCandidates } from '../../src/agents/navigator/researchTargets.js';
import { relatedRetrieval, rankRelatedCandidates } from '../../src/agents/navigator/relatedResearch.js';
import { answerContext, applyEvidenceAnswer } from '../../src/agents/navigator/evidenceAnswer.js';
import { researchFixture, FIXTURE_NOW } from '../navigatorHelpers.js';
import { memoryJourney } from '../adaptiveFixture.js';
import { researchSummary } from '../../../frontend/src/navigator/researchSummary.js';

const goal = 'I am a Muslim student admitted into 1st year MBBS with family income under 2.5 lakhs. Does the Merit-cum-Means (MCM) scholarship cover medical degree courses?';
const constraint = (field, value, quote, operator = 'include', role = 'applicant_current') => ({ field, role, operator, value, source: { messageIndex: 0, quote } });
const rawIntent = () => ({ objective: 'Investigate the named programme and medical course coverage', searchQuery: 'Merit-cum-Means MBBS Muslim', ambiguities: [],
  constraints: [constraint('religion', 'Muslim', 'Muslim'), constraint('stream', 'MBBS', 'MBBS', 'include', 'funding'),
    constraint('educationLevel', 'UG', 'admitted into 1st year MBBS'), constraint('studyYear', 1, '1st year'),
    constraint('incomeCeiling', 250000, 'family income under 2.5 lakhs', 'lt'),
    constraint('scheme', 'Merit-cum-Means (MCM) scholarship', 'Merit-cum-Means (MCM) scholarship', 'include', 'investigate')],
  questions: [{ text: 'Does the Merit-cum-Means (MCM) scholarship cover medical degree courses?', source: { messageIndex: 0, quote: 'Does the Merit-cum-Means (MCM) scholarship cover medical degree courses?' } }] });
const compile = (raw = rawIntent(), brief = goal) => compileResearchIntent(parseResearchIntent({ intentFormat: 'json_schema', message: { content: JSON.stringify(raw) } }, intentMessages(brief)));
function fixture() {
  const f = researchFixture();
  const clause = 'SYNTHETIC TEST ONLY: Muslim students enrolled in MBBS medical degree courses may apply. Annual family income must not exceed Rs 300000. Maharashtra domicile is required.';
  f.snapshot.text = `### Eligibility\n${clause}`; f.snapshot.textHash = createHash('sha256').update(f.snapshot.text).digest('hex'); f.snapshot.pages = [];
  f.snapshot.sha256 = f.snapshot.textHash;
  Object.assign(f.scheme, { title: 'Synthetic Minority Medical Award', state: 'Maharashtra', level: 'UG', fieldEvidence: [makeEvidence(f.snapshot, f.snapshot.text, { field: 'eligibility' })] });
  f.state.schemes = [f.scheme];
  return { ...f, clause, goal, intent: rawIntent() };
}
const toolsFor = (f, retrieval, checkpoint) => createResearchTools({ repository: f.repository, retrieval, checkpoint, now: () => FIXTURE_NOW });

test('an expanded acronym matches the actual title without identifying a longer regional variant as that scheme', () => {
  assert.deepEqual(targetName('Merit-cum-Means (MCM) scholarship').core, ['merit', 'cum', 'means']);
  const exact = { _id: '111111111111111111111111', title: 'Merit cum Means Based Scholarship' };
  const regional = { _id: '222222222222222222222222', title: 'Swami Vivekananda Merit-cum-Means Scholarship' };
  assert.deepEqual([...preferredTargetCandidates([regional, exact], compile().retrieval)], [exact._id]);
  assert.equal(preferredTargetCandidates([regional], compile().retrieval).size, 0);
  assert.ok(targetName('Unrelated (ABC) Scholarship').core.includes('abc'), 'arbitrary brackets are not erased');
});

test('related discovery retains explicit facts and exclusions without manufacturing caste or domicile', () => {
  const { retrieval, report } = compile();
  assert.equal(report.status, 'interpreted');
  const related = relatedRetrieval(retrieval);
  assert.ok(related.requirements.some(r => r.field === 'religion' && r.value === 'Muslim'));
  assert.ok(!related.requirements.some(r => ['category', 'state', 'question'].includes(r.field)));
  assert.ok(!related.targets.some(t => t.operator === 'include'));
  const raw = rawIntent(), extra = ' I am domiciled in Karnataka. Exclude Orchid Award.';
  raw.constraints.push(constraint('state', 'Karnataka', 'domiciled in Karnataka', 'include', 'applicant_domicile'), constraint('scheme', 'Orchid Award', 'Exclude Orchid Award', 'exclude', 'investigate'));
  const scoped = relatedRetrieval(compile(raw, goal + extra).retrieval);
  assert.ok(scoped.requirements.some(r => r.field === 'state' && r.value === 'Karnataka'));
  assert.equal(scoped.targets[0].name, 'Orchid Award'); assert.equal(scoped.targets[0].operator, 'exclude');
  raw.constraints = raw.constraints.filter(r => r.field === 'scheme'); raw.questions = [];
  assert.equal(relatedRetrieval(compile(raw, goal + extra).retrieval), null, 'a name alone is insufficient to guess an applicant');
});

test('explicit fallback reads related policy after reconstruction without closing the named question', async () => {
  const f = fixture(), { retrieval } = compile(), tools = toolsFor(f, retrieval);
  const strict = await tools.execute('searchScholarships', {});
  assert.equal(strict.schemes.length, 0); assert.equal(strict.targets[0].status, 'not_found');
  const found = await tools.execute('searchScholarships', { scope: 'alternatives', query: 'MBBS Muslim' });
  assert.equal(found.schemes.length, 1); assert.equal(found.schemes[0].relationship, 'alternative'); assert.deepEqual(found.schemes[0].targetIds, []);
  const restored = toolsFor(f, retrieval, tools.exportState());
  await assert.rejects(restored.execute('findGuidelinePassages', { schemeId: f.scheme._id, query: 'MCM', focus: ['q0'] }), { code: 'INVALID_TOOL_ARGUMENTS' });
  const read = await restored.execute('findGuidelinePassages', { schemeId: f.scheme._id, query: 'medical community income' });
  const finished = await restored.execute('finishInvestigation', { selections: [{ schemeId: f.scheme._id, evidenceIds: read.passages.slice(0, 5).map(p => p.id) }] });
  const plan = { ...finished, targets: strict.targets }, packet = answerContext({ goal, retrieval }, plan);
  assert.equal(packet.context.candidates[0].relationship, 'alternative');
  assert.ok(!packet.context.candidates[0].requirements.some(r => r.id === 'q0'));
  const proof = packet.context.candidates[0].passages[0];
  const malicious = { message: { content: JSON.stringify({ assessments: [{ schemeId: f.scheme._id, requirementId: 'q0', status: 'supported', explanation: 'The named MCM scheme covers MBBS.', dependsOn: [], evidence: [{ evidenceId: proof.id, quote: proof.quote, relation: 'supports' }] }] }) } };
  const answered = applyEvidenceAnswer(plan, packet, malicious);
  assert.equal(answered.answer.acceptedAssessments, 0); assert.equal(answered.answer.status, 'partial');
  assert.equal(answered.answer.reason, 'TARGET_UNCONFIRMED'); assert.equal(answered.targets[0].status, 'not_found');
  assert.match(researchSummary(answered).heading, /similar ones/);
});

test('full adaptive graph performs one bounded fallback and preserves the original missing target across checkpoints', async () => {
  const f = fixture(), calls = [];
  f.snapshot._id = new Types.ObjectId(f.snapshot._id);
  for (const ref of f.scheme.fieldEvidence) ref.snapshotId = new Types.ObjectId(ref.snapshotId);
  const provider = { name: 'fixture', model: 'scripted', async complete({ mode, messages }) {
    calls.push(mode);
    if (mode === 'research_intent') return { intentFormat: 'json_schema', message: { content: JSON.stringify(f.intent) } };
    if (mode === 'research_decision') { const packet = JSON.parse(messages.at(-1).content); return { message: { content: JSON.stringify({ actionId: packet.actions[0].id, query: '', focus: [] }) } }; }
    return { message: { content: JSON.stringify({ assessments: [] }) } };
  } };
  const { session, run } = await memoryJourney(f, { provider });
  assert.equal(session.status, 'completed'); assert.equal(session.plan.entries.length, 1);
  assert.equal(session.plan.entries[0].relationship, 'alternative'); assert.equal(session.plan.targets[0].status, 'not_found');
  assert.equal(session.plan.alternativesSearched, true);
  assert.equal(run.events.filter(e => e.type === 'tool_completed' && e.action === 'find_alternatives').length, 1);
  assert.ok(run.usage.modelCalls <= 3); assert.ok(run.usage.toolCalls <= 10);
  assert.ok(!JSON.stringify(session.plan.entries[0].retrieval.conditions).includes('q0'));
  assert.ok(session.plan.entries[0].citations.every(p => typeof p.evidence.snapshotId === 'string'), 'BSON source IDs survive durable reconstruction');
});

test('known incompatible domicile stays excluded during alternative discovery', async () => {
  const f = fixture(), raw = rawIntent(); raw.constraints.push(constraint('state', 'Karnataka', 'domiciled in Karnataka', 'include', 'applicant_domicile'));
  f.scheme.rules.push({ id: 'domicile', field: 'state', operator: 'EQ', targetValue: 'Maharashtra' });
  const { retrieval } = compile(raw, goal + ' I am domiciled in Karnataka.');
  const output = await toolsFor(f, retrieval).execute('searchScholarships', { scope: 'alternatives', query: 'MBBS' });
  assert.equal(output.schemes.length, 0);
  const excluded = rawIntent();
  excluded.constraints.push(constraint('scheme', f.scheme.title, `Exclude ${f.scheme.title}`, 'exclude', 'investigate'));
  const banned = compile(excluded, goal + ` Exclude ${f.scheme.title}.`).retrieval;
  assert.equal((await toolsFor(f, banned).execute('searchScholarships', { scope: 'alternatives', query: 'MBBS' })).schemes.length, 0);
});

test('a community title can guide exploration while absent course and religion evidence remain unknown', async () => {
  const f = fixture(), { retrieval } = compile();
  f.scheme.title = 'Synthetic Minority Higher Education Award';
  f.snapshot.text = '### Eligibility\nStudents must attend an approved college. Provider approval is required.';
  f.snapshot.textHash = createHash('sha256').update(f.snapshot.text).digest('hex'); f.snapshot.sha256 = f.snapshot.textHash;
  f.scheme.fieldEvidence = [makeEvidence(f.snapshot, f.snapshot.text, { field: 'eligibility' })];
  const tools = toolsFor(f, retrieval), result = await tools.execute('searchScholarships', { scope: 'alternatives', query: 'Muslim MBBS' });
  assert.equal(result.schemes.length, 1);
  assert.ok(result.schemes[0].retrieval.conditions.filter(c => ['c0', 'c1'].includes(c.id)).every(c => c.status === 'unknown'));
  const courseOnly = { ...structuredClone(result.schemes[0]), title: 'Synthetic Medical Hostel Award', research: { ...result.schemes[0].research, textMatches: ['c1'] } };
  assert.equal(rankRelatedCandidates([courseOnly, result.schemes[0]], relatedRetrieval(retrieval))[0].title, f.scheme.title);
  const read = await tools.execute('findGuidelinePassages', { schemeId: f.scheme._id, query: 'community course' });
  const plan = await tools.execute('finishInvestigation', { selections: [{ schemeId: f.scheme._id, evidenceIds: read.passages.map(p => p.id) }] });
  const answered = applyEvidenceAnswer(plan, answerContext({ goal, retrieval }, plan), null, 'INSUFFICIENT_EVIDENCE');
  assert.equal(answered.entries[0].answer.fundingRelevance, 'unknown');
});
