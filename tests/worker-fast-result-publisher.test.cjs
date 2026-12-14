'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createRequire } = require('node:module');
const { encodeFastResultPublisherOutput } = require('../scripts/fastResultPublisherProtocol.cjs');
const { createWorkerShutdownController } = require('../scripts/runSyncWorker.cjs');
const root = path.resolve(__dirname, '..'), file = path.join(root, 'scripts/workerFastResultPublisher.cjs');
const nativeRequire = createRequire(file), sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const publication = { ok: true, skipped: false, phase: 'official-result-fast-published', publishedRows: 1, storage: 'postgres', original: { scoreHome: 2, scoreAway: 1 } };
function fixture({ pid = 12345, spawnError = null } = {}) {
  const child = new EventEmitter(); child.pid = pid; child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.signals = [];
  child.kill = signal => { child.signals.push(signal); return true; };
  const calls = [], module = { exports: {} }, localRequire = name => name === 'node:child_process'
    ? { spawn(...args) { calls.push(args); if (spawnError) throw spawnError; return child; } } : nativeRequire(name);
  localRequire.resolve = nativeRequire.resolve;
  const processView = { execPath: process.execPath, platform: process.platform, env: { ORIGINAL_FIXTURE: 'preserved' }, execArgv: ['--max-old-space-size=128', '--inspect=1234', '--max-semi-space-size=4'] };
  // Compile in the ordinary realm, so the real protocol and owner see the
  // same Array/Error identities as normal CommonJS. Only spawn is replaced.
  new Function('require', 'module', '__dirname', 'process', fs.readFileSync(file, 'utf8'))(localRequire, module, path.dirname(file), processView);
  const owner = createWorkerShutdownController({ terminate: (value, signal) => value.kill(signal), terminateGraceMs: 25 });
  const run = options => module.exports.runWorkerFastResultPublisher({ shutdownController: owner, timeoutMs: 1000, terminateGraceMs: 25, ...options });
  const close = (code = 0, signal = null) => child.emit('close', code, signal);
  const output = value => child.stdout.write(encodeFastResultPublisherOutput(value));
  return { child, calls, owner, run, close, output };
}
test('the fixed original publisher inherits only heap CLI flags and the existing environment', async () => {
  const f = fixture(), work = f.run();
  assert.equal(f.owner.activeCount, 1); assert.equal(f.calls.length, 1);
  const [exe, args, options] = f.calls[0]; assert.equal(exe, process.execPath);
  assert.deepEqual(args, ['--max-old-space-size=128', '--max-semi-space-size=4', path.join(root, 'scripts/publishOfficialResultsFast.cjs')]);
  assert.equal(options.cwd, root); assert.deepEqual(options.env, { ORIGINAL_FIXTURE: 'preserved', FAST_RESULT_PUBLISHER_MACHINE_MODE: '1' });
  assert.equal(options.shell, false); assert.equal(options.windowsHide, true); assert.deepEqual(options.stdio, ['ignore', 'pipe', 'pipe']);
  f.output(publication); f.close(); assert.deepEqual(await work, publication); assert.equal(f.owner.activeCount, 0); f.owner.dispose();
});
test('exit and valid output do not release the writer before actual close', async () => {
  const f = fixture(); let settled = false; const work = f.run().then(value => { settled = true; return value; });
  f.output(publication); f.child.emit('exit', 0, null); await sleep(10);
  assert.equal(settled, false); assert.equal(f.owner.activeCount, 1);
  await assert.rejects(f.run(), { code: 'SYNC_WORKER_FAST_PUBLISHER_BUSY' }); assert.equal(f.calls.length, 1);
  f.close(); assert.deepEqual(await work, publication); assert.equal(f.owner.activeCount, 0); f.owner.dispose();
});
test('timeout escalates, stays rejected even after late exit zero, and retains ownership until close', async () => {
  const f = fixture(); let settled = false; const work = f.run({ timeoutMs: 20 }).finally(() => { settled = true; });
  const rejected = assert.rejects(work, { code: 'PUBLISHER_TIMEOUT' }); await sleep(70);
  assert.deepEqual(f.child.signals, ['SIGTERM', 'SIGKILL']); assert.equal(settled, false); assert.equal(f.owner.activeCount, 1);
  await assert.rejects(f.run(), { code: 'SYNC_WORKER_FAST_PUBLISHER_BUSY' }); f.output(publication); f.close(); await rejected;
  assert.equal(f.owner.activeCount, 0); f.owner.dispose();
});
test('a no-PID spawn error cannot release unconfirmed child close', async () => {
  const f = fixture({ pid: undefined }), error = new Error('spawn failed'), work = f.run(); f.child.pid = undefined;
  f.child.emit('error', error); await assert.rejects(work, value => value === error);
  await assert.rejects(f.run(), { code: 'SYNC_WORKER_FAST_PUBLISHER_BUSY' }); assert.equal(f.owner.activeCount, 1);
  f.close(-2); assert.equal(f.owner.activeCount, 0); f.owner.dispose();
});
test('a synchronous spawn throw has no process owner and does not manufacture a result', async () => {
  const error = new Error('synchronous spawn failure'), f = fixture({ spawnError: error });
  await assert.rejects(f.run(), value => value === error); assert.equal(f.owner.activeCount, 0); f.owner.dispose();
});
test('a live child error terminates and waits for actual close', async () => {
  const f = fixture(), error = new Error('live child failure'), work = f.run(), rejected = assert.rejects(work, value => value === error);
  f.child.emit('error', error); assert.deepEqual(f.child.signals, ['SIGTERM']); assert.equal(f.owner.activeCount, 1);
  f.close(1); await rejected; assert.equal(f.owner.activeCount, 0); f.owner.dispose();
});
test('shutdown before admission never starts the publisher', async () => {
  const f = fixture(); f.owner.requestShutdown(); await assert.rejects(f.run(), { code: 'SYNC_WORKER_INTERRUPTED' }); assert.equal(f.calls.length, 0); f.owner.dispose();
});
test('shutdown during publication remains interrupted even if the child later returns valid output', async () => {
  const f = fixture(), work = f.run(), rejected = assert.rejects(work, { code: 'SYNC_WORKER_INTERRUPTED' });
  f.owner.requestShutdown(); assert.equal(f.owner.activeCount, 1); f.output(publication); f.close(); await rejected;
  assert.equal(f.owner.activeCount, 0); f.owner.dispose();
});
for (const stream of ['stdout', 'stderr']) test(`${stream} retains the existing one MiB output bound and actual-close barrier`, async () => {
  const f = fixture(), work = f.run(), rejected = assert.rejects(work, { code: 'PUBLISHER_OUTPUT_LIMIT' });
  f.child[stream].write('x'.repeat(1024 * 1024 + 1)); assert.deepEqual(f.child.signals, ['SIGTERM']); assert.equal(f.owner.activeCount, 1);
  f.close(0); await rejected; f.owner.dispose();
});
for (const value of [null, { ...publication, ok: 'true' }, { ...publication, phase: 'invented' }]) test(`invalid original machine protocol is refused: ${JSON.stringify(value)}`, async () => {
  const f = fixture(), work = f.run(), rejected = assert.rejects(work, { code: 'PUBLISHER_OUTPUT_INVALID' });
  f.child.stdout.write(JSON.stringify(value)); f.close(); await rejected; assert.equal(f.owner.activeCount, 0); f.owner.dispose();
});
test('nonzero child exit cannot be accepted because its stdout looked successful', async () => {
  const f = fixture(), work = f.run(), rejected = assert.rejects(work, { code: 'PUBLISHER_EXIT_FAILED' }); f.output(publication); f.close(1); await rejected; f.owner.dispose();
});
test('skipped and false results stay exact rather than becoming positive publication', async () => {
  for (const value of [{ ...publication, skipped: true, publishedRows: 0, reason: 'trusted-relay-snapshot-unavailable' }, { ...publication, ok: false, publishedRows: 0 }]) {
    const f = fixture(), work = f.run(); f.output(value); f.close(); assert.deepEqual(await work, value); f.owner.dispose();
  }
});
const workerFile = path.join(root, 'scripts/runSyncWorker.cjs');
const workerSource = fs.readFileSync(workerFile, 'utf8').replace(/\r\n/g, '\n');

