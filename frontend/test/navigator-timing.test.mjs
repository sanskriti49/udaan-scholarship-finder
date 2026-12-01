import test from 'node:test';
import assert from 'node:assert/strict';
import { NAVIGATOR_MUTATION_TIMEOUT_MS } from '../src/services/navigatorTiming.js';
import { researchExecutionBudgets } from '../../backend/src/agents/navigator/executionBudgets.js';

test('browser writes wait for durable acknowledgement independently of worker execution windows', () => {
  for (const timeoutMs of [20000, 30000, 45000, 60000]) {
    assert.ok(NAVIGATOR_MUTATION_TIMEOUT_MS < researchExecutionBudgets({ timeoutMs }).maxAdvanceMs);
  }
});
