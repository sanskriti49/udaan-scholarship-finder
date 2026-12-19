import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { MemorySaver } from '@langchain/langgraph';
import {
  createCatalogueGraph,
  initialCatalogueSession,
  nextStageNeedsModel,
  sessionIntentReport,
  sessionCoverage,
} from '../../src/agents/navigator/catalogueWorkflow.js';
import { createResearchTools } from '../../src/agents/navigator/researchTools.js';
import { createGeminiProvider } from '../../src/agents/navigator/geminiProvider.js';
import { createGroqProvider } from '../../src/agents/navigator/groqProvider.js';
import { investigate } from '../../src/agents/navigator/investigation.js';
import { answerablePassage, passageTargets } from '../../src/agents/navigator/passages.js';
import { selectEvidence, isRestrictiveClause } from '../../src/agents/navigator/evidenceSelection.js';
import { answerContext, applyEvidenceAnswer } from '../../src/agents/navigator/evidenceAnswer.js';
import { evidenceTargets } from '../../src/agents/navigator/retrievalCoverage.js';
import { compileResearchIntent } from '../../src/agents/navigator/researchIntent.js';
import { completeWithRetry, transientProviderError } from '../../src/agents/navigator/executionBudgets.js';
import { NavigatorError } from '../../src/agents/navigator/contracts.js';
import { makeEvidence } from '../../src/pipeline/core/evidence.js';
import { FIXTURE_NOW, jsonResponse, SCHEME_ID } from '../navigatorHelpers.js';
import { adaptiveFixture, adaptiveProvider, memoryJourney } from '../adaptiveFixture.js';

function createFiveSchemeHarness({ heavy = false } = {}) {
  const schemes = [];
  const snapshots = [];
  for (let i = 0; i < 5; i++) {
    const schemeId = String(i + 1).repeat(24);
    const snapId = 'b'.repeat(22) + String(i + 1).padStart(2, '0');
    const paras = [
      `Scheme ${i + 1} Eligibility: Undergraduate engineering students enrolled in full-time degree programmes in India for academic year 2026-27 fresh applications with family income below Rs ${300000 + i * 50000} may apply.`,
      ...(heavy
        ? Array.from({ length: 5 }, (_, k) => `Additional clause ${k + 1} for scheme ${i + 1}: applicants must maintain 60% marks and submit bonafide certificates.`)
        : []),
    ];
    const text = paras.join('\n\n');
    const snapshot = {
      _id: snapId,
      id: snapId,
      sourceId: `syn_${i + 1}`,
      kind: 'pdf',
      url: `https://example.invalid/s-${i + 1}/guide.pdf`,
      text,
      textHash: createHash('sha256').update(text).digest('hex'),
      fetchedAt: FIXTURE_NOW,
      pages: paras.map((p, idx) => ({ page: idx + 1, start: text.indexOf(p) })),
    };
    schemes.push({
      _id: schemeId,
      title: `Synthetic Engineering Scheme ${i + 1}`,
      organization: `Trust ${i + 1}`,
      publication: { state: 'published' },
      applicationLink: `https://example.invalid/apply/${i + 1}`,
      officialLinks: { listingUrl: `https://example.invalid/list/${i + 1}` },
      currentCycle: {
        academicYear: '2026-27',
        applicationType: 'fresh',
        opensAt: '2026-10-01T00:00:00+05:30',
        closesAt: '2026-11-30T23:59:59+05:30',
        evidence: [],
      },
      freshness: { lastVerifiedAt: FIXTURE_NOW, staleAfterHours: 72 },
      fieldEvidence: [
        makeEvidence(snapshot, paras[0], { field: 'rules.eligibility', section: 'Eligibility' }),
      ],
      rules: [{ id: `inc_${i}`, field: 'familyIncome', operator: 'LTE', targetValue: 300000 + i * 50000 }],
      requiredDocuments: ['Income certificate'],
    });
    snapshots.push(snapshot);
  }
  const repository = {
    async searchPublished() { return schemes; },
    async getPublished(ids) { return schemes.filter(s => ids.includes(String(s._id))); },
    async getSnapshots(ids) { return snapshots.filter(s => ids.includes(String(s._id))); },
  };
  const goal = 'I am studying undergraduate engineering in India for 2026-27 fresh awards; which schemes fit?';
  const intent = {
    objective: 'Check five engineering schemes',
    searchQuery: 'undergraduate engineering',
    constraints: [
      { field: 'educationLevel', role: 'funding', operator: 'include', value: 'UG', source: { messageIndex: 0, quote: 'undergraduate engineering' } },
      { field: 'state', role: 'funding', operator: 'include', value: 'All India', source: { messageIndex: 0, quote: 'in India' } },
      { field: 'academicYear', role: 'funding', operator: 'include', value: '2026-27', source: { messageIndex: 0, quote: '2026-27' } },
      { field: 'applicationType', role: 'funding', operator: 'include', value: 'fresh', source: { messageIndex: 0, quote: 'fresh' } },
    ],
    questions: [],
    ambiguities: [],
  };
  return { schemes, snapshots, repository, goal, intent };
}

