'use strict';
// Offline / read-only builder for worker-code-repair-v15 on installed r946.
// Never connects over SSH, modifies worker state, or relaxes release gates.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const repair = require('./releaseWorkerCodeRepair.cjs');
const dataPlanePolicy = require('./releaseDataPlanePolicy.cjs');
const { collectWorkerPreflight, evaluateWorkerPreflight } = require('./releaseWorkerPreflight.cjs');

const R946_BASE_RUNTIME_SHA256 = repair.R946_BASE_RUNTIME_SHA256;
// SHA-256 of installed R946 bytes, without Git line-ending normalization.
const R946_BASELINE_TARGET_HASHES = Object.freeze({
  'scripts/postgresProjectionSync.cjs': '16999057eea6d5ba989f05ea32f9b7dbd43e681fa716428cfe79aa1e3e7644e5',
  'scripts/releaseWorkerCodeRepair.cjs': 'a021754d4b774e1b256d97f2999fe643971408a44c2430c9450efa17a25cb287',
  'scripts/nativeCodeReleaseDataPlane.cjs': 'e14b8fa8404d495f9aa3c4ad459cb4aedee7fe8e2e17ba5ca56d6bbdbe5c074d',
  'scripts/runReleaseWorkerPreflight.cjs': 'f509ef6a41aa781ca894bab8cbc700e728caae9601b3b3246b6c522f50081137',
  'scripts/deployReleaseBundle.cjs': '2e3b777801f32e1abe2b78357994a4f882c37a7776b4555d42852691bf9813de',
  'scripts/createReleaseBundle.cjs': '1ae8b403ecbeaa4a271f5a0836f9516db71b8c023518204ff5927e66a06d6731',
  'scripts/verifyReleaseBundleSafety.cjs': '57ad1f18b2c09dce440b13be478c84648ccd4ad982a8124fd1ef963fdc2aec27',
  'scripts/verifyReleaseVerifierContracts.cjs': 'a6b11df74757adeb04c97ecb72f87eb443bb93bfe141030278cf53e5c67b51e6',
});
const R946_UNCHANGED_HASHES = Object.freeze({
  'scripts/postgresGenerationSource.cjs': '42ebe1d9531dd3a437ca41197e6a1fe0b573123b50b9d91f11919fa0b9b62d86',
  'deploy/light-server/football-release': '964cc477b2bbed14a83985c3c4888cfd22ebbee7801f989ccb863c6498ba1482',
  'deploy/light-server/release-native.sh': 'c1c7da7072be49be9c2e1f14a67bb474e195ec66a976f3416609fb3991a18b41',
  'scripts/releaseWorkerPreflight.cjs': 'c474d587d480bee3efb2c3d7f7a512b34eb9ddc66b8255fb8e4d89eb5354531d',
  'scripts/verifyNativeCodeServing.cjs': '28c4216601818a8af12f922747924b5d1b2d534985957ef04a20e07a05940a6f',
  'scripts/releaseDataPlanePolicy.cjs': '7a6b7d454b7ed02c1b987cefc37e5ad56691135ac56a8eadf192f0d7b409faf9',
  'scripts/committedGenerationRecoveryServingCore.cjs': '71b1d44ec3b2f1e4cce2e902ef344ca04078c8de1daf1910f8f69c154200c019',
});
const REVIEWED_SYNC_SHA256 = '6b55675a779bd9c35c007eceb8896fe11dfad176df3a4f5d6423160556751b11';

const sha256File = (filePath) => crypto
  .createHash('sha256')
  .update(fs.readFileSync(filePath))
  .digest('hex');