// The surrounding validation and projection calls place this one reviewed change.
const validationBeforeGeneration = `    const dataValidationStep = await runCommand(npmCommand, ["run", "validate:data"], {}, {
      timeoutMs: commandTimeouts.validation
    });
`;
const projectionAfterGeneration = '    await onBeforeHeavyStep(storageMode.postgresOnly ? "postgres:sync:official" : "datastore:sqlite:official");';
const previousGenerationOrder = `    await onBeforeHeavyStep("datastore:generation:official");
    const officialGenerationStep = await runOfficialArtifactGeneration({ isInterrupted, task: () => runOptional(true, "datastore:generation", {
      SERVER_STORE_DIR: process.env.SERVER_STORE_DIR || storeDir,
    }, {
      timeoutMs: commandTimeouts.sqlite
    }) });
`;
const reviewedGenerationOrder = `    // Take the existing writer lock before draining captures. A later prematch
    // tick then follows its normal contention path without starting collection.
    const officialGenerationStep = await runOfficialArtifactGeneration({
      isInterrupted,
      task: async () => {
        await onBeforeHeavyStep("datastore:generation:official");
        return runOptional(true, "datastore:generation", {
          SERVER_STORE_DIR: process.env.SERVER_STORE_DIR || storeDir,
        }, {
          timeoutMs: commandTimeouts.sqlite
        });
      },
    });
`;