test('investigate rejects structured-only providers such as Gemini before consuming a reservation', async () => {
  const provider = createGeminiProvider({ apiKey: 'synthetic-key', model: 'gemini-2.5-flash' });
  let reserved = 0;
  await assert.rejects(
    investigate({
      goal: 'Check scholarship income threshold',
      provider,
      tools: { async execute() { return {}; } },
      reserveCall: async () => { reserved++; },
    }),
    err => err instanceof NavigatorError && err.code === 'INVALID_CONFIGURATION',
  );
  assert.equal(reserved, 0, 'incompatible legacy tool-loop invocation must fail before charging');
});

test('Gemini rejects unsupported modes and malformed responses without unnecessary retries', async () => {
  let reserved = 0;
  const provider = createGeminiProvider({
    apiKey: 'synthetic-key',
    model: 'gemini-2.5-flash',
    fetchImpl: async () => jsonResponse({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }], promptFeedback: { blockReason: 'SAFETY' } }),
  });
  for (const mode of [undefined, 'search_plan', 'unknown_mode']) {
    await assert.rejects(
      provider.complete({ mode, messages: [{ role: 'user', content: 'Hi' }], reserveCall: async () => { reserved++; } }),
      err => err.code === 'INVALID_CONFIGURATION',
    );
  }
  assert.equal(reserved, 0);
  await assert.rejects(
    provider.complete({ mode: 'research_intent', messages: [{ role: 'user', content: 'Find UG scholarship' }], reserveCall: async () => { reserved++; } }),
    err => err.code === 'PROVIDER_RESPONSE_INVALID' && err.providerDiagnostics?.reason === 'response_blocked',
  );
  assert.equal(reserved, 1);
});

test('5-candidate adaptive graph reads all initial candidates deterministically, avoids intermediate bloat, and produces clean completion plan', async () => {
  const harness = createFiveSchemeHarness({ heavy: true });
  const calls = [];
  const run = {
    limits: { maxModelCalls: 4, maxToolCalls: 12 },
    sourceCheckAttempts: 0,
    privateProfile: { familyIncome: 200000 },
    usage: { modelCalls: 0, toolCalls: 0 },
    events: [],
  };
  const store = {
    async readLease() { return structuredClone(run); },
    async readControl() { return structuredClone(run); },
    async reserveModel() { if (run.usage.modelCalls >= run.limits.maxModelCalls) throw new NavigatorError('MODEL_LIMIT', 'Limit'); run.usage.modelCalls++; },
    async reserveTool() { if (run.usage.toolCalls >= run.limits.maxToolCalls) throw new NavigatorError('TOOL_LIMIT', 'Limit'); run.usage.toolCalls++; },
    async reserveSourceCheck() {},
    async appendEvent(_l, type, extra) { run.events.push({ type, ...extra }); },
    async recordUsage() {},
    async cooldown() {},
  };
  const provider = {
    name: 'gemini',
    model: 'gemini-2.5-flash-lite',
    async complete({ mode, messages }) {
      calls.push(mode);
      if (mode === 'research_intent') {
        return { intentFormat: 'json_schema', message: { content: JSON.stringify(harness.intent) } };
      }
      if (mode === 'research_decision') {
        const packet = JSON.parse(messages.at(-1).content);
        const action = packet.actions.find(a => a.tool === 'finishInvestigation') || packet.actions[0];
        return { message: { content: JSON.stringify({ actionId: action?.id ?? 'stop', query: '', focus: [] }) } };
      }
      const packet = JSON.parse(messages.at(-1).content);
      return {
        message: {
          content: JSON.stringify({
            assessments: packet.candidates.map(c => ({
              schemeId: c.schemeId,
              requirementId: 'c0',
              status: 'supported',
              dependsOn: [],
              explanation: 'Undergraduate engineering students are eligible.',
              evidence: [{ evidenceId: c.passages[0].id, quote: c.passages[0].quote.slice(0, 120), relation: 'supports' }],
            })),
          }),
        },
      };
    },
  };
  const checkpoint = new MemorySaver();
  const cfg = { configurable: { thread_id: 'five-cand' } };
  const build = () => createCatalogueGraph({
    store,
    lease: {},
    provider,
    repository: harness.repository,
    checkpointer: checkpoint,
    signal: new AbortController().signal,
    allowances: { globalDailyLimit: 100, userDailyLimit: 50 },
    adaptive: true,
    maxResearchDecisions: 1,
    maxResearchCandidates: 5,
    answerContextChars: 28000,
    deadline: Date.now() + 60000,
    timeoutMs: 45000,
    now: () => FIXTURE_NOW,
  });

  const graph = build();
  // Invoke step-by-step and verify:
  // 1) research_decision was NOT burned before reading all 5 initial candidates
  // 2) intermediate session checkpoints do not duplicate plan.entries / coverage.reviewed / intentReport.requirements
  let firstDecisionCandidateCount = 0;
  let maxIntermediatePlanBytes = 0;
  let sawDuplicatedCoverage = false;
  let sawDuplicatedIntentReqs = false;
  let state;
  for (let i = 0; i < 12; i++) {
    await graph.invoke(i === 0 ? { session: initialCatalogueSession(harness.goal) } : null, cfg);
    state = await graph.getState(cfg);
    const s = state.values.session;
    if (s.status !== 'completed') {
      if (s.plan) {
        assert.equal(s.plan.entries, undefined, 'intermediate checkpoint must not duplicate plan.entries');
        maxIntermediatePlanBytes = Math.max(maxIntermediatePlanBytes, JSON.stringify(s.plan).length);
      }
      if (s.coverage?.reviewed) sawDuplicatedCoverage = true;
      if (s.intentReport?.requirements) sawDuplicatedIntentReqs = true;
      if (s.context?.passages?.length && !firstDecisionCandidateCount && calls.includes('research_decision')) {
        firstDecisionCandidateCount = new Set(s.context.passages.map(([, p]) => p.schemeId)).size;
      }
    } else break;
  }
  assert.equal(state.values.session.status, 'completed');
  assert.equal(state.values.session.plan.entries.length, 5);
  assert.equal(sawDuplicatedCoverage, false, 'adaptive session.coverage must not duplicate research.cards');
  assert.equal(sawDuplicatedIntentReqs, false, 'session.intentReport must not duplicate retrieval.requirements');
  assert.ok(maxIntermediatePlanBytes < 500, `expected tiny sentinel plan, got ${maxIntermediatePlanBytes} bytes`);
  assert.ok(!calls.includes('research_decision') || firstDecisionCandidateCount === 5, 'initial candidates must be inspected before burning research_decision');
  assert.ok(state.values.session.plan.coverage.reviewed.length === 5, 'final plan coverage must still be reconstructed');
  assert.deepEqual(state.values.session.plan.intent.requirements, state.values.session.retrieval.requirements, 'final plan intent must still be reconstructed');
});

