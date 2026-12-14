'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ts=require('typescript'),{webcrypto}=require('node:crypto');
const fixture=require('./fixtures/reviewed-official-event.cjs'),policy=require('../scripts/recommendationPlatform/reviewedAnalysis.cjs');
const js=ts.transpileModule(fs.readFileSync(require.resolve('../src/services/manualPublication.ts'),'utf8'),
 {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
const raw=d=>{const json=JSON.stringify(d);return JSON.stringify({version:'research-broker-request-v1',action:'publish',json,sha256:policy.sha(json),draftHash:policy.hash(d)});};
async function scenario(mode){
 const sample=fixture.setup(),draft=sample.draft,request=raw(draft),calls=[],storage=new Map();
 let now=fixture.NOW, role='operator', sent=false, readCount=0;
 const records=policy.make(draft,sample).records;
 const mod={exports:{}};
 async function fetch(url,opts){
  assert.equal(opts.mode,'same-origin');assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');
  calls.push(url);let result={ok:true};
  if(url==='/api/account/me'){
   result={...result,user:{id:'user1',status:'active',role},csrfToken:'x'.repeat(43),sessionExpiresAt:new Date(now+300000).toISOString()};
  }else{
   assert.equal(opts.headers['x-csrf-token'],'x'.repeat(43));
   const body=JSON.parse(opts.body);
   const key='reviewed-analysis-'+draft.businessDate+'-batch-'+policy.hash(draft);
   if(url.endsWith('/publication-read')){
    readCount++;
    assert.equal(body.recordKey,key);assert.equal(body.action,'publication-read');
    const found=mode==='already'||(sent&&mode!=='lost');
    result={...result,recordKey:key,verified:found,retryWriteAutomatically:false,state:found?'committed-and-acknowledged':'not-observed',
     payloadSha256:'a'.repeat(64),ackSha256:'b'.repeat(64),recordHash:'c'.repeat(64),modelAdoption:false,formalEligible:false,
     records:records.map(r=>({...r,sp:mode==='changed'?2.7:r.sp,selection:mode==='mismatch'?'invalid':r.selection}))};
   }else if(url.endsWith('/publish-readiness')){
    assert.equal(opts.body,request);assert.equal(sent,false);
    result={...result,version:'research-publish-readiness-v1',requestSha256:mode==='tampered'?'abc':policy.sha(request),draftHash:policy.hash(draft),
     recordKey:key,submitAllowed:false,submitted:false,retryWriteAutomatically:false,verified:false,state:'ready',sourceAgeMs:mode==='stale'?12000:10};
   }else{
    assert.equal(url,'/api/operator/research/publish');assert.equal(sent,false);
    assert.equal(opts.body,request);assert.equal(readCount,1);sent=true;
    if(mode==='lost')throw Error('lost');
   }
  }
  return {ok:true,json:async()=>result};
 }
 vm.runInNewContext(js,{module:mod,exports:mod.exports,TextEncoder,TextDecoder,crypto:webcrypto,AbortSignal,Date:class extends Date{static now(){return now;}},
  performance:{now:()=>now},fetch,setTimeout:fn=>{now+=3500;fn();},navigator:{locks:{request:(_key,_opts,fn)=>fn(true)}},
  localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}});
 const api=mod.exports,item=await api.prepareManualPublication(Buffer.from(request));
 return {api,item,calls,request,attempt:(write=true,id='user1')=>api.checkManualPublication(item,id,write,new AbortController().signal),
  writes:()=>calls.filter(url=>url.endsWith('/publish')).length,block:()=>{role='user';},expire:()=>{now+=86400000;}};
}
test('file preparation and independent read never submit, even with a verified prior ACK',async()=>{
 const s=await scenario('already');assert.deepEqual(s.calls,[]);assert.equal(s.item.requestSha,policy.sha(s.request));
 await assert.rejects(s.api.prepareManualPublication(Buffer.from(s.request+' ')));
 await assert.rejects(s.api.prepareManualPublication(Buffer.from(s.request.replace('"publish"','"publication-retry"'))));
 await assert.rejects(s.api.prepareManualPublication(Buffer.from(s.request.replace('1.8','1.9'))));
 assert.match(await s.attempt(false),/独立核验/);assert.match(await s.attempt(),/独立核验/);assert.equal(s.writes(),0);
});
test('only confirmed same-user, same-day originals with fresh matching readiness can reach publication',async()=>{
 const s=await scenario();await assert.rejects(s.attempt(true,'other'));s.block();await assert.rejects(s.attempt());assert.equal(s.writes(),0);
 const t=await scenario('tampered');await assert.rejects(t.attempt());assert.equal(t.writes(),0);
 const u=await scenario('stale');assert.match(await u.attempt(),/未发起/);assert.equal(u.writes(),0);
 const v=await scenario();v.expire();await assert.rejects(v.attempt());assert.equal(v.writes(),0);
});
test('exact original submitted once and independently read back with changed signed prices disclosed',async()=>{
 const s=await scenario('changed');assert.match(await s.attempt(),/发布 SP 变化场次/);assert.equal(s.writes(),1);
 assert.equal(s.calls.filter(x=>x.endsWith('publication-read')).length,2);
 assert.equal(s.api.canAttempt(s.item),false);await s.attempt();assert.equal(s.writes(),1);
});
test('lost response and mismatched receipt never re-enable a submitted original',async()=>{
 for(const mode of ['lost','mismatch']){
  const s=await scenario(mode);assert.match(await s.attempt(),/尚未核实/);assert.equal(s.writes(),1);
  await assert.rejects(s.attempt());assert.equal(s.writes(),1);
 }
});