function collectLiveR946IncidentObservation() {
  const fs = require('node:fs');
  const assert = require('node:assert/strict');
  const cp = require('node:child_process');
  const crypto = require('node:crypto');
  const root = '/opt/football-predict';
  assert.equal(fs.realpathSync(root), root);
  const bundleMarker = fs.readFileSync(root + '/.release-bundle-sha256', 'utf8').trim();
  const liveMarker = fs.readFileSync(root + '/.release-live-complete', 'utf8').trim();
  assert.equal(bundleMarker, R946_BASE_RUNTIME_SHA256);
  assert.equal(liveMarker, R946_BASE_RUNTIME_SHA256);

  const worker = collectWorkerPreflight();
  const preflight = evaluateWorkerPreflight(worker);
  if (preflight.ok) {
    return {
      version: 'r946-alias-incident-observation-v1',
      workerHealthy: true,
      preflight,
      publication: null,
      incident: null,
      productionWrites: 0,
    };
  }
  assert(preflight.blockers.length === 1 || preflight.blockers.length === 2);
  assert(preflight.blockers.every((x) => ['worker-latest-official-cycle-failed', 'worker-official-recovery-unproven'].includes(x)));
  assert(preflight.statusAgeSeconds !== null && preflight.statusAgeSeconds <= 600);
  const keys = ['data_publication_mode', 'data_generation_id', 'manifest_hash', 'data_generation_source_cycle_id', 'committed_at'];
  const sql = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL statement_timeout='8s'; SET LOCAL lock_timeout='2s'; SELECT json_build_object('databaseOid',(SELECT oid::text FROM pg_database WHERE datname=current_database()),'readOnly',current_setting('transaction_read_only'),'meta',(SELECT json_object_agg(key,value) FROM football.projection_meta WHERE key IN ('data_publication_mode','data_generation_id','manifest_hash','data_generation_source_cycle_id','committed_at'))); ROLLBACK;";
  const pgOut = cp.execFileSync('/usr/sbin/runuser', ['-u', 'postgres', '--', '/usr/bin/psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1', '-d', 'football', '-c', sql], {
    encoding: 'utf8',
    timeout: 10000,
    maxBuffer: 16384,
    env: { PATH: '/usr/bin:/bin', PGHOST: '/var/run/postgresql', PGUSER: 'postgres', PGCONNECT_TIMEOUT: '5' },
  });
  const pg = JSON.parse(pgOut.trim());
  assert.equal(pg.readOnly, 'on');
  const committed = Object.fromEntries(['mode', 'generationId', 'manifestHash', 'sourceCycleId', 'committedAt'].map((k, i) => [k, pg.meta[keys[i]]]));
  const readPointer = (name) => {
    const file = '/var/lib/football-predict/data-generations/' + name + '.json';
    const row = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(row.schemaVersion, 1);
    return {
      mode: 'active-generation',
      generationId: row.generationId,
      manifestHash: row.manifestHash,
      sourceCycleId: row.sourceCycleId,
      committedAt: row.committedAt,
    };
  };
  const publication = repair.validateRepairPublication({
    databaseOid: pg.databaseOid,
    committed,
    rawCurrent: readPointer('current'),
    rawPrevious: readPointer('previous'),
  }, true);

  const cycle = worker.status.lastCycle;
  assert.equal(cycle?.ok, false);
  assert.equal(cycle?.phase, 'official-result-failed');
  assert.equal(cycle?.errorCode, 'SYNC_WORKER_COMMAND_FAILED');
  assert.equal(cycle?.error, 'npm run postgres:sync exited with 1');

  const codeLine = '  "code": "POSTGRES_RESULT_ONLY_REVIEW_CONFLICT_UNSAFE",';
  const located = cp.execFileSync('/usr/bin/journalctl', [
    '--unit=football-sync-worker.service',
    '--since=' + cycle.startedAt,
    '--until=' + cycle.finishedAt,
    '--grep=^' + codeLine + '$',
    '--lines=64',
    '--output=json',
    '--no-pager',
  ], { encoding: 'utf8', timeout: 8000, maxBuffer: 128 * 1024 });
  const locRows = located.trim() ? located.trim().split('\n').map((l) => JSON.parse(l)) : [];
  assert.equal(locRows.length, 1, 'expected one POSTGRES_RESULT_ONLY_REVIEW_CONFLICT_UNSAFE journal locator');
  const tsUs = locRows[0].__REALTIME_TIMESTAMP;
  assert.match(tsUs, /^[1-9][0-9]{15}$/);
  assert.equal(locRows[0]._SYSTEMD_UNIT, 'football-sync-worker.service');
  assert.equal(locRows[0].MESSAGE, codeLine);
  const epoch = (us) => '@' + (us / 1000000n).toString() + '.' + (us % 1000000n).toString().padStart(6, '0');
  const frameOut = cp.execFileSync('/usr/bin/journalctl', [
    '--unit=football-sync-worker.service',
    '--since=' + epoch(BigInt(tsUs)),
    '--until=' + epoch(BigInt(tsUs) + 1n),
    '--lines=64',
    '--output=json',
    '--no-pager',
  ], { encoding: 'utf8', timeout: 8000, maxBuffer: 128 * 1024 });
  const journal = frameOut.trim().split('\n').map((line) => {
    const r = JSON.parse(line);
    return {
      unit: r._SYSTEMD_UNIT,
      pid: r._PID,
      message: r.MESSAGE,
      timestampUs: r.__REALTIME_TIMESTAMP,
      timestampMs: Number(r.__REALTIME_TIMESTAMP) / 1000,
    };
  }).filter((r) => r.timestampUs === tsUs);
  assert.equal(journal.length, 24, 'expected 24-line result alias failure frame');
  assert.equal(journal[2].pid, locRows[0]._PID);
  assert.equal(journal[2].message, codeLine);
  const rawMessage = journal.map((r) => r.message).join('\n');
  const failure = JSON.parse(rawMessage);
  const incident = repair.validateR946AliasIncident({
    workerMainPid: String(worker.serviceAfter.MainPID),
    workerStartedAt: new Date(worker.serviceAfter.ExecMainStartTimestamp).toISOString(),
    cycleStartedAt: cycle.startedAt,
    cycleFinishedAt: cycle.finishedAt,
    journalPid: journal[0].pid,
    journalTimestampUs: tsUs,
    journalMessageSha256: crypto.createHash('sha256').update(rawMessage).digest('hex'),
    failure,
  });
  repair.assertR946AliasJournal(incident, journal);
  return {
    version: 'r946-alias-incident-observation-v1',
    observedAt: worker.checkedAt,
    workerHealthy: false,
    preflight,
    publication,
    incident,
    productionWrites: 0,
  };
}