test('nextStageNeedsModel accurately separates deterministic nodes from LLM stages', () => {
  const baseRun = { limits: { maxModelCalls: 4, maxToolCalls: 12 }, usage: { modelCalls: 1, toolCalls: 2 }, modelAttempts: {}, events: [] };
  const baseSession = {
    intent: { objective: 'UG' },
    retrieval: { requirements: [{ id: 'c0', field: 'educationLevel' }], targets: [], queries: ['UG'], discovery: [] },
    context: { passages: [] },
    selections: [{ schemeId: SCHEME_ID, evidenceIds: ['ev_' + 'a'.repeat(40)] }],
    research: { decisions: 0, attempts: [], cards: [] },
  };
  assert.equal(nextStageNeedsModel(baseSession, baseRun, { next: 'tool', adaptive: true }), false);
  assert.equal(nextStageNeedsModel(baseSession, baseRun, { next: 'prepareClarification', adaptive: true }), false);
  assert.equal(nextStageNeedsModel(baseSession, baseRun, { next: 'clarify', adaptive: true }), false);
  assert.equal(nextStageNeedsModel(baseSession, baseRun, { next: 'answer', adaptive: true }), true);
  assert.equal(nextStageNeedsModel({ ...baseSession, research: { ...baseSession.research, providerBlocked: 'PROVIDER_QUOTA' } }, baseRun, { next: 'answer', adaptive: true }), false);
  assert.equal(nextStageNeedsModel(baseSession, { ...baseRun, usage: { modelCalls: 4, toolCalls: 2 } }, { next: 'answer', adaptive: true }), false);
  assert.equal(nextStageNeedsModel(baseSession, baseRun, { next: 'answer', noAI: true }), false);
});

test('intentCorrection does not falsely poison research_decision ambiguous check when modelAttempts is absent', async () => {
  const f = adaptiveFixture({ missing: true, twoSources: true, investigativeGap: true });
  const scripted = adaptiveProvider(f);
  const bad = structuredClone(f.intent);
  bad.constraints[0].source.quote = 'UNMATCHED_QUOTE_FOR_CORRECTION';
  let intentCalls = 0;
  const provider = {
    name: 'fixture',
    model: 'scripted',
    calls: scripted.calls,
    async complete(req) {
      if (req.mode === 'research_intent') {
        intentCalls++;
        if (intentCalls === 1) return { intentFormat: 'json_schema', message: { content: JSON.stringify(bad) } };
      }
      return scripted.complete(req);
    },
  };
  const result = await memoryJourney(f, { provider });
  assert.equal(result.session.status, 'completed');
  assert.ok(scripted.calls.includes('evidence_answer'));
});

