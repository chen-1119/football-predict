'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const repair = require('../scripts/releaseWorkerCodeRepair.cjs');
const builder = require('../scripts/buildR945WorkerCodeRepairAuthorization.cjs');

const ROOT = path.resolve(__dirname, '..');

function makeClockDriftFailure(overrides = {}) {
  return {
    ok: false,
    code: 'POSTGRES_RESULT_ONLY_REVIEW_CONFLICT_UNSAFE',
    error: 'Existing stable review id is not a safe result-only canonical rebase',
    reviewId: 'review:89108c55d3fd4436163fe9a57fc73c3dbff90364c17f36152ca4743832f11ee1',
    existingMatchId: 'sporttery_2043022',
    incomingMatchId: 'sporttery_2043022',
    existingObservationId: 'result:c9c814672237a0901ff58d85c0308c2a54ed24ae985b94c85a977cb106a051e0',
    incomingObservationId: 'result:c9c814672237a0901ff58d85c0308c2a54ed24ae985b94c85a977cb106a051e0',
    existingIdentity: {
      sourceMatchId: '2043022',
      eventVersion: '2026-11-26T20:00:00.000Z',
      resultIdentity: '1:1|sporttery:official-api',
      observedAt: '2026-11-27T01:17:06.655Z',
      settledAt: '2026-11-26T21:55:29.651Z',
    },
    incomingIdentity: {
      sourceMatchId: '2043022',
      eventVersion: '2026-11-26T20:00:00.000Z',
      resultIdentity: '1:1|sporttery:official-api',
      observedAt: '2026-11-26T21:55:29.651Z',
      settledAt: '2026-11-26T21:55:29.651Z',
    },
    ...overrides,
  };
}

function makeIncident({
  workerMainPid = '2199515',
  workerStartedAt = '2026-12-01T09:05:40.000Z',
  cycleStartedAt = '2026-12-03T09:00:00.000Z',
  cycleFinishedAt = '2026-12-03T09:08:00.000Z',
  journalPid = '3101122',
  journalTimestampUs = String(Date.parse('2026-12-03T09:07:59.000Z') * 1000),
  failure = makeClockDriftFailure(),
} = {}) {
  const raw = JSON.stringify(failure, null, 2);
  const journal = raw.split('\n').map((message) => ({
    unit: 'football-sync-worker.service',
    pid: journalPid,
    message,
    timestampUs: journalTimestampUs,
    timestampMs: Number(journalTimestampUs) / 1000,
  }));
  const incident = {
    workerMainPid,
    workerStartedAt,
    cycleStartedAt,
    cycleFinishedAt,
    journalPid,
    journalTimestampUs,
    journalMessageSha256: crypto.createHash('sha256').update(raw).digest('hex'),
    failure,
  };
  return { incident, journal };
}

function makePublication() {
  const h = (ch) => ch.repeat(64);
  return {
    databaseOid: '28598409',
    committed: {
      mode: 'active-generation',
      generationId: 'g-' + h('a'),
      manifestHash: h('a'),
      sourceCycleId: 'sporttery-full-sync:2026-12-01T09:07:27.017Z',
      committedAt: '2026-12-01T09:14:53.653Z',
    },
    rawPrevious: {
      mode: 'active-generation',
      generationId: 'g-' + h('b'),
      manifestHash: h('b'),
      sourceCycleId: 'sporttery-full-sync:2026-12-03T08:50:00.000Z',
      committedAt: '2026-12-03T08:55:00.000Z',
    },
    rawCurrent: {
      mode: 'active-generation',
      generationId: 'g-' + h('c'),
      manifestHash: h('c'),
      sourceCycleId: 'sporttery-full-sync:2026-12-03T09:00:00.000Z',
      committedAt: '2026-12-03T09:05:00.000Z',
    },
  };
}

function makeWorker({ incident, statusPhase = 'official-result', statusOk = true, checkedAt }) {
  const lastCycle = {
    ok: false,
    phase: 'official-result-failed',
    startedAt: incident.cycleStartedAt,
    finishedAt: incident.cycleFinishedAt,
    errorCode: 'SYNC_WORKER_COMMAND_FAILED',
    error: 'npm run postgres:sync exited with 1',
  };
  const service = {
    ActiveState: 'active',
    SubState: 'running',
    MainPID: incident.workerMainPid,
    ExecMainStartTimestamp: incident.workerStartedAt,
  };
  return {
    checkedAt,
    serviceBefore: service,
    serviceAfter: service,
    processMatches: true,
    status: {
      pid: Number(incident.workerMainPid),
      checkedAt,
      ok: statusOk,
      phase: statusPhase,
      eventCycle: lastCycle,
      lastCycle,
    },
  };
}

