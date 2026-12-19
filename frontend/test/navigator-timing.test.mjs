import test from 'node:test';
import assert from 'node:assert/strict';
import { NAVIGATOR_ADVANCE_TIMEOUT_MS, NAVIGATOR_MUTATION_TIMEOUT_MS } from '../src/services/navigatorTiming.js';
import { advanceRunSlices } from '../src/navigator/driveLoop.js';
import { MAX_ADVANCE_MS, researchExecutionBudgets } from '../../backend/src/agents/navigator/executionBudgets.js';

test('browser writes wait for durable acknowledgement independently of worker execution windows', () => {
  for (const timeoutMs of [20000, 30000, 45000, 60000]) {
    assert.ok(NAVIGATOR_MUTATION_TIMEOUT_MS < researchExecutionBudgets({ timeoutMs }).maxAdvanceMs);
  }
  assert.ok(NAVIGATOR_ADVANCE_TIMEOUT_MS > MAX_ADVANCE_MS);
});

test('client-driven advanceRunSlices continues across ready slices cleanly without looping indefinitely', async () => {
  const seen = [];
  let rev = 0;
  const result = await advanceRunSlices({
    initial: { runId: 'run-1', status: 'ready', revision: 0 },
    clarification: { skip: true, answers: {} },
    advance: async (run, payload) => {
      seen.push({ rev: run.revision, hasPayload: Boolean(payload) });
      rev++;
      return { runId: run.runId, revision: rev, status: rev < 3 ? 'ready' : 'completed' };
    },
    onSlice: () => {},
  });
  assert.equal(result.run.status, 'completed');
  assert.deepEqual(seen, [
    { rev: 0, hasPayload: true },
    { rev: 1, hasPayload: false },
    { rev: 2, hasPayload: false },
  ]);

  // Queued status stops immediately without extra client advance calls
  let queuedCalls = 0;
  const queued = await advanceRunSlices({
    initial: { runId: 'run-2', status: 'ready', revision: 0 },
    advance: async (run) => {
      queuedCalls++;
      return { runId: run.runId, revision: 1, status: 'queued' };
    },
  });
  assert.equal(queuedCalls, 1);
  assert.equal(queued.run.status, 'queued');

  // Stale revision prevents spinning if a server returns an unchanged revision
  let staleCalls = 0;
  await advanceRunSlices({
    initial: { runId: 'run-3', status: 'ready', revision: 2 },
    advance: async (run) => {
      staleCalls++;
      return { runId: run.runId, revision: 2, status: 'ready' };
    },
  });
  assert.equal(staleCalls, 1);
});
