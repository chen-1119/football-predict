'use strict';
const m=require('../../src/services/leagueBaselineModel.cjs');
const maker=require('../../src/services/leagueBaselineRecommendation.cjs');
const registry=require('../leagueBaselineRegistry.cjs');
const {verifyRow}=require('../postgresPrivateModelArtifactStore.cjs');
const {Repository}=require('./repository.cjs');
const {loadCollectorTrustRegistry}=require('../../src/services/collectorAttestation.cjs');
const {readLiveOfficialSnapshot}=require('./liveOfficialHandicap.cjs');
const {day}=require('../../src/services/publishedForecastPolicy.cjs');
const ns=require('../../src/services/prematchV3Clock.cjs').epochNanoseconds;
const code=e=>/^LEAGUE_MODEL_[A-Z_]+$/.test(e?.code||'')?e.code:'LEAGUE_MODEL_CYCLE_FAILED';
// Only expose fixed labels in the optional match-day diagnostic. A cycle can
// check an existing forecast again after sales close, so these are observations
// of this pass, never publication or settlement counts.
const checkLabels=new Map([
  ['LEAGUE_MODEL_PROSPECTIVE_NOT_OPEN','not-open'],
  ['LEAGUE_MODEL_BEFORE_OPENING','before-opening'],
  ['LEAGUE_MODEL_PROSPECTIVE_CUTOFF','cutoff'],
  ['LEAGUE_MODEL_NO_SIGNED_PRICE','no-price'],
  ['LEAGUE_MODEL_TEAM_MAPPING_MISSING','no-team'],
  ['LEAGUE_MODEL_ACK_MISSING','pending-ack'],
]);
const RETRY_ACK = Symbol('rolled-back-ack');
const TRANSIENT_ABORTS = new Set(['40001', '40P01', '55P03']);
function transaction(pool,readOnly,action){
  return runTransaction(pool,readOnly,action);
}
async function runTransaction(pool,readOnly,action,{ack=false}={}){
  const c=await pool.connect();let committing=false;
  try{await c.query('BEGIN ISOLATION LEVEL SERIALIZABLE'+(readOnly?' READ ONLY':''));
    await c.query('SET LOCAL statement_timeout=10000');await c.query('SET LOCAL lock_timeout=2000');
    const result=await action(c);committing=true;await c.query('COMMIT');return result;
  }catch(e){
    let rolledBack=false;
    try{await c.query('ROLLBACK');rolledBack=true;}catch{/* retain failure */}
    if(committing&&!readOnly)throw Object.assign(Error('Commit outcome unconfirmed'),{code:'LEAGUE_MODEL_COMMIT_UNKNOWN'});
    // Only the ACK of this invocation's committed freeze may be attempted again.
    if(ack&&rolledBack&&TRANSIENT_ABORTS.has(e?.code))return RETRY_ACK;
    throw e;
  }finally{c.release();}
}
async function dbNow(c){
  const s=(await c.query("SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS now")).rows[0]?.now;
  m.check(ns(s)!==null,'DB_CLOCK');return s;
}
const { within } = maker;
async function append(pool, candidate, sourceInputs) {
  // Hold the exact snapshot checked here across pool, lock and commit waits.
  const { record, inputs } = structuredClone({ record: candidate, inputs: sourceInputs });
  m.check(maker.verify(record, inputs), 'RECORD_REPLAY');
  const key=record.id,ackKey=key+'-ack';
  const stored=await transaction(pool,false,async c=>{
    await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',['football-postgres-projection-sync-v1']);
    const old=(await c.query(registry.SELECT,[key])).rows;
    if(old.length){
      // Existing forecasts are read-only. A new cycle cannot manufacture a missing ACK.
      m.check(old.length===1,'FREEZE_BINDING');
      const receipts=(await c.query(registry.SELECT,[ackKey])).rows;
      if(!receipts.length){
        verifyRow(old[0],key);
        return {prior:true,existingAcknowledged:false};
      }
      m.check(receipts.length===1,'ACK_BINDING');
      const saved=maker.readAcknowledged({recordRow:old[0],ackRow:receipts[0]},
        {asOf:await dbNow(c),trustRegistry:inputs.trustRegistry});
      m.check(saved.record.id===key&&saved.record.modelHash===record.modelHash,'ACK_BINDING');
      return {prior:true,existingAcknowledged:true};
    }
    const loaded=await registry.load(c,record.createdAt);
    m.check(loaded.packets.some(p=>p.contentHash===record.modelHash),'ACTIVE_MODEL_CHANGED');
    const now=await dbNow(c);within(record,now);
    // Persist the original probability, model and full signed source together.
    const payload=m.seal({version:'league-baseline-freeze-v1',createdAt:record.createdAt,
      record,inputs,storedAt:now});
    const row=await registry.put(c,key,payload,{updatedAt:new Date(now).toISOString()});
    // put can wait for a row lock. Recheck after the write and before COMMIT.
    within(record, await dbNow(c));
    return {prior:false,row};
  });
  if(stored.prior)return {created:false,acknowledged:false,existingAcknowledged:stored.existingAcknowledged,reason:'existing-first-forecast'};
  // ACK is written in a second transaction only after the original COMMIT.
  // A crash between them leaves an unacknowledged original, never a public pick.
  const storedAt=ns(stored.row.payload.storedAt);
  let lastObserved=storedAt;
  const acknowledge=async c=>{
    const row=verifyRow((await c.query(registry.SELECT,[key])).rows[0],key);
    m.check(row.payloadSha256===stored.row.payloadSha256,'COMMIT_READBACK');
    const observedAt=await dbNow(c);within(record,observedAt);
    m.check(ns(observedAt)>=lastObserved&&ns(observedAt)-storedAt<=30000000000n,'ACK_CLOCK');
    lastObserved=ns(observedAt);
    const ack=m.seal({version:'league-baseline-adoption-ack-v1',createdAt:new Date(observedAt).toISOString(),
      observedAt,recordKey:key,recordHash:record.contentHash,storedSha256:row.payloadSha256,
      modelHash:record.modelHash,parametersHash:record.parametersHash,formalEligible:false});
    await registry.put(c,ackKey,ack,{updatedAt:ack.createdAt});
    const completedAt = await dbNow(c);
    within(record, completedAt);
    m.check(ns(completedAt)>=lastObserved&&ns(completedAt)-storedAt<=30000000000n,'ACK_CLOCK');
  };
  // A retry gets a fresh transaction and clock, never a fresh 30-second budget.
  for(let attempt=0;attempt<3;attempt++){
    if(await runTransaction(pool,false,acknowledge,{ack:true})!==RETRY_ACK)
      return {created:true,acknowledged:true,modelHash:record.modelHash,parametersHash:record.parametersHash};
  }
  m.check(false,'ACK_RETRY_EXHAUSTED');
}
async function run({pool,trustRegistry}={}){
  const trust=loadCollectorTrustRegistry(trustRegistry||process.env.SPORTTERY_COLLECTOR_TRUST_REGISTRY_PATH
    ||require('node:path').resolve(__dirname,'../../deploy/light-server/collector-trust-registry.json'));
  const batch=await transaction(pool,true,async c=>{
    const models=await registry.load(c,new Date().toISOString());
    if(!models.packets.length)return {models,matches:[]};
    const repo=new Repository(c,{trustRegistry:trust});
    const inputs=await repo.currentInputs(Date.now());
    m.check(inputs.current.length<=512,'MATCH_BOUND');
    return {models,matches:inputs.current};
  });
  const report={enabled:true,status:'awaiting-model',created:0,acknowledged:0,blocked:0,reasons:[],
    existingAcknowledged:0,existingUnacknowledged:0,
    registry:batch.models.receipts,formalEligible:false,adoptedModels:[]};
  function block(reason){
    report.blocked++;
    if(!report.reasons.includes(reason))report.reasons.push(reason);
  }
  if(!batch.models.packets.length)return report;
  report.status='awaiting-mapped-events';
  const snapshot=readLiveOfficialSnapshot();m.check(snapshot,'SOURCE_MISSING');
  const grouped=new Map();for(const match of batch.matches){const id=String(match.sourceMatchId||'');const group=grouped.get(id)||[];group.push(match);grouped.set(id,group);}
  const checkedAt=new Date().toISOString(),businessDate=day(Date.parse(checkedAt)),checks=[];
  let attempted=0;
  for(const rows of grouped.values()){
    const match=rows[0];if(match.businessDate!==day(Date.now()))continue;
    const sourceMatchId=String(match.sourceMatchId||'').replace(/^sporttery_/,'');
    const item={sourceMatchId,outcome:'unverified'};
    checks.push(item);
    const packets=batch.models.packets.filter(p=>p.bindings.some(b=>b.leagueId===String(match.leagueId)));
    if(!packets.length){
      if(match.leagueId&&rows.every(r=>r.businessDate===businessDate&&r.leagueId===match.leagueId))item.outcome='no-league';
      continue;
    }
    if(++attempted>32){report.reasons.push('LEAGUE_MODEL_BATCH_BOUND');break;}
    try{
      m.check(packets.length===1&&new Set(rows.map(m.hash)).size===1,'AMBIGUOUS_EVENT');
      const inputs={packet:packets[0],match,snapshot,trustRegistry:trust};
      const record=maker.make({...inputs,asOf:new Date().toISOString()});
      const result=await append(pool,record,inputs);
      report.created+=Number(result.created);report.acknowledged+=Number(result.acknowledged);
      if(!result.created){
        if(result.existingAcknowledged)report.existingAcknowledged++;
        else{report.existingUnacknowledged++;block('LEAGUE_MODEL_ACK_MISSING');}
      }
      if(result.acknowledged&&!report.adoptedModels.includes(record.modelHash))report.adoptedModels.push(record.modelHash);
      item.outcome=result.acknowledged||result.existingAcknowledged?'recorded':'pending-ack';
    }catch(e){const reason=code(e);block(reason);item.outcome=checkLabels.get(reason)||'unverified';}
  }
  if(checks.length>0&&checks.length<=32&&day(Date.now())===businessDate
    &&checks.every(c=>/^\d{1,24}$/.test(c.sourceMatchId))&&new Set(checks.map(c=>c.sourceMatchId)).size===checks.length){
    report.modelChecks={businessDate,checkedAt,checks};
  }
  report.status=report.acknowledged||report.existingAcknowledged?'reference-recorded':report.blocked?'blocked':'awaiting-mapped-events';return report;
}
async function projection(c,businessDate,asOf,trustRegistry){
  const rows=(await c.query(`SELECT artifact_key,artifact_version,generated_at,updated_at,payload::text AS payload_json,payload_sha256,payload_bytes
    FROM football.private_model_artifacts WHERE artifact_key ~ '^league-forecast-[a-f0-9]{64}$'
    AND payload->'record'->>'businessDate'=$1 ORDER BY generated_at DESC LIMIT 33`,[businessDate])).rows;
  m.check(rows.length<=32,'PROJECTION_BOUND');let blocked=0;const records=[];
  for(const raw of rows){try{
    const ackRows = (await c.query(registry.SELECT, [raw.artifact_key + '-ack'])).rows;
    m.check(ackRows.length === 1, 'ACK_MISSING');
    const { record: r, observedAt } = maker.readAcknowledged(
      { recordRow: raw, ackRow: ackRows[0] }, { asOf, trustRegistry });
    m.check(r.businessDate === businessDate, 'FREEZE_REPLAY');
    records.push(m.seal({version:'league-baseline-direction-view-v1',id:r.id,businessDate:r.businessDate,
      homeTeamName:r.homeTeamName,awayTeamName:r.awayTeamName,event:r.forecast.event,cutoffAt:r.forecast.cutoffAt,
      createdAt:r.createdAt,commitObservedAt:observedAt,modelVersion:r.modelVersion,modelHash:r.modelHash,
      parametersHash:r.parametersHash,recordHash:r.contentHash,forecastHash:r.forecastHash,
      direction:r.forecast.direction,grid:r.forecast.grid,comparisons:r.comparisons,formalEligible:false}));
  }catch{blocked++;}}
  return {version:'league-baseline-directions-v1',businessDate,updatedAt:asOf,records,blocked,formalEligible:false};
}
module.exports={run,append,projection,transaction,within};
