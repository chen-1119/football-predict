'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

// Exercise the worker helpers only. No worker loop, collectors or production locks.
process.env.SYNC_WORKER_MIN_IDLE_SECONDS = '5';
process.env.SYNC_WORKER_INTERRUPTIBLE_LOCK_WAIT_SLICE_MS = '1000';
process.env.SYNC_WORKER_RELEASE_RETRY_MS = '2000';
const worker = require('../scripts/runSyncWorker.cjs');
const source = fs.readFileSync(require.resolve('../scripts/runSyncWorker.cjs'), 'utf8');
const held = { acquired: false, reason: 'sync lock held', release: assert.fail };
const skipped = { ok: true, skipped: true, reason: held.reason };
const failed = { ok: false, phase: 'official-result-failed', errorCode: 'SYNC_WORKER_SHARED_ARTIFACT_BUSY' };

test('the full worker digest still rejects partial or duplicate lock policy changes', () => {
  // Reuse the pinned publisher boundary without registering its tests twice.
  const contract = fs.readFileSync(path.join(__dirname, 'worker-fast-result-publisher.test.cjs'), 'utf8');
  const start = contract.indexOf('const validationBeforeGeneration =');
  const end = contract.indexOf("test('the installed worker preserves", start);
  assert.ok(start > 0 && end > start);
  const { restoreContentionPolicy, assertPublisherBoundary, reviewedContentionChanges } = vm.runInNewContext(
    contract.slice(start, end) + '\n({ restoreContentionPolicy, assertPublisherBoundary, reviewedContentionChanges });',
    { assert, crypto: require('node:crypto') },
  );
  const workerSource = source.replace(/\r\n/g, '\n');
  const original = restoreContentionPolicy(workerSource);
  assert.notEqual(original, workerSource);
  assertPublisherBoundary(original);
  for (const [reviewed, previous] of reviewedContentionChanges) {
    assert.throws(() => assertPublisherBoundary(workerSource.replace(reviewed, () => previous)), assert.AssertionError);
    assert.throws(() => assertPublisherBoundary(workerSource + reviewed), assert.AssertionError);
  }
});

function contention(t, grantAt) {
  const probes = [];
  let time = 0, releases = 0;
  t.mock.method(Date, 'now', () => time);
  return {
    probes,
    releases: () => releases,
    async acquireLock({ owner, source, lockDir, waitMs }) {
      assert.equal(owner, 'football-sync-worker');
      assert.equal(source, 'shared-artifact:official-generation');
      assert.equal(path.basename(lockDir), 'sync-enrichment-artifacts.lock');
      probes.push(waitMs);
      time += waitMs;
      if (time < grantAt) return held;
      return { acquired: true, release: async () => { releases++; } };
    },
  };
}

test('a transient artifact writer drains before one official generation; only our own lock is released', async t => {
  const gate = contention(t, 2000);
  let ran = 0;
  const result = await worker.runOfficialArtifactGeneration({
    acquireLock: gate.acquireLock, isInterrupted: () => false,
    task: async () => { ran++; assert.equal(gate.releases(), 0); return { generation: 'fixture' }; },
  });
  assert.deepEqual(gate.probes, [0, 1000, 1000]);
  assert.equal(ran, 1);
  assert.equal(gate.releases(), 1);
  assert.deepEqual(result, { generation: 'fixture' });
});

test('an occupied lock stays occupied at the bounded deadline; non-contention denials are never retried', async t => {
  const gate = contention(t, Infinity);
  await assert.rejects(worker.runOfficialArtifactGeneration({ task: assert.fail, acquireLock: gate.acquireLock }),
    { code: failed.errorCode });
  assert.deepEqual(gate.probes, [0, ...Array(15).fill(1000)]);
  assert.equal(gate.releases(), 0);
  let attempts = 0;
  await assert.rejects(worker.runOfficialArtifactGeneration({ task: assert.fail, acquireLock: async () => {
    attempts++;
    return { acquired: false, reason: 'denied' };
  } }), { code: failed.errorCode });
  assert.equal(attempts, 1);
});

for (const grantAt of [1000, Infinity]) {
  test('shutdown during an artifact wait cannot start a task; grant at ' + grantAt, async t => {
    const gate = contention(t, grantAt);
    await assert.rejects(worker.runOfficialArtifactGeneration({
      acquireLock: gate.acquireLock, isInterrupted: () => Date.now() >= 1000, task: assert.fail,
    }), { code: 'SYNC_WORKER_INTERRUPTED' });
    assert.deepEqual(gate.probes, [0, 1000]);
    assert.equal(gate.releases(), grantAt === 1000 ? 1 : 0);
  });
}

