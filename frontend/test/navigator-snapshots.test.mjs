import test from 'node:test';
import assert from 'node:assert/strict';
import { newerRun, mergeRunHistory } from '../src/navigator/runSnapshots.js';

const snapshot = (revision, status = 'running', events = []) => ({ runId: 'run', createdAt: '2026-11-09T00:00:00Z', revision, status, events });

test('late polling and history responses cannot resurrect an older active run after completion or cancellation', () => {
  for (const status of ['completed', 'cancelled']) {
    const final = snapshot(4, status), stale = snapshot(3);
    assert.equal(newerRun(final, stale), final);
    assert.equal(mergeRunHistory([final], [stale])[0], final);
    assert.equal(mergeRunHistory([stale], [final])[0], final);
  }
});

test('same-revision checkpoint events cannot disappear; newer revisions can clear old progress', () => {
  const checkpoint = snapshot(2, 'running', [{ sequence: 1 }, { sequence: 2 }]);
  assert.equal(newerRun(checkpoint, snapshot(2)), checkpoint);
  const interrupted = { ...checkpoint, status: 'interrupted' };
  assert.equal(newerRun(checkpoint, interrupted), interrupted);
  const cancelled = snapshot(3, 'cancelled');
  assert.equal(newerRun(checkpoint, cancelled), cancelled);
});

test('history remains deduplicated, recent and bounded across interleaved reads and writes', () => {
  const runs = Array.from({ length: 14 }, (_, i) => ({ ...snapshot(1), runId: String(i), createdAt: new Date(i * 1000).toISOString() }));
  const history = mergeRunHistory(runs.slice(0, 7), [...runs.slice(5), { ...runs[13], revision: 2 }]);
  assert.equal(history.length, 12); assert.equal(history[0].runId, '13'); assert.equal(history[0].revision, 2);
  assert.equal(new Set(history.map(run => run.runId)).size, 12);
});

test('derived lease expiration cannot be undone by an earlier running snapshot at the same revision', () => {
  const running = snapshot(2, 'running', [{ sequence: 1 }, { sequence: 2 }]);
  const expired = snapshot(2, 'interrupted', [{ sequence: 1 }]);
  const observed = newerRun(running, expired);
  assert.equal(observed.status, 'interrupted'); assert.equal(observed.events.length, 2);
  assert.equal(newerRun(observed, running), observed);
  assert.equal(newerRun(observed, snapshot(3)).status, 'running', 'a newly acquired lease has a newer revision');
});