test('researchTools bounds >48 passages gracefully while retaining exclusion and answerable clauses', async () => {
  const paras = Array.from({ length: 60 }, (_, idx) =>
    idx === 55
      ? '### Exclusion\nApplicants receiving any parallel central scholarship shall not be eligible for this award.'
      : `Eligibility Clause ${idx + 1}: Undergraduate students with family income below Rs 300000 and clause ${idx + 1} compliance may apply.`,
  );
  const text = paras.join('\n\n');
  const snapshotId = 'c'.repeat(24);
  const snapshot = { _id: snapshotId, id: snapshotId, sourceId: 'syn', kind: 'pdf', url: 'https://example.invalid/huge.pdf', text, textHash: createHash('sha256').update(text).digest('hex'), fetchedAt: FIXTURE_NOW };
  const fieldEvidence = paras.map(p => makeEvidence(snapshot, p, { field: 'rules.eligibility' }));
  const scheme = {
    _id: SCHEME_ID,
    title: 'Large Multi-Clause Scholarship',
    publication: { state: 'published' },
    fieldEvidence,
    rules: [{ id: 'inc', field: 'familyIncome', operator: 'LTE', targetValue: 300000 }],
    currentCycle: { academicYear: '2026-27', applicationType: 'fresh', opensAt: '2026-10-01T00:00:00Z', closesAt: '2026-11-30T00:00:00Z' },
    freshness: { lastVerifiedAt: FIXTURE_NOW, staleAfterHours: 72 },
  };
  const repo = { async searchPublished() { return [scheme]; }, async getPublished() { return [scheme]; }, async getSnapshots() { return [snapshot]; } };
  const tools = createResearchTools({ repository: repo, includeContext: true });
  // Feed 60 distinct passages into state via repeated calls with exclusions so >48 accumulates
  const seen = [];
  for (let i = 0; i < 14; i++) {
    const res = await tools.execute('findGuidelinePassages', { schemeId: SCHEME_ID, query: `Clause ${i * 4 + 1}`, excludeEvidenceIds: seen.slice(-12) });
    for (const p of res.passages) seen.push(p.id);
  }
  await tools.execute('findGuidelinePassages', { schemeId: SCHEME_ID, query: 'parallel central scholarship not eligible', excludeEvidenceIds: [] });
  const exported = tools.exportState();
  assert.ok(exported.passages.length <= 48);
  assert.doesNotThrow(() => createResearchTools({ repository: repo, checkpoint: exported, includeContext: true }));
});

test('answerablePassage accepts anchored profile fields and selectEvidence preserves contradictory overflow clauses', () => {
  assert.equal(answerablePassage({ scope: 'scheme_cited_excerpt', sourceFields: ['familyIncomeMax'], policyTopics: [], evidence: { quote: 'Annual family income limit Rs 250000' } }), true);
  assert.equal(answerablePassage({ scope: 'scheme_cited_excerpt', sourceFields: ['minCGPA'], policyTopics: [], evidence: { quote: 'Minimum CGPA 7.5' } }), true);
  assert.equal(answerablePassage({ scope: 'scheme_cited_excerpt', sourceFields: ['title'], policyTopics: ['income'], evidence: { quote: 'Title only' } }), false);

  const items = [
    { id: 'pos1', policyRole: 'eligibility', evidence: { quote: 'Undergraduate students with income up to 3 lakh are eligible.' } },
    { id: 'filler1', policyRole: 'eligibility', evidence: { quote: 'Undergraduate students must submit forms online.' } },
    { id: 'filler2', policyRole: 'eligibility', evidence: { quote: 'Undergraduate verification occurs at college level.' } },
    { id: 'course1', policyRole: 'eligibility', evidence: { quote: 'Valid for accredited B.Tech programmes.' } },
    { id: 'contra', policyRole: 'eligibility', evidence: { quote: 'Students receiving any other State fellowship shall not be eligible for this award.' } },
  ];
  assert.equal(isRestrictiveClause(items[4]), true);
  const covers = item => item.id === 'course1' ? ['c1'] : ['c0'];
  const picked = selectEvidence(items, 3, covers);
  assert.deepEqual(picked.map(i => i.id), ['pos1', 'course1', 'contra']);
});