test('only an ordinary publication lock miss or official artifact timeout shortens the normal loop', () => {
  for (const cycle of [skipped, failed]) {
    assert.equal(worker.releaseCycleDelayMs(cycle, 300000), 5000);
    assert.equal(worker.releaseCycleDelayMs(cycle, 3000), 3000);
    assert.equal(worker.releaseCycleNeedsReadinessHandoff(cycle), false);
  }
  for (const cycle of [
    { ok: true }, { ...skipped, reason: 'disabled' }, { ...failed, phase: 'slow-enrichment-failed' },
    { ...failed, errorCode: 'SYNC_WORKER_PHASE_LOCK_TIMEOUT' }, { ...failed, errorCode: 'validation-failed' },
  ]) assert.equal(worker.releaseCycleDelayMs(cycle, 300000), 300000);
  const priority = { ...skipped, releaseCycle: { priority: true } };
  assert.equal(worker.releaseCycleDelayMs(priority, 300000), 2000);
  const ready = { ok: true, releaseCycle: priority.releaseCycle,
    officialPhase: { ok: true, phase: 'official-result-published' },
    readinessSourceCycleObservation: { ready: true, samePublicationIdentity: true, blockers: [] } };
  assert.equal(worker.releaseCycleDelayMs(ready, 300000), 300000);
  assert.equal(worker.releaseCycleNeedsReadinessHandoff(ready), true);
});

// Replay only scheduling from the two real loop branches. A relay updating
// during the previous lock wait or immediately after it cannot bypass idle.
function scheduling(cycle, previous, mode, postDeadlineCooldown = false) {
  const failure = cycle.ok === false;
  const name = failure ? 'failedCycle' : 'completedCycle';
  const start = source.indexOf('const lockMiss = officialLockMiss(' + name + ');');
  const end = source.indexOf(failure ? 'const nextWakeAt =' : 'postCycleRelaySemantic =', start);
  const helper = source.indexOf('const officialLockMiss =');
  assert.ok(start > 0 && end > start && helper > 0);
  return vm.runInNewContext(source.slice(helper, source.indexOf('const releaseCycleDelayMs =', helper))
    + source.slice(start, end) + '\n({loopDelayMs, relayWakeEligible});', {
    [name]: cycle, runningHistory: { lastCycle: previous },
    activeCycleStartedAt: '2026-12-14T01:45:00Z',
    Date: { now: () => Date.parse('2026-12-14T02:59:00Z') },
    nextCadence: { mode, intervalMs: 300000 }, postDeadlineCooldown,
    releaseCycleDelayMs: worker.releaseCycleDelayMs, nextCycleDelayMs: worker.nextCycleDelayMs,
  });
}

test('only the first contention retry is fast, across lock types and hot or long-running base cycles', () => {
  for (const mode of ['hot', 'base']) for (const current of [skipped, failed]) {
    const first = scheduling(current, { ok: true }, mode);
    assert.equal(first.loopDelayMs, 5000);
    assert.equal(first.relayWakeEligible, false);
    for (const previous of [skipped, failed]) {
      const repeated = scheduling(current, previous, mode);
      assert.equal(repeated.loopDelayMs, 300000);
      assert.equal(repeated.relayWakeEligible, false);
      assert.equal(worker.relayCatchupRequiredAfterCycle({
        loop: true, enabled: true, eligible: repeated.relayWakeEligible, cycle: current,
        baseline: { token: 'before', exists: true }, current: { token: 'fast-updated', exists: true },
      }), false);
      const opening = Date.parse('2026-12-14T03:00:00Z');
      assert.equal(worker.scheduledCycleWake(repeated.loopDelayMs, opening - 1200).deadlineMs, opening);
    }
  }
});

test('ordinary hot cycles retain relay wake, while live and pending-result cooldowns exclude it', () => {
  for (const cycle of [{ ok: true }, { ...failed, errorCode: 'data-invalid' }]) {
    const hot = scheduling(cycle, failed, 'hot');
    assert.equal(hot.loopDelayMs, 300000);
    assert.equal(hot.relayWakeEligible, true);
    assert.equal(scheduling(cycle, failed, 'hot', true).relayWakeEligible, false);
  }
});

test('the real loop consumes a settled compensation once instead of spinning on a resolved promise', () => {
  const start = source.indexOf('const slowPhaseRunningAtCycleStart =');
  const end = source.indexOf('try {', start);
  assert.ok(start > 0 && end > start);
  for (const [backgroundSlowPhasePromise, remainsPending] of [[null, false], [Promise.resolve(), true]]) {
    const pending = vm.runInNewContext(source.slice(start, end) + '\nofficialCompensationPending;', {
      backgroundSlowPhasePromise, officialCompensationPending: true,
    });
    assert.equal(pending, remainsPending);
  }
  assert.match(source, /loopDelayMs = releaseCycleDelayMs\(completedCycle, normalLoopDelayMs, runningHistory\.lastCycle\)/);
});