function buildR946ObservationProbe() {
  return "'use strict';\n"
    + 'const R946_BASE_RUNTIME_SHA256=' + JSON.stringify(repair.R946_BASE_RUNTIME_SHA256) + ';\n'
    + 'const repair={validateRepairPublication:' + repair.validateRepairPublication.toString()
    + ',validateR946AliasIncident:' + repair.validateR946AliasIncident.toString()
    + ',assertR946AliasJournal:' + repair.assertR946AliasJournal.toString() + '};\n'
    + [
      collectWorkerPreflight,
      evaluateWorkerPreflight,
      collectLiveR946IncidentObservation,
    ].map((fn) => fn.toString()).join('\n')
    + '\nconsole.log(JSON.stringify(collectLiveR946IncidentObservation()));\n';
}

function mintR946WorkerCodeRepairAuthorization({
  candidateRoot,
  observation,
  baselineHashes = R946_BASELINE_TARGET_HASHES,
  createdAt = new Date().toISOString(),
  ttlSeconds = 5400,
} = {}) {
  assert(candidateRoot && fs.statSync(candidateRoot).isDirectory(), 'candidateRoot directory required');
  assert(observation?.version === 'r946-alias-incident-observation-v1', 'valid r946 observation required');
  assert.equal(observation.workerHealthy, false, 'worker is already healthy; use ordinary release without repair authorization');
  assert(Number.isSafeInteger(ttlSeconds) && ttlSeconds >= 60 && ttlSeconds <= 7200, 'ttlSeconds must be within 60..7200');
  assert.equal(observation.productionWrites, 0);
  assert.equal(observation.preflight?.ok, false);
  assert.equal(observation.preflight?.productionWrites, 0);
  assert.equal(observation.preflight?.checkedAt, observation.observedAt);
  assert.equal(String(observation.preflight.mainPid), observation.incident?.workerMainPid);
  assert(Array.isArray(observation.preflight.blockers) && observation.preflight.blockers.length > 0
    && observation.preflight.blockers.length <= 2 && observation.preflight.blockers.every((b) =>
      ['worker-latest-official-cycle-failed', 'worker-official-recovery-unproven'].includes(b)));
  assert(Number.isFinite(observation.preflight.statusAgeSeconds) && observation.preflight.statusAgeSeconds >= 0
    && observation.preflight.statusAgeSeconds <= 600);
  const createdMs = Date.parse(createdAt);
  assert(Number.isFinite(createdMs), 'invalid createdAt');
  const observedMs = Date.parse(observation.observedAt);
  assert(observedMs >= Date.parse(observation.incident.cycleFinishedAt)
    && createdMs - observedMs >= -5000 && createdMs - observedMs <= 600000, 'fresh R946 observation required');
  assert.deepEqual(baselineHashes, R946_BASELINE_TARGET_HASHES);
  assert.deepEqual(repair.R946_REPAIR_TARGETS, Object.keys(R946_BASELINE_TARGET_HASHES));
  assert.deepEqual([...repair.R946_REPAIR_UNCHANGED].sort(), Object.keys(R946_UNCHANGED_HASHES).sort());
  const expiresAt = new Date(createdMs + ttlSeconds * 1000).toISOString();

  const files = repair.R946_REPAIR_TARGETS.map((relPath) => {
    const beforeSha256 = baselineHashes[relPath];
    assert.match(beforeSha256 || '', /^[a-f0-9]{64}$/, `missing r946 baseline sha256 for ${relPath}`);
    const afterSha256 = sha256File(path.join(candidateRoot, relPath));
    if (relPath === 'scripts/postgresProjectionSync.cjs') assert.equal(afterSha256, REVIEWED_SYNC_SHA256);
    assert.notEqual(beforeSha256, afterSha256, `candidate target unchanged from r946 baseline: ${relPath}`);
    return { path: relPath, beforeSha256, afterSha256 };
  });
  const addedSources = repair.R946_REPAIR_ADDED.map((relPath) => ({
    path: relPath,
    sha256: sha256File(path.join(candidateRoot, relPath)),
  }));
  const unchangedSources = repair.R946_REPAIR_UNCHANGED.map((relPath) => ({
    path: relPath,
    sha256: sha256File(path.join(candidateRoot, relPath)),
  }));
  for (const row of unchangedSources) assert.equal(row.sha256, R946_UNCHANGED_HASHES[row.path], row.path);
  const contract = dataPlanePolicy.capture(candidateRoot);
  const auth = {
    version: 'worker-code-repair-v15',
    reason: 'official-result-forward-alias-refresh',
    bindingPolicy: repair.R946_BINDING_POLICY,
    createdAt: new Date(createdMs).toISOString(),
    expiresAt,
    baseRuntimeSha256: repair.R946_BASE_RUNTIME_SHA256,
    files,
    addedSources,
    unchangedSources,
    dataContract: contract.entries,
    publication: observation.publication,
    incident: observation.incident,
  };
  assert(Buffer.byteLength(JSON.stringify(auth, null, 2)) <= 16384, 'repair authorization exceeds 16 KiB');
  repair.validateWorkerCodeRepairAuthorization(auth, createdMs);
  repair.candidateAuthorization(candidateRoot, auth);
  return auth;
}

module.exports = {
  R946_BASELINE_TARGET_HASHES,
  collectLiveR946IncidentObservation,
  buildR946ObservationProbe,
  mintR946WorkerCodeRepairAuthorization,
};
