'use strict';
// Controlled SQL protocol and synthetic signed source, never live adoption.
const test=require('node:test'),assert=require('node:assert/strict');
const m=require('../src/services/leagueBaselineModel.cjs'),maker=require('../src/services/leagueBaselineRecommendation.cjs');
const reg=require('../scripts/leagueBaselineRegistry.cjs'),runtime=require('../scripts/recommendationPlatform/leagueBaselineRuntime.cjs');
const signed=require('./fixtures/signed-live-had.cjs');
function fixture(league='br1'){
 const match={...signed.source(),leagueId:require('../scripts/storedResultTeamIdentity.cjs').derivedTeamId('Synthetic League').replace(/^team_/,'league_')};
 const source=signed.snapshot([match],{mutate:e=>{e.payload.value.matchInfoList[0].subMatchList[0].leagueAllName='Synthetic League';}});
 const parameters={poisson:{teams:['Alpha','Bravo'],attack:[.3,-.3],defense:[0,0],homeIntercept:.3,awayIntercept:.1,converged:true,gradientNorm:1e-8},
  elo:{ratings:{Alpha:1500,Bravo:1500},homeAdvantage:50,drawRate:.25},frequencies:{1:.5,X:.25,2:.25},
  poissonWeight:1,trainingRows:380,through:'2025-12-01',inputHash:'f'.repeat(64)};
 const packet=m.seal({version:m.VERSION,league,researchOnly:true,formalEligible:false,
  createdAt:signed.stamp(signed.NOW-60000),availableAt:signed.stamp(signed.NOW-60000),parameters,parametersHash:m.hash(parameters),
  reportSha256:'a'.repeat(64),historySha256:'b'.repeat(64),
  validation:{kind:'chronological-statistical-holdout',testRows:380,brier:.6,logLoss:1,baselineBrier:.65,baselineLogLoss:1.1,formalEligible:false},
  bindings:['home','away'].map((side,i)=>({teamId:match[side+'TeamId'],teamName:match[side+'TeamName'],leagueId:require('../scripts/storedResultTeamIdentity.cjs').derivedTeamId('Synthetic League').replace(/^team_/,'league_'),modelTeam:parameters.poisson.teams[i],reviewId:'synthetic-only',reviewedAt:signed.stamp(signed.NOW-65000),evidence:[{url:'https://example.invalid/synthetic',sha256:'c'.repeat(64)}]}))});
 return {packet,match,snapshot:source.snapshot,trustRegistry:source.registry,asOf:signed.stamp(signed.NOW)};
}
function reseal(p){const {contentHash,...b}=p;return m.seal(b);}
function poolAt(now){
 let rows=new Map(),pending=null;const log=[];
 const client={release(){},async query(sql,args=[]){log.push(sql);
  if(sql.startsWith('BEGIN')){pending=new Map(rows);return {rows:[]};}
  if(sql==='COMMIT'){rows=pending;pending=null;return {rows:[]};}
  if(sql==='ROLLBACK'){pending=null;return {rows:[]};}
  if(sql.includes('clock_timestamp()'))return {rows:[{now:new Date(now).toISOString()}]};
  if(sql.startsWith('SET ')||sql.includes('pg_advisory'))return {rows:[]};
  const active=pending||rows;
  if(sql.startsWith('INSERT INTO football.private_model_artifacts')){const [key,version,generated,updated,json,sha,bytes]=args;active.set(key,{artifact_key:key,artifact_version:version,generated_at:generated,updated_at:updated,payload_json:json,payload_sha256:sha,payload_bytes:bytes});return {rows:[]};}
  if(sql.includes("artifact_key ~"))return {rows:[...active.values()].filter(r=>/^league-forecast-[a-f0-9]{64}$/.test(r.artifact_key)&&JSON.parse(r.payload_json).record.businessDate===args[0])};
  if(sql.includes('WHERE artifact_key=$1'))return {rows:active.has(args[0])?[active.get(args[0])]:[]};
  throw Error('Unexpected SQL '+sql);
 }};
 return {pool:{connect:async()=>client},client,log,rows:()=>rows,setNow:value=>{now=value;}};
}
test('projection replays trained Poisson; HAD/HHAD/total mass coherent',()=>{
 const f=fixture(),grid=m.project(f.packet.parameters,'Alpha','Bravo',-1);
 const original=require('../scripts/runLeagueBaselineExperiment.cjs').projection(f.packet.parameters,'Alpha','Bravo',1);
 for(const k of ['1','X','2'])assert.ok(Math.abs(grid.had[k]-original.probabilities[k])<1e-12);
 assert.ok(Math.abs(Object.values(grid.hhad.probabilities).reduce((a,b)=>a+b)-1)<1e-12);
 assert.ok(Math.abs(Object.values(grid.totals).reduce((a,b)=>a+b)-1)<1e-12);
});
for(const [label,mutate]of Object.entries({tampered:p=>p.parameters.poisson.attack[0]++,future:p=>{p.availableAt='2099-01-01T00:00:00Z';},mixture:p=>{p.parameters.poissonWeight=.5;p.parametersHash=m.hash(p.parameters);},holdout:p=>p.validation.testRows=32,duplicate:p=>p.bindings.push(p.bindings[0])}))test('reject model '+label,()=>{
 const f=fixture();mutate(f.packet);const p=label==='tampered'?f.packet:reseal(f.packet);assert.equal(m.verifyPacket(p,f.asOf).valid,false);
});
test('signed price plus trained packet generates version-bound reference; odds never alter p',()=>{
 const f=fixture(),r=maker.make(f);assert.equal(r.modelHash,f.packet.contentHash);assert.equal(r.parametersHash,f.packet.parametersHash);
 assert.equal(r.forecast.marketProbabilityInput,false);assert.equal(maker.verify(r,f),true);
 const old=m.hash(r.forecast.grid);f.match.probabilityModel={oneXTwo:{final:{home:0,draw:0,away:100}}};assert.equal(m.hash(maker.make(f).forecast.grid),old);
 const changed=structuredClone(r);changed.forecast.grid.had['1']+=.1;assert.equal(maker.verify(changed,f),false);
});
for(const [label,mutate]of Object.entries({missingMapping:f=>{f.packet.bindings=[];f.packet=reseal(f.packet);},wrongLeague:f=>f.match.leagueId='other',unsigned:f=>delete f.snapshot.endpoints[0].collectorAttestation,closed:f=>f.match.saleStatus='CLOSED',untrained:f=>{f.packet.bindings[0].modelTeam='Other';f.packet=reseal(f.packet);}}))test('reject input '+label,()=>{const f=fixture();mutate(f);assert.throws(()=>maker.make(f));});
test('optional injury/lineup/xG fields may be absent without fake health assumptions',()=>{const r=maker.make(fixture());assert.deepEqual(r.optionalFactorsUsed,[]);assert.equal(r.formalEligible,false);});
test('registration CAS, immutable history, load and adoption commit roundtrip',async()=>{
 const f=fixture(),db=poolAt(signed.NOW-1000);
 const registered=await reg.install(f.packet,{pool:db.pool,expectedSha256:null});assert.equal(registered.commitAcknowledged,true);
 await assert.rejects(reg.install(f.packet,{pool:db.pool,expectedSha256:null}),/REGISTRY_CHANGED/);
 const loaded=await reg.load(db.client,signed.stamp(signed.NOW+100));assert.equal(loaded.packets[0].contentHash,f.packet.contentHash);
 db.setNow(signed.NOW+1000);const r=maker.make(f),saved=await runtime.append(db.pool,r,f);assert.equal(saved.acknowledged,true);
 const view=await runtime.projection(db.client,f.match.businessDate,signed.stamp(signed.NOW+2000),f.trustRegistry);
 assert.equal(view.records.length,1);assert.equal(view.records[0].modelHash,f.packet.contentHash);
 const again=await runtime.append(db.pool,r,f);assert.equal(again.created,false);assert.equal(db.rows().size,4);
 assert.equal(db.log.some(s=>s.includes('recommendation_decisions')),false);
});
test('missing ACK cannot become visible and cutoff prevents first write',async()=>{
 const f=fixture(),db=poolAt(signed.NOW-1000);await reg.install(f.packet,{pool:db.pool,expectedSha256:null});
 const r=maker.make(f);db.setNow(Date.parse(r.forecast.cutoffAt));await assert.rejects(runtime.append(db.pool,r,f),/COMMIT_DEADLINE/);
 assert.equal((await runtime.projection(db.client,f.match.businessDate,db.rows().values().next().value.updated_at,f.trustRegistry)).records.length,0);
});
 const fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript'),path=require('node:path');
 function compile(file){const module={exports:{}},native=require('node:module').createRequire(path.resolve(file));
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,
   {module,exports:module.exports,Date,require:(id)=>{if(id.startsWith('.')){const base=path.resolve(path.dirname(file),id);for(const ext of ['.tsx','.ts'])if(fs.existsSync(base+ext))return compile(base+ext);}return native(id);}});return module.exports;}