test('worker-code-repair-v14 mints, validates, enforces r945 baseline/unchanged hashes, and handles sleeping or retrying workers', () => {
  const nowMs = Date.now();
  const checkedAt = new Date(nowMs).toISOString();
  const { incident, journal } = makeIncident({
    workerStartedAt: new Date(nowMs - 7_200_000).toISOString(),
    cycleStartedAt: new Date(nowMs - 180_000).toISOString(),
    cycleFinishedAt: new Date(nowMs - 60_000).toISOString(),
    journalTimestampUs: String((nowMs - 60_500) * 1000),
  });
  const publication = makePublication();
  const observation = {
    version: 'r945-clock-drift-incident-observation-v1',
    observedAt: checkedAt,
    workerHealthy: false,
    preflight: { ok: false, blockers: ['worker-latest-official-cycle-failed'] },
    publication,
    incident,
    productionWrites: 0,
  };

  const auth = builder.mintR945WorkerCodeRepairAuthorization({
    candidateRoot: ROOT,
    observation,
    createdAt: new Date(nowMs - 5_000).toISOString(),
  });
  assert.equal(auth.version, 'worker-code-repair-v14');
  assert.equal(auth.baseRuntimeSha256, repair.R945_BASE_RUNTIME_SHA256);
  assert.ok(Buffer.byteLength(JSON.stringify(auth, null, 2)) <= 16384, 'authorization JSON must stay within 16 KiB limit');

  const migrations = auth.dataContract
    .filter((row) => row.path.startsWith('server/postgres/migrations/'))
    .map((row) => row.path.split('/').at(-1));
  const observedBase = {
    runtimeSha256: repair.R945_BASE_RUNTIME_SHA256,
    completeSha256: repair.R945_BASE_RUNTIME_SHA256,
    recoveryPending: false,
    files: auth.files.map((row) => ({ path: row.path, sha256: row.beforeSha256 })),
    dataContract: auth.dataContract,
    migrationNames: migrations,
    publication,
    journal,
    unchangedSources: auth.unchangedSources,
    addedSourcesAbsent: repair.R945_REPAIR_ADDED,
  };

  // Retrying worker (1 blocker)
  const retrying = repair.evaluateWorkerCodeRepair(auth, makeWorker({ incident, statusPhase: 'official-result', statusOk: true, checkedAt }), observedBase);
  assert.equal(retrying.ok, true);
  assert.equal(retrying.repairPreparationAllowed, true);

  // Sleeping failed worker (2 blockers)
  const sleeping = repair.evaluateWorkerCodeRepair(auth, makeWorker({ incident, statusPhase: 'failed', statusOk: false, checkedAt }), observedBase);
  assert.equal(sleeping.ok, true);
  assert.equal(sleeping.repairPreparationAllowed, true);

  // Rejects backward settledAt in incident failure
  const badSettled = makeClockDriftFailure({
    incomingIdentity: {
      sourceMatchId: '2043022',
      eventVersion: '2026-11-26T20:00:00.000Z',
      resultIdentity: '1:1|sporttery:official-api',
      observedAt: '2026-11-26T21:55:29.651Z',
      settledAt: '2026-11-26T21:50:00.000Z',
    },
  });
  assert.throws(() => repair.validateR945ClockDriftIncident(makeIncident({ failure: badSettled }).incident));

  // Rejects modified unchanged source
  const tampered = repair.evaluateWorkerCodeRepair(auth, makeWorker({ incident, checkedAt }), {
    ...observedBase,
    unchangedSources: auth.unchangedSources.map((r, i) => (i === 0 ? { ...r, sha256: '0'.repeat(64) } : r)),
  });
  assert.equal(tampered.ok, false);
  assert.equal(tampered.repairPreparationAllowed, false);

  // Probe builds cleanly
  const probe = repair.buildWorkerCodeRepairProbe(auth);
  assert(probe.includes('validateR945ClockDriftIncident'));
  assert(probe.includes(repair.R945_BASE_RUNTIME_SHA256));
});
