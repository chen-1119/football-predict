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

// Exact reviewed snapshots are inline so the existing release verifier and
// contention VM consume the same fixed contract without new file dependencies.
const reviewedModelLearningWorkerChanges = {
  "version": "reviewed-model-learning-worker-changes-v1",
  "baselineCommit": "db971a5b68db0533df61aae219b2a9ab7f0f9598",
  "baselineWorkerBlob": "93c41fd606954804c69329c220adfa4575d58e9b",
  "reviewedBaseCommit": "89c7e9e24bc8bbeec412b7e38adf5bb7fe6eaf08",
  "reviewedAdjustment": "Refresh stale pause ownership and record inherited secondary pauses before pausing.",
  "normalization": "CRLF to LF only",
  "baselineSourceSha256": "0e8d4598b065ca01d4d7415f418df3d26e006d56fe935f3d0d41dbb16e1fb5d1",
  "changes": [
    {
      "id": "private-capture-and-composite-lane-helpers",
      "sectionStart": "const startCandidateProspectiveDeadlineHeartbeat = ({",
      "sectionEnd": "const runBenchmarkProspectiveDeadlineCapture = async ({",
      "before": "      paused = true;\n      clearNormal();\n      clearRetry();\n    },\n  };\n};\n",
      "after": "      paused = true;\n      clearNormal();\n      clearRetry();\n    },\n  };\n};\n\nconst modelLearningProspectiveRegistryFile = path.join(storeDir, \"model-artifacts\", \"model-learning-prospective-registry.json\");\nconst modelLearningProspectiveCaptureStatusFile = path.join(storeDir, \"model-learning-prospective-capture-status.json\");\nconst modelLearningProspectiveCaptureAttemptFile = path.join(storeDir, \"model-learning-prospective-capture-attempt.json\");\n\nconst runModelLearningProspectiveDeadlineCapture = async ({\n  timeoutMs = 20_000, run = runCommand,\n  readStatus = () => readJson(modelLearningProspectiveCaptureStatusFile, null),\n  writeAttempt = payload => writeJsonAtomic(modelLearningProspectiveCaptureAttemptFile, {\n    version: \"model-learning-prospective-capture-attempt-v1\", ...payload,\n  }),\n} = {}) => {\n  if (process.env.ENABLE_MODEL_LEARNING_PROSPECTIVE_CAPTURE === \"0\") {\n    return { ok: false, skipped: true, waiting: true, reason: \"model-learning-prospective-capture-disabled\" };\n  }\n  if (!fs.existsSync(modelLearningProspectiveRegistryFile)) {\n    return { ok: false, skipped: true, waiting: true, reason: \"model-learning-prospective-registry-missing\" };\n  }\n  // Share the existing bounded child slot. A formal attempt already running\n  // has priority; the shadow lane retries without fabricating an exact status.\n  const result = await runCandidateProspectiveDeadlineCapture({\n    timeoutMs: Math.min(20_000, Math.max(1_000, Number(timeoutMs) || 20_000)),\n    attemptKind: \"model-learning-prospective\", readStatus, writeAttempt,\n    run: (command, args, env, options) => run(command, args, {\n      ...env,\n      CANDIDATE_PROSPECTIVE_REGISTRY_FILE: modelLearningProspectiveRegistryFile,\n      CANDIDATE_PROSPECTIVE_CAPTURE_STATUS_FILE: modelLearningProspectiveCaptureStatusFile,\n      CANDIDATE_PROSPECTIVE_MODEL_EVALUATION_FILE: path.join(storeDir, \"model-artifacts\", \"evaluation.json\"),\n    }, options),\n  });\n  return result.skipped === true ? { ...result, ok: false, waiting: true } : result;\n};\n\n// The publication coordinator still owns its two established lanes. This\n// composite makes its candidate pause/drain cover both actual children while\n// formal startup/admission continues to consult the original heartbeat only.\nconst composeCandidateCaptureLanes = (primary, secondaryFor) => {\n  const ownedPause = new Map();\n  const handles = () => [...new Set([primary, secondaryFor?.()].filter(Boolean))];\n  return {\n    get paused() { return handles().every(handle => handle.paused === true); },\n    get inFlight() { return handles().some(handle => handle.inFlight === true); },\n    pause() {\n      for (const handle of handles()) {\n        if (!ownedPause.has(handle) || handle.paused !== true) ownedPause.set(handle, handle.paused === true);\n        handle.pause();\n      }\n    },\n    resume(options) {\n      for (const handle of handles()) if (ownedPause.get(handle) !== true) handle.resume(options);\n      ownedPause.clear();\n    },\n    stop() { for (const handle of handles()) handle.stop?.(); },\n    async waitForIdle() {\n      const drained = new Set();\n      for (let pass = 0; pass < 2; pass += 1) {\n        const pending = handles().filter(handle => !drained.has(handle));\n        await Promise.all(pending.map(handle => handle.waitForIdle()));\n        pending.forEach(handle => drained.add(handle));\n      }\n      if (handles().some(handle => !drained.has(handle) || handle.inFlight === true)) {\n        throw new Error(\"model-learning-capture-child-not-idle\");\n      }\n    },\n  };\n};\n"
    },
    {
      "id": "backtest-execution-id-input",
      "sectionStart": "const maybeRunModelBacktest = async ({",
      "sectionEnd": "const describeCycleStages = () => ([",
      "before": "  // Keep the prospective deadline heartbeat alive during the potentially\n  // long-running backtest. Candidate registry mutations already use the\n  // ledger lock, so pausing the heartbeat here only creates a stale window.\n  const result = await runCommand(npmCommand, [\"run\", \"model:backtest\"], {\n    SERVER_STORE_DIR: process.env.SERVER_STORE_DIR || storeDir,\n    DATASTORE_SQLITE_PATH: process.env.DATASTORE_SQLITE_PATH || path.join(storeDir, \"football.db\"),\n    MODEL_BACKTEST_SQLITE_ODDS_LIMIT: process.env.MODEL_BACKTEST_SQLITE_ODDS_LIMIT || \"120000\",\n",
      "after": "  // Keep the prospective deadline heartbeat alive during the potentially\n  // long-running backtest. Candidate registry mutations already use the\n  // ledger lock, so pausing the heartbeat here only creates a stale window.\n  const backtestExecutionId = crypto.randomUUID();\n  const result = await runCommand(npmCommand, [\"run\", \"model:backtest\"], {\n    MODEL_BACKTEST_EXECUTION_ID: backtestExecutionId,\n    SERVER_STORE_DIR: process.env.SERVER_STORE_DIR || storeDir,\n    DATASTORE_SQLITE_PATH: process.env.DATASTORE_SQLITE_PATH || path.join(storeDir, \"football.db\"),\n    MODEL_BACKTEST_SQLITE_ODDS_LIMIT: process.env.MODEL_BACKTEST_SQLITE_ODDS_LIMIT || \"120000\",\n"
    },
    {
      "id": "backtest-execution-id-output",
      "sectionStart": "const maybeRunModelBacktest = async ({",
      "sectionEnd": "const describeCycleStages = () => ([",
      "before": "    result\n  };\n  writeJsonAtomic(modelBacktestStatusFile, status);\n  return { ...result, script: \"model:backtest\", decision };\n};\n\nconst assertCandidateImplementationRefreezeBacktest = (step) => {\n",
      "after": "    result\n  };\n  writeJsonAtomic(modelBacktestStatusFile, status);\n  return { ...result, script: \"model:backtest\", decision, backtestExecutionId };\n};\n\nconst assertCandidateImplementationRefreezeBacktest = (step) => {\n"
    },
    {
      "id": "learner-execution-id-input",
      "sectionStart": "const runCycle = async (cadence = describeSyncCadence(), hooks = {}) => {",
      "sectionEnd": "const main = async () => {",
      "before": "      {\n        SERVER_STORE_DIR: process.env.SERVER_STORE_DIR || storeDir,\n        MODEL_LEARNING_ACTOR_ID: process.env.MODEL_LEARNING_ACTOR_ID || \"football-sync-worker\",\n        MODEL_LEARNING_PRODUCTION_INFERENCE_HASH: process.env.MODEL_LEARNING_PRODUCTION_INFERENCE_HASH || \"\",\n        MODEL_LEARNING_PRODUCTION_FEATURE_SCHEMA_VERSION: process.env.MODEL_LEARNING_PRODUCTION_FEATURE_SCHEMA_VERSION || \"\",\n        MODEL_LEARNING_PRODUCTION_POLICY_VERSION: process.env.MODEL_LEARNING_PRODUCTION_POLICY_VERSION || \"\"\n",
      "after": "      {\n        SERVER_STORE_DIR: process.env.SERVER_STORE_DIR || storeDir,\n        MODEL_LEARNING_ACTOR_ID: process.env.MODEL_LEARNING_ACTOR_ID || \"football-sync-worker\",\n        MODEL_LEARNING_BACKTEST_EXECUTION_ID: modelBacktestStep?.backtestExecutionId || \"\",\n        MODEL_LEARNING_PRODUCTION_INFERENCE_HASH: process.env.MODEL_LEARNING_PRODUCTION_INFERENCE_HASH || \"\",\n        MODEL_LEARNING_PRODUCTION_FEATURE_SCHEMA_VERSION: process.env.MODEL_LEARNING_PRODUCTION_FEATURE_SCHEMA_VERSION || \"\",\n        MODEL_LEARNING_PRODUCTION_POLICY_VERSION: process.env.MODEL_LEARNING_PRODUCTION_POLICY_VERSION || \"\"\n"
    },
    {
      "id": "residual-heartbeat-state",
      "sectionStart": "const main = async () => {",
      "sectionEnd": "module.exports = {",
      "before": "  }\n\n  let candidateDeadlineHeartbeat = null;\n  let benchmarkDeadlineHeartbeat = null;\n  let backgroundSlowPhasePromise = null;\n  let releaseDrainBlocker = null;\n",
      "after": "  }\n\n  let candidateDeadlineHeartbeat = null;\n  let modelLearningDeadlineHeartbeat = null;\n  let benchmarkDeadlineHeartbeat = null;\n  let backgroundSlowPhasePromise = null;\n  let releaseDrainBlocker = null;\n"
    },
    {
      "id": "residual-shutdown-signal-pause",
      "sectionStart": "const main = async () => {",
      "sectionEnd": "module.exports = {",
      "before": "  const handleShutdownSignal = (signal) => {\n    runtimeShutdownController.requestShutdown(signal);\n    candidateDeadlineHeartbeat?.pause();\n    benchmarkDeadlineHeartbeat?.pause();\n    markShutdownInterrupted(\"requested\");\n  };\n",
      "after": "  const handleShutdownSignal = (signal) => {\n    runtimeShutdownController.requestShutdown(signal);\n    candidateDeadlineHeartbeat?.pause();\n    modelLearningDeadlineHeartbeat?.pause();\n    benchmarkDeadlineHeartbeat?.pause();\n    markShutdownInterrupted(\"requested\");\n  };\n"
    },
    {
      "id": "residual-startup-and-publication-lane",
      "sectionStart": "const main = async () => {",
      "sectionEnd": "module.exports = {",
      "before": "  candidateDeadlineHeartbeat = loop\n    ? startCandidateProspectiveDeadlineHeartbeat()\n    : null;\n  captureInputPublicationCoordinator.attach(candidateDeadlineHeartbeat, 'candidate');\n  if (loop && candidateDeadlineHeartbeat && benchmarkDeadlineCaptureEnabled) {\n    // Formal cutoff publication owns startup priority. Arm the independent\n    // benchmark lane only after the first exact heartbeat, and schedule its\n",
      "after": "  candidateDeadlineHeartbeat = loop\n    ? startCandidateProspectiveDeadlineHeartbeat()\n    : null;\n  const combinedCandidateCaptureLane = candidateDeadlineHeartbeat\n    ? composeCandidateCaptureLanes(candidateDeadlineHeartbeat, () => modelLearningDeadlineHeartbeat) : null;\n  captureInputPublicationCoordinator.attach(combinedCandidateCaptureLane, 'candidate');\n  if (loop && candidateDeadlineHeartbeat && process.env.ENABLE_MODEL_LEARNING_PROSPECTIVE_CAPTURE !== \"0\") {\n    void candidateDeadlineHeartbeat.waitForPublished().then(() => {\n      if (runtimeShutdownController.requested || modelLearningDeadlineHeartbeat) return;\n      modelLearningDeadlineHeartbeat = startCandidateProspectiveDeadlineHeartbeat({\n        run: runModelLearningProspectiveDeadlineCapture,\n        readStatus: () => readJson(modelLearningProspectiveCaptureStatusFile, null),\n        retryMs: 60_000, immediate: false,\n        scheduleFor: (evaluatedAt, nowMs) => fs.existsSync(modelLearningProspectiveRegistryFile)\n          ? candidateDeadlinePreemptiveSchedule(evaluatedAt, nowMs)\n          : { dueAt: new Date(nowMs + 60_000).toISOString(), delayMs: 60_000,\n              reason: \"waiting-for-residual-prospective-nomination\" },\n      });\n      if (candidateDeadlineHeartbeat.paused) combinedCandidateCaptureLane?.pause();\n    });\n  }\n  if (loop && candidateDeadlineHeartbeat && benchmarkDeadlineCaptureEnabled) {\n    // Formal cutoff publication owns startup priority. Arm the independent\n    // benchmark lane only after the first exact heartbeat, and schedule its\n"
    },
    {
      "id": "residual-cycle-resume",
      "sectionStart": "const main = async () => {",
      "sectionEnd": "module.exports = {",
      "before": "  do {\n    if (runtimeShutdownController.requested) break;\n    candidateDeadlineHeartbeat?.resume();\n    benchmarkDeadlineHeartbeat?.resume();\n    const preCycleReleaseRequest = inspectReleaseWorkerPriorityRequest({\n      rootDir,\n",
      "after": "  do {\n    if (runtimeShutdownController.requested) break;\n    candidateDeadlineHeartbeat?.resume();\n    modelLearningDeadlineHeartbeat?.resume();\n    benchmarkDeadlineHeartbeat?.resume();\n    const preCycleReleaseRequest = inspectReleaseWorkerPriorityRequest({\n      rootDir,\n"
    },
    {
      "id": "residual-release-pause-and-drain",
      "sectionStart": "const main = async () => {",
      "sectionEnd": "module.exports = {",
      "before": "        // writers can contend on the prospective registry lock and force a\n        // healthy signed release to roll back.\n        candidateDeadlineHeartbeat?.pause();\n        benchmarkDeadlineHeartbeat?.pause();\n        await candidateDeadlineHeartbeat?.waitForIdle();\n        await benchmarkDeadlineHeartbeat?.waitForIdle();\n      }\n      if (activeEventCycle && completedCycle.degraded === true) {\n",
      "after": "        // writers can contend on the prospective registry lock and force a\n        // healthy signed release to roll back.\n        candidateDeadlineHeartbeat?.pause();\n        modelLearningDeadlineHeartbeat?.pause();\n        benchmarkDeadlineHeartbeat?.pause();\n        await candidateDeadlineHeartbeat?.waitForIdle();\n        await modelLearningDeadlineHeartbeat?.waitForIdle();\n        await benchmarkDeadlineHeartbeat?.waitForIdle();\n      }\n      if (activeEventCycle && completedCycle.degraded === true) {\n"
    },
    {
      "id": "residual-shutdown-stop-and-drain",
      "sectionStart": "const main = async () => {",
      "sectionEnd": "module.exports = {",
      "before": "  } while (loop && !runtimeShutdownController.requested);\n  candidateDeadlineHeartbeat?.pause();\n  candidateDeadlineHeartbeat?.stop?.();\n  benchmarkDeadlineHeartbeat?.pause();\n  benchmarkDeadlineHeartbeat?.stop?.();\n  await benchmarkDeadlineHeartbeat?.waitForIdle();\n",
      "after": "  } while (loop && !runtimeShutdownController.requested);\n  candidateDeadlineHeartbeat?.pause();\n  candidateDeadlineHeartbeat?.stop?.();\n  modelLearningDeadlineHeartbeat?.pause();\n  modelLearningDeadlineHeartbeat?.stop?.();\n  await modelLearningDeadlineHeartbeat?.waitForIdle();\n  benchmarkDeadlineHeartbeat?.pause();\n  benchmarkDeadlineHeartbeat?.stop?.();\n  await benchmarkDeadlineHeartbeat?.waitForIdle();\n"
    },
    {
      "id": "residual-worker-exports",
      "sectionStart": "module.exports = {",
      "sectionEnd": null,
      "before": "  readRuntimeSourceCycleObservation,\n  runCommand,\n  runCandidateProspectiveDeadlineCapture,\n  runBenchmarkProspectiveDeadlineCapture,\n  runWithSharedSlowArtifactLock,\n  runOfficialArtifactGeneration,\n",
      "after": "  readRuntimeSourceCycleObservation,\n  runCommand,\n  runCandidateProspectiveDeadlineCapture,\n  runModelLearningProspectiveDeadlineCapture,\n  composeCandidateCaptureLanes,\n  runBenchmarkProspectiveDeadlineCapture,\n  runWithSharedSlowArtifactLock,\n  runOfficialArtifactGeneration,\n"
    }
  ]
};

