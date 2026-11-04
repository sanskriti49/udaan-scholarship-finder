// Diagnosis, verification and one corrective request share ONE approved budget.
// Uses the existing durable Navigator, Mongo quotas/checkpoints and Gemini adapter.
import fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import { readNavigatorConfig } from '../src/agents/navigator/config.js';
import { createGeminiProvider } from '../src/agents/navigator/geminiProvider.js';
import { createMongoRunStore } from '../src/agents/navigator/mongoRunStore.js';
import { createDurableNavigator } from '../src/agents/navigator/durableNavigator.js';
import { NavigatorMongoCheckpointer } from '../src/agents/navigator/mongoCheckpointer.js';
import { researchExecutionBudgets } from '../src/agents/navigator/executionBudgets.js';
import { loadStudentCorpus } from './studentQuestions.js';
import { parseRun } from '../../frontend/src/navigator/contracts.js';

if (!process.argv.includes('--approved-three-attempts')) throw new Error('Explicit live opt-in required.');
const root = new URL('./results/', import.meta.url);
const phase = process.argv.includes('--diagnose') ? 'diagnose' : process.argv.includes('--verify') ? 'verify' : process.argv.includes('--repair') ? 'repair' : null;
if (!phase) throw new Error('Select one explicit phase.');
const receiptPath = new URL('2026-11-02-intent-reliability-receipt.json', root);
const observationPath = new URL(`2026-11-02-intent-reliability-${phase}.json`, root);
const question = 'I received the AICTE Pragati scholarship in my first year of B.Tech and have now been promoted to fourth year. Can I continue receiving it? What academic conditions apply, and what documents do I need for renewal?';
const lockPath = new URL('2026-11-02-intent-reliability.lock', root);
const lock = await fs.open(lockPath, 'wx'); await lock.close();
let receipt;
try {
  if (phase === 'diagnose') {
    const exclusive = await fs.open(receiptPath, 'wx'); await exclusive.close();
    receipt = { approvedMaximum: 3, task: 'intent-reliability-20261102', question,
      startedAt: new Date().toISOString(), provider: 'gemini', noRetries: true, attempts: [], phases: {},
      database: 'navigator_intent_reliability_eval_20261102',
      scope: 'Fictional question; existing Gemini adapter and durable graph; frozen source pool. No portals, production writes, injected intent, scripted answers or fallback.' };
  } else {
    receipt = JSON.parse(await fs.readFile(receiptPath, 'utf8'));
    if (receipt.task !== 'intent-reliability-20261102' || receipt.approvedMaximum !== 3 || receipt.question !== question
      || !receipt.phases.diagnose?.finishedAt || receipt.phases[phase] || receipt.attempts.length >= 3) throw new Error('Cannot repeat or reset this allowance.');
    if (phase === 'repair' && (receipt.attempts.length !== 2 || receipt.phases.verify?.error !== 'INVALID_RESEARCH_INTENT')) throw new Error('A captured failed extraction is required.');
  }
} catch (error) { await fs.unlink(lockPath); throw error; }
const phaseStart = receipt.attempts.length;
receipt.phases[phase] = { startedAt: new Date().toISOString(), attemptStart: phaseStart };
const save = () => fs.writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n');
await save();
const started = performance.now(), events = [], advances = [], modelResponses = [], packets = [], passages = new Map();
let client, store, run, session, mode, service;
const ownerId = randomUUID().replaceAll('-', '').slice(0, 24);
const elapsed = () => Math.round(performance.now() - started);
const saveObservation = () => fs.writeFile(observationPath, JSON.stringify({ execution: 'live Gemini, actual durable Navigator, frozen candidate pool; no live catalogue query or portal fetch',
  question, corpusAsOf: receipt.corpusAsOf, run, events, advances, modelResponses, packets,
  retrievedPassages: [...passages.values()], elapsedMs: elapsed(), error: receipt.error ?? null }, null, 2) + '\n');