function restorePreviousGenerationOrder(source) {
  const start = source.indexOf(reviewedGenerationOrder);
  if (start === -1) return source;
  assert.equal(start, source.lastIndexOf(reviewedGenerationOrder), 'duplicate reviewed generation block');
  assert(!source.includes(previousGenerationOrder), 'mixed generation order');
  const end = start + reviewedGenerationOrder.length;
  assert(source.slice(0, start).endsWith(validationBeforeGeneration), 'generation block must follow validation');
  assert(source.startsWith(projectionAfterGeneration, end), 'generation block must precede projection');
  return source.slice(0, start) + previousGenerationOrder + source.slice(end);
}

// The projection wrapper is separately pinned. Reconstruct its exact old
// bytes so the original whole-worker digest still checks every other byte.
const originalProjectionWrapper = `const runRuntimeProjectionOrReuse = async (input = {}) => {
  if (!storageMode.postgresOnly) return runSqliteExportOrReuse(input);
  // Native incremental sync itself verifies the generation identity, takes the
  // writer barrier and reuses an unchanged generation. Never invoke export.
  const run = input.run || runOptional;
  return { ...await run(input.enabled === true && input.generationStep?.ok === true,
    "postgres:sync", input.extraEnv || {}, input.options || {}), storage: "postgres" };
};
`;
function restoreProjectionWrapper(source) {
  const begin = source.indexOf('const runRuntimeProjectionOrReuse =');
  const end = source.indexOf('const readRuntimeSourceCycleObservation =', begin);
  assert(begin > 0 && end > begin);
  assert.equal(begin, source.lastIndexOf('const runRuntimeProjectionOrReuse ='));
  assert.equal(end, source.lastIndexOf('const readRuntimeSourceCycleObservation ='));
  assert.equal(crypto.createHash('sha256').update(source.slice(begin, end)).digest('hex'),
    'd5ec7d864d52f00cfef8e57ff51d890c3ea46cc6e5880a9af942a07562f29f34');
  return source.slice(0, begin) + originalProjectionWrapper + source.slice(end);
}

