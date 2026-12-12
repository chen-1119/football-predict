'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=path.resolve(__dirname,'..');
const read=relative=>fs.readFileSync(path.join(root,relative),'utf8').replace(/\r\n?/g,'\n');
const pkg=JSON.parse(read('package.json')), lock=JSON.parse(read('package-lock.json'));
const checks=[];const check=(name,test)=>{test();checks.push({name,ok:true});};
check('exact r941 stability recovery retains failed health, dual incident proofs and fresh capture before lease',()=>{
 const tests=['tests/inline-map-evidence.test.cjs','tests/r941-worker-code-repair-v11.test.cjs','tests/r942-worker-code-repair-v12.test.cjs','tests/r943-worker-code-repair-v13.test.cjs','tests/r945-worker-code-repair-v14.test.cjs','tests/r946-worker-code-repair-v15.test.cjs','tests/optimization-contracts.test.cjs'];
 const result=require('node:child_process').spawnSync(process.execPath,['--test',...tests],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# fail 0$/m);assert.match(result.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const f of [...tests,'scripts/streamedInlineObjectEntries.cjs','scripts/inlineRowIncidentEvidence.cjs','scripts/buildR941WorkerCodeRepairAuthorization.cjs','scripts/buildR942WorkerCodeRepairAuthorization.cjs','scripts/buildR943WorkerCodeRepairAuthorization.cjs','scripts/buildR945WorkerCodeRepairAuthorization.cjs','scripts/buildR946WorkerCodeRepairAuthorization.cjs'])assert(read(entry).includes('"'+f+'"'));
 for(const file of tests)assert(read('.github/workflows/recommendation-runtime.yml').includes(file));
});
check('sync metadata incident recovery retains failed health, exact scope and final release gates',()=>{
 const tests=['tests/sync-meta-incident-evidence.test.cjs','tests/sync-meta-recovery-policy.test.cjs'];
 const result=require('node:child_process').spawnSync(process.execPath,['--test',...tests],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# tests 42$/m);assert.match(result.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const f of [...tests,'scripts/syncMetaIncidentEvidence.cjs'])assert(read(entry).includes('"'+f+'"'));
 for(const file of tests)assert(read('.github/workflows/recommendation-runtime.yml').includes(file));
});
check('sync metadata strategy summary preserves observations and health behind commit lock',()=>{
 const file='tests/sync-meta-strategy-summary.test.cjs';
 const result=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# tests 4$/m);assert.match(result.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const f of [file,'scripts/syncMetaStrategySummary.cjs'])assert(read(entry).includes('"'+f+'"'));
 assert(read('.github/workflows/recommendation-runtime.yml').includes('node --test '+file));
});
check('immutable independent research append keeps native exclusion and its own serialization',()=>{
 const file='tests/research-append-lock.test.cjs';
 const result=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# tests 3$/m);assert.match(result.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const f of [file,'server/researchAppendLock.cjs','scripts/verifyResearchAppendLockPostgres.cjs','scripts/verifyResearchIndependentAppendPostgres.cjs'])assert(read(entry).includes('"'+f+'"'));
 assert(read('.github/workflows/recommendation-runtime.yml').includes('node scripts/verifyResearchAppendLockPostgres.cjs'));
});
check('new immutable combo series preserves frozen originals and rejects duplicate claims',()=>{
 const file='tests/research-combo-series.test.cjs';
 const result=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:2*1024*1024});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const file of ["server/researchComboSeries.cjs","src/services/comboSeriesView.ts","src/components/recommendations/EveningComboSeries.tsx","tests/research-combo-series.test.cjs","scripts/verifyResearchComboSeriesPostgres.cjs"])assert(read(entry).includes('"'+file+'"'));
 assert.equal(pkg.scripts['verify:combo-series'],'node --test '+file);
 assert(read('.github/workflows/recommendation-runtime.yml').includes('node scripts/verifyResearchComboSeriesPostgres.cjs'));
});
check('signed official schedule remains visible without admitting native predictions or missing originals',()=>{
 const file='tests/official-schedule-view.test.cjs';
 const result=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# tests 28$/m);assert.match(result.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
  for(const required of ["server/officialScheduleRead.cjs", "server/officialScheduleHttp.cjs", "src/services/officialSchedule.cjs", "src/services/officialSchedule.d.cts", "src/hooks/useOfficialSchedule.ts", "src/components/recommendations/OfficialSchedule.tsx", "tests/official-schedule-view.test.cjs"])assert(read(entry).includes('"'+required+'"'));
 assert.equal(pkg.scripts['verify:official-schedule'],'node --test '+file);
 assert(read('.github/workflows/recommendation-runtime.yml').includes('node --test '+file));
});
check('V4 official editorial publication keeps complete dual signatures, separate ACK and original worker failure',()=>{
 const tests=['tests/reviewed-official-event.test.cjs','tests/official-editorial-reference-view.test.cjs','tests/manual-official-release-preparation.test.cjs','tests/manual-official-public-carry-forward.test.cjs'];
 const result=require('node:child_process').spawnSync(process.execPath,['--test',...tests],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:2*1024*1024});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# tests 283$/m);assert.match(result.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
  for(const file of [...tests,'scripts/manualOfficialReleaseRecovery.cjs','scripts/manualOfficialPublicCarryForward.cjs','scripts/recommendationPlatform/reviewedOfficialEvent.cjs','server/researchOfficialEventRead.cjs','src/services/officialEditorialReferences.ts','src/hooks/useOfficialEditorialReferences.ts','src/components/recommendations/OfficialEditorialReferences.tsx','tests/fixtures/reviewed-official-event.cjs','scripts/verifyReviewedOfficialEventPostgres.cjs'])assert(read(entry).includes('"'+file+'"'));
 assert.equal(pkg.scripts['verify:reviewed-official-events'],'node --test '+tests.join(' '));
 assert(read('.github/workflows/recommendation-runtime.yml').includes('node scripts/verifyReviewedOfficialEventPostgres.cjs'));
});
check('full snapshot append and derived graphs retain original bytes within a fixed 128 MiB synthetic child',()=>{
 const file='tests/bounded-prediction-snapshots.test.cjs';
 const result=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:240000,maxBuffer:1048576});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# tests 8$/m);assert.match(result.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
  for(const required of [file,'server/boundedPredictionSnapshots.cjs','tests/fixtures/prediction-snapshot-original-functions.json'])assert(read(entry).includes('"'+required+'"'));
 assert.equal(pkg.scripts['verify:bounded-prediction-snapshots'],'node --test '+file);
 assert(read('.github/workflows/recommendation-runtime.yml').includes('node --test '+file));
});
check('public reference custody preserves exact originals across killed writers and complete bounded import',()=>{
 const file='tests/public-reference-companion-store.test.cjs';
 const result=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:180000,maxBuffer:1048576});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# tests 9$/m);assert.match(result.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
  for(const required of [file,'server/publicReferenceCompanionStore.cjs'])assert(read(entry).includes('"'+required+'"'));
 assert.equal(pkg.scripts['verify:reference-companion-custody'],'node --test '+file);
 assert(read('.github/workflows/recommendation-runtime.yml').includes('node --test '+file));
});
check('readiness retains exact per-event native snapshot bounds while both full reads drain before release',()=>{
 const file='tests/postgres-capture-readiness.test.cjs';
 const result=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# tests 11$/m);assert.match(result.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
  for(const required of [file,'scripts/postgresCaptureReadiness.cjs','scripts/verifyPostgresCaptureReadiness.cjs'])assert(read(entry).includes('"'+required+'"'));
 assert.equal(pkg.scripts['verify:capture-readiness'],'node --test '+file);
 assert(read('.github/workflows/recommendation-runtime.yml').includes('node --max-old-space-size=128 scripts/verifyPostgresCaptureReadiness.cjs'));
});
check('fast publication keeps complete validation in one fixed owned child until actual close',()=>{
 const file='tests/worker-fast-result-publisher.test.cjs';
 const result=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# tests 22$/m);assert.match(result.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
  for(const required of [file,'scripts/workerFastResultPublisher.cjs','scripts/verifyWorkerFastPublisherIsolation.cjs'])assert(read(entry).includes('"'+required+'"'));
 assert.equal(pkg.scripts['verify:worker-fast-publisher'],'node --test '+file);
 assert(read('.github/workflows/recommendation-runtime.yml').includes('node --max-old-space-size=128 scripts/verifyWorkerFastPublisherIsolation.cjs'));
});
check('generation coordinates the two original capture lanes without weakening deadlines or locks',()=>{
 const file='tests/capture-publication-coordination.test.cjs';
 const result=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# tests 19$/m);assert.match(result.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
  for(const required of ['scripts/capturePublicationCoordinator.cjs',file])assert(read(entry).includes('"'+required+'"'));
 assert(read('.github/workflows/recommendation-runtime.yml').includes('node --test '+file));
});
check('native worker readiness and counts isolate full validation in an owned bounded child',()=>{
 const file='tests/postgres-worker-read-process.test.cjs';
 const result=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(result.status,0,result.stderr||result.stdout);assert.match(result.stdout,/^# tests 14$/m);assert.match(result.stdout,/^# skipped 0$/m);
 const cadence=require('node:child_process').spawnSync(process.execPath,['scripts/verifySyncWorkerCadence.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(cadence.status,0,cadence.stderr||cadence.stdout);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const required of [file,'scripts/postgresWorkerReadProcess.cjs','scripts/postgresWorkerReadProtocol.cjs','scripts/postgresWorkerReadChild.cjs','scripts/verifyPostgresWorkerReadIsolation.cjs'])assert(read(entry).includes('"'+required+'"'));
 assert(read('.github/workflows/recommendation-runtime.yml').includes('node --max-old-space-size=128 scripts/verifyPostgresWorkerReadIsolation.cjs'));
});
check('exact r876 baseline preparation retains false health and all candidate admission gates',()=>{
 const files=['scripts/baselineAuthorityReplayRepair.cjs','scripts/baselineReadonlyPeer.cjs','scripts/verifyBaselineReadonlyPeer.cjs','scripts/verifyBaselineAuthorityReplayLock.cjs','tests/baseline-authority-replay-repair.test.cjs'];
 const r=require('node:child_process').spawnSync(process.execPath,['--test','tests/baseline-authority-replay-repair.test.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:1048576});
 assert.equal(r.status,0,r.stderr||r.stdout);assert.match(r.stdout,/^# tests 29$/m);assert.match(r.stdout,/^# skipped 0$/m);
 for(const file of files)for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"'+file+'"'));
 const native=read('deploy/light-server/release-native.sh'),common=read('deploy/light-server/release-from-bundle.sh');
 assert(native.includes('NATIVE_PLANNED_CODE" = 1 ] && [ "$(cat "$APP_DIR/.release-bundle-sha256")" = 0862f893a8af673c67910cbb1a17d51f23e973b6f2e55433ccaa6e6243c586d5'));
 assert(native.includes('baselineAuthorityReplayRepair.cjs" initial "$BUNDLE_SHA256" "$$"'));
 assert(common.includes('baselineAuthorityReplayRepair.cjs" paused "$BUNDLE_SHA256" "$$"'));
 assert(native.includes('wait_for_health "http://${HOST}:${PORT}" native-preflight 90 2 service'));
 assert(read('.github/workflows/recommendation-runtime.yml').includes('scripts/verifyBaselineAuthorityReplayLock.cjs'));
});
check('cloud archive readers preserve authorization, readonly transactions, raw bytes and unknown ACK states',()=>{
 const file='tests/research-archive-read.test.cjs';
 const child=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
   for(const required of ['server/researchArchiveRead.cjs',file])assert(read(entry).includes('"'+required+'"'));
});
check('normal code serving preserves signed PG identity, archives and original worker failures',()=>{
 const file='tests/normal-code-serving.test.cjs';
 const child=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
   for(const required of ['scripts/verifyNativeCodeServing.cjs','scripts/committedGenerationRecoveryServingCore.cjs',file])assert(read(entry).includes('"'+required+'"'));
});
check('detail keeps original acknowledged event publications and truthful missing-data states',()=>{
 const files=['tests/match-detail-publication.test.cjs','tests/prematch-collection-panel.test.cjs','tests/match-detail-identity.test.cjs','collectors/leisu-prematch/website-reader.test.cjs'];
 const child=require('node:child_process').spawnSync(process.execPath,['--test','--test-reporter=tap',...files],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:2*1024*1024});
 assert.equal(child.status,0,child.stderr||child.stdout);
 const count=name=>Number(child.stdout.match(new RegExp('^# '+name+' (\\d+)$','m'))?.[1]);
 assert.ok(count('tests')>=43);assert.equal(count('pass'),count('tests'));assert.equal(count('fail'),0);assert.equal(count('skipped'),0);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const file of ["server/matchDetailPublication.cjs","server/postgresProjectionStore.cjs","server/index.cjs","src/services/matchDetailPublication.ts","src/pages/MatchDetail.tsx","src/components/predictions/PrematchCollectionPanel.tsx","src/components/recommendations/DetailPublicationEvidence.tsx","tests/match-detail-publication.test.cjs","tests/prematch-collection-panel.test.cjs","tests/match-detail-identity.test.cjs","tests/fixtures/detail-published-dijon-20261012.json"])assert(read(entry).includes('"'+file+'"'));
});
check('acknowledged manual and model publications join exact event review and natural settlement',()=>{
 const coverage=require('./verifyPublishedReviewCoverage.cjs'),report=coverage.run();
 assert.equal(report.ok,true);assert.ok(report.tests>=79);assert.equal(report.skipped,0);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const file of coverage.requiredEntries)assert(read(entry).includes('"'+file+'"'));
});
check('official generation and background model writers share an exclusive artifact permit',()=>{
 const child=require('node:child_process').spawnSync(process.execPath,['--test','tests/official-model-artifact-isolation.test.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:1048576});
 assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# tests 8$/m);assert.match(child.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"tests/official-model-artifact-isolation.test.cjs"'));
});
check('trusted current authority replays published lanes and preserves retired evidence',()=>{
 const files=['tests/recommendation-authority.test.cjs','tests/recommendation-authority-integration.test.cjs',
   'tests/recommendation-authority-presentation.test.cjs','tests/remote-recommendation-authority.test.cjs'];
 const child=require('node:child_process').spawnSync(process.execPath,['--test',...files],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# skipped 0$/m);
 for(const file of ['server/recommendationAuthority.cjs','src/services/recommendationAuthorityPresentation.ts',...files])
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"'+file+'"'));
});
check('signed emergency activation bypasses only code-only schedule gates',()=>{
 const child=require('node:child_process').spawnSync(process.execPath,['--test','tests/emergency-code-activation.test.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"tests/emergency-code-activation.test.cjs"'));
});
check('code cutover covers result archives through its unchanged lease and checks final expiry',()=>{
 const child=require('node:child_process').spawnSync(process.execPath,['--test','tests/code-cutover-archive-horizon.test.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
 assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# skipped 0$/m);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"tests/code-cutover-archive-horizon.test.cjs"'));
});
check('maintenance transitions drain and fixed evidence pack rejects conflicting sources',()=>{
 const r=require('node:child_process').spawnSync(process.execPath,['--test','tests/maintenance-quiescence.test.cjs','tests/fixed-prematch-evidence-pack.test.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:1048576});assert.equal(r.status,0,r.stderr||r.stdout);assert.match(r.stdout,/# skipped 0/);
});
check('owned worker timeout needs durable same-invocation empty-writer proof',()=>{
 const child=require('node:child_process').spawnSync(process.execPath,['--test','tests/owned-worker-stop.test.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:1048576});assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# tests 20$/m);assert.match(child.stdout,/^# skipped 0$/m);
});
check('native oversized snapshot requires exact protected generation bytes',()=>{
 const child=require('node:child_process').spawnSync(process.execPath,['--test','tests/native-snapshot-copy-proof.test.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:1048576});assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# tests 8$/m);assert.match(child.stdout,/^# skipped 0$/m);
});
check('reviewed editorial source and exact public direction binding fail closed',()=>{
 const r=require('node:child_process').spawnSync(process.execPath,['--test','tests/reviewed-analysis.test.cjs','tests/reviewed-three-combo-view.test.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:1048576});
 assert.equal(r.status,0,r.stderr||r.stdout);assert.match(r.stdout,/# skipped 0/);
 for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"tests/reviewed-three-combo-view.test.cjs"'));
});
check('staged code preparation, bounded handover and independent natural-cycle evidence pass before signing',()=>{
  const report=require('./verifyStagedCodeRelease.cjs').run();
  assert.equal(report.ok,true);assert.ok(report.tests>=20);assert.equal(report.skipped,0);
  for(const file of ['scripts/codeReleaseAcceptance.cjs','scripts/verifyStagedCodeRelease.cjs','tests/staged-code-release.test.cjs'])
    for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"'+file+'"'));
});
check('daily bulletin scheduling, source proof and immutable cohort pass before signing',()=>{
  const report=require('./verifyDailyBulletinPolicy.cjs').run();assert.equal(report.ok,true);assert.ok(report.tests>=20);assert.equal(report.skipped,0);
  for(const file of ['scripts/verifyDailyBulletinPolicy.cjs','scripts/captureDailySourceEvidence.cjs','scripts/recommendationPlatform/dailyBulletinPolicy.cjs',
    'scripts/recommendationPlatform/dailyBulletinRuntime.cjs','scripts/recommendationPlatform/dailySourceEvidence.cjs','tests/daily-bulletin-policy.test.cjs',
    'src/components/recommendations/DailyBulletinPanel.tsx','src/components/recommendations/daily-bulletin.css'])
    for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"'+file+'"'));
});
check('code releases separate PG migration and model work before signing',()=>{
  const child=require('node:child_process').spawnSync(process.execPath,['--test','tests/code-data-release.test.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# tests 65$/m);assert.match(child.stdout,/^# skipped 0$/m);
  const shell=require('node:child_process').spawnSync(process.execPath,['scripts/verifyCodeReleaseShell.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(shell.status,0,shell.stderr);const proof=JSON.parse(shell.stdout);assert.equal(proof.ok,true);assert.equal(proof.checks.length,12);assert(proof.checks.some(row=>row.name==='closed-code-lease'&&row.ok));assert(proof.checks.some(row=>row.name==='reference-pair-failed'&&row.ok&&row.exit===1&&!row.events.includes('mv')));assert.equal(proof.actualBashBranchExecution,true);
  for(const file of ['scripts/releaseDataPlanePolicy.cjs','scripts/nativeCodeReleaseDataPlane.cjs','tests/code-data-release.test.cjs','scripts/verifyCodeReleaseShell.cjs','scripts/verifyCodeReleasePostgresIsolation.cjs'])
    for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"'+file+'"'));
});
check('committed PostgreSQL reads survive multiple raw advances without weakening code cutover affinity',()=>{
  const file='tests/postgres-committed-publication.test.cjs';
  const child=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# skipped 0$/m);
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"'+file+'"'));
});
check('cold generation validation streams complete signed rows within a bounded child heap',()=>{
  const file='tests/generation-startup-streaming.test.cjs';
  const child=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:90000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# tests 14$/m);assert.match(child.stdout,/^# skipped 0$/m);
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
    for(const required of ['server/streamedJsonObjectArrays.cjs',file])assert(read(entry).includes('"'+required+'"'));
});
check('receipt reader queue keeps bounded waits, connection disposal and before-BEGIN admission',()=>{
  const file='tests/postgres-receipt-barrier.test.cjs';
  const child=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# tests 13$/m);assert.match(child.stdout,/^# skipped 0$/m);
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
    for(const required of ['scripts/postgresReceiptBarrier.cjs','scripts/verifyReceiptBarrierPostgres.cjs',file])assert(read(entry).includes('"'+required+'"'));
  assert(read('.github/workflows/recommendation-runtime.yml').includes('run: node scripts/verifyReceiptBarrierPostgres.cjs'));
});
check('explicit publication retry binds exact failed bytes and preserves unknown commit refusal',()=>{
  const file='tests/research-publication-retry.test.cjs';
  const child=require('node:child_process').spawnSync(process.execPath,['--test',file,'tests/research-publish-readiness.test.cjs','tests/browser-research-publication.test.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# fail 0$/m);assert.match(child.stdout,/^# skipped 0$/m);
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const f of [file,'server/researchPublicationRetry.cjs','scripts/verifyResearchPublicationRetryPostgres.cjs'])assert(read(entry).includes('"'+f+'"'));
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const f of ['tests/research-publish-readiness.test.cjs','tests/browser-research-publication.test.cjs','server/researchPublishReadiness.cjs','scripts/browserResearchPublication.cjs'])assert(read(entry).includes('"'+f+'"'));
  assert(read('.github/workflows/recommendation-runtime.yml').includes('node scripts/verifyResearchPublicationRetryPostgres.cjs'));
});
check('V4 freshness recovery preserves thirty-second source validation and the original failed journal',()=>{
  const files=['tests/research-publication-freshness-retry.test.cjs','tests/reviewed-official-freshness.test.cjs'];
  const child=require('node:child_process').spawnSync(process.execPath,['--test',...files],{cwd:root,encoding:'utf8',windowsHide:true,timeout:45000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# fail 0$/m);assert.match(child.stdout,/^# skipped 0$/m);
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const f of [...files,'server/researchPublicationFreshnessRetry.cjs','scripts/recommendationPlatform/reviewedOfficialFreshness.cjs','scripts/verifyResearchPublicationFreshnessRetryPostgres.cjs','scripts/verifyResearchPublicationFreshnessJournal.cjs'])assert(read(entry).includes('"'+f+'"'));
  assert(read('.github/workflows/recommendation-runtime.yml').includes('node scripts/verifyResearchPublicationFreshnessRetryPostgres.cjs'));
});
check('input recovery preserves two failed journals, exact source repair and unknown commit refusal',()=>{
  const file='tests/research-publication-input-recovery.test.cjs';
  const child=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# fail 0$/m);assert.match(child.stdout,/^# skipped 0$/m);
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const f of [file,'server/researchPublicationInputRecovery.cjs','scripts/verifyResearchPublicationInputRecoveryPostgres.cjs'])assert(read(entry).includes('"'+f+'"'));
  assert(read('.github/workflows/recommendation-runtime.yml').includes('node scripts/verifyResearchPublicationInputRecoveryPostgres.cjs'));
});
check('explicit archive retry binds a completed lock failure and preserves immutable report bytes',()=>{
  const file='tests/research-archive-retry.test.cjs';
  const child=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# fail 0$/m);assert.match(child.stdout,/^# skipped 0$/m);
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const f of [file,'server/researchArchiveRetry.cjs','scripts/verifyResearchArchiveRetryPostgres.cjs'])assert(read(entry).includes('"'+f+'"'));
  assert(read('.github/workflows/recommendation-runtime.yml').includes('run: node scripts/verifyResearchArchiveRetryPostgres.cjs'));
});
check('root broker installer consumes the actual normal archive inventory commitment',()=>{
  const files=['tests/research-broker-installer.test.cjs','tests/research-installer-archive-contract.test.cjs'];
  const child=require('node:child_process').spawnSync(process.execPath,['--test',...files],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# tests 18$/m);assert.match(child.stdout,/^# skipped 0$/m);
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
    for(const file of ['scripts/installResearchBroker.cjs','scripts/verifyResearchSocketBinding.py',...files])assert(read(entry).includes('"'+file+'"'));
  assert(read('.github/workflows/recommendation-runtime.yml').includes('sudo /usr/bin/python3.12 -I -S -B scripts/verifyResearchSocketBinding.py'));
});
check('review versions preserve original settlements and freeze groups with any started leg',()=>{
  const files=['tests/research-combo-revision.test.cjs','tests/research-frozen-combos.test.cjs','tests/research-review-projection.test.cjs','tests/research-review-frontend.test.cjs','tests/research-refresh-boundary.test.cjs'];
  const child=require('node:child_process').spawnSync(process.execPath,['--test',...files],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# fail 0$/m);assert.match(child.stdout,/^# skipped 0$/m);
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])for(const file of [...files,'server/researchComboRevision.cjs','server/researchReviewProjection.cjs','server/reviewedHistoryQuery.cjs','server/researchFrozenCombos.cjs','scripts/verifyResearchRunuser.cjs','src/services/reviewedPresentation.ts','scripts/verifyResearchComboRevisionPostgres.cjs'])assert(read(entry).includes('"'+file+'"'));
  assert(read('.github/workflows/recommendation-runtime.yml').includes('run: node scripts/verifyResearchComboRevisionPostgres.cjs'));
});
check('file source assembly separates backend memory phases and preserves verified no-ops',()=>{
  const file='tests/postgres-file-json-payload.test.cjs';
  const child=require('node:child_process').spawnSync(process.execPath,['--test',file],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# tests 14$/m);assert.match(child.stdout,/^# fail 0$/m);
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])
    for(const required of [file,'tests/postgres-source-memory.integration.cjs'])assert(read(entry).includes('"'+required+'"'));
});
check('independent read API and SSR preserve committed rows, auth and component ownership',()=>{
  const file='tests/service-separation-v1.test.cjs',history='tests/committed-combo-archive.test.cjs';
  const child=require('node:child_process').spawnSync(process.execPath,['--test',file,history],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# skipped 0$/m);
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"'+file+'"'));
  for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"'+history+'"'));
});
check('future writer handover retains unresolved commits and requires quiescence before grants',()=>{
  const files=['services/release/writerHandoverTransaction.cjs','tests/writer-handover-transaction.test.cjs'];
  const child=require('node:child_process').spawnSync(process.execPath,['--test',files[1]],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# skipped 0$/m);
  for(const file of files)for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"'+file+'"'));
});
check('separated task plans expose unresolved writer ownership and use the Beijing business clock',()=>{
  const files=['services/tasks/writerResourcePlan.cjs','tests/writer-resource-plan.test.cjs','tests/separated-web-business-clock.test.cjs'];
  const child=require('node:child_process').spawnSync(process.execPath,['--test',...files.slice(1)],{cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# skipped 0$/m);
  for(const file of files)for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"'+file+'"'));
});
check('online capacity observation precedes allocation and signing',()=>{
  const child=require('node:child_process').spawnSync(process.execPath,['--test','tests/release-capacity-preflight.test.cjs'],{cwd:root,encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/^# tests 10$/m);assert.match(child.stdout,/^# skipped 0$/m);
  const factory=read('scripts/createReleaseBundle.cjs');assert(factory.indexOf('const capacityPreflight =')<factory.indexOf('const sequenceReservation ='));
  for(const f of ['scripts/runReleaseCapacityPreflight.cjs','tests/release-capacity-preflight.test.cjs'])for(const entry of ['scripts/createReleaseBundle.cjs','scripts/verifyReleaseBundleSafety.cjs'])assert(read(entry).includes('"'+f+'"'));
});
check('native capacity and protected retention planning fail closed before signing', () => {
  const child = require('node:child_process').spawnSync(process.execPath,
    ['--test', '--test-reporter=tap', 'tests/native-release-capacity.test.cjs', 'tests/release-retention-plan.test.cjs'],
    { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  assert.match(child.stdout, /^# tests 26$/m); assert.match(child.stdout, /^# pass 26$/m);
  assert.match(child.stdout, /^# skipped 0$/m);
  for (const relative of ['scripts/nativeReleaseCapacity.cjs', 'scripts/releaseRetentionPlan.cjs',
    'tests/native-release-capacity.test.cjs', 'tests/release-retention-plan.test.cjs']) {
    assert(read('scripts/createReleaseBundle.cjs').includes('"' + relative + '"'));
    assert(read('scripts/verifyReleaseBundleSafety.cjs').includes('"' + relative + '"'));
  }
});
check('daily opening cannot adopt pre-opening prices or stop schedule and result collection',()=>{
  const proof=require('./verifySportteryOpeningPolicy.cjs').run();
  assert.equal(proof.ok,true);assert.ok(proof.tests>=20);assert.equal(proof.skipped,0);assert.equal(proof.productionWrites,0);
  const factory=read('scripts/createReleaseBundle.cjs'),safety=read('scripts/verifyReleaseBundleSafety.cjs');
  assert.ok(factory.indexOf('const sportteryOpening = spawnSync')<factory.indexOf('const outDir ='));
  for(const file of ['src/services/sportteryOpeningPolicy.cjs','scripts/verifySportteryOpeningPolicy.cjs',...proof.files]){
    assert.ok(factory.includes('"'+file+'"'));assert.ok(safety.includes('"'+file+'"'));
  }
});
check('signed live HAD source, publication, deadline and frozen replay pass before signing',()=>{
  const report=require('./verifySignedLiveHadPublication.cjs').run();
  assert.equal(report.ok,true);assert.ok(report.tests>=100);assert.equal(report.skipped,0);assert.equal(report.productionWrites,0);
  const factory=read('scripts/createReleaseBundle.cjs');
  assert.ok(factory.indexOf('const signedHadPublication = spawnSync')<factory.indexOf('const outDir ='));
  for(const file of ['scripts/verifySignedLiveHadPublication.cjs','scripts/recommendationPlatform/liveOfficialHad.cjs',
    'scripts/recommendationPlatform/quotePublicationLatency.cjs','tests/fixtures/signed-live-had.cjs',
    'tests/recommendation-live-official-had.test.cjs','tests/recommendation-signed-had-publication.test.cjs',
    'tests/recommendation-quote-publication-latency.test.cjs'])assert.ok(factory.includes('"'+file+'"'));
});
check('prospective PRD paper model, signed prices, immutable commit and public projection pass before signing',()=>{
  const report=require('./verifyPrdPaperPipeline.cjs').run();
  assert.equal(report.ok,true);assert.ok(report.tests>=129);assert.equal(report.skipped,0);
  assert.equal(report.productionWrites,0);assert.equal(report.modelPromotionAllowed,false);
  const factory=read('scripts/createReleaseBundle.cjs'),safety=read('scripts/verifyReleaseBundleSafety.cjs');
  for(const file of ['scripts/zeroMarketResearchBaseline.cjs','src/services/marketSeparatedDirectionResearch.cjs',
    'tests/zero-market-research-baseline.test.cjs','tests/market-separated-direction-research.test.cjs',
    'scripts/verifyPrdPaperPipeline.cjs','tests/prospective-forecast-input.test.cjs','scripts/recommendationPlatform/prdPaperRuntime.cjs',
    'scripts/recommendationPlatform/prdPaperRepository.cjs','src/services/prdPaperRecommendation.cjs',
    'src/components/recommendations/PrdPaperDirections.tsx','tests/prd-paper-recommendation.test.cjs',
    'tests/prd-paper-repository.test.cjs','tests/prd-paper-runtime.test.cjs','tests/prd-paper-directions-view.test.cjs']){
    assert.ok(factory.includes('"'+file+'"'));assert.ok(safety.includes('"'+file+'"'));
  }
});
check('official club facts remain bounded literal research without training or feature admission before signing',()=>{
  const child=require('node:child_process').spawnSync(process.execPath,['--test','--test-reporter=tap','tests/official-club-research-evidence.test.cjs'],
    {cwd:root,encoding:'utf8',windowsHide:true,timeout:10000,maxBuffer:1024*1024});
  assert.equal(child.status,0,child.stderr||child.stdout);
  assert.match(child.stdout,/^# tests 27$/m);assert.match(child.stdout,/^# pass 27$/m);assert.match(child.stdout,/^# skipped 0$/m);
  const factory=read('scripts/createReleaseBundle.cjs');
  for(const file of ['scripts/officialClubResearchEvidence.cjs','tests/official-club-research-evidence.test.cjs'])assert.ok(factory.includes('"'+file+'"'));
});
check('time bounded backups, logs and managed recovery pass before signing', () => {
  for (const entry of ['verifyPostgresBackupRetention.cjs', 'verifyScheduledStorageRetention.cjs']) {
    const child = require('node:child_process').spawnSync(process.execPath, [path.join(__dirname, entry)],
      { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
    assert.equal(child.status, 0, child.stderr || child.stdout);
    const proof = JSON.parse(child.stdout); assert.equal(proof.ok, true);
    if (entry === 'verifyPostgresBackupRetention.cjs') {
      assert.equal(proof.scope.productionBackupInvoked, false); assert.equal(proof.scope.pg, 0);
    } else {
      assert.equal(proof.scope.productionPathsTouched, false); assert.equal(proof.scope.postgresAccess, false);
    }
  }
});
check('actual root deployment configuration gate passes before signing', () => {
  const child = require('node:child_process').spawnSync(process.execPath, ['scripts/verifyDeploymentConfig.cjs'],
    { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 2 * 1024 * 1024 });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const proof = JSON.parse(child.stdout); assert.equal(proof.ok, true);
  assert.ok(proof.checks.length > 50 && proof.checks.every(row => row.ok === true));
});
check('native policy, signed dispatch and exact generation copy pass before signing', () => {
  for (const entry of ['verifyNativeReleasePipeline.cjs', 'verifyNativeReleaseGenerationCopy.cjs', 'verifyRecoveryColdStart.cjs', 'verifyNativeReleaseFailureCleanup.cjs']) {
    const child = require('node:child_process').spawnSync(process.execPath, [path.join(__dirname, entry)],
      { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 1024 * 1024 });
    assert.equal(child.status, 0, child.stderr || child.stdout);
    const report = JSON.parse(child.stdout); assert.equal(report.ok, true); assert.equal(report.productionWrites, 0);
  }
});
check('partial policy replay stays shadow and preserves per-market gates before signing', () => {
  const child = require('node:child_process').spawnSync(process.execPath, ['scripts/verifyPartialPolicyReplayState.cjs'],
    { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 10000, maxBuffer: 65536 });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const proof = JSON.parse(child.stdout); assert.equal(proof.ok, true); assert.equal(proof.checks, 47);
  assert.equal(proof.productionWrites, 0); assert.equal(proof.modelPromotionAllowed, false);
});
check('review runtime verifier dependencies survive production pruning',()=>{
  for(const name of ['typescript','react','react-dom']){
    assert.ok(pkg.dependencies?.[name],`${name} is required by production review verification`);
    assert.equal(lock.packages[''].dependencies[name],pkg.dependencies[name]);
    assert.ok(lock.packages[`node_modules/${name}`]);
    assert.notEqual(lock.packages[`node_modules/${name}`].dev,true);
  }
  assert.equal(pkg.devDependencies?.typescript,undefined);
});
const coverage=read('scripts/verifyProductionPlanCoverage.cjs');
const marker='"fast result generation isolates receipt reviews and ships its exact contract"';
const position=coverage.indexOf(marker);assert.ok(position>0);
const start=coverage.lastIndexOf('  pushCheck(',position),end=coverage.indexOf('\n  pushCheck(',position);
assert.ok(start>0&&end>start);
const chunk=coverage.slice(start,end);
const readiness=read('scripts/verifyProductionReadiness.cjs');
check('actual compatibility export command enables existing phase-boundary collection', () => {
  const command = pkg.scripts['datastore:sqlite'];
  assert.equal(command, 'node --expose-gc scripts/exportDataStoreSqlite.cjs && node scripts/syncPostgresProjection.cjs --if-enabled');
  const prefix = command.split(' && ')[0].split(' ');
  const child = require('node:child_process').spawnSync(process.execPath, [...prefix.slice(1, -1), '-e',
    'if(typeof global.gc!=="function")process.exit(1);global.gc();'], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
  assert.equal(child.status, 0, child.stderr);
  const exporter = read('scripts/exportDataStoreSqlite.cjs');
  for (const released of ['externalSignals', 'predictionSnapshots', 'oddsHistory'])
    assert.ok(exporter.includes(released + ' = null;\n  collectReleasedPayloads();'));
});
check('actual fixture-isolation producer and readiness consumer agree before signing', () => {
  const report = require('./verifyProductionFixtureIsolationContract.cjs').run();
  assert.equal(report.ok, true); assert.ok(report.checks.every(row => row.ok === true));
  assert.equal(report.productionWrites, 0); assert.equal(report.providerRequests, 0);
});
check('actual validator scope overlays and streaming reader stay isolated before signing', () => {
  const child = require('node:child_process').spawnSync(process.execPath, ['scripts/verifyDataValidationScopes.cjs'],
    { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 1024 * 1024 });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const report = JSON.parse(child.stdout);
  assert.equal(report.ok, true); assert.equal(report.checks, 70); assert.equal(report.productionDataTouched, false);
  assert.equal(report.fullPublicFileRuns, 2); assert.equal(report.fixtureDataReads, 201); assert.equal(report.strictFinishedScoreCases, 46);
  assert.equal(report.chunkedReaderBoundaryIsolated, true); assert.ok(report.actualChunkedReads > 0);
  const start = readiness.indexOf('  pushCheck(checks, "Pages scope cannot weaken server private-archive validation",');
  const end = readiness.indexOf('\n  const ', start); assert.ok(start > 0 && end > start);
  const accepts = body => { let accepted = null;
    vm.runInNewContext(readiness.slice(start, end), { checks: [], dataValidationScopes: { status: 0, body, stdout: '', stderr: '' },
      pushCheck: (_checks, _name, ok) => { accepted = ok; } }, { timeout: 1000 }); return accepted; };
  assert.equal(accepts(report), true);
  assert.equal(accepts({ ...report, chunkedReaderBoundaryIsolated: false }), false);
  assert.equal(accepts({ ...report, actualChunkedReads: 0 }), false);
});
check('actual fast result publication and runtime facade pass before signing', () => {
  const child = require('node:child_process').spawnSync(process.execPath, ['scripts/verifyFastResultPublication.cjs'],
    { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 180000, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const report = JSON.parse(child.stdout); assert.equal(report.ok, true);
  assert.ok(report.summary.checks >= 105); assert.equal(report.summary.failed, 0);
  assert.ok(report.checks.every(row => row.ok === true));
});
check('candidate observation prefix overflow stays bounded before signing', () => {
  const child = require('node:child_process').spawnSync(process.execPath, ['scripts/verifyCandidatePublicObservations.cjs'],
    { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const report = JSON.parse(child.stdout); assert.equal(report.ok, true);
  assert.equal(report.verifier, 'candidate-public-observations-v1'); assert.ok(report.checks.every(row => row.ok === true));
  assert.equal(report.productionWrites, 0); assert.equal(report.providerRequests, 0);
});
check('owned parallel complete hash cannot publish before successful thread exit', () => {
  const child = require('node:child_process').spawnSync(process.execPath, ['scripts/verifySelectedJsonParallel.cjs'],
    { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const report = JSON.parse(child.stdout); assert.equal(report.ok, true); assert.ok(report.checks.length >= 20);
  assert.equal(report.verifier, 'selected-json-parallel-full-v1'); assert.ok(report.checks.every(row => row.ok === true));
  assert.equal(report.productionWrites, 0);
});
const bundle=read('scripts/createReleaseBundle.cjs'),safety=read('scripts/verifyReleaseBundleSafety.cjs');
check('large-file foundation reader and regression are included in signed source', () => {
  for (const entry of ['server/chunkedJsonFile.cjs', 'scripts/verifyChunkedJsonFoundation.cjs']) {
    assert.ok(bundle.includes('"' + entry + '"')); assert.ok(safety.includes('"' + entry + '"'));
  }
  const child = require('node:child_process').spawnSync(process.execPath, ['scripts/verifyChunkedJsonFoundation.cjs'],
    { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 1024 * 1024 });
  assert.equal(child.status, 0, child.stderr || child.stdout);
  const report = JSON.parse(child.stdout);
  assert.equal(report.ok, true); assert.equal(report.verifier, 'chunked-json-foundation-v1');
  assert.ok(report.checks.every(row => row.ok === true));
  assert.equal(report.productionWrites, 0); assert.equal(report.providerRequests, 0);
  assert.ok(report.boundaryProof.bytes > require('node:buffer').constants.MAX_STRING_LENGTH);
  assert.equal(report.boundaryProof.readers, 5);
});
check('model gate exposes bounded failed names without changing admission or leaking rows',()=>{
  const start=readiness.indexOf('    const modelPromotionSummary =');
  const end=readiness.indexOf('\n    const ragNeutrality',start);assert.ok(start>=0&&end>start);
  const inspect=modelPromotion=>{let result=null;
    vm.runInNewContext(readiness.slice(start,end),{modelPromotion,checks:[],pushCheck:(_rows,name,ok,detail)=>{result={name,ok,detail};}},{timeout:1000});return result;};
  const input={status:1,body:{ok:false,summary:{gateStatus:'shadow'},checks:Array.from({length:25},()=>({name:'missing-audit',ok:false,payload:{private:'secret'}}))},stdout:'',stderr:''};
  const failed=inspect(input);assert.equal(failed.ok,false);assert.equal(failed.detail.failedChecks.length,20);
  assert.equal(JSON.stringify(failed).includes('secret'),false);
  assert.equal(inspect({...input,status:0,body:{ok:true,checks:[]}}).ok,true);
  assert.equal(inspect({...input,status:0}).ok,false);
  assert.equal(inspect({...input,body:{ok:true,checks:[]}}).ok,false);
});
// Catch the real producer/admin mismatch before reserving a sequence, without
// replaying the full deadline/SQLite suite or touching runtime state.
const deadlineResearchStatus = require('./captureCandidateProspectiveDeadline.cjs').deadlineOnlyResearchStatus;
const apiContract = read('scripts/verifyApiContracts.cjs');
const researchStart = apiContract.indexOf('      const challengerSuiteSerialized =');
const researchEnd = apiContract.indexOf('      const exclusionAuditAllowedKeys =', researchStart);
assert.ok(researchStart >= 0 && researchEnd > researchStart);
const acceptsResearch = candidateChallengerSuite => vm.runInNewContext(
  apiContract.slice(researchStart, researchEnd) + '\nchallengerSuiteIsSanitized;',
  { candidateChallengerSuite }, { timeout: 1000 });
const researchVersion = 'candidate-prospective-challenger-suite-audit-v1';
check('absent deadline research satisfies unchanged admin contract before signing', () => {
  const status = deadlineResearchStatus(null, researchVersion);
  assert.equal(acceptsResearch(status), true); assert.equal(status.available, false);
  assert.equal(status.chainValid, false); assert.equal(status.onlineEffect, false);
  assert.deepEqual(status.blockers, ['deadline-only-research-unavailable']);
});
check('legacy unavailable placeholder is normalized without rewriting prior status', () => {
  const prior = deadlineResearchStatus(null, researchVersion); delete prior.trials;
  const bytes = JSON.stringify(prior); assert.equal(acceptsResearch(prior), false);
  const next = deadlineResearchStatus(prior, researchVersion);
  assert.equal(acceptsResearch(next), true); assert.equal(JSON.stringify(prior), bytes);
  assert.deepEqual(next.blockers, prior.blockers); assert.equal(next.available, false);
});
check('deadline research deferral cannot repair malformed existing trial data', () => {
  const prior = { ...deadlineResearchStatus(null, researchVersion), trials: null, ok: false };
  const next = deadlineResearchStatus(prior, researchVersion);
  assert.equal(acceptsResearch(next), false); assert.equal(next.ok, false);
  assert.deepEqual(next.blockers, prior.blockers);
});
const evaluate=(overrides={})=>{
  let result=null;
  vm.runInNewContext(chunk,{scripts:pkg.scripts,verifyProduction:readiness,createReleaseBundle:bundle,verifyReleaseBundleSafety:safety,
    hasAll:(text,needles)=>needles.every(n=>text.includes(n)),pushCheck:(_phase,_name,ok)=>{assert.equal(result,null);result=ok;},...overrides},{timeout:1000});
  assert.equal(typeof result,'boolean');return result;
};
check('actual production plan gate accepts current exact reconciliation contract',()=>assert.equal(evaluate(),true));
check('actual production plan gate rejects stale count 21',()=>assert.equal(evaluate({verifyProduction:readiness.replaceAll('Number(fastResultGeneration.body?.checks) === 23','Number(fastResultGeneration.body?.checks) === 21')}),false));
for(const field of ['pairedReferenceSurvivesReconciliation','invalidPairSourceFailsBeforeAnyWrite']){
  check(`actual production plan gate rejects missing ${field}`,()=>assert.equal(evaluate({verifyProduction:readiness.replaceAll(field,'REMOVED_CONTRACT')}),false));
}
check('actual production plan gate rejects a missing signed reconciler',()=>assert.equal(evaluate({createReleaseBundle:bundle.replaceAll('"scripts/reconcileFastResultGeneration.cjs"','"omitted"')}),false));
check('bundle creation checks verifier contracts before sequence reservation',()=>{
  const preflight=bundle.indexOf('scripts/verifyReleaseVerifierContracts.cjs');
  const reservation=bundle.indexOf('const sequenceReservation = reserveReleaseSequence(');
  assert.ok(preflight>=0&&reservation>preflight);
});
check('Linux-only model seed behavior fails early before recovery and candidate construction',()=>{
  const shell=read('deploy/light-server/release-from-bundle.sh');
  const early=shell.indexOf('"$TRUSTED_SOURCE_DIR/scripts/verifyCandidateArtifactSeed.cjs"');
  const recovery=shell.indexOf('\ninitialize_release_recovery_snapshot\n');
  const build=shell.indexOf('log "create isolated build tree from trusted source"');
  assert.ok(early>=0&&early<recovery&&recovery<build);
  assert.ok(shell.slice(early,recovery).includes('exit 1; }'));
  const fixture=read('scripts/verifyCandidateArtifactSeed.cjs');
  for(const required of ['NODE_HOME=${quote(runtime)}','TRUSTED_SOURCE_DIR=${quote(trustedRoot)}',
    'valid-private-audit','seedPrivateModelAudit','unbound variable'])assert.ok(fixture.includes(required),required);
});
check('complete result admission dependency closure passes before signing', () => {
  const run = require('node:child_process').spawnSync(process.execPath,
    [path.join(root, 'scripts/verifyResultTimelineSemanticClosure.cjs')],
    { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 15000, maxBuffer: 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const result = JSON.parse(run.stdout);
  assert.equal(result.ok, true); assert.ok(result.checks.length >= 17);
  assert.ok(result.checks.every(row => row.ok === true));
  assert.equal(result.productionWrites, 0); assert.equal(result.providerRequests, 0);
  assert.notEqual(result.oldCommitment, result.newCommitment);
});
check('next revision declaration derives exact immutable source inputs before signing', () => {
  const result = require('./verifyCandidateTransitionDraft.cjs').run();
  assert.equal(result.ok, true); assert.ok(result.checks.length >= 17);
  assert.equal(result.productionWrites, 0); assert.equal(result.providerRequests, 0);
});
check('exact revision transition and its signed dependencies pass before sequence reservation',()=>{
  const result=require('./verifyCandidateReleaseRevisionTransition.cjs').run();
  assert.ok(result.checks>=27);
  for(const entry of ['deploy/light-server/candidate-revision-transition.json','scripts/verifyCandidateReleaseRevisionTransition.cjs']){
    assert.ok(bundle.includes(`"${entry}"`));
    assert.ok(safety.includes(`"${entry}"`));
  }
});
check('fixed hypothesis lineage survives competing retrospective winners before signing', () => {
  const result = require('./verifyCandidateRevisionLineage.cjs').verifyCandidateRevisionLineage();
  assert.equal(result.ok, true); assert.ok(result.checks >= 11);
});
check('incident-bound worker code repair retains failure and actual cutover gates', () => {
  const result=require('./verifyReleaseWorkerCodeRepair.cjs').verifyReleaseWorkerCodeRepair();
  assert.equal(result.ok,true);assert.ok(result.checks>=30);assert.equal(result.productionWrites,0);
});
check('reference index repair rejects unrelated faults, changed corpus and clipped journal before signing', () => {
  const file='tests/reference-index-repair-boundary.test.cjs';
  const child=require('node:child_process').spawnSync(process.execPath,['--test',file],
    {cwd:root,encoding:'utf8',windowsHide:true,timeout:30000,maxBuffer:1048576});
  assert.equal(child.status,0,child.stderr||child.stdout);assert.match(child.stdout,/# tests 45\b/);assert.match(child.stdout,/# skipped 0\b/);
  for(const source of [bundle,safety])assert(source.includes('"'+file+'"'),'signed index repair verifier absent');
});
const collectorEntries = ['scripts/releaseWorkerCodeRepair.cjs','scripts/verifyReleaseWorkerCodeRepair.cjs',
  'src/services/apiFootballDiagnostics.cjs', 'src/services/apiFootballDiagnostics.d.cts',
  'scripts/productionFixtureIsolationContract.cjs', 'scripts/verifyProductionFixtureIsolationContract.cjs',
  'scripts/verifyProductionFixtureIsolation.cjs',
  'scripts/readCandidatePublicObservations.cjs', 'scripts/verifyCandidatePublicObservations.cjs',
  'server/selectedJsonFullHashWorker.cjs', 'scripts/verifySelectedJsonParallel.cjs',
  'scripts/releasePrivateModelSeed.cjs', 'scripts/verifyReleasePrivateModelSeed.cjs',
  'scripts/verifyFrontendRuntimeAlternatives.cjs',
  'scripts/frontendReleaseInputs.cjs', 'scripts/prepareFrontendRelease.cjs', 'scripts/verifyFrontendReleaseInputs.cjs',
  'scripts/stopVerificationChild.cjs', 'scripts/verifyVerificationChildShutdown.cjs',
  'scripts/verifyResultTimelineSemanticClosure.cjs',
  'scripts/verifyCandidateTransitionDraft.cjs',
  'scripts/releaseWorkerPreflight.cjs', 'scripts/verifyReleaseWorkerPreflight.cjs',
  'scripts/releaseWorkspaceFreshness.cjs', 'scripts/verifyReleaseWorkspaceFreshness.cjs',
  'scripts/releaseProgress.cjs', 'scripts/checkReleaseProgress.cjs', 'scripts/verifyReleaseProgress.cjs',
  'scripts/staticVerificationReceipts.cjs', 'scripts/verifyStaticVerificationReceipts.cjs',
  'scripts/rootStaticVerificationAttestations.cjs', 'scripts/createRootStaticVerificationAttestations.cjs',
  'scripts/verifyRootStaticVerificationAttestations.cjs', 'scripts/verifyReleaseStaticAttestationIntegration.cjs',
  'scripts/releaseStageEvidence.cjs', 'scripts/verifyReleaseStageEvidence.cjs',
  'scripts/releaseStageShellBridge.cjs', 'scripts/verifyReleaseStageShellBridge.cjs',
  'scripts/releaseChangeClassification.cjs', 'scripts/verifyReleaseChangeClassification.cjs',
  'scripts/releaseArchiveSourceInventory.cjs', 'scripts/verifyReleaseArchiveSourceInventory.cjs',
  'scripts/releaseSigningTrust.cjs', 'scripts/verifyReleaseSigningTrust.cjs',
  'scripts/releaseSourceBaseline.cjs', 'scripts/verifyReleaseSourceBaseline.cjs',
  'scripts/verifyReleaseSourceBaselineIntegration.cjs',
  'scripts/frontendBuildEvidence.cjs', 'scripts/verifyFrontendBuildEvidence.cjs',
  'scripts/frontendBuildSandbox.cjs', 'scripts/verifyFrontendBuildSandbox.cjs',
  'scripts/frontendOverlayTransaction.cjs', 'scripts/verifyFrontendOverlayTransaction.cjs',
  'scripts/frontendRuntimeBoundary.cjs', 'scripts/verifyFrontendRuntimeBoundary.cjs',
  'server/staticFileResponse.cjs', 'scripts/verifyStaticFileResponseIdentity.cjs',
  'scripts/productionPlanSourceContracts.cjs', 'scripts/verifyProductionPlanSourceContracts.cjs',
  'scripts/data/production-plan-source-contracts.json',
  'scripts/apiFootballClockEvidence.cjs', 'scripts/verifyApiFootballClockEvidence.cjs',
  'scripts/verifyApiFootballDiagnostics.cjs', 'scripts/verifyCandidateArtifactSeed.cjs', 'scripts/verifyCandidateRevisionLineage.cjs',
  'scripts/verifyLegacyReferenceConflict.cjs', 'src/services/legacyReferenceConflict.ts', 'scripts/verifyFrozenArchiveAuthority.cjs',
  'scripts/frozenArchiveRestoration.cjs', 'scripts/data/frozen-archive-restoration.json',
  'scripts/releaseArchivePreflight.cjs', 'scripts/runReleaseArchivePreflight.cjs', 'scripts/verifyReleaseArchivePreflight.cjs',
  'scripts/verifyReleaseArchiveSuccessor.cjs', 'scripts/verifyReleaseArchiveSuccessorContracts.cjs',
  'scripts/data/archive-successor-lineage.json',
  'scripts/runReleaseWindowPreflight.cjs', 'scripts/verifyReleaseWindowPreflight.cjs',
  'scripts/verifyFrozenArchivePersistence.cjs', 'scripts/verifyFrozenArchiveRestoration.cjs',
  'scripts/verifyOfficialClubResults.cjs', 'scripts/syncOfficialClubResults.cjs', 'scripts/verifyOfficialClubReceiptClocks.cjs',
  'scripts/competitionModelContext.cjs', 'scripts/verifyCompetitionModelContext.cjs',
  'scripts/predictionExecutionCapture.cjs', 'scripts/verifyPredictionExecutionCapture.cjs', 'scripts/verifyDataGenerationPointerLockRace.cjs',
  'scripts/verifyDataGenerationEndToEnd.cjs',
  'scripts/openFootballObservationStore.cjs', 'scripts/auditOpenFootballCurrentSeason.cjs', 'scripts/verifyOpenFootballObservations.cjs',
  'scripts/openFootballResultReceiptIndex.cjs', 'scripts/verifyOpenFootballResultReceiptIndex.cjs',
  'scripts/openFootballObservationSchedule.cjs', 'scripts/runOpenFootballObservationSync.cjs',
  'scripts/verifyOpenFootballObservationSchedule.cjs', 'scripts/footballDataFixtureRetry.cjs',
  'src/services/predictionExecutionClock.cjs', 'scripts/verifyPredictionExecutionClock.cjs',
  'src/services/predictionRuntimeIdentity.cjs', 'scripts/replayPredictionCapture.cjs', 'scripts/verifyPredictionReplay.cjs'];
const requiredEntries = source => {
  const match = /const required(?:Release)?Entries = (\[[\s\S]*?\n\]);/.exec(source);
  assert.ok(match, 'required release-entry array must be explicit');
  const prebuilt = /const prebuiltDistBundleEntry = ("[^"\n]+");/.exec(source);
  assert.ok(prebuilt, 'prebuilt entry must be an explicit path');
  // Resolve the array's two existing constants from their real definitions.
  return vm.runInNewContext(match[1], { prebuiltDistBundleEntry: JSON.parse(prebuilt[1]), HISTORICAL_TRAINING_RELEASE_ENTRY:
    require('./historicalTrainingReleaseArtifact.cjs').HISTORICAL_TRAINING_RELEASE_ENTRY }, { timeout: 1000 });
};
const collectorDependenciesPresent = (creator, validator) => collectorEntries.every(entry =>
  requiredEntries(creator).includes(entry) && requiredEntries(validator).includes(entry));
check('collector and rehearsal dependencies are required by both actual archive gates', () => {
  assert.equal(collectorDependenciesPresent(bundle, safety), true);
  for (const entry of collectorEntries) assert.ok(fs.statSync(path.join(root, entry)).isFile(), entry);
});
for (const entry of collectorEntries) for (const side of ['creator', 'validator']) {
  check(`${side} gate rejects missing ${entry}`, () => {
    const missing = source => source.replace(`  "${entry}",\n`, '');
    assert.equal(collectorDependenciesPresent(side === 'creator' ? missing(bundle) : bundle,
      side === 'validator' ? missing(safety) : safety), false);
  });
}
const receiptMarker = '  pushCheck(checks, "official club receipt clocks follow complete responses and preserve newer evidence",';
const receiptStart = readiness.indexOf(receiptMarker);
const receiptEnd = readiness.indexOf('\n  const competitionContext', receiptStart);
assert.ok(receiptStart >= 0 && receiptEnd > receiptStart);
const receiptGate = body => {
  let result = null;
  vm.runInNewContext(readiness.slice(receiptStart, receiptEnd), { checks: [],
    clubResultReceipts: { status: 0, body, stderr: '' }, pushCheck: (_checks, _name, ok) => { result = ok; } }, { timeout: 1000 });
  return result;
};
const receiptProof = { ok: true, checks: 21, networkCalls: 0, productionDataTouched: false };
check('production receipt gate accepts complete isolated clock coverage', () => assert.equal(receiptGate(receiptProof), true));
for (const [name, bad] of Object.entries({ failed: { ok: false }, insufficient: { checks: 20 },
  network: { networkCalls: 1 }, productionWrite: { productionDataTouched: true } })) {
  check(`production receipt gate rejects ${name} proof`, () => assert.equal(receiptGate({ ...receiptProof, ...bad }), false));
}
const competitionStart = readiness.indexOf('  pushCheck(checks, "model competition weights ignore team labels and preserve executed context",');
const competitionEnd = readiness.indexOf('\n  const executionCapture', competitionStart);
assert.ok(competitionStart >= 0 && competitionEnd > competitionStart);
const competitionGate = (body, status = 0) => {
  let result = null;
  vm.runInNewContext(readiness.slice(competitionStart, competitionEnd), { checks: [],
    competitionContext: { status, body, stderr: '' }, pushCheck: (_checks, _name, ok) => { result = ok; } }, { timeout: 1000 });
  return result;
};
const competitionProof = { ok: true, checks: 16, productionWrites: 0 };
check('competition gate accepts actual isolated coverage', () => assert.equal(competitionGate(competitionProof), true));
for (const bad of [{ ok: false }, { checks: 15 }, { productionWrites: 1 }]) {
  check('competition gate rejects incomplete or writing proof ' + JSON.stringify(bad), () => assert.equal(competitionGate({ ...competitionProof, ...bad }), false));
}
check('competition gate rejects failed command even with success JSON', () => assert.equal(competitionGate(competitionProof, 1), false));
const executionStart = readiness.indexOf('  pushCheck(checks, "private prediction execution capture preserves exact inputs and never rewrites locked outputs",');
const executionEnd = readiness.indexOf('\n  const executionClock', executionStart);
assert.ok(executionStart >= 0 && executionEnd > executionStart);
const executionGate = (body, status = 0) => {
  let result = null;
  vm.runInNewContext(readiness.slice(executionStart, executionEnd), { checks: [],
    executionCapture: { status, body, stderr: '' }, pushCheck: (_checks, _name, ok) => { result = ok; } }, { timeout: 1000 });
  return result;
};
const executionProof = { ok: true, checks: 49, writerLockChecks: 9, retentionChecks: 18, realRetainedBatches: 513,
  retentionPolicyVersion: "prediction-capture-capacity-v2", productionDataTouched: false, providerRequests: 0 };
check('execution capture gate accepts actual boundary and storage cases', () => assert.equal(executionGate(executionProof), true));
for (const bad of [{ ok: false }, { checks: 48 }, { writerLockChecks: 8 }, { writerLockChecks: undefined }, { retentionChecks: 17 }, { realRetainedBatches: 512 },
  { retentionPolicyVersion: "prediction-capture-capacity-v1" }, { productionDataTouched: true }, { providerRequests: 1 }]) {
  check('execution gate rejects invalid evidence ' + JSON.stringify(bad), () => assert.equal(executionGate({ ...executionProof, ...bad }), false));
}
check('execution gate rejects command failure', () => assert.equal(executionGate(executionProof, 1), false));
const clockStart = readiness.indexOf('  pushCheck(checks, "prediction clock replays entire outputs without ignoring fields or forging observation times",');
const clockEnd = readiness.indexOf('\n  const predictionReplay', clockStart);
assert.ok(clockStart >= 0 && clockEnd > clockStart);
const clockGate = (body, status = 0) => {
  let result = null;
  vm.runInNewContext(readiness.slice(clockStart, clockEnd), { checks: [], executionClock: { status, body, stderr: '' },
    pushCheck: (_checks, _name, ok) => { result = ok; } }, { timeout: 1000 });
  return result;
};
const clockProof = { ok: true, checks: 14, productionDataTouched: false, providerRequests: 0, fullOutputFieldsIgnored: 0 };
check('clock gate accepts full-output replay without field exclusions', () => assert.equal(clockGate(clockProof), true));
for (const bad of [{ ok: false }, { checks: 13 }, { productionDataTouched: true }, { providerRequests: 1 }, { fullOutputFieldsIgnored: 1 }]) {
  check('clock gate rejects invalid proof ' + JSON.stringify(bad), () => assert.equal(clockGate({ ...clockProof, ...bad }), false));
}
check('clock gate rejects command failure', () => assert.equal(clockGate(clockProof, 1), false));
const replayStart = readiness.indexOf('  pushCheck(checks, "independent prediction replay requires exact executable runtime and rejects corrupt records",');
const replayEnd = readiness.indexOf('\n  const localServerOwnership', replayStart);
assert.ok(replayStart >= 0 && replayEnd > replayStart);
const replayGate = (body, status = 0) => {
  let result = null;
  vm.runInNewContext(readiness.slice(replayStart, replayEnd), { checks: [], predictionReplay: { status, body, stderr: '' },
    pushCheck: (_checks, _name, ok) => { result = ok; } }, { timeout: 1000 });
  return result;
};
const replayProof = { ok: true, checks: 13, independentChildRuns: 1, productionDataTouched: false, providerRequests: 0, fullOutputFieldsIgnored: 0 };
check('independent replay gate accepts complete child-process proof', () => assert.equal(replayGate(replayProof), true));
for (const bad of [{ ok: false }, { checks: 12 }, { independentChildRuns: 0 }, { productionDataTouched: true }, { providerRequests: 1 }, { fullOutputFieldsIgnored: 1 }]) {
  check('independent replay gate rejects invalid proof ' + JSON.stringify(bad), () => assert.equal(replayGate({ ...replayProof, ...bad }), false));
}
check('independent replay gate rejects command failure', () => assert.equal(replayGate(replayProof, 1), false));
const lifecycleStart = readiness.indexOf('    pushCheck(checks, "match detail lifecycle artifact",');
const lifecycleEnd = readiness.indexOf('\n    const predictionMetricSemantics', lifecycleStart);
assert.ok(lifecycleStart >= 0 && lifecycleEnd > lifecycleStart);
const lifecycleGate = (body, status = 0) => {
  let result;
  vm.runInNewContext(readiness.slice(lifecycleStart, lifecycleEnd), { checks: [],
    matchDetailLifecycle: { status, body, stdout: '', stderr: '' },
    pushCheck: (_checks, _name, ok) => { result = ok; } }, { timeout: 1000 });
  return result;
};
const lifecycleProof = { ok: true, checks: Array.from({length:24}, (_, i) => ({
  name: i === 0 ? 'isolated SSR collector alias executes the real diagnostics module' : `existing check ${i}`, ok: true })) };
check('lifecycle gate requires actual shared collector execution', () => assert.equal(lifecycleGate(lifecycleProof), true));
for (const bad of [{ok:false}, {checks:[]}, {checks:lifecycleProof.checks.slice(0,23)},
  {checks:lifecycleProof.checks.map(c=>({...c, name:'unrelated'}))},
  {checks:lifecycleProof.checks.map((c,i)=>i===0?{...c,ok:false}:c)}]) {
  check('lifecycle gate rejects absent or failing alias proof', () => assert.equal(lifecycleGate({...lifecycleProof,...bad}), false));
}
check('lifecycle gate rejects child failure', () => assert.equal(lifecycleGate(lifecycleProof,1),false));
const generationStart = readiness.indexOf('    pushCheck(checks, "buffered generation preserves canonical identity and isolated publication behavior",');
const generationEnd = readiness.indexOf('\n    const selectedJson', generationStart);
assert.ok(generationStart >= 0 && generationEnd > generationStart);
const generationGate = (body, status = 0) => {
  let result;
  vm.runInNewContext(readiness.slice(generationStart, generationEnd), { checks: [],
    generationCompatibility: { status, body, stdout: '', stderr: '' },
    pushCheck: (_checks, _name, ok) => { result = ok; } }, { timeout: 1000 });
  return result;
};
const generationProof = { ok: true, version: 'buffered-generation-compatibility-v1', checks: 125, bufferedCompatibilityChecks: 125, defaultServerDataTouched: false };
check('generation gate accepts complete isolated compatibility coverage', () => assert.equal(generationGate(generationProof), true));
for (const bad of [{ ok: false }, { version: 'unrelated-test' }, { checks: 124 }, { bufferedCompatibilityChecks: 124 },
  { bufferedCompatibilityChecks: undefined }, { defaultServerDataTouched: true }, { defaultServerDataTouched: undefined }]) {
  check('generation gate rejects incomplete or writing proof ' + JSON.stringify(bad), () => assert.equal(generationGate({ ...generationProof, ...bad }), false));
}
check('generation gate rejects child failure', () => assert.equal(generationGate(generationProof, 1), false));
const communityStart = readiness.indexOf('    pushCheck(checks, "community raw receipts preserve first clocks and cannot publish predictions",');
const communityEnd = readiness.indexOf('\n    const generationCompatibility', communityStart);
assert.ok(communityStart >= 0 && communityEnd > communityStart);
const communityGate = (body, status = 0) => {
  let result;
  vm.runInNewContext(readiness.slice(communityStart, communityEnd), { checks: [],
    communityObservations: { status, body, stdout: '', stderr: '' },
    pushCheck: (_checks, _name, ok) => { result = ok; } }, { timeout: 1000 });
  return result;
};
const communityProof = { ok: true, checks: 51, providerRequests: 0, productionDataTouched: false };
check('community gate requires isolated durable receipt proof', () => assert.equal(communityGate(communityProof), true));
for (const bad of [{ ok: false }, { checks: 50 }, { providerRequests: 1 }, { productionDataTouched: true }]) {
  check('community gate rejects invalid receipt evidence ' + JSON.stringify(bad), () => assert.equal(communityGate({ ...communityProof, ...bad }), false));
}
check('community gate rejects command failure', () => assert.equal(communityGate(communityProof, 1), false));
const scheduleStart = readiness.indexOf('    pushCheck(checks, "community receipt schedule is isolated, bounded and outside base publication",');
const scheduleEnd = readiness.indexOf('\n    const communityObservations', scheduleStart);
assert.ok(scheduleStart >= 0 && scheduleEnd > scheduleStart);
const scheduleGate = (body, status = 0) => {
  let result;
  vm.runInNewContext(readiness.slice(scheduleStart, scheduleEnd), { checks: [],
    communitySchedule: { status, body, stdout: '', stderr: '' },
    pushCheck: (_checks, _name, ok) => { result = ok; } }, { timeout: 1000 });
  return result;
};
const scheduleProof = { ok: true, verifier: 'openfootball-observation-schedule-v1', providerRequests: 0, productionDataTouched: false,
  checks: Array.from({ length: 17 }, (_, i) => ({ name: i === 0 ? 'actual worker wiring keeps research step outside base-publication inputs' : `check-${i}`, ok: true })) };
check('community scheduling gate accepts isolated complete wiring evidence', () => assert.equal(scheduleGate(scheduleProof), true));
for (const bad of [{ ok: false }, { verifier: 'unrelated' }, { providerRequests: 1 }, { productionDataTouched: true },
  { checks: scheduleProof.checks.slice(0, 16) }, { checks: scheduleProof.checks.map(c => ({ ...c, name: 'unrelated' })) },
  { checks: scheduleProof.checks.map(c => ({ ...c, ok: false })) }]) {
  check('community scheduling gate rejects incomplete evidence', () => assert.equal(scheduleGate({ ...scheduleProof, ...bad }), false));
}
check('community scheduling gate rejects failed child', () => assert.equal(scheduleGate(scheduleProof, 1), false));
const resultStart = readiness.indexOf('    pushCheck(checks, "community result clocks require actual qualifying receipts and immutable as-of replay",');
const resultEnd = readiness.indexOf('\n    const communitySchedule', resultStart);
assert.ok(resultStart >= 0 && resultEnd > resultStart);
const resultGate = (body, status = 0) => {
  let result;
  vm.runInNewContext(readiness.slice(resultStart, resultEnd), { checks: [],
    communityResultReceipts: { status, body, stdout: '', stderr: '' },
    pushCheck: (_checks, _name, ok) => { result = ok; } }, { timeout: 1000 });
  return result;
};
const resultNames = ['appended future evidence does not alter historical index hash or rows',
  'same-day source score remains quarantined even when queried a week later'];
const resultProof = { ok: true, verifier: 'openfootball-result-receipt-index-v1', providerRequests: 0, productionDataTouched: false,
  checks: Array.from({ length: 17 }, (_, i) => ({ name: resultNames[i] || `check-${i}`, ok: true })) };
check('result receipt gate accepts bounded as-of and quarantine evidence', () => assert.equal(resultGate(resultProof), true));
for (const bad of [{ ok: false }, { verifier: 'unrelated' }, { providerRequests: 1 }, { productionDataTouched: true },
  { checks: resultProof.checks.slice(0, 16) }, { checks: resultProof.checks.map(c => ({ ...c, name: 'unrelated' })) },
  { checks: resultProof.checks.map(c => ({ ...c, ok: false })) }]) {
  check('result receipt gate rejects incomplete evidence', () => assert.equal(resultGate({ ...resultProof, ...bad }), false));
}
check('result receipt gate rejects failed child', () => assert.equal(resultGate(resultProof, 1), false));
const diagnosticStart = readiness.indexOf('    pushCheck(checks, "collector diagnostics preserve privacy and frozen-decision separation",');
const diagnosticEnd = readiness.indexOf('\n    const wikidataCandidates', diagnosticStart);
assert.ok(diagnosticStart >= 0 && diagnosticEnd > diagnosticStart);
const diagnosticGate = (body, status = 0) => {
  let result;
  vm.runInNewContext(readiness.slice(diagnosticStart, diagnosticEnd), { checks: [],
    collectorDiagnostics: { status, body, stdout: '', stderr: '' },
    pushCheck: (_checks, _name, ok) => { result = ok; } }, { timeout: 1000 });
  return result;
};
const diagnosticProof = { ok: true, checks: 43, fixtureAccessChecks: 19, productionDataWritten: false };
check('collector diagnostic gate requires date-access integration and privacy proof', () => assert.equal(diagnosticGate(diagnosticProof), true));
for (const bad of [{ ok: false }, { checks: 42 }, { fixtureAccessChecks: 18 }, { fixtureAccessChecks: undefined }, { productionDataWritten: true }]) {
  check('collector diagnostic gate rejects incomplete date-access proof', () => assert.equal(diagnosticGate({ ...diagnosticProof, ...bad }), false));
}
check('collector diagnostic gate rejects failed child', () => assert.equal(diagnosticGate(diagnosticProof, 1), false));
check('worker early rejection has behavioral and serialized read-only coverage',()=>{
  const result=require('./verifyReleaseWorkerPreflight.cjs').verifyReleaseWorkerPreflight();
  assert.equal(result.ok,true);assert.ok(result.checks>=20);assert.equal(result.productionWrites,0);
});
const selectionLabel='multi-factor recommendation gate is time ordered and shadow-safe';
const selectionPosition=coverage.indexOf(selectionLabel);
const selectionChunk=coverage.slice(coverage.lastIndexOf('  pushCheck(',selectionPosition),coverage.indexOf('\n  pushCheck(',selectionPosition));
const selectionSources={modelBacktest:'scripts/runModelBacktest.cjs',modelStrategy:'scripts/optimizePredictionStrategy.cjs',
  verifyRecommendationEligibility:'scripts/verifyRecommendationEligibility.cjs',verifyBetSlipRecommendationGate:'scripts/verifyBetSlipRecommendationGate.cjs',
  verifyPredictionFeatureAsOf:'scripts/verifyPredictionFeatureAsOf.cjs',verifyServerRecommendationBoundary:'scripts/verifyServerRecommendationBoundary.cjs',
  verifyLiveRecommendationLayer:'scripts/verifyLiveRecommendationLayer.cjs'};
const selectionContext=Object.fromEntries(Object.entries(selectionSources).map(([name,file])=>[name,read(file)]));
const selectionGate=(overrides={},source=selectionChunk)=>{
  let passed=null;vm.runInNewContext(source,{...selectionContext,
    modelEvaluation:{recommendationSelection:{gate:{eligible:false}}},formalStrategy:{recommendationSelection:{status:'shadow-only',hardMaxSp:null,directionSwitchByLowerSp:false}},
    hasAll:(value,needles)=>needles.every(needle=>value.includes(needle)),pushCheck:(_phase,_name,ok)=>{passed=ok;},...overrides},{timeout:1000});return passed;
};
check('actual selection coverage accepts stable policy ID with valid synthetic artifact gates',()=>assert.equal(selectionGate(),true));
check('original r707 stale-description failure reproduced without running deployment',()=>{
  const old=selectionChunk.replace('model-only-input-sufficiency-v2','model-only BEST rows keep a visible cold-start reference while formal eligibility fails closed');
  assert.equal(selectionGate({},old),false);
});
check('renaming descriptive text does not invalidate policy coverage',()=>assert.equal(selectionGate({verifyRecommendationEligibility:
  selectionContext.verifyRecommendationEligibility.replace('model-only BEST rows withhold insufficient inputs while auditable model-only references remain available','A renamed human-readable explanation')}),true));
check('missing stable policy declaration rejects coverage',()=>assert.equal(selectionGate({verifyRecommendationEligibility:
  selectionContext.verifyRecommendationEligibility.replaceAll('model-only-input-sufficiency-v2','missing-contract')}),false));
check('actual shadow artifact restriction remains mandatory',()=>assert.equal(selectionGate({modelEvaluation:{recommendationSelection:{gate:{eligible:true}}}}),false));
const eligibilityPosition=readiness.indexOf('pushCheck(checks, "official recommendation eligibility"');
const eligibilityChunk=readiness.slice(eligibilityPosition,readiness.indexOf('\n\n    const externalOddsReference',eligibilityPosition));
const eligibilityGate=(body,status=0)=>{let passed=null;vm.runInNewContext(eligibilityChunk,{checks:[],recommendationComparison:{},
  recommendationEligibility:{status,body,stdout:'',stderr:''},pushCheck:(_checks,_name,ok)=>{passed=ok;}},{timeout:1000});return passed;};
const contractProof={ok:true,policyContracts:{'model-only-input-sufficiency-v2':true}};
check('readiness requires actual successful named behavioral evidence',()=>assert.equal(eligibilityGate(contractProof),true));
for(const body of [{ok:true},{...contractProof,ok:false},{ok:true,policyContracts:{'model-only-input-sufficiency-v2':false}}])
  check('readiness rejects missing/failed policy evidence despite text presence',()=>assert.equal(eligibilityGate(body),false));
check('readiness rejects failed verifier process even with named pass',()=>assert.equal(eligibilityGate(contractProof,1),false));
const modelOnlySource=selectionContext.verifyRecommendationEligibility;
const policyStart=modelOnlySource.indexOf('check("model-only BEST rows withhold');
const policyChunk=modelOnlySource.slice(policyStart,modelOnlySource.indexOf('\ncheck("no model-only row is actionable"',policyStart));
const policyFixture=(row)=>{let result=null;vm.runInNewContext(policyChunk,{regeneratedBestRows:[row],modelOnlyMatches:[{}],
  check:(_name,ok,_details,contractId)=>{result={ok,contractId};}},{timeout:1000});return result;};
const coldRow={inputSufficiency:{sufficient:false},prediction:{recommendationAction:'reference',odds:0,resultStatus:'PENDING',recommendationTier:'input-insufficient-watch',tipCode:'WATCH'}};
check('named policy comes from actual no-input behavior',()=>assert.equal(policyFixture(coldRow).ok,true));
check('named policy rejects fabricated cold-start direction',()=>assert.equal(policyFixture({...coldRow,prediction:{...coldRow.prediction,tipCode:'1'}}).ok,false));
check('named policy preserves auditable model-only reference',()=>assert.equal(policyFixture({inputSufficiency:{sufficient:true},prediction:{...coldRow.prediction,recommendationTier:'model-only-watch',tipCode:'X'}}).ok,true));
for(const mutation of [{recommendationAction:'recommend'},{odds:2.5},{resultStatus:'WON'}])
  check('named policy rejects formal/executable/settled fixture',()=>assert.equal(policyFixture({...coldRow,prediction:{...coldRow.prediction,...mutation}}).ok,false));
check('behavioral result is emitted under a stable non-display ID',()=>assert.equal(policyFixture(coldRow).contractId,'model-only-input-sufficiency-v2'));
check('complete archive preflight behaviors pass before signing',()=>{
  const result=require('./verifyReleaseArchivePreflight.cjs').verifyReleaseArchivePreflight();
  assert.equal(result.ok,true);assert.ok(result.checks.length>=17);assert.equal(result.productionWrites,0);
});
check('exact archive successor candidate and final contracts pass before signing',()=>{
  const result=require('./verifyReleaseArchiveSuccessorContracts.cjs').verifyReleaseArchiveSuccessorContracts();
  assert.equal(result.ok,true);assert.ok(result.checks>=12);assert.equal(result.productionWrites,0);
});
check('online archive preflight precedes sequence reservation and frontend build',()=>{
  const probe=bundle.indexOf('require("./runReleaseArchivePreflight.cjs").runLiveArchivePreflight()');
  assert.ok(probe>=0&&probe<bundle.indexOf('const sequenceReservation = reserveReleaseSequence('));
  assert.ok(probe<bundle.indexOf('const frontendBuild = spawnSync('));
  assert.ok(bundle.includes('if (process.env.RELEASE_DEPLOY_KEY)'));
});
check('deployment rechecks archives before local clone and upload',()=>{
  const client=read('scripts/deployReleaseBundle.cjs');
  const probe=client.indexOf('require("./runReleaseArchivePreflight.cjs").runLiveArchivePreflight()');
  assert.ok(probe>=0&&probe<client.indexOf('const localCloneVerifier = runCommand('));
  const upload=client.indexOf('for (const artifact of (activateOnly ? [] : uploads))');
  assert.ok(upload>0 && probe<upload);
});
check('read-only release window preparation and actual entrypoint routing pass before signing',()=>{
  const result=require('./verifyReleaseWindowPreflight.cjs').verifyReleaseWindowPreflight();
  assert.equal(result.ok,true);assert.ok(result.checks.length>=31 && result.checks.every(row=>row.ok));
  assert.equal(result.productionWrites,0);assert.equal(result.networkCalls,0);
});
check('all release entrypoints share tested workspace freshness before signing',()=>{
  const report=require('./verifyReleaseWorkspaceFreshness.cjs').verifyReleaseWorkspaceFreshness();
  assert.equal(report.ok,true);assert.ok(report.checks.length>=12);
  assert.equal(report.productionWrites,0);assert.equal(report.networkCalls,0);
});
check('read-only release progress cannot imply live acceptance or repeat deployment',()=>{
  const report=require('./verifyReleaseProgress.cjs').verifyReleaseProgress();
  assert.equal(report.ok,true);assert.ok(report.checks.length>=21);
  assert.equal(report.productionWrites,0);assert.equal(report.networkCalls,0);
});
check('frontend preparation inputs preserve dual identity and fail closed before signing',()=>{
  const run = require('node:child_process').spawnSync(process.execPath,['scripts/verifyFrontendReleaseInputs.cjs'],
    {cwd:root,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:1024*1024});
  assert.equal(run.status,0,run.stderr); const report=JSON.parse(run.stdout);
  assert.equal(report.ok,true); assert.ok(report.checks.length>=29 && report.checks.every(row=>row.ok));
  assert.equal(report.productionWrites,0); assert.equal(report.networkRequests,0); assert.equal(report.realSequencesConsumed,0);
});
check('verifier shutdown observes close and cancels losing timers before signing',()=>{
  const result=require('node:child_process').spawnSync(process.execPath,['scripts/verifyVerificationChildShutdown.cjs'],
    {cwd:root,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:1024*1024});
  assert.equal(result.status,0,result.stderr); const report=JSON.parse(result.stdout);
  assert.equal(report.ok,true); assert.ok(report.checks.length>=(process.platform==='linux'?13:12) && report.checks.every(row=>row.ok));
  assert.equal(report.nativeForcedShutdownTested,process.platform==='linux');
  assert.equal(report.productionWrites,0);
});
check('private model reuse retains exact SQLite audit through export before signing',()=>{
  const report=require('./verifyReleasePrivateModelSeed.cjs').run();
  assert.equal(report.ok,true); assert.ok(report.checks.length>=16 && report.checks.every(row=>row.ok));
  assert.equal(report.productionWrites,0); assert.equal(report.providerRequests,0);
  assert.equal(report.nativeSymlinksTested,process.platform==='linux');
});
check('static receipt input scopes and failure behavior pass before signing',()=>{
  const result=require('node:child_process').spawnSync(process.execPath,['scripts/verifyStaticVerificationReceipts.cjs'],
    {cwd:root,encoding:'utf8',windowsHide:true,timeout:15000,maxBuffer:1024*1024});
  assert.equal(result.status,0,result.stderr);
  const report=JSON.parse(result.stdout);
  assert.equal(report.ok,true);assert.ok(report.checks.length>=42);
  assert.equal(report.productionWrites,0);
  assert.equal(pkg.scripts['verify:static-receipts'],'node scripts/verifyStaticVerificationReceipts.cjs');
});
for (const [entry, script, minimum] of [
  ['verifyRootStaticVerificationAttestations.cjs', 'root-static-attestations', 39],
  ['verifyReleaseStaticAttestationIntegration.cjs', 'release-static-attestation-integration', 8],
  ['verifyReleaseStageEvidence.cjs', 'release-stage-evidence', 25],
  ['verifyReleaseStageShellBridge.cjs', 'release-stage-shell-bridge', 8],
  ['verifyReleaseChangeClassification.cjs', 'release-change-classification', 36],
  ['verifyReleaseArchiveSourceInventory.cjs', 'release-archive-source-inventory', 8],
  ['verifyReleaseSigningTrust.cjs', 'release-signing-trust', 12],
  ['verifyReleaseSourceBaseline.cjs', 'release-source-baseline', 16],
  ['verifyReleaseSourceBaselineIntegration.cjs', 'release-source-baseline-integration', 11],
  ['verifyFrontendBuildEvidence.cjs', 'frontend-build-evidence', 17],
  ['verifyFrontendBuildSandbox.cjs', 'frontend-build-sandbox', 8],
  ['verifyFrontendRuntimeBoundary.cjs', 'frontend-runtime-boundary', 10],
  ['verifyFrontendReleaseAuthorization.cjs', 'frontend-release-authorization', 23],
  ['verifyFrontendSourceBundle.cjs', 'frontend-source-bundle', 23],
  ['verifyFrontendInstalledRuntime.cjs', 'frontend-installed-runtime', 12],
  ['verifyFrontendReleaseIdentity.cjs', 'frontend-release-identity', 19],
  ['verifyFrontendReleaseConsumers.cjs', 'frontend-release-consumers', 7],
  ['verifyFrontendReleaseEntrypoints.cjs', 'frontend-release-entrypoints', 14],
  ['verifyStaticFileResponseIdentity.cjs', 'static-file-response-identity', 19],
]) check(`release execution contract passes before signing: ${entry}`, () => {
  const systemdOnly = entry === 'verifyFrontendInstalledRuntime.cjs' && process.platform === 'win32';
  // The installed-runtime fixture exercises root-only POSIX ownership cases.
  // Other verifiers keep the checkout owner's identity and source ownership.
  const rootFixture = entry === 'verifyFrontendInstalledRuntime.cjs' && process.platform === 'linux' && process.getuid() !== 0;
  const verifierArgs = [`scripts/${entry}`, ...(systemdOnly ? ['--systemd-contracts-only'] : [])];
  const run = require('node:child_process').spawnSync(rootFixture ? '/usr/bin/sudo' : process.execPath,
    rootFixture ? ['-n', process.execPath, ...verifierArgs] : verifierArgs,
    { cwd: root, encoding: 'utf8', windowsHide: true,
      timeout: entry === 'verifyFrontendRuntimeBoundary.cjs' ? 300000 : 30000, maxBuffer: 2 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const report = JSON.parse(run.stdout);
  const rows = Array.isArray(report.checks) ? report.checks : report.results;
  assert.equal(report.ok, true); assert.ok(Array.isArray(rows) && rows.length >= (systemdOnly ? 3 : minimum));
  if (typeof report.checks === 'number') assert.equal(report.checks, rows.length);
  assert.ok(rows.every(row => row.ok === true));
  if (entry === 'verifyFrontendReleaseConsumers.cjs') {
    assert.equal(report.fullRecoveryRouting?.cases, 13);
    assert.equal(report.fullRecoveryRouting?.assertions, 37);
  }
  if (entry === 'verifyFrontendInstalledRuntime.cjs') {
    assert.equal(report.productionWrites, 0);
    if (systemdOnly) {
      assert.equal(report.verifier, 'frontend-installed-systemd-contracts-v1');
      assert.equal(report.checks, 7);
      assert.equal(report.verificationScope, 'systemd-vm-contracts-only');
      assert.equal(report.platform, 'win32');
      assert.equal(report.linuxFilesystemProof, false);
      assert.equal(report.fullInstalledRuntimeProofRequired, true);
      assert.equal(report.signingEligible, false);
      assert.equal(report.realSystemdExecuted, false);
      assert.equal(report.transportMocked, true);
    } else {
      assert.equal(process.platform, 'linux', 'complete installed runtime fixture requires Linux');
      assert.equal(report.platform, 'linux');
      assert.equal(report.verificationScope, 'installed-runtime-filesystem-fixture');
      assert.equal(report.linuxFilesystemProof, true);
      assert.equal(report.fixtureOnly, true);
      assert.equal(report.systemdContracts?.ok, true);
      assert.ok(report.systemdContracts.checks >= 5);
      assert.ok(report.systemdContracts.results.every(row => row.ok === true));
      assert.ok(report.checks >= 13);
      assert.equal(report.alternatives?.ok, true);
      assert.equal(report.alternatives.linuxFilesystemProof, true);
      assert.equal(report.alternatives.productionWrites, 0);
      assert.ok(report.alternatives.checks >= 7);
      assert.ok(report.alternatives.results.every(row => row.ok === true));
    }
  }
  assert.equal(pkg.scripts[`verify:${script}`], `node scripts/${entry}`);
});
check('production verification still executes unknown or unconfigured checks and drains stdout',()=>{
  assert.ok(readiness.includes('execute: () => runLocalJsonFresh(args, env)'));
  assert.ok(readiness.includes('childProcess.on("close", (code, signal) =>'));
  assert.ok(!readiness.includes('childProcess.on("exit", (code, signal) =>'));
  for(const entry of ['scripts/verifyApiContracts.cjs','scripts/verifyModelPromotionGate.cjs',
    'scripts/verifyProductionPlanCoverage.cjs','scripts/verifyFastResultProductionClone.cjs'])
    assert.equal(require('./staticVerificationReceipts.cjs').collectInputs(root,[entry]),null);
});
check('actual production-plan source predicates pass before reserving a release sequence',()=>{
  const report=require('./verifyProductionPlanSourceContracts.cjs').verifyProductionPlanSourceContracts();
  assert.equal(report.ok,true);assert.ok(report.actualSourceChecks>=73);
  assert.equal(report.productionWrites,0);assert.equal(report.providerRequests,0);
  assert.equal(pkg.scripts['verify:plan-source-contracts'],'node scripts/verifyProductionPlanSourceContracts.cjs');
});
console.log(JSON.stringify({ok:true,verifier:'release-verifier-contracts-v1',checks,productionDataTouched:false},null,2));
