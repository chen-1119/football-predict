'use strict';
// Offline / read-only builder for worker-code-repair-v13 on installed r943.
// Never connects over SSH, modifies worker state, or relaxes release gates.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const repair = require('./releaseWorkerCodeRepair.cjs');
const dataPlanePolicy = require('./releaseDataPlanePolicy.cjs');
const { collectWorkerPreflight, evaluateWorkerPreflight } = require('./releaseWorkerPreflight.cjs');

const R943_BASELINE_TARGET_HASHES = Object.freeze({
  'scripts/runtimeFastResultInput.cjs': 'feb9cd881e61c2242e08c58c5338b1a94387cc62e9994500cabf6425ae741329',
  'scripts/syncData.cjs': '42be4000243dae6cc6d4309cb8510f7f703a444acffb4b2ea1f17c69c799c7d2',
  'scripts/verifyMatchLifecycleReconciliation.cjs': 'bafc1008730aabdcc6cbb45638bc1fa4c30c6b61f3122d74ce20884987312ccf',
  'scripts/postgresProjectionSync.cjs': '1a3164ac5ad17e129bd9ee8099b9a30c3cbd263d161f969e3cb611d8770fbc91',
  'server/streamedJsonObjectArrays.cjs': '945cd71e4e1f1c7266e16dd81d2fe8658735e38c3f4b36de2c0d9991e7d7d809',
  'server/streamedPublicReferenceArchive.cjs': '1bfe3a3571dd2a18b1f189e5ebc0f990e12eae7f204049bfc3dc61c13a58ed9d',
  'scripts/syncCloudflareSportteryEvidence.cjs': '36454dc951b1dc55459b77f74f81f1a8c62dde93c3d79b70cef59ac97141ef96',
  'scripts/syncTeamEvidence.cjs': 'c213558f75903be1d7ba0cfb4ca0562a8b70b5f2db281e3df057dbe2e67cd51d',
  'scripts/releaseWorkerCodeRepair.cjs': '4244e80aeda4e2b8e3eef7169830d5b7a9c1a7de9af3b681def233bbd18c0d82',
  'scripts/nativeCodeReleaseDataPlane.cjs': '292afbc5d5d906e8a5f303be03c4fa23803b07d139ee21918cb5b124f8621abd',
  'scripts/runReleaseWorkerPreflight.cjs': 'a9b8a8a7ca8bf385c13625320941b91e0cd53736758053e24df0702a899a8646',
  'scripts/deployReleaseBundle.cjs': 'ba69f09b532e8aa216b878214056dae8776f6c2886e58ce0a1aa3be64929597b',
  'scripts/createReleaseBundle.cjs': '84166fcdc39bc8a58992e8c957dfc4d1f67459f90c75be88211c269e7ce7d813',
  'scripts/verifyReleaseBundleSafety.cjs': '91e55f942fe0ae40bf1b6b2535901c59abe7ce269e00e254352d3eb34db3be39',
  'scripts/verifyReleaseVerifierContracts.cjs': '97a68d0e8872037d8ca796468ee16f4e81c4737a83179db286a61523fbbfe453',
});

const sha256File = (filePath) => crypto
  .createHash('sha256')
  .update(fs.readFileSync(filePath))
  .digest('hex');