test('browser projection verifies binding, hides old-day references and renders one HAD direction',async()=>{
 const f=fixture('nl.1'),db=poolAt(signed.NOW-1000);await reg.install(f.packet,{pool:db.pool,expectedSha256:null});
 db.setNow(signed.NOW+1000);await runtime.append(db.pool,maker.make(f),f);
 const raw=await runtime.projection(db.client,f.match.businessDate,signed.stamp(signed.NOW+2000),f.trustRegistry);
 const view=compile('src/services/recommendationCenterView.ts');
 const parsed=view.parseLeagueBaseline(raw,raw.businessDate,raw.updatedAt);assert.equal(parsed.records[0].modelHash,f.packet.contentHash);
 assert.equal(Object.hasOwn(raw.records[0],'league'),false);assert.equal(parsed.records[0].formalEligible,false);
 assert.equal(parsed.records[0].frozenHadQuote.sp,1.8);assert.equal(parsed.records[0].recordHash,raw.records[0].recordHash);
 const component=compile('src/components/recommendations/LeagueBaselineDirections.tsx').LeagueBaselineDirections;
 const html=require('react-dom/server').renderToStaticMarkup(require('react').createElement(component,{data:parsed,language:'zh',now:signed.NOW+3000,failed:false}));
 assert.match(html,/data-model-hash/);assert.match(html,/未校准/);assert.match(html,/主胜/);
 assert.doesNotMatch(html,/巴西甲级联赛/);assert.match(html,/冻结 HAD SP/);assert.match(html,/1.80/);assert.match(html,/data-record-hash/);
 const changed=structuredClone(raw),{contentHash,...changedBody}=changed.records[0];
 changedBody.comparisons[0].quote.odds.H=0;changed.records[0]=m.seal(changedBody);
 assert.throws(()=>view.parseLeagueBaseline(changed,changed.businessDate,changed.updatedAt),/frozen quote/);
 raw.records[0].parametersHash='d'.repeat(64);assert.throws(()=>view.parseLeagueBaseline(raw,raw.businessDate,raw.updatedAt),/seal/);
});
test('model registered after decision clock cannot be backdated into adoption',async()=>{
 const f=fixture(),db=poolAt(signed.NOW+1000);await reg.install(f.packet,{pool:db.pool,expectedSha256:null});
 await assert.rejects(runtime.append(db.pool,maker.make(f),f),/ACTIVE_MODEL_CHANGED/);
});
test('runtime with empty native registry records absence without acquiring matches or source',async()=>{
 const db=poolAt(signed.NOW);const result=await runtime.run({pool:db.pool,trustRegistry:fixture().trustRegistry});
 assert.equal(result.status,'awaiting-model');assert.equal(result.registry.length,m.LEAGUES.length);assert.equal(result.created,0);
 assert.equal(db.log.some(q=>q.includes('match_snapshots')),false);
});

