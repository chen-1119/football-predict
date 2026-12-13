'use strict';
const {test,after}=require('node:test'),assert=require('node:assert/strict');
const ts=require(process.env.TYPESCRIPT_LIBRARY||'typescript');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'recommendation-center-test-'));
after(()=>fs.rmSync(dir,{recursive:true,force:true}));
const source=fs.readFileSync(path.join(__dirname,'../src/services/recommendationCenterView.ts'),'utf8');
fs.writeFileSync(path.join(dir,'view.cjs'),ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText);
fs.copyFileSync(path.join(__dirname,'../src/services/publishedRecommendationStatus.cjs'),path.join(dir,'publishedRecommendationStatus.cjs'));
fs.copyFileSync(path.join(__dirname,'../src/services/coherentPrimarySelection.cjs'),path.join(dir,'coherentPrimarySelection.cjs'));
fs.copyFileSync(path.join(__dirname,'../src/services/publishedReviewCoverage.ts'),path.join(dir,'publishedReviewCoverage.ts'));
const view=require(path.join(dir,'view.cjs'));
const modelModule={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/services/publishedMatchRecommendation.ts'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,{module:modelModule,exports:modelModule.exports,Date});
const {parseRecommendationCenter,visiblePreview,primarySelectionSummary,comboLegSelection,handicapAnalysisBasis,calibrationSampleBasis,sameDirectionConcentration,boundOfficialHandicapSp}=view;
const {createRuntime}=require('../scripts/recommendationPlatform/runtime.cjs');
const {match,memoryPorts,validators}=require('./recommendationFixture.cjs');
const {makeDecision,chooseCombo,freezeCombo}=require('../scripts/recommendationPlatform/decision.cjs');
const {validCombo}=require('../scripts/recommendationPlatform/comboSelections.cjs');
const {settleCombo}=require('../scripts/recommendationPlatform/results.cjs');
const {hash}=require('../src/services/publishedForecastPolicy.cjs');
const {bindPublicReferenceDecision}=require('../src/services/publicReferenceDecision.cjs');
const {withVerifiedInputEvidence}=require('./fixtures/recommendation-input-helper.cjs');
const publishedStatus=require('../src/services/publishedRecommendationStatus.cjs');
test('daily bulletin parser accepts market-compatible scores and rejects contradictory or incorrect products',()=>{
 const at='2026-10-09T12:00:00.000Z';
 const pick={id:'one',sourceMatchId:'1',homeTeamName:'Home',awayTeamName:'Away',matchNo:'周五001',kickoffTime:'2026-10-09T15:00:00Z',cutoffAt:'2026-10-09T14:00:00Z',
  publishedAt:at,quoteObservedAt:at,modelVersion:'legacy',confidence:'low',summary:'未核实',analysisLink:null,
  selection:{market:'HAD',tipCode:'1',handicapLine:0,label:'胜',odds:2},scores:[{home:1,away:0,label:'1-0',probability:.1},{home:2,away:0,label:'2-0',probability:.1}],
  marketProbabilities:{'1':.5,X:.25,'2':.25},evidence:Array.from({length:6},(_,i)=>({name:String(i),status:'unverified',text:'未核实',sources:[]}))};
 const bulletin={version:'jincai-daily-bulletin-v1',businessDate:'2026-10-09',updatedAt:at,status:'reference-recorded',records:[pick],tiers:[],review:null};
 assert.ok(view.parseDailyBulletin(bulletin,'2026-10-09'));
 const bad=structuredClone(bulletin);bad.records[0].scores[0]={home:0,away:1,label:'0-1',probability:.1};
 assert.equal(view.parseDailyBulletin(bad,'2026-10-09'),undefined);
 bulletin.tiers=[{minimum:2.5,status:'available',totalOdds:4,legs:[{...pick,id:'one'},{...pick,id:'two'}]}];
 assert.ok(view.parseDailyBulletin(bulletin,'2026-10-09'));bulletin.tiers[0].totalOdds=5;
 assert.equal(view.parseDailyBulletin(bulletin,'2026-10-09'),undefined);
});
async function sample(){const p=memoryPorts();await createRuntime(p,{validators}).publishingCycle();return {recommendationCenter:p.state.view};}

test('trained model status uses installed publish lane and never masks model load failure',async()=>{
 const p=memoryPorts();p.trainedOnly=true;
 const transaction=p.transaction;
 p.transaction=async(lane,action)=>{assert.ok(['publish','combos','view','settlement'].includes(lane));return transaction(lane,action);};
 p.prdPaperPool={async connect(){return {async query(){return {rows:[]};},release(){}};}};
 const runtime=createRuntime(p,{validators});await runtime.publish();
 const waiting=await runtime.leagueBaseline();assert.equal(waiting.ok,true);
 assert.equal(p.state.lanes.publish.modelStatus,'awaiting-model');assert.equal(p.state.lanes.publish.legacyRetired,true);
 assert.equal((await runtime.prdPaper()).enabled,false);
 p.prdPaperPool.connect=async()=>{throw new Error('unavailable');};
 const failure=await runtime.leagueBaseline();assert.equal(failure.ok,false);
 assert.equal(p.state.lanes.publish.status,'error');assert.equal(p.state.lanes.publish.errorCode,'LEAGUE_MODEL_CYCLE_FAILED');
});
test('trained cutover retires all old writers without changing archived records or review denominators',async()=>{
 const p=memoryPorts();await createRuntime(p,{validators}).publishingCycle();
 const before=structuredClone({decisions:p.state.decisions,combos:p.state.combos,statistics:p.state.view.review.statistics});
 p.trainedOnly=true;p.now+=1000;p.calls.length=0;
 const result=await createRuntime(p,{validators}).publishingCycle();assert.equal(result.publication.ok,true);assert.equal(result.combinations.ok,true);
 assert.equal(p.calls.some(c=>['insertDecision','insertCombo'].includes(c[0])),false);
 assert.deepEqual(p.state.decisions,before.decisions);assert.deepEqual(p.state.combos,before.combos);
 const raw={recommendationCenter:p.state.view},parsed=parseRecommendationCenter(raw);
 assert.equal(parsed.strategySwitch.legacyFallbackEnabled,false);assert.equal(parsed.strategySwitch.modelAdoptionCount,0);
 assert.deepEqual(parsed.current,[]);assert.deepEqual(parsed.previews,[]);assert.deepEqual(parsed.todayCombos,[]);
 assert.deepEqual(p.state.view.review.statistics,before.statistics);
 const m=p.current[0];assert.equal(modelModule.exports.publishedMatchRecommendation(parsed,m),null);
 for(const mutation of [x=>x.strategySwitch.legacyFallbackEnabled=true,x=>x.strategySwitch.modelAdoptionCount=1,
   x=>x.current=structuredClone(before.decisions).map(decision=>({decision,settlement:{state:'PENDING'}}))]){
   const bad=structuredClone(raw);mutation(bad.recommendationCenter);assert.throws(()=>parseRecommendationCenter(bad));
 }
});
test('trained match matching requires ordered identities and never substitutes another event',()=>{
 const m=match('22'),r={sourceMatchId:'22',eventVersion:m.kickoffTime,homeTeamId:m.homeTeamId,awayTeamId:m.awayTeamId,
 homeTeamName:m.homeTeamName,awayTeamName:m.awayTeamName,modelHash:'a'.repeat(64)};
 const data={strategySwitch:{},leagueBaseline:{records:[r]}};
 assert.equal(modelModule.exports.trainedMatchRecommendation(data,m),r);
 for(const bad of [{...m,homeTeamId:m.awayTeamId},{...m,kickoffTime:'2030-01-01T00:00:00Z'},{...m,homeTeamName:'other'}])assert.equal(modelModule.exports.trainedMatchRecommendation(data,bad),null);
 data.leagueBaseline.records.push(r);assert.equal(modelModule.exports.trainedMatchRecommendation(data,m),null);
});
async function trainedCoverage(targetRows,records=[]){
 const ports=memoryPorts();ports.trainedOnly=true;ports.prdPaperPool={};
 const transaction=ports.transaction;
 ports.transaction=(lane,action)=>transaction(lane,repo=>{
  repo.todayTargets=async()=>structuredClone(targetRows);
  repo.leagueBaselineProjection=async(businessDate,updatedAt)=>({version:'league-baseline-directions-v1',businessDate,updatedAt,records,blocked:0,formalEligible:false});
  return action(repo);
 });
 const before=JSON.stringify({targetRows,records});
 assert.equal((await createRuntime(ports,{validators}).view()).ok,true);
 assert.equal(JSON.stringify({targetRows,records}),before);
 assert.deepEqual(ports.state.decisions,[]);assert.deepEqual(ports.state.combos,[]);
 return ports.state.view.coverage;
}

test('trained coverage counts the complete unique day including a finished current and history duplicate',async()=>{
 const current=Array.from({length:12},(_,index)=>match(index+1));current[0].status='FINISHED';
 const rows=[...current.map(payload=>({dataset:'current',payload})),{dataset:'history',payload:structuredClone(current[0])}];
 const coverage=await trainedCoverage(rows);
 assert.equal(rows.length,13);assert.equal(coverage.targetCount,12);assert.equal(coverage.publishableCount,0);
 assert.equal(coverage.qualifiedCount,0);assert.equal(coverage.unqualifiedCount,12);assert.equal(coverage.coverageRatio,0);
 assert.equal(coverage.missingTotal,12);assert.equal(coverage.missing.length,12);assert.equal(coverage.hasMore,false);
 assert.equal(coverage.missing.filter(row=>row.sourceMatchId==='1').length,1);
 assert.ok(coverage.missing.every(row=>row.reasonText.startsWith('等待本联赛训练参数')));
});

test('trained coverage prefers the current identity over earlier history without qualifying model references',async()=>{
 const current=match(1),history={...current,sourceMatchId:'sporttery_1',homeTeamId:'old-home',eventVersion:'2026-09-17T14:00:00Z'};
 const records=[{event:{sourceMatchId:'1',eventVersion:current.eventVersion,homeTeamId:current.homeTeamId,awayTeamId:current.awayTeamId}}];
 const coverage=await trainedCoverage([{dataset:'history',payload:history},{dataset:'current',payload:current},{dataset:'current',payload:structuredClone(current)}],records);
 assert.equal(coverage.targetCount,1);assert.equal(coverage.publishableCount,1);assert.equal(coverage.qualifiedCount,0);
 assert.equal(coverage.unqualifiedCount,1);assert.equal(coverage.missingTotal,1);assert.equal(coverage.coverageRatio,0);
 assert.equal(coverage.missing.length,1);assert.equal(coverage.missing[0].sourceMatchId,'1');
 assert.match(coverage.missing[0].reasonText,/已有球队模型参考/);
});

test('trained coverage cannot count an adoption when duplicate current identities conflict',async()=>{
 const current=match(1),conflict={...current,awayTeamId:'conflicting-away'};
 const records=[{event:{sourceMatchId:'1',eventVersion:current.eventVersion,homeTeamId:current.homeTeamId,awayTeamId:current.awayTeamId}}];
 const coverage=await trainedCoverage([{dataset:'current',payload:current},{dataset:'current',payload:conflict}],records);
 assert.equal(coverage.targetCount,1);assert.equal(coverage.publishableCount,0);assert.equal(coverage.qualifiedCount,0);
 assert.equal(coverage.missingTotal,1);assert.equal(coverage.missing.length,1);
 assert.match(coverage.missing[0].reasonText,/等待本联赛训练参数/);
});

test('trained coverage truncates after deduplication and retains history-only finished targets',async()=>{
 const rows=Array.from({length:33},(_,index)=>match(index+1)).flatMap(payload=>[
  {dataset:'current',payload},{dataset:'history',payload:structuredClone(payload)}]);
 const finished={...match(34),status:'FINISHED'};
 rows.push({dataset:'history',payload:finished},{dataset:'current',payload:{...match(35),businessDate:'2026-09-18'}});
 const coverage=await trainedCoverage(rows);
 assert.equal(coverage.targetCount,34);assert.equal(coverage.publishableCount,0);assert.equal(coverage.missingTotal,34);
 assert.equal(coverage.missing.length,32);assert.equal(new Set(coverage.missing.map(row=>row.sourceMatchId)).size,32);assert.equal(coverage.hasMore,true);
 const historyOnly=await trainedCoverage([{dataset:'history',payload:finished}]);
 assert.equal(historyOnly.targetCount,1);assert.equal(historyOnly.publishableCount,0);assert.equal(historyOnly.missing[0].sourceMatchId,'34');
 const empty=await trainedCoverage([]);assert.equal(empty.targetCount,0);assert.equal(empty.coverageRatio,null);assert.deepEqual(empty.missing,[]);
});

test('the actual runtime projection parses for current UI',async()=>{const x=parseRecommendationCenter(await sample());assert.equal(x.current.length,3);assert.equal(x.previews.length,2);assert.equal(x.review.statistics.single.published,3);});

async function targetPayload(){
 const payload=await sample();
 const rows=payload.recommendationCenter.current.map((row,i)=>{
  const d={...row.decision,upstreamModelVersion:i===2?'target-b':'target-a'};delete d.recordHash;d.recordHash=hash(d);
  return {...row,decision:d,settlement:i===2?{state:'PENDING'}:{state:i===0?'WON':'LOST',actual:i===0?d.tipCode:'2',resultEventId:'target-result-'+i}};
 });
 payload.recommendationCenter.review.qualityReport=require('../scripts/recommendationPlatform/qualityReport.cjs').buildQualityReport(rows,{asOf:Date.parse(rows[0].decision.kickoffTime)+86400000});
 return payload;
}
test('65 percent target parser keeps model versions, settled denominators and pending-only rates separate; old payloads remain valid',async()=>{
 const payload=await targetPayload(),parsed=parseRecommendationCenter(payload).review.qualityReport.hitRateTarget;
 assert.equal(parsed.targetHitRate,.65);assert.equal(parsed.formalPromotion,false);
 const [a,b]=parsed.byModelVersion;assert.equal(a.modelVersion,'target-a / coherent-market-primary-v1');assert.equal(a.windows.last7.hitRate,.5);assert.equal(a.windows.last7.won,1);assert.equal(a.windows.last7.settled,2);
 assert.equal(b.windows.last30.hitRate,null);assert.equal(b.windows.last30.pending,1);assert.equal(b.windows.last30.numericTargetReached,null);assert.equal(b.windows.last30.evidenceSufficient,false);
 delete payload.recommendationCenter.review.qualityReport.hitRateTarget;
 assert.equal(parseRecommendationCenter(payload).review.qualityReport.hitRateTarget,undefined);
});
test('target parser rejects promotion, invented rates, changed policy, intervals, windows and duplicate versions',async()=>{
 const base=await targetPayload();
 for(const change of [
  t=>{t.formalPromotion=true;},t=>{t.targetHitRate=.1;},t=>{t.byModelVersion[0].overall.hitRate=.9;},
  t=>{t.byModelVersion[0].windows.last7.numericTargetReached=true;},t=>{t.byModelVersion[0].windows.last7.sampleSufficient=true;},
  t=>{t.byModelVersion[0].windows.last7.evidenceSufficient=true;},t=>{t.byModelVersion[0].windows.last7.hitRateInterval95.lower=.65;},
  t=>{t.byModelVersion[0].windows.last7.blockers=[];},t=>{t.byModelVersion[0].windows.last7.from='2020-01-01';},
  t=>{t.byModelVersion[0].windows.last30.published++;},t=>{t.byModelVersion[1].overall.hitRate=0;},
  t=>{t.byModelVersion.push(structuredClone(t.byModelVersion[0]));},t=>{t.byModelVersion[0].modelVersion='unknown';},
 ]){const payload=structuredClone(base);change(payload.recommendationCenter.review.qualityReport.hitRateTarget);assert.throws(()=>parseRecommendationCenter(payload),/hit-rate target/);}
});
test('published lifecycle distinguishes fresh, expired, future quotes and review-only records',async()=>{
 const row=parseRecommendationCenter(await sample()).current[0],d=row.decision,at=Date.parse(d.quoteObservedAt);
 assert.equal(view.publicationLifecycle(d,at),'open');
 assert.equal(view.publicationLifecycle(d,at+15*60000),'open');
 assert.equal(view.publicationLifecycle(d,at+15*60000+1),'quote-stale');
 assert.equal(view.publicationLifecycle(d,at-1),'quote-stale');
 assert.equal(view.publicationLifecycle(d,Date.parse(d.cutoffTime)),'review-only');
 assert.equal(view.publicationLifecycle(d,NaN),'review-only');
 assert.match(view.publicationLifecycleLabel('quote-stale','zh'),/观望/);
 const q={...row.selectionQuality,qualified:true,expectedValue:-.1};
 assert.match(publishedStatus.selectionReferenceLabel(q,'zh'),/价格不支持/);
 assert.match(publishedStatus.selectionReferenceLabel({...q,expectedValue:.1},'zh'),/模型未验证/);
 assert.match(publishedStatus.selectionReferenceLabel({...q,qualified:false},'zh'),/低置信/);
 assert.match(renderPublished({...row,selectionQuality:q},true),/模型方向 · 当前价格不支持/);
});
test('current outcome study keeps its decision binding and rejects changed prices or promotion flags',async()=>{
 const payload=await sample(),raw=payload.recommendationCenter.current.find(row=>row.outcomeResearch);
 assert(raw,'open current decision should carry the three-outcome study');
 const parsed=parseRecommendationCenter(payload).current.find(row=>row.decision.decisionId===raw.decision.decisionId);
 assert.equal(parsed.outcomeResearch.decisionId,parsed.decision.decisionId);
 assert.equal(parsed.outcomeResearch.recordHash,parsed.decision.recordHash);
 assert.equal(parsed.outcomeResearch.formalPromotionEligible,false);
 assert.equal(parsed.outcomeResearch.outcomes.length,3);
 for(const mutate of [
  r=>{r.recordHash='0'.repeat(64);},
  r=>{r.formalPromotionEligible=true;},
  r=>{r.outcomes[0].expectedValue+=.1;},
  r=>{r.outcomes[0].fairMarketProbability+=.1;},
  r=>{r.outcomes[0].odds+=.1;},
 ]){
  const copy=structuredClone(payload),target=copy.recommendationCenter.current.find(row=>row.decision.decisionId===raw.decision.decisionId).outcomeResearch;
  mutate(target);
  assert.throws(()=>parseRecommendationCenter(copy));
 }
});
test('client rejects a promoted draw or upset and a category that contradicts its candidate',async()=>{
 const payload=await sample(),raw=payload.recommendationCenter.current.find(row=>row.outcomeResearch);
 assert(raw);
 const reject=mutate=>{
  const copy=structuredClone(payload);
  const research=copy.recommendationCenter.current.find(row=>row.decision.decisionId===raw.decision.decisionId).outcomeResearch;
  mutate(research);
  assert.throws(()=>parseRecommendationCenter(copy),/Contradictory outcome research/);
 };
 reject(r=>{r.category='balanced-draw';r.candidateCode='X';r.reasons=['category-holdout-unvalidated'];r.researchQualified=true;});
 reject(r=>{r.category='upset-signal';r.candidateCode='2';r.reasons=['category-holdout-unvalidated'];r.researchQualified=true;});
 reject(r=>{r.category='balanced-draw';r.candidateCode='1';r.reasons=['category-holdout-unvalidated'];});
 reject(r=>{r.category='upset-signal';r.candidateCode='1';r.reasons=['category-holdout-unvalidated'];});
 reject(r=>{r.category='watch';r.candidateCode='1';});
 reject(r=>{r.researchQualified=true;r.reasons=[];}); // Negative-EV favorite cannot be value-qualified.
 reject(r=>{r.researchQualified='true';});
});
test('negative-EV favorite is shown as a tendency to watch, not a selectable value pick',async()=>{
 const data=parseRecommendationCenter(await sample()),row=data.current[0],research=row.outcomeResearch;
 assert.equal(research.category,'strong-favorite');
 assert(research.outcomes.find(item=>item.code===research.candidateCode).expectedValue<0);
 assert.equal(research.researchQualified,false);
 assert.equal(view.outcomeCategoryLabel(research.category,true),'热门走势');
 assert.match(view.outcomeResearchFavoriteValueWarning(research,true),/模型估值为负，仅供观察/);
 const rendered=renderedText(data,{},Date.parse(row.decision.publishedAt));
 assert.match(rendered,/热门倾向，但模型估值为负，仅供观察/);
 assert.match(rendered,/data-research-qualified="false"/);
 const detail=renderPublished(row,false);
 assert.match(detail,/热门倾向，但模型估值为负，仅供观察/);
 assert.match(detail,/data-research-qualified="false"/);
 assert.equal(research.candidateCode,'1','published direction remains untouched');
});
test('bound official handicap SP uses the selected quote only for its own outcome',()=>{
 const analysis={tipCode:'2',marketReference:{source:'sporttery:HHAD',selectedOdds:2.75,odds:{'1':2.05,X:3.4,'2':2.75}}};
 assert.equal(boundOfficialHandicapSp(analysis,'1'),2.05);
 assert.equal(boundOfficialHandicapSp(analysis,'2'),2.75);
 delete analysis.marketReference.odds;
 assert.equal(boundOfficialHandicapSp(analysis,'2'),2.75);
 assert.equal(boundOfficialHandicapSp(analysis,'1'),null,'a companion SP cannot be borrowed for the independent handicap leader');
 analysis.marketReference.source='third-party';
 assert.equal(boundOfficialHandicapSp(analysis,'2'),null);
});
test('existing v2 frozen combo remains valid, settleable and readable after v3 publication',()=>{
  const now=Date.parse('2026-09-17T13:00:00Z'),publication={generationId:'legacy-v2-test',manifestHash:'a'.repeat(64),committedAt:new Date(now).toISOString()};
  const decisions=[1,2].map(id=>makeDecision(match(id,now),{now,publication}).decision);
  const current=freezeCombo(chooseCombo(decisions,2,now),now);
  assert(current);
  const old={...structuredClone(current),version:'unified-combo-v2',rankingMethod:'sum-log-unconditional-market-probability'};
  old.id=`combo_${hash([old.version,old.businessDate,old.size,old.selectionIds])}`;
  delete old.recordHash;old.recordHash=hash(old);
  assert(validCombo(old,{frozen:true}));
  const settled=settleCombo(old,new Map());assert.equal(settled.state,'PENDING');
  const parsed=view.parseRecommendationComboRow({combo:old,settlement:settled});
  assert.equal(parsed.combo.version,'unified-combo-v2');
  assert.deepEqual(parsed.combo.selectionIds,old.selectionIds);
});
test('a later attested opposite reference warns on today\'s frozen HAD combo without changing its hash',async()=>{
  const p=memoryPorts(),at=Date.parse('2026-09-17T13:00:00Z');p.now=at;
  p.current=[1,2,3].map(id=>match(id,at));
  const runtime=createRuntime(p,{validators});await runtime.publishingCycle();
  const frozen=p.state.combos.find(c=>c.size===2);assert(frozen);
  const frozenHash=frozen.recordHash;
  const opposite=structuredClone(p.current.find(m=>m.sourceMatchId==='1'));
  opposite.predictions=[{marketType:'BEST',recommendationAction:'reference',oddsPoolCode:'HAD',tipCode:'2',odds:4.5}];
  opposite.predictionMeta={decisionGeneratedAt:new Date(at).toISOString(),decisionId:'late-reference',
    modelVersion:opposite.probabilityModel.version,policyVersion:'reference-test-v1',
    featureSnapshot:{sourceMatchId:'1',kickoffTime:opposite.kickoffTime,capturedAt:new Date(at-1000).toISOString()}};
  const bound=bindPublicReferenceDecision(opposite,null,new Date(at+60000).toISOString());
  p.current=[bound,...p.current.filter(m=>m.sourceMatchId!=='1')];p.now=at+2*60000;
  await runtime.view();
  const projected=parseRecommendationCenter({recommendationCenter:p.state.view});
  const flagged=projected.todayCombos.find(row=>row.combo.id===frozen.id);
  assert(flagged?.currentAdvisory?.some(item=>item.referenceTipCode==='2'&&!item.knownAtFreeze));
  assert.equal(p.state.combos.find(c=>c.id===frozen.id).recordHash,frozenHash);
  assert.equal(validCombo(p.state.combos.find(c=>c.id===frozen.id),{frozen:true}),true);
});
test('SP review groups must partition the verified settled sample before display',async()=>{
 const payload=await sample(),report=payload.recommendationCenter.review.qualityReport;
 assert.equal(Object.values(report.bySpBucket).reduce((n,g)=>n+g.settled,0),report.overall.settled);
 assert.equal(Object.values(report.byModelPriceSignal).reduce((n,g)=>n+g.settled,0),report.overall.settled);
 assert.equal(parseRecommendationCenter(payload).review.qualityReport.bySpBucket.sp_le_1_45.settled,0);
 report.bySpBucket.sp_le_1_45.settled++;
 assert.throws(()=>parseRecommendationCenter(payload),/Invalid model quality cohort|Incomplete model quality partition/);
});
test('empty SP cohorts cannot claim wins, profit or probability accuracy',async()=>{
 for(const [field,value] of [['hitRate',1.5],['flatStakeNetUnits',1e9],['flatStakeRoi',.8]]){
  const payload=await sample();payload.recommendationCenter.review.qualityReport.bySpBucket.sp_le_1_45[field]=value;
  assert.throws(()=>parseRecommendationCenter(payload),/Invalid model quality cohort/,field);
 }
});
test('selection-quality EV must match the frozen published HAD probability and SP',async()=>{
 const payload=await sample(),row=payload.recommendationCenter.current[0];
 assert(Math.abs(row.selectionQuality.expectedValue-(row.decision.modelProbability*row.decision.odds-1))<1e-12);
 row.selectionQuality.expectedValue+=.05;
 assert.throws(()=>parseRecommendationCenter(payload),/Selection quality EV disagrees with frozen decision/);
});
test('same-direction warning counts all published directions, including watch rows, only for a real slate',async()=>{
 const rows=parseRecommendationCenter(await sample()).current;
 assert.equal(rows.length,3);
 const direction=rows[0].decision.tipCode;
 assert(rows.every(row=>row.decision.tipCode===direction));
 assert.deepEqual(sameDirectionConcentration(rows),{count:3,direction});
 assert.equal(sameDirectionConcentration(rows.slice(0,2)),null);
 assert.equal(sameDirectionConcentration(rows.map((row,index)=>index===2?{...row,decision:{...row.decision,tipCode:direction==='1'?'2':'1'}}:row)),null);
});
test('missing product field is a read error rather than an empty successful recommendation pool',()=>assert.throws(()=>parseRecommendationCenter({ok:true,previews:[],today:[]})));
test('invalid numbers are rejected before .toFixed',async()=>{for(const v of [null,'1.8',NaN,true]){const x=await sample();x.recommendationCenter.current[0].decision.odds=v;assert.throws(()=>parseRecommendationCenter(x));}});
test('a changed combo direction cannot be presented as the same decision',async()=>{const x=await sample();x.recommendationCenter.previews[0].legs[0].tipCode='2';assert.throws(()=>parseRecommendationCenter(x));});
test('each combo leg requires the exact decision ID',async()=>{const x=await sample();x.recommendationCenter.previews[0].decisionIds[0]='other';assert.throws(()=>parseRecommendationCenter(x));});
test('late publication timestamp rejects the row',async()=>{const x=await sample();x.recommendationCenter.current[0].decision.publishedAt='2026-09-17T17:00:00Z';assert.throws(()=>parseRecommendationCenter(x));});
test('uncalibrated status cannot be disguised as a validated prediction',async()=>{const x=await sample();x.recommendationCenter.current[0].decision.modelValidation='validated';assert.throws(()=>parseRecommendationCenter(x));});
test('wrong probability vector is rejected',async()=>{const x=await sample();x.recommendationCenter.current[0].decision.probabilities['1']=.8;assert.throws(()=>parseRecommendationCenter(x));});
test('missing summary or contradictory counts fail instead of showing zero performance',async()=>{for(const apply of [x=>delete x.review.statistics.single,x=>x.review.statistics.single.won=999]){const x=await sample();apply(x.recommendationCenter);assert.throws(()=>parseRecommendationCenter(x));}});
test('hit rate is recomputed from audited counts, not trusted as another unrelated field',async()=>{const x=await sample();x.recommendationCenter.review.statistics.single.hitRate=1;assert.equal(parseRecommendationCenter(x).review.statistics.single.hitRate,null);});
test('preview becomes unavailable after cutoff or quote staleness',async()=>{const p=parseRecommendationCenter(await sample()).previews[0];assert.equal(visiblePreview(p,Date.parse('2026-09-17T14:00:00Z')),false);assert.equal(visiblePreview(p,Date.parse('2026-09-17T10:16:00Z')),false);});
test('settlement failure leaves visible publications and a separate stale-review state',async()=>{const p=memoryPorts(),r=createRuntime(p,{validators});await r.publishingCycle();p.faults.add('history');await r.settlementCycle();const x=parseRecommendationCenter({recommendationCenter:p.state.view});assert.equal(x.current.length,3);assert.equal(x.lanes.settlement.status,'error');});
test('frozen records remain parseable across midnight and retain bound IDs',async()=>{const p=memoryPorts();p.now=Date.parse('2026-09-17T13:00:00Z');p.current=[1,2,3].map(id=>match(id,p.now));const r=createRuntime(p,{validators});await r.publishingCycle();p.now=Date.parse('2026-09-17T17:00:00Z');await r.view();const x=parseRecommendationCenter({recommendationCenter:p.state.view});assert.equal(x.review.combos.length,2);assert.equal(x.todayCombos.length,0);});

test('handicap calibration profile is exposed even before groups become active',async()=>{const x=parseRecommendationCenter(await sample());assert.equal(x.review.handicapCalibration.version,'handicap-calibration-v2');assert.equal(typeof x.review.handicapCalibration.profileHash,'string');assert.equal(x.review.handicapCalibration.sampleRows,0);});
test('tampered handicap calibration profile is rejected by frontend parsing',async()=>{const x=await sample();x.recommendationCenter.review.handicapCalibration.profileHash='bad';assert.throws(()=>parseRecommendationCenter(x));});

test('top-card summary exposes the aligned handicap extension and supports older summary fixtures',()=>{
  const summary=primarySelectionSummary({tipCode:'1',odds:1.72,modelProbability:.61,handicapAnalysis:{tipCode:'X',handicapLine:-1,handicapLineText:'-1',modelProbability:.38,marketReference:{selectedOdds:3.45},historicalCalibration:{applied:true}}});
  assert.deepEqual(summary,{had:{code:'1',odds:1.72,probability:.61},handicap:{status:'recommend',code:'X',line:-1,lineText:'-1',probability:.38,odds:3.45,calibrated:true,conditional:false,overallCode:null,riskCode:null,riskProbability:null,suggestedCode:null,suggestedProbability:null}});
});
test('top-card summary keeps handicap slot explicitly unavailable when no handicap analysis exists',()=>{
  const summary=primarySelectionSummary({tipCode:'2',odds:2.1,modelProbability:.47,handicapAnalysis:null});
  assert.equal(summary.had.code,'2');assert.equal(summary.handicap,null);
});

test('top-card summary uses coherent companion direction even when standalone HHAD diagnostic differs',()=>{
  const summary=primarySelectionSummary({tipCode:'1',odds:1.6,modelProbability:.6,handicapAnalysis:{tipCode:'X',handicapLine:-1,handicapLineText:'-1',modelProbability:.7,probabilityBasis:'conditional-on-straight-primary',overallTipCode:'2',marketReference:null,historicalCalibration:{applied:false}}});
  assert.equal(summary.had.code,'1');assert.equal(summary.handicap.code,'X');assert.equal(summary.handicap.conditional,true);assert.equal(summary.handicap.overallCode,'2');
});

async function mixedSample(){
  const p=memoryPorts();
  p.current[0]={...p.current[0],handicapLine:1,handicapOdds:{odds1:1.65,oddsX:3.8,odds2:4.8},handicapOddsSource:'sporttery:HHAD',handicapOddsUpdatedAt:new Date(p.now).toISOString(),
    probabilityModel:{...p.current[0].probabilityModel,calculationTrace:{poisson:{lambdas:{home:1.7,away:.8}}}}};
  await createRuntime(p,{validators}).publishingCycle();
  return {recommendationCenter:p.state.view};
}
test('real mixed runtime projection uses frozen HHAD selection odds without changing parent HAD evidence',async()=>{
  const payload=await mixedSample(),x=parseRecommendationCenter(payload),c=x.previews.find(c=>c.size===2);
  assert.ok(c.selections.some(s=>s.market==='HHAD'));assert.ok(c.selections.some(s=>s.market==='HAD'));
  const i=c.selections.findIndex(s=>s.market==='HHAD'),pick=comboLegSelection(c,i);
  assert.equal(pick.handicapLine,1);assert.equal(pick.tipCode,'1');assert.equal(pick.odds,1.65);assert.equal(c.legs[i].odds,1.8);
  assert.equal(pick.probabilityBasis,'unconditional');assert.equal(pick.modelProbability,c.legs[i].handicapAnalysis.overallProbabilities[pick.tipCode]);
  assert.equal(c.totalOdds,2.97);assert.equal(c.legs[i].recordHash,x.current.find(r=>r.decision.decisionId===c.legs[i].decisionId).decision.recordHash);
});
test('mixed parser rejects conditional probability, wrong market line, changed quote and rebound selection',async()=>{
  const changes=[s=>s.probabilityBasis='conditional-on-straight-primary',s=>s.handicapLine=-1,s=>s.odds=1.8,s=>s.decisionRecordHash='0'.repeat(64),s=>s.quoteSource='sporttery:HAD',s=>s.quoteObservedAt='2026-09-17T09:59:00Z',s=>s.probabilities={'1':.55,X:.25,'2':.2}];
  for(const change of changes){const payload=await mixedSample(),c=payload.recommendationCenter.previews.find(c=>c.size===2),s=c.selections.find(s=>s.market==='HHAD');change(s);assert.throws(()=>parseRecommendationCenter(payload));}
  const payload=await mixedSample();payload.recommendationCenter.previews[0].selectionIds.pop();assert.throws(()=>parseRecommendationCenter(payload));
});
test('mixed preview expires by the selected HHAD quote even if parent HAD remains fresh',async()=>{
  const x=parseRecommendationCenter(await mixedSample()),c=x.previews.find(c=>c.selections.some(s=>s.market==='HHAD')),s=c.selections.find(s=>s.market==='HHAD');
  s.quoteObservedAt='2026-09-17T09:46:00Z';
  assert.equal(visiblePreview(c,Date.parse('2026-09-17T10:00:00Z')),true);
  assert.equal(visiblePreview(c,Date.parse('2026-09-17T10:02:00Z')),false);
});
test('legacy all-HAD combo remains readable and never borrows later handicap selections',async()=>{
  const payload=await sample();for(const c of payload.recommendationCenter.previews){c.version='unified-combo-v1';delete c.selections;delete c.selectionIds;c.rawTotalOdds=c.legs.reduce((p,l)=>p*l.odds,1);c.totalOdds=Number(c.rawTotalOdds.toFixed(2));}
  const c=parseRecommendationCenter(payload).previews[0];assert.equal(c.version,'unified-combo-v1');assert.equal(comboLegSelection(c,0).market,'HAD');assert.equal(comboLegSelection(c,0).odds,c.legs[0].odds);
});
test('conditional sample rate is distinct from full-cohort and both-directions rate',async()=>{
  const payload=await sample(),zero={published:0,settled:0,won:0,lost:0,pending:0,void:0,disputed:0,hitRate:null};
  payload.recommendationCenter.review.statistics.handicapBreakdown={standaloneV1:zero,companionV2All:{...zero,published:4,settled:4,won:2,lost:2},companionV2WhenHadWon:{...zero,published:2,settled:2,won:1,lost:1},companionV2BothWon:{...zero,published:4,settled:4,won:1,lost:3}};
  const b=parseRecommendationCenter(payload).review.statistics.handicapBreakdown;assert.equal(b.companionV2All.hitRate,.5);assert.equal(b.companionV2WhenHadWon.hitRate,.5);assert.equal(b.companionV2BothWon.hitRate,.25);assert.equal(b.companionV2WhenHadWon.settled,2);
  payload.recommendationCenter.review.statistics.handicapBreakdown.companionV2BothWon.won=2;payload.recommendationCenter.review.statistics.handicapBreakdown.companionV2BothWon.lost=2;assert.throws(()=>parseRecommendationCenter(payload));
});
test('legacy narratives and calibration denominator retain their original probability basis',()=>{
  assert.equal(handicapAnalysisBasis({handicapAnalysis:{version:'handicap-margin-v1'}}),'unconditional');
  assert.equal(handicapAnalysisBasis({handicapAnalysis:{version:'handicap-margin-v3',probabilityBasis:'conditional-on-straight-primary'}}),'conditional');
  assert.equal(calibrationSampleBasis({version:'handicap-calibration-v1'}),'all');assert.equal(calibrationSampleBasis({version:'handicap-calibration-v2'}),'had-won');
});

function renderedText(data,props,now){
  const vm=require('node:vm'),module={exports:{}},react=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/components/recommendations/RecommendationCenter.tsx'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  vm.runInNewContext(code,{module,exports:module.exports,Date:now==null?Date:class extends Date{static now(){return now;}},require:function componentRequire(id){
    if(id==='react')return react;if(id==='react/jsx-runtime')return require(id);
    if(['../../services/publishedMatchRecommendation','../../services/reviewedPresentation'].includes(id))return require('../scripts/lib/loadReviewTsForVerification.cjs')(ts,path.resolve(__dirname,'../src/services',id.split('/').pop()+'.ts'));
    if(id==='../../services/publishedReviewCoverage')return require(path.join(dir,'publishedReviewCoverage.ts'));
    if(id==='./PublishedReviewCoverage'||id==='./LeagueBaselineDirections'||id==='./DailyBulletinPanel'||id==='./ReviewedAnalysis'){
      const component={exports:{}};
      const source=fs.readFileSync(path.join(__dirname,'../src/components/recommendations',id.slice(2)+'.tsx'),'utf8');
      vm.runInNewContext(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,
        {module:component,exports:component.exports,Date,Intl,URL,require:key=>key==='./PublishedReviewCoverage'||key==='./ReviewedAnalysis'||key==='../../services/publishedReviewCoverage'?componentRequire(key):key.endsWith('.css')?{}:key==='../../services/recommendationCenterView'?view:['../../services/publishedMatchRecommendation','../../services/reviewedPresentation'].includes(key)?require('../scripts/lib/loadReviewTsForVerification.cjs')(ts,path.resolve(__dirname,'../src/services',key.split('/').pop()+'.ts')):require(key)});
      return component.exports;
    }
    if(id==='./SelectionQualityNote')return require('./fixtures/selection-quality-note-module.cjs');
    if(id==='../../services/publishedRecommendationStatus.cjs')return publishedStatus;
    if(id==='./DayCoverage')return {DayCoverage:()=>null};
    if(id==='./MarketComparison')return {MarketComparison:()=>null};
    if(id==='./PrdPaperDirections')return {PrdPaperDirections:()=>null};
    if(id==='../../hooks/useRecommendationCenter')return {useRecommendationCenter:()=>({data,loading:false,failed:false,authorizationRequired:false,refresh:()=>{}})};
    if(id==='../../hooks/useRecommendationReviewPage')return {useRecommendationReviewPage:filters=>{
      const source=filters.kind==='single'?data.review.singles:data.review.combos.filter(row=>row.combo.size===(filters.kind==='two'?2:3));
      const rows=source.slice((filters.page-1)*filters.pageSize,filters.page*filters.pageSize).map(row=>({...row,selectedMarket:'HAD',selectedSettlement:row.settlement,selectedOdds:row.decision?.odds||row.combo?.totalOdds,oddsState:'available',versionKey:'a'.repeat(64),versionLabel:'fixture'}));
      const summary=data.review.statistics[filters.kind==='single'?'single':filters.kind];
      return{data:{rows,total:source.length,page:filters.page,pageCount:Math.ceil(source.length/filters.pageSize),summary:{all:summary,windows:{last7:summary,last30:summary}},versions:[]},loading:false,failed:false,authorizationRequired:false,refresh:()=>{}};
    }};
    if(id==='../FollowButton')return {FollowButton:()=>null};
    if(id==='../TeamBadge')return {TeamBadge:({team})=>react.createElement('span',{'data-badge-name':team.name.zh})};
    if(id==='../../services/publishedMatchRecommendation')return modelModule.exports;
    if(id==='../../services/recommendationCenterView')return view;if(id==='./DualResearchV2')return {DualResearchV2:()=>null};if(id==='lucide-react')return {RefreshCw:()=>null,ChevronDown:()=>null,Search:()=>null,ArrowUpRight:()=>null};if(id.endsWith('.css'))return {};throw Error(id);
  }});
  return renderToStaticMarkup(react.createElement(module.exports.RecommendationCenter,{language:'zh',onSelectMatch:()=>{},...props}));
}