function collectLiveR943IncidentObservation() {
  const fs = require('node:fs');
  const assert = require('node:assert/strict');
  const cp = require('node:child_process');
  const crypto = require('node:crypto');
  const root = '/opt/football-predict';
  assert.equal(fs.realpathSync(root), root);
  const bundleMarker = fs.readFileSync(root + '/.release-bundle-sha256', 'utf8').trim();
  const liveMarker = fs.readFileSync(root + '/.release-live-complete', 'utf8').trim();
  assert.equal(bundleMarker, R943_BASE_RUNTIME_SHA256);
  assert.equal(liveMarker, R943_BASE_RUNTIME_SHA256);

  const worker = collectWorkerPreflight();
  const preflight = evaluateWorkerPreflight(worker);
  if (preflight.ok) {
    return {
      version: 'r943-result-identity-incident-observation-v1',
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
  assert.equal(journal.length, 24, 'expected 24-line result identity failure frame');
  const rawMessage = journal.map((r) => r.message).join('\n');
  const failure = JSON.parse(rawMessage);
  const incident = repair.validateResultIdentityIncident({
    workerMainPid: String(worker.serviceAfter.MainPID),
    workerStartedAt: new Date(worker.serviceAfter.ExecMainStartTimestamp).toISOString(),
    cycleStartedAt: cycle.startedAt,
    cycleFinishedAt: cycle.finishedAt,
    journalPid: journal[0].pid,
    journalTimestampUs: tsUs,
    journalMessageSha256: crypto.createHash('sha256').update(rawMessage).digest('hex'),
    failure,
  });
  repair.assertResultIdentityJournal(incident, journal);
  return {
    version: 'r943-result-identity-incident-observation-v1',
    observedAt: worker.checkedAt,
    workerHealthy: false,
    preflight,
    publication,
    incident,
    productionWrites: 0,
  };
}

function buildR943ObservationProbe() {
  return "'use strict';\n"
    + 'const R943_BASE_RUNTIME_SHA256=' + JSON.stringify(repair.R943_BASE_RUNTIME_SHA256) + ';\n'
    + 'const repair={validateRepairPublication:' + repair.validateRepairPublication.toString()
    + ',validateResultIdentityIncident:' + repair.validateResultIdentityIncident.toString()
    + ',assertResultIdentityJournal:' + repair.assertResultIdentityJournal.toString() + '};\n'
    + [
      collectWorkerPreflight,
      evaluateWorkerPreflight,
      collectLiveR943IncidentObservation,
    ].map((fn) => fn.toString()).join('\n')
    + '\nconsole.log(JSON.stringify(collectLiveR943IncidentObservation()));\n';
}

function mintR943WorkerCodeRepairAuthorization({
  candidateRoot,
  observation,
  baselineHashes = R943_BASELINE_TARGET_HASHES,
  createdAt = new Date().toISOString(),
  ttlSeconds = 5400,
} = {}) {
  assert(candidateRoot && fs.statSync(candidateRoot).isDirectory(), 'candidateRoot directory required');
  assert(observation?.version === 'r943-result-identity-incident-observation-v1', 'valid r943 observation required');
  assert.equal(observation.workerHealthy, false, 'worker is already healthy; use ordinary release without repair authorization');
  assert(Number.isSafeInteger(ttlSeconds) && ttlSeconds >= 60 && ttlSeconds <= 7200, 'ttlSeconds must be within 60..7200');
  const createdMs = Date.parse(createdAt);
  assert(Number.isFinite(createdMs), 'invalid createdAt');
  const expiresAt = new Date(createdMs + ttlSeconds * 1000).toISOString();

  const files = repair.R943_REPAIR_TARGETS.map((relPath) => {
    const beforeSha256 = baselineHashes[relPath];
    assert.match(beforeSha256 || '', /^[a-f0-9]{64}$/, `missing r943 baseline sha256 for ${relPath}`);
    const afterSha256 = sha256File(path.join(candidateRoot, relPath));
    assert.notEqual(beforeSha256, afterSha256, `candidate target unchanged from r943 baseline: ${relPath}`);
    return { path: relPath, beforeSha256, afterSha256 };
  });
  const addedSources = repair.R943_REPAIR_ADDED.map((relPath) => ({
    path: relPath,
    sha256: sha256File(path.join(candidateRoot, relPath)),
  }));
  const unchangedSources = repair.R943_REPAIR_UNCHANGED.map((relPath) => ({
    path: relPath,
    sha256: sha256File(path.join(candidateRoot, relPath)),
  }));
  const contract = dataPlanePolicy.capture(candidateRoot);
  const auth = {
    version: 'worker-code-repair-v13',
    reason: 'official-result-receipt-cap-identity-regression',
    bindingPolicy: repair.R943_BINDING_POLICY,
    createdAt: new Date(createdMs).toISOString(),
    expiresAt,
    baseRuntimeSha256: repair.R943_BASE_RUNTIME_SHA256,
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
  R943_BASELINE_TARGET_HASHES,
  collectLiveR943IncidentObservation,
  buildR943ObservationProbe,
  mintR943WorkerCodeRepairAuthorization,
};
