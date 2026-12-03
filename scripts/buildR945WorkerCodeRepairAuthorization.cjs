'use strict';
// Offline / read-only builder for worker-code-repair-v14 on installed r945.
// Never connects over SSH, modifies worker state, or relaxes release gates.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const repair = require('./releaseWorkerCodeRepair.cjs');
const dataPlanePolicy = require('./releaseDataPlanePolicy.cjs');
const { collectWorkerPreflight, evaluateWorkerPreflight } = require('./releaseWorkerPreflight.cjs');

const R945_BASELINE_TARGET_HASHES = Object.freeze({
  'scripts/postgresProjectionSync.cjs': 'bd0777112fa53f00b9be5f4f104ad06761ee7ebea6e4ec095c449b99f5380f97',
  'scripts/recommendationPlatform/reviewedAnalysis.cjs': 'e4a78cfde68b0c28dbb1deaf21bbbcd6e68b6cb14b63a7a0693a63c1bbb1436e',
  'scripts/recommendationPlatform/reviewedAnalysisRuntime.cjs': '57c8cbb7cab24aca7c8d8774267037e0bef3b4c5aa52e01987370992c51174d3',
  'scripts/recommendationPlatform/reviewedResearchCombos.cjs': '71909e07cca474baa17554392f3f75c2c26727cfeab67cc2fdec66f6ab290652',
  'scripts/verifyResearchComboRevisionPostgres.cjs': 'f57563c44ab42b62ea97c19858e5b981e487020bd0549c69df9cfc4a0ae7b820',
  'server/recommendationAuthority.cjs': '7003592dde1c901743a2cfb0770e2f9fe03bbe221ab1d69a0311eb170720db93',
  'server/researchComboRevision.cjs': 'd2b9efeb4067bb801780a4e5d73e40e93c3b01b23a424dd38012b53ae57dbe55',
  'server/researchComboSeries.cjs': 'e857ea176538b0c2096acf50ee569359078d7bb451b6dd3b9a5876dda269b490',
  'server/researchFrozenCombos.cjs': 'd3d5278a10973da9a79f24594404eb0815805fee6ac0f6a2a990087cb4ffc934',
  'scripts/releaseWorkerCodeRepair.cjs': '27c88f1962ce7c52785091c9d271d4b679740b5a0542be3e8542b6a085e9c403',
  'scripts/nativeCodeReleaseDataPlane.cjs': 'c1f1df1a056055ac6e028d8e10caaca2eb980f74cd3008e712a56933f82f22f7',
  'scripts/runReleaseWorkerPreflight.cjs': 'c2451264c26614d074192e8ead348b8a7ccf30ea2556944168e31116cf40d5fb',
  'scripts/deployReleaseBundle.cjs': 'cdf2ffb557e0c3765fd7c1cf810cab7479a175b59797e264cf80db76fa09f2ea',
  'scripts/createReleaseBundle.cjs': '8029e3ea2b181d7da8df2af47524a4dc7ceb1a1c063ed7705da3a6a371ca9a5b',
  'scripts/verifyReleaseBundleSafety.cjs': 'c7499990464c2c5079280f5532aca1a66e8bdbd133b7ba0d5cca0dca74d7b683',
  'scripts/verifyReleaseVerifierContracts.cjs': 'c1589ca9666b4183a581cc3af4b0510ac64fd29446c487cf8e40a0b11a0fcb5e',
});

const sha256File = (filePath) => crypto
  .createHash('sha256')
  .update(fs.readFileSync(filePath))
  .digest('hex');

function collectLiveR945IncidentObservation() {
  const fs = require('node:fs');
  const assert = require('node:assert/strict');
  const cp = require('node:child_process');
  const crypto = require('node:crypto');
  const root = '/opt/football-predict';
  assert.equal(fs.realpathSync(root), root);
  const bundleMarker = fs.readFileSync(root + '/.release-bundle-sha256', 'utf8').trim();
  const liveMarker = fs.readFileSync(root + '/.release-live-complete', 'utf8').trim();
  assert.equal(bundleMarker, R945_BASE_RUNTIME_SHA256);
  assert.equal(liveMarker, R945_BASE_RUNTIME_SHA256);

  const worker = collectWorkerPreflight();
  const preflight = evaluateWorkerPreflight(worker);
  if (preflight.ok) {
    return {
      version: 'r945-clock-drift-incident-observation-v1',
      workerHealthy: true,
      preflight,
      publication: null,
      incident: null,
      productionWrites: 0,
    };
  }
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
  assert.equal(journal.length, 24, 'expected 24-line result clock-drift failure frame');
  const rawMessage = journal.map((r) => r.message).join('\n');
  const failure = JSON.parse(rawMessage);
  const incident = repair.validateR945ClockDriftIncident({
    workerMainPid: String(worker.serviceAfter.MainPID),
    workerStartedAt: new Date(worker.serviceAfter.ExecMainStartTimestamp).toISOString(),
    cycleStartedAt: cycle.startedAt,
    cycleFinishedAt: cycle.finishedAt,
    journalPid: journal[0].pid,
    journalTimestampUs: tsUs,
    journalMessageSha256: crypto.createHash('sha256').update(rawMessage).digest('hex'),
    failure,
  });
  repair.assertR945ClockDriftJournal(incident, journal);
  return {
    version: 'r945-clock-drift-incident-observation-v1',
    observedAt: worker.checkedAt,
    workerHealthy: false,
    preflight,
    publication,
    incident,
    productionWrites: 0,
  };
}

