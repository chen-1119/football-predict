'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const repair = require('../scripts/releaseWorkerCodeRepair.cjs');
const builder = require('../scripts/buildR946WorkerCodeRepairAuthorization.cjs');

function example() {
  const failure = {
    "ok": false,
    "code": "POSTGRES_RESULT_ONLY_REVIEW_CONFLICT_UNSAFE",
    "error": "Existing stable review id is not a safe result-only canonical rebase",
    "reviewId": "review:ee117e7d2dec1207d19094a4488a8ba3c5978f73847c96a58a97d464cfda85bc",
    "existingMatchId": "fivehundred_2043124",
    "incomingMatchId": "sporttery_2043124",
    "existingObservationId": "result:9f2cf986122e5705c3a8e320055f58e4f50b6339ebe99507cf3db15d663603ca",
    "incomingObservationId": "result:6752fe76d62293b5144f1dec36184f37963b6d8465325ceeb476c0830c8c3434",
    "existingIdentity": {
      "sourceMatchId": "2043124",
      "eventVersion": "2026-11-29T15:15:00.000Z",
      "resultIdentity": "1:5|sporttery:official-api",
      "observedAt": "2026-12-01T08:56:58.142Z",
      "settledAt": "2026-12-01T08:56:58.142Z"
    },
    "incomingIdentity": {
      "sourceMatchId": "2043124",
      "eventVersion": "2026-11-29T15:15:00.000Z",
      "resultIdentity": "1:5|sporttery:official-api",
      "observedAt": "2026-12-12T15:40:13.438Z",
      "settledAt": "2026-12-12T15:40:13.438Z"
    }
  };
  const raw = JSON.stringify(failure, null, 2);
  const incident = {
    workerMainPid:'2101', workerStartedAt:'2026-12-03T10:00:00.000Z',
    cycleStartedAt:'2026-12-12T16:00:00.000Z', cycleFinishedAt:'2026-12-12T16:12:00.000Z',
    journalPid:'2102', journalTimestampUs:String(Date.parse('2026-12-12T16:11:58.000Z') * 1000),
    journalMessageSha256:crypto.createHash('sha256').update(raw).digest('hex'), failure
  };
  const worker={serviceAfter:{MainPID:incident.workerMainPid, ExecMainStartTimestamp:incident.workerStartedAt},
    status:{lastCycle:{startedAt:incident.cycleStartedAt,finishedAt:incident.cycleFinishedAt}}};
  const rows=(f,us=incident.journalTimestampUs)=>JSON.stringify(f,null,2).split('\n').map(message=>({
    unit:'football-sync-worker.service',pid:incident.journalPid,timestampUs:us,timestampMs:Number(us)/1000,message
  }));
  return {incident,worker,rows};
}
test('R946 accepts the bound frame, never a partial, mixed or unrelated official result',()=>{
  const {incident,worker,rows}=example();
  const check=journal=>repair.repeatedR946AliasIncident(incident,worker,journal);
  const valid=rows(incident.failure);
  check(valid);
  assert.throws(()=>check(valid.slice(1)));
  for(const key of ['pid','unit','timestampUs','message']) {
    const mixed=structuredClone(valid);
    mixed[3][key]+='0';
    assert.throws(()=>check(mixed));
  }
  for(const key of ['reviewId','existingMatchId','incomingMatchId','incomingObservationId','existingObservationId']) {
    assert.throws(()=>check(rows({...incident.failure,[key]:'changed'})));
  }
  const next=structuredClone(incident.failure);
  next.incomingIdentity.observedAt=next.incomingIdentity.settledAt='2026-12-12T16:03:00.000Z';
  assert.throws(()=>check(rows(next)));
  worker.status.lastCycle={startedAt:'2026-12-12T16:13:00.000Z',finishedAt:'2026-12-12T16:33:00.000Z'};
  const us=String(Date.parse('2026-12-12T16:32:55.000Z')*1000);
  check(rows(next,us));
  next.incomingIdentity.resultIdentity='1:4|sporttery:official-api';
  assert.throws(()=>check(rows(next,us)));
  next.incomingIdentity.resultIdentity=incident.failure.incomingIdentity.resultIdentity;
  next.incomingIdentity.observedAt=next.incomingIdentity.settledAt='2026-12-10T16:03:00.000Z';
  assert.throws(()=>check(rows(next,us)));
});
test('R946 probe carries its validators and never accepts an R945 authorization',()=>{
  const code=builder.buildR946ObservationProbe();
  assert(code.includes('validateR946AliasIncident'));
  assert(code.includes('assertR946AliasJournal'));
  assert.notEqual(repair.R946_BASE_RUNTIME_SHA256,repair.R945_BASE_RUNTIME_SHA256);
  assert.throws(()=>repair.validateWorkerCodeRepairAuthorization({
    version:'worker-code-repair-v15',baseRuntimeSha256:repair.R945_BASE_RUNTIME_SHA256
  }));
  assert.deepEqual(Object.keys(builder.R946_BASELINE_TARGET_HASHES),repair.R946_REPAIR_TARGETS);
});