test('empty combo renders reported candidate/reference/watch counts and supplied coverage reasons',async()=>{
  const data=parseRecommendationCenter(await sample()),now=Date.parse(data.updatedAt);
  data.previews=[];data.todayCombos=[];
  Object.assign(data.lanes.combos,{candidateCount:0,referenceCount:7,watchCount:7});
  data.coverage={businessDate:data.businessDate,missing:[{homeTeamName:'法国',awayTeamName:'比利时',reasonText:'模型与同期官方市场差异过大，仅供观望'}],hasMore:false};
  const markup=renderedText(data,{selectedTab:'two'},now);
  assert.match(markup,/本轮通过筛选的候选为0场/);
  assert.match(markup,/合格候选 0 · 参考 7 · 观察 7/);
  assert.match(markup,/法国 - 比利时：模型与同期官方市场差异过大/);
  assert.doesNotMatch(markup,/新场次到达后自动重算/);
});
test('rendered mixed combo shows selected HHAD line and SP plus unconditional explanation',async()=>{
  const payload=await mixedSample(),c=payload.recommendationCenter.previews.find(c=>c.size===2);c.frozenAt=c.generatedAt;
  payload.recommendationCenter.review.combos=[{combo:c,settlement:{state:'PENDING'}}];
  const html=renderedText(parseRecommendationCenter(payload),{mode:'review',initialTab:'two'});
  assert.match(html,/让球胜平负<!-- --> \+1|让球胜平负 \+1/);assert.match(html,/SP 1\.65/);assert.match(html,/SP 2\.97/);assert.match(html,/本腿复用本场已发布的兼容方向/);assert.match(html,/sporttery:HHAD/);
});