// These static records contain the reviewed PR246 -> PR247 additions, including
// unchanged context. It is never generated from the installed worker at test
// time. Every hunk must occur once, in its original section and order, before
// any replacement; a missing or partially reverted integration fails closed.
function restoreReviewedModelLearningIntegration(input) {
  assert.equal(reviewedModelLearningWorkerChanges.version, 'reviewed-model-learning-worker-changes-v1');
  assert.equal(reviewedModelLearningWorkerChanges.changes.length, 11);
  let previousEnd = -1;
  const locations = reviewedModelLearningWorkerChanges.changes.map(change => {
    assert(change.after && change.before && change.after !== change.before, 'invalid reviewed learning hunk');
    assert.equal(input.split(change.after).length, 2, 'missing or duplicate learning hunk: ' + change.id);
    assert.equal(input.split(change.sectionStart).length, 2, 'missing or duplicate learning section: ' + change.id);
    const begin = input.indexOf(change.after), end = begin + change.after.length;
    const sectionBegin = input.indexOf(change.sectionStart);
    let sectionEnd = input.length;
    if (change.sectionEnd !== null) {
      assert.equal(input.split(change.sectionEnd).length, 2, 'missing or duplicate learning section end: ' + change.id);
      sectionEnd = input.indexOf(change.sectionEnd);
    }
    assert(begin >= sectionBegin && end <= sectionEnd, 'misplaced learning hunk: ' + change.id);
    assert(begin >= previousEnd, 'reordered or overlapping learning hunk: ' + change.id);
    previousEnd = end;
    return { begin, end, previous: change.before };
  });
  let source = input;
  for (const { begin, end, previous } of locations.reverse()) {
    source = source.slice(0, begin) + previous + source.slice(end);
  }
  return source;
}