// Only these exact reviewed lock and delay changes may be reversed. Require
// the complete set once each and still verify every original surrounding byte.
const reviewedContentionChanges = [
  [`  const claim = (waitMs) => acquireSyncLockInterruptibly({ lockDir: sharedSlowArtifactLockDir,
    owner: 'football-sync-worker', source: 'shared-artifact:official-generation',
    waitMs, acquireLock, isInterrupted });
  // Probe first. A writer finishing just after validation should not cost a
  // full rebuild. Keep captures live during this bounded, interruptible wait.
  let lock = await claim(0);
  if (!lock.acquired && lock.reason === "sync lock held") lock = await claim(15_000);`,
   `  const lock = await acquireSyncLockInterruptibly({ lockDir: sharedSlowArtifactLockDir,
    owner: 'football-sync-worker', source: 'shared-artifact:official-generation',
    waitMs: 0, acquireLock, isInterrupted });`],
  [`  try {
    if (isInterrupted?.()) throw runtimeShutdownController.interruptionError();
    return await captureInputPublicationCoordinator.run('datastore:generation', task);
  } finally { await lock.release(); }`,
   `  try { return await captureInputPublicationCoordinator.run('datastore:generation', task); } finally { await lock.release(); }`],
  [`const officialLockMiss = cycle => (cycle?.skipped === true && cycle.reason === "sync lock held")
  || (cycle?.ok === false && cycle.phase === "official-result-failed"
    && cycle.errorCode === "SYNC_WORKER_SHARED_ARTIFACT_BUSY");

const releaseCycleDelayMs = (cycle, normalDelayMs, previousCycle = null) => {
  const normal = Math.max(0, Number(normalDelayMs || 0));
  if (releaseCycleNeedsPriorityRetry(cycle)) return Math.min(normal, releaseCycleRetryMs);
  // Allow a single prompt retry through normal admission. Repeated misses
  // need the full cooldown, including after an already expensive generation.
  if (!officialLockMiss(cycle) || officialLockMiss(previousCycle)) return normal;
  return Math.min(normal, Math.max(minimumLoopIdleMs, 5_000));
};`,
   `const releaseCycleDelayMs = (cycle, normalDelayMs) => (
  releaseCycleNeedsPriorityRetry(cycle)
    ? Math.min(Math.max(0, Number(normalDelayMs || 0)), releaseCycleRetryMs)
    : Math.max(0, Number(normalDelayMs || 0))
);`],
  [`    const slowPhaseRunningAtCycleStart = backgroundSlowPhasePromise !== null;
    // Consume the settled slow lane's one compensation wake. If this attempt
    // also misses a lock, a resolved promise must not spin the next loop.
    if (!slowPhaseRunningAtCycleStart) officialCompensationPending = false;`,
   `    const slowPhaseRunningAtCycleStart = backgroundSlowPhasePromise !== null;`],
  [`      const lockMiss = officialLockMiss(completedCycle);
      relayWakeEligible = nextCadence.mode === "hot" && !postDeadlineCooldown && !lockMiss;
      const normalLoopDelayMs = nextCycleDelayMs(
        activeCycleStartedAt,
        nextCadence.intervalMs,
        Date.now(),
        {
          fromCompletion: postDeadlineCooldown || lockMiss`,
   `      relayWakeEligible = nextCadence.mode === "hot" && !postDeadlineCooldown;
      const normalLoopDelayMs = nextCycleDelayMs(
        activeCycleStartedAt,
        nextCadence.intervalMs,
        Date.now(),
        {
          fromCompletion: postDeadlineCooldown`],
  [`      loopDelayMs = releaseCycleDelayMs(completedCycle, normalLoopDelayMs, runningHistory.lastCycle);`,
   `      loopDelayMs = releaseCycleDelayMs(completedCycle, normalLoopDelayMs);`],
  [`      const lockMiss = officialLockMiss(failedCycle);
      relayWakeEligible = nextCadence.mode === "hot" && !postDeadlineCooldown && !lockMiss;
      loopDelayMs = releaseCycleDelayMs(failedCycle, nextCycleDelayMs(
        activeCycleStartedAt,
        nextCadence.intervalMs,
        Date.now(),
        { fromCompletion: postDeadlineCooldown || lockMiss || nextCadence.mode === "hot" },
      ), runningHistory.lastCycle);`,
   `      relayWakeEligible = nextCadence.mode === "hot" && !postDeadlineCooldown;
      loopDelayMs = nextCycleDelayMs(
        activeCycleStartedAt,
        nextCadence.intervalMs,
        Date.now(),
        { fromCompletion: postDeadlineCooldown || nextCadence.mode === "hot" },
      );`],
];
function restoreContentionPolicy(input) {
  if (!input.includes(reviewedContentionChanges[0][0])) return input;
  let source = input;
  for (const [reviewed, previous] of reviewedContentionChanges) {
    assert.equal(source.split(reviewed).length, 2, 'missing or duplicate contention change');
    source = source.replace(reviewed, () => previous);
  }
  return source;
}