function buildR945ObservationProbe() {
  return "'use strict';\n"
    + 'const R945_BASE_RUNTIME_SHA256=' + JSON.stringify(repair.R945_BASE_RUNTIME_SHA256) + ';\n'
    + 'const repair={validateRepairPublication:' + repair.validateRepairPublication.toString()
    + ',validateR945ClockDriftIncident:' + repair.validateR945ClockDriftIncident.toString()
    + ',assertR945ClockDriftJournal:' + repair.assertR945ClockDriftJournal.toString() + '};\n'
    + [
      collectWorkerPreflight,
      evaluateWorkerPreflight,
      collectLiveR945IncidentObservation,
    ].map((fn) => fn.toString()).join('\n')
    + '\nconsole.log(JSON.stringify(collectLiveR945IncidentObservation()));\n';
}

function mintR945WorkerCodeRepairAuthorization({
  candidateRoot,
  observation,
  baselineHashes = R945_BASELINE_TARGET_HASHES,
  createdAt = new Date().toISOString(),
  ttlSeconds = 5400,
} = {}) {
  assert(candidateRoot && fs.statSync(candidateRoot).isDirectory(), 'candidateRoot directory required');
  assert(observation?.version === 'r945-clock-drift-incident-observation-v1', 'valid r945 observation required');
  assert.equal(observation.workerHealthy, false, 'worker is already healthy; use ordinary release without repair authorization');
  assert(Number.isSafeInteger(ttlSeconds) && ttlSeconds >= 60 && ttlSeconds <= 7200, 'ttlSeconds must be within 60..7200');
  const createdMs = Date.parse(createdAt);
  assert(Number.isFinite(createdMs), 'invalid createdAt');
  const expiresAt = new Date(createdMs + ttlSeconds * 1000).toISOString();

  const files = repair.R945_REPAIR_TARGETS.map((relPath) => {
    const beforeSha256 = baselineHashes[relPath];
    assert.match(beforeSha256 || '', /^[a-f0-9]{64}$/, `missing r945 baseline sha256 for ${relPath}`);
    const afterSha256 = sha256File(path.join(candidateRoot, relPath));
    assert.notEqual(beforeSha256, afterSha256, `candidate target unchanged from r945 baseline: ${relPath}`);
    return { path: relPath, beforeSha256, afterSha256 };
  });
  const addedSources = repair.R945_REPAIR_ADDED.map((relPath) => ({
    path: relPath,
    sha256: sha256File(path.join(candidateRoot, relPath)),
  }));
  const unchangedSources = repair.R945_REPAIR_UNCHANGED.map((relPath) => ({
    path: relPath,
    sha256: sha256File(path.join(candidateRoot, relPath)),
  }));
  const contract = dataPlanePolicy.capture(candidateRoot);
  const auth = {
    version: 'worker-code-repair-v14',
    reason: 'official-result-same-observation-clock-drift',
    bindingPolicy: repair.R945_BINDING_POLICY,
    createdAt: new Date(createdMs).toISOString(),
    expiresAt,
    baseRuntimeSha256: repair.R945_BASE_RUNTIME_SHA256,
    files,
    addedSources,
    unchangedSources,
    dataContract: contract.entries,
    publication: observation.publication,
    incident: observation.incident,
  };
  repair.validateWorkerCodeRepairAuthorization(auth, createdMs);
  repair.candidateAuthorization(candidateRoot, auth);
  return auth;
}

module.exports = {
  R945_BASELINE_TARGET_HASHES,
  collectLiveR945IncidentObservation,
  buildR945ObservationProbe,
  mintR945WorkerCodeRepairAuthorization,
};
