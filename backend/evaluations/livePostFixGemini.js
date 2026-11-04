// One fresh post-fix validation, separately authorized for at most three requests. Never reuses another task's allowance.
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
const receiptPath = new URL('2026-11-01-gemini-postfix-receipt.json', root);
const observationPath = new URL('2026-11-01-gemini-postfix-observation.json', root);
const question = 'I received the AICTE Pragati scholarship in my first year of B.Tech and have now been promoted to fourth year. Can I continue receiving the scholarship? What academic conditions must I satisfy, and what documents are needed for renewal?';
const exclusive = await fs.open(receiptPath, 'wx'); await exclusive.close();
const receipt = { approvedMaximum: 3, task: 'post-fix-live-validation-20261101', question,
  startedAt: new Date().toISOString(), provider: 'gemini', noRetries: true, attempts: [],
  database: 'navigator_postfix_eval_20261101',
  scope: 'Fictional request; frozen official sources; actual durable graph, quotas and Mongo checkpoints. No portals, production records, historical intent, scripted responses or provider fallback.' };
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
  const config = { ...configured, maxModelCalls: Math.min(3, configured.maxModelCalls) };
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
    const attempt = { number: receipt.attempts.length + 1, mode, startedAt: new Date().toISOString() };
    receipt.attempts.push(attempt); await save(); // Charge BEFORE every real fetch, including failed requests.
    const t = performance.now();
    try {
      const response = await fetch(url, options); attempt.httpStatus = response.status;
      try { const data = await response.clone().json(); attempt.usageMetadata = data.usageMetadata ?? null; } catch { /* Adapter enforces response validation. */ }
      return response;
    } catch { attempt.transportFailed = true; throw Object.assign(new Error(), { code: 'EVALUATION_TRANSPORT_FAILURE' }); }
    finally { attempt.transportElapsedMs = Math.round(performance.now() - t); await save(); }
  } });
  const provider = { name: adapter.name, model: adapter.model, async complete(request) {
    mode = request.mode;
    packets.push({ mode, elapsedMs: elapsed(), messages: request.messages });
    const t = performance.now();
    try {
      const response = await adapter.complete(request);
      modelResponses.push({ mode, elapsedMs: elapsed(), durationMs: Math.round(performance.now() - t), message: response.message, intentFormat: response.intentFormat, usage: response.usage });
      return response;
    } catch (error) { modelResponses.push({ mode, durationMs: Math.round(performance.now() - t), error: error.code ?? 'MODEL_FAILED' }); throw error; }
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
  receipt.finishedAt = new Date().toISOString(); await save();
  await client?.close();
}
console.log(JSON.stringify(receipt, null, 2));