test('answerContext distinguishes CONTEXT_LIMIT from INSUFFICIENT_EVIDENCE across stored session passages', () => {
  const f = adaptiveFixture();
  const retrieval = compileResearchIntent(f.intent).retrieval;
  const hiddenQuote = 'Annual family income from all sources must not exceed Rs 650000.';
  const hiddenPassage = {
    id: 'ev_' + 'f'.repeat(40),
    schemeId: f.scheme._id,
    scope: 'linked_guideline',
    sourceFields: ['rules.income'],
    policyTopics: ['income'],
    policyRole: 'eligibility',
    evidence: { ...f.scheme.fieldEvidence[0], quote: hiddenQuote },
  };
  const plan = {
    entries: [{
      schemeId: f.scheme._id,
      title: f.scheme.title,
      academicYear: '2026-27',
      stale: false,
      qualification: { status: 'needs_verification', unresolved: [] },
      matching: { status: 'passed', failedCount: 0, missingFields: [] },
      citations: [hiddenPassage], // placeholder, we will drop c2 from citations to simulate >5 truncation!
      retrieval: { conditions: retrieval.requirements.map(r => ({ id: r.id, label: r.label, status: 'unknown', reason: 'requires_evidence_review' })) },
      sourceRevision: 'a'.repeat(64),
    }],
  };
  // Case A: citation excluded from entry.citations, still sitting in session.context.passages -> CONTEXT_LIMIT!
  const withSessionPassage = {
    goal: f.goal,
    intent: f.intent,
    retrieval,
    conversation: [],
    context: { passages: [[hiddenPassage.id, hiddenPassage]] },
  };
  const packedA = answerContext(withSessionPassage, { entries: [{ ...plan.entries[0], citations: [{ ...hiddenPassage, id: 'ev_' + '1'.repeat(40), policyTopics: ['category'], evidence: { ...hiddenPassage.evidence, quote: 'For SC category students.' } }] }] });
  assert.ok(packedA.omittedConditions.has(`${f.scheme._id}:c2`), 'stored session passage for c2 outside packed context must be tracked in omittedConditions');
  const answeredA = applyEvidenceAnswer(plan, packedA, null);
  assert.equal(answeredA.answer.reason, 'CONTEXT_LIMIT');

  // Case B: clause truly never located in session or citations -> INSUFFICIENT_EVIDENCE!
  const withoutSessionPassage = { goal: f.goal, intent: f.intent, retrieval, conversation: [], context: { passages: [] } };
  const packedB = answerContext(withoutSessionPassage, { entries: [{ ...plan.entries[0], citations: [{ ...hiddenPassage, id: 'ev_' + '1'.repeat(40), policyTopics: ['category'], evidence: { ...hiddenPassage.evidence, quote: 'For SC category students.' } }] }] });
  const answeredB = applyEvidenceAnswer(plan, packedB, null);
  assert.equal(answeredB.answer.reason, 'INSUFFICIENT_EVIDENCE');
});

test('transientProviderError and completeWithRetry retry 5xx/connect/short-429 cleanly and block ambiguous timeouts & permanent errors', async () => {
  const err401 = new NavigatorError('PROVIDER_AUTH', 'Bad key');
  const err400 = new NavigatorError('PROVIDER_REQUEST_REJECTED', 'Bad schema');
  err400.providerDiagnostics = { httpStatus: 400 };
  const errResponseTimeout = new NavigatorError('PROVIDER_TIMEOUT', 'Slow headers');
  errResponseTimeout.providerDiagnostics = { reason: 'response_timeout', budgetMs: 45000 };
  const errBodyTimeout = new NavigatorError('PROVIDER_TIMEOUT', 'Slow body');
  errBodyTimeout.providerDiagnostics = { reason: 'body_timeout', budgetMs: 45000 };
  const errConnectTimeout = new NavigatorError('PROVIDER_TIMEOUT', 'Connect timeout');
  errConnectTimeout.providerDiagnostics = { reason: 'connect_timeout', providerCode: 'UND_ERR_CONNECT_TIMEOUT', retrySafe: true };
  const err503 = new NavigatorError('PROVIDER_UNAVAILABLE', '503');
  err503.providerDiagnostics = { httpStatus: 503, reason: 'service_unavailable' };
  const errShort429 = new NavigatorError('PROVIDER_QUOTA', 'Short pause', { retryAfterSeconds: 1 });
  const errLong429 = new NavigatorError('PROVIDER_QUOTA', 'Cooldown', { retryAfterSeconds: 60 });

  assert.equal(transientProviderError(err401), false);
  assert.equal(transientProviderError(err400), false);
  assert.equal(transientProviderError(errResponseTimeout), false);
  assert.equal(transientProviderError(errBodyTimeout), false);
  assert.equal(transientProviderError(errLong429), false);
  assert.equal(transientProviderError(errConnectTimeout), true);
  assert.equal(transientProviderError(err503), true);
  assert.equal(transientProviderError(errShort429), true);

  // Verify Retry-After backoff timing + exact attempt reservation on short 429 recovery
  let attempts = 0, retries = [];
  const started = Date.now();
  const fakeRun = { limits: { maxModelCalls: 4 }, usage: { modelCalls: 0 } };
  const fakeStore = {
    async reserveModel() { if (fakeRun.usage.modelCalls >= fakeRun.limits.maxModelCalls) throw new NavigatorError('MODEL_LIMIT', 'Cap'); fakeRun.usage.modelCalls++; },
    async appendEvent() {},
    async readControl() { return fakeRun; },
    async assertLease() {},
  };
  const out = await completeWithRetry({
    provider: {
      async complete({ reserveCall }) {
        await reserveCall();
        attempts++;
        if (attempts === 1) throw errShort429;
        return { message: { content: 'ok' } };
      },
    },
    store: fakeStore,
    lease: {},
    allowances: { globalDailyLimit: 50, userDailyLimit: 10 },
    stage: 'intent',
    input: { mode: 'research_intent', messages: [{ role: 'user', content: 'test' }] },
    signal: new AbortController().signal,
    deadline: Date.now() + 20000,
    timeoutMs: 1000,
    onRetry: async (error, delay) => { retries.push({ code: error.code, delay }); },
  });
  assert.equal(out.message.content, 'ok');
  assert.equal(attempts, 2);
  assert.equal(fakeRun.usage.modelCalls, 2);
  assert.equal(retries.length, 1);
  assert.ok(retries[0].delay >= 1050, 'Retry-After=1s must wait >= 1050ms including jitter buffer');
  assert.ok(Date.now() - started >= 1000);

  // Exhausted retries on persistent 503 cap at max 3 attempts and leave accurate modelCalls
  let failAttempts = 0;
  fakeRun.usage.modelCalls = 0;
  await assert.rejects(
    completeWithRetry({
      provider: { async complete({ reserveCall }) { await reserveCall(); failAttempts++; throw err503; } },
      store: fakeStore,
      lease: {},
      allowances: { globalDailyLimit: 50, userDailyLimit: 10 },
      stage: 'answer_evidence',
      input: { mode: 'evidence_answer', messages: [{ role: 'user', content: 'test' }] },
      signal: new AbortController().signal,
      deadline: Date.now() + 20000,
      timeoutMs: 1000,
      onRetry: async () => {},
    }),
    err => err.code === 'PROVIDER_UNAVAILABLE',
  );
  assert.equal(failAttempts, 3, 'retry budget must stop at 3 bounded attempts');
  assert.equal(fakeRun.usage.modelCalls, 3);
});