function extensionDecision(straight,line,tip,probabilities){
  return {tipCode:straight,odds:1.8,modelProbability:.55,handicapAnalysis:{tipCode:tip,handicapLine:line,handicapLineText:line>0?'+'+line:String(line),modelProbability:probabilities?.[tip]??.6,probabilities,marketReference:{selectedOdds:2.5},historicalCalibration:{applied:false}}};
}
test('extension passes opposing home and away handicap risks without promoting the aligned runner-up',()=>{
  for(const [straight,line,tip,vector,alternative] of [
    ['1',-1,'2',{'1':.24,X:.32,'2':.44},'X'],
    ['1',-2,'2',{'1':.29,X:.25,'2':.46},'1'],
    ['2',1,'1',{'1':.41,X:.24,'2':.35},'2'],
    ['2',2,'1',{'1':.51,X:.29,'2':.2},'X'],
  ]){
    const d=extensionDecision(straight,line,tip,vector),before=JSON.stringify(d),h=primarySelectionSummary(d).handicap;
    assert.equal(h.status,'pass');assert.equal(h.code,null);assert.equal(h.probability,null);assert.equal(h.odds,null);
    assert.equal(h.riskCode,tip);assert.equal(h.riskProbability,vector[tip]);assert.equal(h.suggestedCode,alternative);
    assert.equal(JSON.stringify(d),before);assert.match(view.handicapExtensionText(h,'zh').title,/不追让球/);
  }
});
test('signed lines preserve draw and receiving-side mappings instead of using absolute handicap',()=>{
  for(const [straight,line,aligned] of [['X',-1,'2'],['X',2,'1'],['1',1,'1'],['2',-1,'2']]){
    const vector={'1':.2,X:.2,'2':.2};vector[aligned]=.6;
    assert.equal(primarySelectionSummary(extensionDecision(straight,line,aligned,vector)).handicap.status,'recommend');
    const opposite=aligned==='1'?'2':'1',risk={'1':.2,X:.2,'2':.2};risk[opposite]=.6;
    assert.equal(primarySelectionSummary(extensionDecision(straight,line,opposite,risk)).handicap.status,'pass');
  }
});
test('zero or unavailable alternative probability never creates a usable extension',()=>{
  for(const vector of [{'1':0,X:0,'2':1},undefined,{'1':NaN,X:-.1,'2':.8},{'1':Infinity,X:1.1,'2':.8}]){
    const h=primarySelectionSummary(extensionDecision('1',-1,'2',vector)).handicap;
    assert.equal(h.status,'pass');assert.equal(h.suggestedCode,null);assert.equal(h.suggestedProbability,null);
    assert.doesNotMatch(view.handicapExtensionText(h,'zh').detail,/同向备选/);
  }
});
test('conditional risk stays conditional even when the independent diagnostic prefers another side',()=>{
  const d=extensionDecision('1',-2,'2',{'1':.2,X:.3,'2':.5});Object.assign(d.handicapAnalysis,{version:'handicap-margin-v3',probabilityBasis:'conditional-on-straight-primary',overallTipCode:'1'});
  const h=primarySelectionSummary(d).handicap;
  assert.equal(h.status,'pass');assert.equal(h.riskCode,'2');assert.equal(h.overallCode,'1');
  assert.match(view.handicapExtensionText(h,'zh').detail,/条件模型偏 让负 50.0%/);
  assert.match(view.handicapExtensionText(h,'en').detail,/Conditional model leans Handicap away 50.0%/);
});
function renderPublished(row,compact,language='zh'){
  const vm=require('node:vm'),module={exports:{}},react=require('react'),{renderToStaticMarkup}=require('react-dom/server');
  const code=ts.transpileModule(fs.readFileSync(path.join(__dirname,'../src/components/recommendations/PublishedMatchPick.tsx'),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  vm.runInNewContext(code,{module,exports:module.exports,Date,Intl,require:id=>{
    if(id==='react/jsx-runtime')return require(id);if(id==='../../services/recommendationCenterView')return view;
    if(id==='./SelectionQualityNote')return require('./fixtures/selection-quality-note-module.cjs');
    if(id==='../../services/publishedRecommendationStatus.cjs')return publishedStatus;
    if(id==='../../services/publishedMatchRecommendation')return modelModule.exports;if(id.endsWith('.css'))return {};throw Error(id);
  }});
  return renderToStaticMarkup(react.createElement(module.exports.PublishedMatchPick,{row,language,compact,now:Date.parse(row.decision.publishedAt)}));
}
test('new v3 narrow-win record renders the same independent selection in recommendation, fixture and detail without changing frozen evidence',async()=>{
  const p=memoryPorts();p.current[0]={...p.current[0],handicapLine:-2,handicapOdds:{odds1:4.6,oddsX:4.0,odds2:1.6},handicapOddsSource:'sporttery:HHAD',handicapOddsUpdatedAt:new Date(p.now).toISOString(),probabilityModel:{...p.current[0].probabilityModel,calculationTrace:{poisson:{lambdas:{home:1.2,away:.5}}}}};
  await createRuntime(p,{validators}).publishingCycle();const payload={recommendationCenter:p.state.view};
  const frozen=payload.recommendationCenter.previews.find(c=>c.selections.some(s=>s.market==='HHAD'));
  assert.ok(frozen);frozen.frozenAt=frozen.generatedAt;payload.recommendationCenter.review.combos=[{combo:frozen,settlement:{state:'PENDING'}}];
  const data=parseRecommendationCenter(payload),row=data.current[0],h=row.decision.handicapAnalysis;
  assert.equal(h.version,'handicap-margin-v3');assert.equal(h.tipCode,'2');assert.equal(primarySelectionSummary(row.decision).handicap.status,'recommend');
  const before=JSON.stringify(data),copy=view.handicapExtensionText(primarySelectionSummary(row.decision).handicap,'zh');
  for(const html of [renderedText(data,{},p.now),renderPublished(row,true),renderPublished(row,false)]){
    assert.ok(html.includes(copy.title));assert.ok(html.includes(copy.detail));assert.match(html,/data-handicap-extension="recommend"/);
    assert.ok(html.includes(row.decision.decisionId));assert.ok(html.includes(row.decision.recordHash));
  }
  const detailed=renderedText(data,{},p.now);assert.match(detailed,/无条件概率/);assert.match(detailed,/条件分支不是独立推荐/);assert.match(detailed,/不把条件分支占比当作模型胜率/);
  const combo=renderedText(data,{mode:'review',initialTab:frozen.size===2?'two':'three'});
  assert.match(combo,/让球胜平负<!-- --> -2|让球胜平负 -2/);assert.match(combo,/SP 1\.60/);
  assert.equal(JSON.stringify(data),before);
});

test('runtime coherent policy chooses the probability anchor rather than the former price override',async()=>{
 const p=memoryPorts(),base=match(81);
 base.odds={odds1:2.00,oddsX:3.40,odds2:4.00};
 base.oddsUpdatedAt=new Date(p.now).toISOString();
 base.probabilityModel.oneXTwo.final={home:40,draw:35,away:25};
 p.current=[withVerifiedInputEvidence(base)];
 const runtime=createRuntime(p,{validators});await runtime.publishingCycle();
 const parsed=parseRecommendationCenter({recommendationCenter:p.state.view});
 assert.equal(parsed.current.length,1);
 const d=parsed.current[0].decision;
 assert.equal(d.tipCode,'1');assert.equal(d.coherentPrimary.anchorMarket,'HAD');assert.equal(d.directionSelection,null);
});

test('client accepts a rounding-only difference in the selected frozen probability',async()=>{
 const p=memoryPorts(),base=match(82);
 base.odds={odds1:3.20,oddsX:4.00,odds2:1.50};
 base.oddsUpdatedAt=new Date(p.now).toISOString();
 base.probabilityModel.oneXTwo.final={home:30,draw:15.7,away:54.3};
 p.current=[withVerifiedInputEvidence(base)];
 await createRuntime(p,{validators}).publishingCycle();
 const raw=p.state.view.current[0].decision;
 assert.equal(raw.tipCode,'2');
 assert.equal(raw.coherentPrimary.anchorCode,'2');assert.equal(raw.coherentPrimary.anchorProbability,raw.modelProbability);
 const parsed=parseRecommendationCenter({recommendationCenter:p.state.view});
 assert.equal(parsed.current[0].decision.tipCode,'2');
});