function assertPublisherBoundary(input) {
  const source = restorePreviousGenerationOrder(restoreProjectionWrapper(restoreContentionPolicy(restoreReviewedModelLearningIntegration(input))));
  const begin = source.indexOf('        const result = await require("./workerFastResultPublisher.cjs")'), end = source.indexOf('\n      }\n    );', begin);
  assert(begin > 0 && end > begin);
  // Keep the original cca7e238 digest and its single publisher-body exclusion.
  const actual = crypto.createHash('sha256').update(source.slice(0, begin) + '<fixed-fast-publisher-body>' + source.slice(end)).digest('hex');
  assert.equal(actual, '28f5e75f5891d2ca0f888c1916710bd408a6f5227ab7aa3d4eb8fde114de8a15');
  assert.match(source.slice(begin, end), /timeoutMs: commandTimeoutMs, terminateGraceMs: commandTerminateGraceMs/);
}

test('the installed worker preserves the original inline publisher boundary', () => {
  assertPublisherBoundary(workerSource);
  const restored = restoreReviewedModelLearningIntegration(workerSource);
  assert.notEqual(restored, workerSource);
  assert.equal(reviewedModelLearningWorkerChanges.baselineCommit, 'db971a5b68db0533df61aae219b2a9ab7f0f9598');
  assert.equal(reviewedModelLearningWorkerChanges.baselineWorkerBlob, '93c41fd606954804c69329c220adfa4575d58e9b');
  assert.equal(crypto.createHash('sha256').update(restored).digest('hex'),
    reviewedModelLearningWorkerChanges.baselineSourceSha256);
  for (const change of reviewedModelLearningWorkerChanges.changes) {
    let difference = 0;
    while (change.after[difference] === change.before[difference]) difference++;
    const partial = change.after.slice(0, difference) + '#'
      + change.after.slice(difference + 1);
    for (const [kind, changed] of [
      ['partial mutation', workerSource.replace(change.after, () => partial)],
      ['missing reviewed hunk', workerSource.replace(change.after, () => change.before)],
      ['duplicate hunk', workerSource + '\n' + change.after],
      ['hunk relocated with its original context', workerSource.replace(change.after, '') + '\n' + change.after],
    ]) {
      assert.notEqual(changed, workerSource, change.id + ': ' + kind);
      assert.throws(() => assertPublisherBoundary(changed), assert.AssertionError, change.id + ': ' + kind);
    }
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
  const connectivityMutations = [
    ['missing execution identity creation', 'backtest-execution-id-input',
      '  const backtestExecutionId = crypto.randomUUID();\n', ''],
    ['wrong execution identity sent to backtest', 'backtest-execution-id-input',
      '    MODEL_BACKTEST_EXECUTION_ID: backtestExecutionId,', '    MODEL_BACKTEST_EXECUTION_ID: "unrelated-execution",'],
    ['missing execution identity sent to backtest', 'backtest-execution-id-input',
      '    MODEL_BACKTEST_EXECUTION_ID: backtestExecutionId,\n', ''],
    ['execution identity omitted from the completed step', 'backtest-execution-id-output',
      'decision, backtestExecutionId };', 'decision };'],
    ['wrong execution identity sent to learner', 'learner-execution-id-input',
      'MODEL_LEARNING_BACKTEST_EXECUTION_ID: modelBacktestStep?.backtestExecutionId || "",',
      'MODEL_LEARNING_BACKTEST_EXECUTION_ID: "unrelated-execution",'],
    ['missing execution identity sent to learner', 'learner-execution-id-input',
      '        MODEL_LEARNING_BACKTEST_EXECUTION_ID: modelBacktestStep?.backtestExecutionId || "",\n', ''],
    ['composite waits only for the primary child', 'private-capture-and-composite-lane-helpers',
      'await Promise.all(pending.map(handle => handle.waitForIdle()));', 'await primary.waitForIdle();'],
    ['release handoff omits residual drain', 'residual-release-pause-and-drain',
      '        await modelLearningDeadlineHeartbeat?.waitForIdle();\n', ''],
    ['shutdown omits residual drain', 'residual-shutdown-stop-and-drain',
      '  await modelLearningDeadlineHeartbeat?.waitForIdle();\n', ''],
    ['shutdown signal omits residual pause', 'residual-shutdown-signal-pause',
      '    modelLearningDeadlineHeartbeat?.pause();\n', ''],
    ['residual capture starts without the first publication', 'residual-startup-and-publication-lane',
      'candidateDeadlineHeartbeat.waitForPublished()', 'candidateDeadlineHeartbeat.waitForIdle()'],
    ['residual capture timeout is widened', 'private-capture-and-composite-lane-helpers',
      'timeoutMs = 20_000, run = runCommand,', 'timeoutMs = 200_000, run = runCommand,'],
  ];
  for (const [name, id, from, to] of connectivityMutations) {
    const change = reviewedModelLearningWorkerChanges.changes.find(item => item.id === id);
    assert(change, name);
    assert.equal(change.after.split(from).length, 2, name);
    const changed = reviewedWorker.replace(change.after, () => change.after.replace(from, () => to));
    assert.notEqual(changed, reviewedWorker, name);
    assert.throws(() => assertPublisherBoundary(changed), assert.AssertionError, name);
  }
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