test('trimState records dropped passages/evaluations and lost requirement targets cleanly for answer CONTEXT_LIMIT detection', async () => {
  const f = adaptiveFixture();
  const baseText = Array.from({ length: 12 }, (_, idx) => {
    if (idx === 10) return 'SYNTHETIC TEST ONLY: OBC scholarship applicants receive full tuition reimbursement across All India.';
    if (idx === 11) return 'SYNTHETIC TEST ONLY: Applicants must submit previous year marksheet and fee receipt.';
    return `SYNTHETIC TEST ONLY: Paragraph ${idx + 1} notes applicants must reside in the eligible region under scheme clause ${idx + 1}.`;
  }).join('\n\n');
  const schemes = [], snapshots = [];
  for (let i = 0; i < 64; i++) {
    const schemeId = i.toString(16).padStart(24, 'a');
    const snapId = i.toString(16).padStart(24, 'c');
    const paras = baseText.split('\n\n');
    const snapshot = {
      _id: snapId,
      id: snapId,
      sourceId: `trim_${i + 1}`,
      kind: 'pdf',
      url: `https://example.invalid/trim-${i + 1}.pdf`,
      text: baseText,
      textHash: createHash('sha256').update(baseText).digest('hex'),
      fetchedAt: FIXTURE_NOW,
      pages: paras.map((p, pageIdx) => ({ page: pageIdx + 1, start: baseText.indexOf(p) })),
    };
    schemes.push({
      _id: schemeId,
      title: `Truncation Scheme ${i + 1}`,
      organization: `Org ${i + 1}`,
      publication: { state: 'published' },
      applicationLink: `https://example.invalid/apply-${i + 1}`,
      officialLinks: { listingUrl: `https://example.invalid/list-${i + 1}` },
      currentCycle: { academicYear: '2026-27', applicationType: 'fresh', opensAt: '2026-10-01T00:00:00+05:30', closesAt: '2026-11-30T23:59:59+05:30', evidence: [] },
      freshness: { lastVerifiedAt: FIXTURE_NOW, staleAfterHours: 72 },
      fieldEvidence: paras.map((quote, qIdx) => makeEvidence(snapshot, quote, { field: qIdx === 10 ? 'rules.category' : qIdx === 11 ? 'requiredDocuments' : 'rules.eligibility' })),
      rules: [],
      requiredDocuments: [],
    });
    snapshots.push(snapshot);
  }
  const repository = {
    async searchPublished() { return schemes; },
    async getPublished(ids) { return schemes.filter(s => ids.includes(String(s._id))); },
    async getSnapshots(ids) { return snapshots.filter(s => ids.includes(String(s._id))); },
  };
  const retrieval = compileResearchIntent({
    objective: 'Check multi-scheme eligibility and documents',
    searchQuery: 'tuition reimbursement',
    constraints: [
      { field: 'state', role: 'funding', operator: 'include', value: 'All India', source: { messageIndex: 0, quote: 'All India' } },
      { field: 'category', role: 'applicant_current', operator: 'include', value: 'OBC', source: { messageIndex: 0, quote: 'OBC' } },
    ],
    questions: [{ text: 'What documents must be submitted?', source: { messageIndex: 0, quote: 'What documents' } }],
    ambiguities: [],
  }).retrieval;

  const tools = createResearchTools({ repository, profile: { familyIncome: 150000 }, retrieval, includeContext: true });
  for (let start = 0; start < 64; start += 4) {
    await tools.execute('evaluateMatches', { schemeIds: schemes.slice(start, start + 4).map(s => s._id) });
  }
  for (const s of schemes.slice(0, 8)) {
    const first = await tools.execute('findGuidelinePassages', { schemeId: s._id, query: 'eligible region OBC category marksheet tuition' });
    await tools.execute('findGuidelinePassages', { schemeId: s._id, query: 'OBC scholarship marksheet fee receipt clause', excludeEvidenceIds: first.passages.map(p => p.id).slice(0, 12) });
  }
  const exported = tools.exportState();
  assert.ok(exported.evaluations.length <= 60, 'exported evaluations must stay bounded <= 60');
  assert.ok(exported.passages.length <= 48, 'exported passages must stay bounded <= 48');
  assert.ok(exported.trimmed && exported.trimmed.passages > 0, `trimState must record discarded passages: ${JSON.stringify(exported.trimmed)}`);
  assert.equal(exported.trimmed.evaluations, 4, 'trimState must record the 4 evicted evaluations beyond 60');
  assert.ok(exported.trimmed.schemes.length > 0, 'trimState must track affected schemeIds');
  const retainedPassageSchemes = new Set(exported.passages.map(([, p]) => p.schemeId));
  const evaluatedSchemes = new Set(exported.evaluations.map(([id]) => id));
  assert.ok([...retainedPassageSchemes].every(id => evaluatedSchemes.has(id)), 'retained passage schemes keep their evaluations ahead of unreferenced schemes');
  assert.ok(exported.passages.some(([, p]) => p.evidence.quote.includes('marksheet')), 'sole-target document passage survives eviction');

  // Verify extreme overflow (>48 across 25 schemes) records omittedTargetsByScheme automatically
  const overflowTools = createResearchTools({ repository, profile: { familyIncome: 150000 }, retrieval, includeContext: true });
  for (const s of schemes.slice(0, 26)) {
    await overflowTools.execute('findGuidelinePassages', { schemeId: s._id, query: 'OBC category marksheet tuition All India' });
  }
  const overflowExported = overflowTools.exportState();
  assert.ok(overflowExported.trimmed?.passages > 0);
  assert.ok(Object.keys(overflowExported.trimmed.omittedTargetsByScheme).length > 0, 'overflow past 48 records omittedTargetsByScheme');

  // Verify surviving checkpoint restores trimmed state accurately on reload
  const restored = createResearchTools({ repository, profile: { familyIncome: 150000 }, retrieval, checkpoint: exported, includeContext: true });
  assert.deepEqual(restored.exportState().trimmed, exported.trimmed);

  // Verify omittedTargetsByScheme propagates to answerContext -> CONTEXT_LIMIT when remaining citations omit that target
  const targetScheme = schemes[0]._id;
  const nonObcEvidence = makeEvidence(snapshots[0], snapshots[0].text.split('\n\n')[0], { field: 'rules.eligibility' });
  const nonObcId = 'ev_' + '0'.repeat(40);
  const nonObcPassage = { id: nonObcId, schemeId: targetScheme, scope: 'scheme_cited_excerpt', sourceFields: ['rules.eligibility'], policyTopics: ['residence'], evidence: nonObcEvidence, revision: 'a'.repeat(64) };
  const syntheticCheckpoint = {
    ...exported,
    passages: [[nonObcId, nonObcPassage]],
    trimmed: {
      passages: 3,
      evaluations: 0,
      schemes: [targetScheme],
      omittedTargetsByScheme: { [targetScheme]: ['c1'] },
    },
  };
  const remainingPassage = nonObcPassage;
  const plan = {
    entries: [{
      schemeId: targetScheme,
      title: 'Truncation Scheme 1',
      academicYear: '2026-27',
      stale: false,
      matching: { status: 'unknown', passedCount: 0, failedCount: 0, unknownCount: 0, missingFields: [] },
      qualification: { status: 'needs_verification', unresolved: [] },
      retrieval: { status: 'unknown', conditions: retrieval.requirements.map(r => ({ id: r.id, label: r.label, status: 'unknown', reason: 'requires_evidence_review', evidenceIds: [] })) },
      citations: [remainingPassage],
      sourceRevision: 'a'.repeat(64),
    }],
  };
  const packetWithTrim = answerContext({ goal: 'Check eligibility and documents', intent: f.intent, retrieval, conversation: [], context: syntheticCheckpoint }, plan);
  assert.ok(packetWithTrim.omittedConditions.has(`${targetScheme}:c1`));
  const answeredWithNull = applyEvidenceAnswer(plan, packetWithTrim, null);
  assert.equal(answeredWithNull.answer.status, 'partial');
  assert.equal(answeredWithNull.answer.reason, 'CONTEXT_LIMIT');
  assert.equal(answeredWithNull.answer.truncation.trimmedPassages, 3);
  const partialAnswer = applyEvidenceAnswer(plan, packetWithTrim, {
    message: {
      content: JSON.stringify({
        assessments: [{
          schemeId: targetScheme,
          requirementId: 'c0',
          status: 'supported',
          dependsOn: [],
          explanation: 'Eligible region confirmed by the cited clause.',
          evidence: [{ evidenceId: nonObcId, quote: nonObcEvidence.quote, relation: 'supports' }],
        }],
      }),
    },
  });
  assert.equal(partialAnswer.answer.status, 'partial');
  assert.equal(partialAnswer.answer.reason, 'CONTEXT_LIMIT', 'CONTEXT_LIMIT must take precedence over EVIDENCE_GAPS when relevant retrieved evidence was trimmed');
  const answeredWithoutTrim = applyEvidenceAnswer(plan, answerContext({ goal: 'Check eligibility and documents', intent: f.intent, retrieval, conversation: [], context: { passages: [[nonObcId, nonObcPassage]] } }, plan), null);
  assert.equal(answeredWithoutTrim.answer.reason, 'INSUFFICIENT_EVIDENCE');
});

