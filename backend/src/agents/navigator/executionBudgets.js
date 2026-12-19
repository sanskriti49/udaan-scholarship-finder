import { NavigatorError } from './contracts.js';
import { setTimeout as sleep } from 'node:timers/promises';

export const MAX_ADVANCE_MS = 70000;

/** A worker can complete several checkpointed stages under one bounded lease. */
export function researchExecutionBudgets({ timeoutMs }) {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) throw new NavigatorError('INVALID_CONFIGURATION', 'Configure a bounded provider response window.');
  const maxAdvanceMs = Math.min(MAX_ADVANCE_MS, Math.max(40000, timeoutMs + 18000));
  return { maxAdvanceMs, leaseMs: Math.max(60000, Math.ceil(maxAdvanceMs / .75)) };
}

export function researchBudget(retrieval, ceilings) {
  const requirements = retrieval?.requirements ?? [];
  const complex = (retrieval?.targets?.filter(target => target.operator === 'include').length ?? 0) > 1
    || requirements.some(requirement => requirement.parts?.length || requirement.untrackedParts?.length)
    || requirements.length >= 4;
  return {
    maxToolCalls: Math.min(ceilings.maxToolCalls, complex ? 12 : 8),
    candidates: Math.min(ceilings.candidates, complex ? 5 : 4),
    decisions: Math.min(ceilings.decisions, complex ? 2 : 1),
    contextChars: Math.min(ceilings.contextChars, complex ? 28000 : 16000),
    passages: complex ? 5 : 4,
  };
}

const RETRYABLE_HTTP_STATUSES = new Set([408, 500, 502, 503, 504]);
const SAFE_CONNECT_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT']);
export const MAX_TRANSIENT_RETRY_AFTER_S = 3;

export const transientProviderError = error => {
  if (!(error instanceof NavigatorError)) return false;
  if (error.code === 'PROVIDER_QUOTA') {
    return error.retryAfterSeconds != null
      && error.retryAfterSeconds >= 1
      && error.retryAfterSeconds <= MAX_TRANSIENT_RETRY_AFTER_S;
  }
  if (error.code === 'PROVIDER_TIMEOUT') {
    const diag = error.providerDiagnostics;
    if (!diag) return false;
    return diag.reason === 'connect_timeout' || diag.retrySafe === true || SAFE_CONNECT_CODES.has(diag.providerCode);
  }
  if (error.code !== 'PROVIDER_UNAVAILABLE') return false;
  const diag = error.providerDiagnostics;
  if (!diag) return true;
  if (diag.httpStatus != null) return RETRYABLE_HTTP_STATUSES.has(diag.httpStatus);
  if (diag.retrySafe != null) return diag.retrySafe === true;
  if (diag.providerCode && diag.providerCode !== 'other') return SAFE_CONNECT_CODES.has(diag.providerCode);
  return diag.reason === 'connect_timeout';
};

export const mayRetryIntent = code => ['PROVIDER_TIMEOUT', 'PROVIDER_UNAVAILABLE', 'PROVIDER_QUOTA'].includes(code);

export async function completeWithRetry({ provider, store, lease, allowances, stage, input, signal, deadline, timeoutMs, keepRemaining = 0, onRetry }) {
  const keepOnRetry = ['intent', 'correct_intent'].includes(stage) ? 1 : keepRemaining;
  let previousFailure;
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      await store.reserveModel(lease, { ...allowances, keepRemaining: attempt ? keepOnRetry : keepRemaining, stage });
    } catch (error) {
      if (previousFailure && ['MODEL_LIMIT', 'RESEARCH_HEADROOM'].includes(error.code)) throw previousFailure;
      throw error;
    }
    await store.appendEvent(lease, 'model_started', stage === 'intent' ? {} : { action: stage.startsWith('research_decision') ? 'research_decision' : stage });
    signal.throwIfAborted();
    try {
      return await provider.complete({ ...input, signal, reserveCall: async () => {
        signal.throwIfAborted();
        if (store.assertLease) await store.assertLease(lease);
        else await store.readLease(lease);
      } });
    } catch (error) {
      const baseDelay = 350 * 2 ** attempt + Math.floor(Math.random() * 150);
      const retryAfterMs = error instanceof NavigatorError && error.code === 'PROVIDER_QUOTA' && error.retryAfterSeconds
        ? error.retryAfterSeconds * 1000 + 50
        : 0;
      const delay = Math.max(baseDelay, retryAfterMs);
      if (attempt >= 2 || !transientProviderError(error) || signal.aborted || !(deadline - Date.now() >= delay + timeoutMs + 1000)) throw error;
      previousFailure = error;
      try {
        // Do not replace a useful transport error with a predictable retry-budget failure.
        const run = await store.readControl(lease);
        if (run.usage.modelCalls >= run.limits.maxModelCalls - keepOnRetry || allowances.userDailyLimit <= keepOnRetry) throw error;
        await onRetry(error, delay);
        await sleep(delay, undefined, { signal });
      } catch (retryError) {
        throw signal.aborted ? signal.reason : retryError;
      }
    }
  }
}