// Exercise the actual serializable protocol without a live database or live odds.
async function ackFixture(){
 const f=fixture(),db=poolAt(signed.NOW-1000);
 await reg.install(f.packet,{pool:db.pool,expectedSha256:null});db.setNow(signed.NOW+1000);
 const record=maker.make(f),key=record.id,ack=key+'-ack',query=db.client.query.bind(db.client);
 const append=()=>runtime.append(db.pool,record,f);
 const receipt=()=>JSON.parse(db.rows().get(ack).payload_json);
 const projection=()=>runtime.projection(db.client,record.businessDate,signed.stamp(signed.NOW+60000),f.trustRegistry);
 return {db,record,key,ack,query,append,receipt,projection};
}
const sqlFailure=code=>Object.assign(new Error('synthetic database failure'),{code});
for(const state of ['55P03','40001','40P01'])test('only a rolled-back ACK retries under '+state,async()=>{
 const {db,key,ack,query,append,receipt,projection}=await ackFixture();
 let originals=0,attempts=0,original;
 db.client.query=async(sql,args)=>{
  if(sql.startsWith('INSERT')&&args[0]===key)originals++;
  if(sql.startsWith('INSERT')&&args[0]===ack&&++attempts===1){
   original=db.rows().get(key).payload_json;
   await query(sql,args);db.setNow(signed.NOW+2000);throw sqlFailure(state);
  }
  return query(sql,args);
 };
 const result=await append();
 assert.equal(result.acknowledged,true);assert.equal(originals,1);assert.equal(attempts,2);
 assert.equal(db.rows().get(key).payload_json,original);assert.equal(receipt().observedAt,signed.stamp(signed.NOW+2000));
 assert.equal((await projection()).records.length,1);
});
test('exhausted ACK retries leave an invisible original and later calls never backfill it',async()=>{
 const {db,key,ack,query,append,projection}=await ackFixture();
 let attempts=0;
 db.client.query=async(sql,args)=>{
  if(sql.startsWith('INSERT')&&args[0]===ack){attempts++;throw sqlFailure('55P03');}
  return query(sql,args);
 };
 await assert.rejects(append(),{code:'LEAGUE_MODEL_ACK_RETRY_EXHAUSTED'});
 assert.equal(attempts,3);assert(db.rows().has(key));assert(!db.rows().has(ack));
 db.client.query=query;
 const result=await append();
 assert.equal(result.created,false);assert.equal(result.acknowledged,false);assert.equal(result.existingAcknowledged,false);
 assert(!db.rows().has(ack));assert.equal((await projection()).records.length,0);
});
test('a retry cannot restart the original 30 second ACK window',async()=>{
 const {db,ack,query,append}=await ackFixture();
 let attempts=0;
 db.client.query=async(sql,args)=>{
  if(sql.startsWith('INSERT')&&args[0]===ack){
   attempts++;db.setNow(signed.NOW+31001);throw sqlFailure('40001');
  }
  return query(sql,args);
 };
 await assert.rejects(append(),{code:'LEAGUE_MODEL_ACK_CLOCK'});
 assert.equal(attempts,1);assert(!db.rows().has(ack));
});
test('ACK commit uncertainty is never retried and requires verified readback',async()=>{
 const {db,ack,query,append}=await ackFixture();
 let commits=0,writes=0;
 db.client.query=async(sql,args)=>{
  if(sql.startsWith('INSERT')&&args[0]===ack)writes++;
  const result=await query(sql,args);
  if(sql==='COMMIT'&&++commits===2)throw sqlFailure('40001');
  return result;
 };
 await assert.rejects(append(),{code:'LEAGUE_MODEL_COMMIT_UNKNOWN'});
 assert.equal(commits,2);assert.equal(writes,1);
 const prior=await append();
 assert.equal(prior.created,false);assert.equal(prior.acknowledged,false);assert.equal(prior.existingAcknowledged,true);
 db.rows().get(ack).payload_sha256='f'.repeat(64);
 await assert.rejects(append(),/SHA-256 mismatch/);assert.equal(writes,1);
});
for(const phase of ['original','rollback','non-transient'])test('no ACK retry on '+phase+' failure',async()=>{
 const {db,key,ack,query,append}=await ackFixture();
 let attempts=0;
 const error=sqlFailure(phase==='non-transient'?'23505':'55P03');
 db.client.query=async(sql,args)=>{
  if(sql.startsWith('INSERT')&&args[0]===(phase==='original'?key:ack)){attempts++;throw error;}
  if(phase==='rollback'&&sql==='ROLLBACK')throw sqlFailure('08006');
  return query(sql,args);
 };
 await assert.rejects(append(),e=>e===error);assert.equal(attempts,1);assert(!db.rows().has(ack));
});
test('ACK retried after a conflict checks the original cutoff again after a lock wait',async()=>{
 const f=fixture(),db=poolAt(signed.NOW-1000);
 await reg.install(f.packet,{pool:db.pool,expectedSha256:null});db.setNow(signed.NOW+1000);
 f.match.cutoffAt=signed.stamp(signed.NOW+2000);
 const record=maker.make(f),ack=record.id+'-ack',query=db.client.query.bind(db.client);
 let writes=0;
 db.client.query=async(sql,args)=>{
  if(sql.startsWith('INSERT')&&args[0]===ack){
   if(++writes===1)throw sqlFailure('55P03');
   db.setNow(signed.NOW+2000);
  }
  return query(sql,args);
 };
 await assert.rejects(runtime.append(db.pool,record,f),{code:'LEAGUE_MODEL_COMMIT_DEADLINE'});
 assert.equal(writes,2);assert(db.rows().has(record.id));assert(!db.rows().has(ack));
});
function fixtureRunner(f,db,current=[f.match]){
 const file=require.resolve('../scripts/recommendationPlatform/leagueBaselineRuntime.cjs');
 const native=require('node:module').createRequire(file),mod={exports:{}};
 const deps={
  './repository.cjs':{Repository:class{async currentInputs(){return {current};}}},
  './liveOfficialHandicap.cjs':{readLiveOfficialSnapshot:()=>f.snapshot},
 };
 class FixtureDate extends Date {
  constructor(...args){super(...(args.length?args:[signed.NOW]));}
  static now(){return signed.NOW;}
 }
 require('node:vm').runInNewContext(require('node:fs').readFileSync(file,'utf8'),{
  module:mod,require:id=>deps[id]||native(id),structuredClone,Date:FixtureDate,
 });
 return ()=>mod.exports.run({pool:db.pool,trustRegistry:f.trustRegistry});
}
test('trained cycle distinguishes verified existing references from missing ACKs without new publication',async()=>{
 const f=fixture(),db=poolAt(signed.NOW-1000);
 await reg.install(f.packet,{pool:db.pool,expectedSha256:null});db.setNow(signed.NOW+1000);
 const record=maker.make(f);await runtime.append(db.pool,record,f);
 const run=fixtureRunner(f,db);
 const writes=()=>db.log.filter(s=>s.startsWith('INSERT')).length,before=writes(),old=await run();
 assert.equal(old.status,'reference-recorded');assert.equal(old.existingAcknowledged,1);
 assert.equal(old.created,0);assert.equal(old.acknowledged,0);assert.equal(old.blocked,0);
 db.rows().delete(record.id+'-ack');
 const missing=await run();
 assert.equal(missing.status,'blocked');assert.equal(missing.existingUnacknowledged,1);
 assert.equal(missing.blocked,1);assert.equal(missing.acknowledged,0);
 assert.ok(missing.reasons.includes('LEAGUE_MODEL_ACK_MISSING'));assert.equal(writes(),before);
});
test('same-day league checks explain blocked matches without creating picks or exposing stale reasons',async()=>{
 const f=fixture(),db=poolAt(signed.NOW-1000);
 await reg.install(f.packet,{pool:db.pool,expectedSha256:null});db.setNow(signed.NOW+1000);
 const rows=[1,2,3,4,5,6].map(n=>({...signed.source(n),leagueId:n<=2?f.match.leagueId:'other',saleStatus:'CLOSED'}));
 const before=db.log.filter(sql=>sql.startsWith('INSERT')).length;
 const report=await fixtureRunner(f,db,[...rows,rows[1],{...rows[0],sourceMatchId:'7',businessDate:'2026-09-16'}])();
 assert.equal(report.status,'blocked');assert.equal(report.blocked,2);assert.equal(report.modelChecks.checks.length,6);
 assert.equal(report.created,0);assert.equal(report.formalEligible,false);
 assert.equal(db.log.filter(sql=>sql.startsWith('INSERT')).length,before);
 const {memoryPorts,validators}=require('./recommendationFixture.cjs'),ports=memoryPorts();
 ports.trainedOnly=true;ports.current=rows;
 const at=signed.stamp(signed.NOW);
 ports.state.lanes.publish={...report,modelStatus:report.status,status:'ok',strategy:'league-trained-baseline-v1',lastAttemptAt:at,lastSuccessAt:at};
 const runtime=require('../scripts/recommendationPlatform/runtime.cjs').createRuntime(ports,{validators});
 assert.equal((await runtime.view()).ok,true);
 const center=ports.state.view;
 center.leagueBaseline={version:'league-baseline-directions-v1',businessDate:f.match.businessDate,updatedAt:center.updatedAt,records:[],blocked:0,formalEligible:false};
 const view=compile('src/services/recommendationCenterView.ts');
 const panel=compile('src/components/recommendations/LeagueBaselineDirections.tsx').LeagueBaselineDirections;
 const parse=c=>view.parseRecommendationCenter({recommendationCenter:c}).leagueBaseline;
 const render=(now,failed=false,language='zh')=>require('react-dom/server').renderToStaticMarkup(
  require('react').createElement(panel,{data:parse(center),language,now,failed}));
 assert.match(render(signed.NOW),/未匹配联赛模型 4 场/);
 assert.match(render(signed.NOW),/未开放或已锁定 2 场/);
 assert.match(render(signed.NOW,false,'en'),/No matching league model \(4\)/);
 for(const instant of [signed.NOW-1,signed.NOW+600000,signed.NOW+86400000])assert.doesNotMatch(render(instant),/未匹配联赛模型/);
 assert.doesNotMatch(render(signed.NOW,true),/未匹配联赛模型/);
 for(const change of [
  lane=>{delete lane.modelChecks;},lane=>{lane.status='error';},lane=>{lane.blocked=3;},
  lane=>{lane.modelChecks.businessDate='2026-09-16';},lane=>{lane.modelChecks.checkedAt=signed.stamp(signed.NOW+1);},
  lane=>{lane.modelChecks.checks[0].outcome='unknown';},lane=>{lane.modelChecks.checks[0].sourceMatchId='8';},
  lane=>{lane.modelChecks.checks[0].sourceMatchId='2';},lane=>{lane.modelChecks.checks.pop();},
 ]){
  const copy=structuredClone(center);change(copy.lanes.publish);
  assert.equal(parse(copy).checkSummary,undefined);
 }
});
module.exports={fixture,poolAt};