function assertPublisherBoundary(input) {
  const source = restorePreviousGenerationOrder(restoreProjectionWrapper(restoreContentionPolicy(input)));
  const begin = source.indexOf('        const result = await require("./workerFastResultPublisher.cjs")'), end = source.indexOf('\n      }\n    );', begin);
  assert(begin > 0 && end > begin);
  // Keep the original cca7e238 digest and its single publisher-body exclusion.
  const actual = crypto.createHash('sha256').update(source.slice(0, begin) + '<fixed-fast-publisher-body>' + source.slice(end)).digest('hex');
  assert.equal(actual, '28f5e75f5891d2ca0f888c1916710bd408a6f5227ab7aa3d4eb8fde114de8a15');
  assert.match(source.slice(begin, end), /timeoutMs: commandTimeoutMs, terminateGraceMs: commandTerminateGraceMs/);
}

test('the installed worker preserves the original inline publisher boundary', () => assertPublisherBoundary(workerSource));

test('the full worker digest still rejects partial or duplicate lock policy changes', () => {
  const original = restoreContentionPolicy(workerSource);
  assert.notEqual(original, workerSource);
  assertPublisherBoundary(original);
  for (const [reviewed, previous] of reviewedContentionChanges) {
    assert.throws(() => assertPublisherBoundary(workerSource.replace(reviewed, () => previous)), assert.AssertionError);
    assert.throws(() => assertPublisherBoundary(workerSource + reviewed), assert.AssertionError);
  }
});

const previousWorker = restorePreviousGenerationOrder(workerSource);
const reviewedWorker = previousWorker.replace(previousGenerationOrder, () => reviewedGenerationOrder);
test('the legacy ordering and the reviewed ordering both reconstruct the pinned original', () => {
  assert.notEqual(previousWorker, reviewedWorker);
  assert.equal(restorePreviousGenerationOrder(previousWorker), previousWorker);
  assert.equal(restorePreviousGenerationOrder(reviewedWorker), previousWorker);
  assertPublisherBoundary(previousWorker);
  assertPublisherBoundary(reviewedWorker);
  const changed = reviewedWorker.replace('FOOTBALL_OFFICIAL_PG_HANDOFF: handoff', 'FOOTBALL_OFFICIAL_PG_HANDOFF: ""');
  assert.notEqual(changed, reviewedWorker);
  assert.throws(() => assertPublisherBoundary(changed), assert.AssertionError);
  assert.throws(() => assertPublisherBoundary(reviewedWorker + originalProjectionWrapper), assert.AssertionError);
});

for (const [name, modify] of [
  ['partial change to the reviewed block', s => s.replace(reviewedGenerationOrder, () => reviewedGenerationOrder.replace('commandTimeouts.sqlite', 'commandTimeouts.validation'))],
  ['duplicate block', s => s + reviewedGenerationOrder],
  ['reviewed block in the wrong position', s => s.replace(reviewedGenerationOrder, '') + reviewedGenerationOrder],
  ['mix of reviewed and previous blocks', s => s + previousGenerationOrder],
  ['change outside the publisher and generation blocks', s => s + '\n// changed outside the two reviewed regions\n'],
]) {
  test('the original publisher boundary rejects ' + name, () => {
    const mutated = modify(reviewedWorker);
    assert.notEqual(mutated, reviewedWorker);
    assert.throws(() => assertPublisherBoundary(mutated), assert.AssertionError);
  });
}