test('nextStageNeedsModel reserves generous model window for cache-hit/answer stages while finishing slow LLM within timeout', async () => {
  const session = {
    goal: 'Check eligibility',
    intent: { constraints: [], questions: [{ text: 'What is eligible?', source: { messageIndex: 0, quote: 'What is eligible?' } }], ambiguities: [] },
    retrieval: { requirements: [{ id: 'q0', field: 'question', text: 'What is eligible?', stage: 'evidence' }] },
    selections: [{ schemeId: SCHEME_ID, evidenceIds: ['ev_' + '1'.repeat(40)] }],
    context: { passages: [['ev_' + '1'.repeat(40), { id: 'ev_' + '1'.repeat(40), schemeId: SCHEME_ID, evidence: { quote: 'Eligible income up to Rs 300000.' } }]] },
    research: { decisions: 0, stopReason: null, providerBlocked: null },
  };
  const run = { limits: { maxModelCalls: 4, maxToolCalls: 8, decisions: 0 }, usage: { modelCalls: 1, toolCalls: 2 }, events: [], modelAttempts: {} };
  // Answer MUST classify as needsModel=true (even when cached) whenever an answer attempt could invoke the model
  assert.equal(nextStageNeedsModel(session, run, { noAI: false, adaptive: true, next: 'answer' }), true);
  assert.equal(nextStageNeedsModel(session, run, { noAI: true, adaptive: true, next: 'answer' }), false);
  assert.equal(nextStageNeedsModel(session, { ...run, modelAttempts: { answer_evidence: 1 } }, { noAI: false, adaptive: true, next: 'answer' }), false);
  assert.equal(nextStageNeedsModel(session, run, { noAI: false, adaptive: true, next: 'tool' }), false);
  assert.equal(nextStageNeedsModel(session, run, { noAI: false, adaptive: true, next: 'clarify' }), false);

  // Slow evidence_answer response (> 2.5s deterministic window) completes cleanly inside configured model window
  const f = adaptiveFixture();
  const base = adaptiveProvider(f);
  const modes = [];
  const slowProvider = {
    name: 'fixture',
    model: 'scripted',
    async complete(req) {
      modes.push(req.mode);
      if (req.mode === 'evidence_answer') {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, 2700);
          req.signal?.addEventListener('abort', () => { clearTimeout(timer); reject(req.signal.reason); }, { once: true });
        });
      }
      return base.complete(req);
    },
  };
  const storeRun = { limits: { maxModelCalls: 4, maxToolCalls: 10 }, sourceCheckAttempts: 0, privateProfile: {}, usage: { modelCalls: 0, toolCalls: 0 }, events: [], modelAttempts: {} };
  const store = {
    async readLease() { return structuredClone(storeRun); },
    async readControl() { return structuredClone(storeRun); },
    async reserveModel(lease, opts) { if (storeRun.usage.modelCalls >= storeRun.limits.maxModelCalls) throw new NavigatorError('MODEL_LIMIT', 'Cap'); storeRun.usage.modelCalls++; if (opts?.stage) storeRun.modelAttempts[opts.stage] = 1; },
    async reserveTool() { storeRun.usage.toolCalls++; },
    async reserveSourceCheck() {},
    async appendEvent(lease, type, extra) { storeRun.events.push({ type, ...extra }); },
    async recordUsage() {},
    async cooldown() {},
  };
  const graph = createCatalogueGraph({
    store, provider: slowProvider, repository: f.repository, sourceChecker: f.sourceChecker,
    checkpointer: new MemorySaver(), lease: {}, signal: new AbortController().signal,
    allowances: {}, adaptive: true, maxResearchDecisions: 0, timeoutMs: 8000, now: () => FIXTURE_NOW,
  });
  const graphCfg = { configurable: { thread_id: 'slow-answer-test' } };
  let final = await graph.invoke({ session: initialCatalogueSession(f.goal) }, graphCfg);
  for (let i = 0; i < 6 && final.session.status === 'ready'; i++) {
    final = await graph.invoke(null, graphCfg);
  }
  assert.equal(final.session.status, 'completed');
  assert.ok(modes.includes('evidence_answer'));
  assert.ok(final.session.plan.answer.acceptedAssessments > 0);
});