try {
  dotenv.config({ quiet: true });
  const configured = readNavigatorConfig(process.env);
  if (!configured.enabled || configured.provider !== 'gemini' || !configured.adaptiveResearch) throw Object.assign(new Error(), { code: 'CONFIGURED_GEMINI_REQUIRED' });
  // Lower only the task's model ceiling; retain configured tool/token/time budgets.
  const config = { ...configured, maxModelCalls: Math.min(phase === 'diagnose' ? 1 : phase === 'repair' ? 2 : 3 - receipt.attempts.length, configured.maxModelCalls) };
  if (phase !== 'diagnose' && receipt.model !== config.model) throw Object.assign(new Error(), { code: 'MODEL_CHANGED' });
  if (phase === 'repair') receipt.phases[phase].scope = 'Replay the captured failed request #2 without network, then ONE fresh native corrective request through the checkpointed graph. Source research may continue, but no fresh answer request is permitted.';
  receipt.model = config.model;
  receipt.budgets = Object.fromEntries(['maxModelCalls', 'maxToolCalls', 'maxResearchDecisions', 'maxResearchCandidates', 'timeoutMs', 'maxOutputTokens', 'answerOutputTokens', 'answerContextChars'].map(key => [key, config[key]]));
  const corpus = loadStudentCorpus();
  receipt.corpusAsOf = corpus.asOf;
  receipt.corpusFingerprint = createHash('sha256').update(JSON.stringify(corpus)).digest('hex');
  const repository = { async searchPublished() { return structuredClone(corpus.schemes); },
    async getPublished(ids) { return structuredClone(corpus.schemes.filter(s => ids.includes(s._id))); },
    async getSnapshots(ids) { return structuredClone(corpus.snapshots.filter(s => ids.includes(s._id))); } };
  client = new mongoose.mongo.MongoClient('mongodb://127.0.0.1:27017', { serverSelectionTimeoutMS: 3000, connectTimeoutMS: 3000, maxPoolSize: 2 });
  await client.connect();
  const db = client.db(receipt.database), budgets = researchExecutionBudgets(config);
  store = createMongoRunStore({ db, leaseMs: budgets.leaseMs }); await store.initialize();
  const append = store.appendEvent.bind(store);
  store.appendEvent = async (lease, type, extra) => { events.push({ elapsedMs: elapsed(), type, ...extra }); return append(lease, type, extra); };
  const adapter = createGeminiProvider({ ...config, fetchImpl: async (url, options) => {
    if (receipt.attempts.length >= 3) throw Object.assign(new Error(), { code: 'EVALUATION_LIMIT' });
    if (url !== `https://generativelanguage.googleapis.com/v1beta/models/${config.model}:generateContent`) throw new Error('Unapproved endpoint');
    const attempt = { number: receipt.attempts.length + 1, phase, mode, startedAt: new Date().toISOString() };
    receipt.attempts.push(attempt); await save(); // Charge BEFORE every real fetch, including failed requests.
    const t = performance.now();
    try {
      const response = await fetch(url, options); attempt.httpStatus = response.status;
      try { const data = await response.clone().json(); attempt.usageMetadata = data.usageMetadata ?? null; attempt.finishReason = data.candidates?.[0]?.finishReason ?? null;
        attempt.visibleOutput = (data.candidates?.[0]?.content?.parts ?? []).filter(p => p.thought !== true).map(p => p.text ?? '').join(''); } catch { /* Adapter enforces response validation. */ }
      return response;
    } catch { attempt.transportFailed = true; throw Object.assign(new Error(), { code: 'EVALUATION_TRANSPORT_FAILURE' }); }
    finally { attempt.transportElapsedMs = Math.round(performance.now() - t); await save(); }
  } });
  let replayed = false;
  const provider = { name: adapter.name, model: adapter.model, async complete(request) {
    mode = request.mode;
    packets.push({ mode, elapsedMs: elapsed(), messages: request.messages });
    const t = performance.now();
    if (phase === 'repair' && !replayed && mode === 'research_intent') {
      replayed = true;
      const prior = JSON.parse(await fs.readFile(new URL('2026-11-02-intent-reliability-verify.json', root), 'utf8'));
      if (prior.question !== question) throw new Error('Replay question mismatch');
      const response = prior.modelResponses.find(r => r.mode === 'research_intent' && r.message);
      modelResponses.push({ ...response, provenance: 'replayed actual request #2; no new HTTP call', usage: null });
      receipt.phases[phase].replayedModelCalls = 1;
      return { ...structuredClone(response), usage: null };
    }
    try {
      const response = await adapter.complete(request);
      modelResponses.push({ mode, elapsedMs: elapsed(), durationMs: Math.round(performance.now() - t), message: response.message, intentFormat: response.intentFormat, usage: response.usage });
      return response;
    } catch (error) { modelResponses.push({ mode, durationMs: Math.round(performance.now() - t), error: error.code ?? 'MODEL_FAILED', providerDiagnostics: error.providerDiagnostics ?? null }); throw error; }
  } };
  const build = () => createDurableNavigator({ store, repository, provider, config, maxAdvanceMs: budgets.maxAdvanceMs,
    env: process.env, now: () => new Date(corpus.asOf) });
  service = build();
  run = await service.start(ownerId, { requestId: randomUUID(), goal: question, profile: {} });
  for (let step = 0; step < 32 && run.status === 'ready'; step++) {
    const before = { status: run.status, revision: run.revision, pending: session?.pending ?? null,
      requirements: session?.retrieval?.requirements ?? [], research: session?.research ?? null };
    const t = performance.now();
    service = build(); // Reconstruct from real persisted state after every advancement.
    run = await service.advance(ownerId, { runId: run.runId, revision: run.revision });
    const raw = await store.getOwned(ownerId, run.runId);
    if (raw.checkpoints[0]) {
      const decoder = new NavigatorMongoCheckpointer({ store, lease: { ownerId, runId: run.runId } });
      session = (await decoder.decode(raw.checkpoints[0].checkpoint)).channel_values.session;
      for (const [id, p] of session.context?.passages ?? []) passages.set(id, p);
    }
    advances.push({ step, elapsedMs: elapsed(), durationMs: Math.round(performance.now() - t), before,
      after: { status: run.status, revision: run.revision, pending: raw.checkpoints.length ? session?.pending ?? null : null, checkpointCount: raw.checkpoints.length,
        requirements: session?.retrieval?.requirements ?? [], research: session?.research ?? null, selections: session?.selections ?? [] } });
    await saveObservation();
    try { parseRun(run); } catch { throw Object.assign(new Error(), { code: 'EVALUATION_FRONTEND_REJECTED' }); }
    if (phase === 'diagnose' && run.usage.modelCalls > 0) break;
    if (run.error || ['completed', 'partial', 'interrupted', 'quota_exhausted', 'awaiting_input'].includes(run.status)) break;
  }
  receipt.status = run.status; receipt.error = run.error?.code ?? null;
  receipt.usage = run.usage;
  receipt.quotaUsage = await db.collection('navigator_quotas').find({}, { projection: { _id: 1, used: 1 } }).toArray();
  receipt.elapsedMs = elapsed();
  receipt.cost = 'No monetary billing information returned; token usage is not a cost estimate.';
} catch (error) {
  receipt.error = /^[A-Z_]{1,60}$/.test(error.code ?? '') ? error.code : 'EVALUATION_FAILED';
} finally {
  await saveObservation();
  // Retain conservative task quota charges; remove only this synthetic run.
  if (store && run) await store.forget(ownerId, run.runId).catch(() => {});
  receipt.actualAttemptCount = receipt.attempts.length;
  receipt.finishedAt = new Date().toISOString();
  receipt.phases[phase] = { ...receipt.phases[phase], finishedAt: receipt.finishedAt, attemptedRequests: receipt.attempts.length - phaseStart, status: run?.status ?? null, error: receipt.error ?? null, usage: run?.usage ?? null, budgets: receipt.budgets };
  await save();
  await fs.unlink(lockPath);
  await client?.close();
}
console.log(JSON.stringify(receipt, null, 2));
