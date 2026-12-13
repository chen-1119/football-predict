'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const {createRuntime}=require('../scripts/recommendationPlatform/runtime.cjs');
const {memoryPorts,validators}=require('./recommendationFixture.cjs');
const jsx={jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};
function compile(file,req,globals={}){const module={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(require.resolve(file),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,{module,exports:module.exports,require:id=>id.endsWith('/reviewedPresentation')?require('../scripts/lib/loadReviewTsForVerification.cjs')(ts,require.resolve('../src/services/reviewedPresentation.ts')):['./PublishedReviewCoverage','./ReviewedAnalysis','./LeagueBaselineDirections','./DailyBulletinPanel'].includes(id)?compile(require.resolve('../src/components/recommendations/'+id.slice(2)+'.tsx'),req,globals):(id==='./publishedReviewCoverage.ts'||id==='../../services/publishedReviewCoverage')?require('../src/services/publishedReviewCoverage.ts'):id.endsWith('/coherentPrimarySelection.cjs')?require('../src/services/coherentPrimarySelection.cjs'):id.endsWith('/publishedRecommendationStatus.cjs')?require('../src/services/publishedRecommendationStatus.cjs'):req(id),Date,URLSearchParams,...globals});return module.exports;}
const nodes=(n,p)=>n&&typeof n==='object'?(Array.isArray(n)?n.flatMap(v=>nodes(v,p)):[...(p(n)?[n]:[]),...nodes(n.props?.children,p)]):[];
const words=n=>n==null||typeof n==='boolean'?'':Array.isArray(n)?n.map(words).join(''):typeof n==='object'?words(n.props?.children):String(n);
function bestPage(){
 let search='?tab=two&q=kept',schedule=null,now=Date.parse('2026-10-23T15:59:59Z'),savedTick;
 class Clock extends Date{static now(){return now;}}
 const mod=compile('../src/pages/BestTips.tsx',id=>{
  if(id==='react/jsx-runtime')return jsx;
  if(id==='react')return{useState:initial=>[savedTick??=(typeof initial==='function'?initial():initial),()=>{}],useEffect:()=>{}};
  if(id.endsWith('/EveningComboSeries'))return {EveningComboSeries:'evening-combos'};
  if(id.endsWith('/useOfficialSchedule'))return{useOfficialSchedule:()=>({data:schedule,loading:false,failed:!schedule})};
  if(id.endsWith('/useOfficialEditorialReferences'))return{useOfficialEditorialReferences:()=>({data:null,loading:false,failed:true})};
  if(id.endsWith('/OfficialEditorialReferences'))return{OfficialReferenceCard:'official-reference'};
  if(id.endsWith('/publishedMatchRecommendation'))return{reviewedLatestRecord:record=>record};
  if(id.endsWith('/OfficialSchedule'))return{OfficialScheduleCard:'official-card'};
  if(id==='react-router-dom')return{useSearchParams:()=>[new URLSearchParams(search),p=>{search='?'+p.toString();}]};
  if(id.endsWith('/AppContextCore'))return{useApp:()=>({language:'zh'})};
  if(id.endsWith('/RecommendationCenter'))return{RecommendationCenter:'center'};
  throw Error(id);
 },{Date:Clock});
 return {render:()=>mod.BestTips({onSelectMatch(){}}),setSchedule:data=>{schedule=data;},setNow:at=>{now=at;},
  get search(){return search;},set search(value){search=value;}};
}
test('BestTips honors login return tab, keeps query state through tab changes and browser navigation',()=>{
 const page=bestPage();
 const render=()=>nodes(page.render(),n=>n.type==='center')[0];
 const comboSize=()=>nodes(page.render(),n=>n.type==='evening-combos').map(n=>n.props.size);
 assert.deepEqual(comboSize(),[2]);assert.equal(render().props.selectedTab,'two');render().props.onTabChange('three');assert.deepEqual(comboSize(),[3]);assert.equal(render().props.selectedTab,'three');assert.equal(new URLSearchParams(page.search).get('q'),'kept');
 page.search='?tab=two&q=kept';assert.equal(render().props.selectedTab,'two');render().props.onTabChange('single');assert.equal(new URLSearchParams(page.search).get('tab'),null);assert.equal(render().props.selectedTab,'single');
 page.search='?tab=not-a-tab';assert.equal(render().props.selectedTab,'single');
 assert.match(words(page.render()),/今日官方赛程暂时无法核验/);
});
test('current schedule uses the render clock for freshness and Beijing midnight even before the next timer tick',()=>{
 const page=bestPage(),start=Date.parse('2026-10-23T15:59:59Z');
 const data={businessDate:'2026-10-23',events:[{eventId:'123'}],sourceReceivedAt:new Date(start).toISOString(),
  quoteReceivedAt:new Date(start-900000).toISOString()};
 page.search='';page.setSchedule(data);
 const schedule=()=>nodes(page.render(),n=>n.type==='official-card');
 assert.equal(schedule().length,1);
 assert.match(words(page.render()),/今日官方赛程 · 2026-10-23 · 1 场/);
 page.setNow(start+1);assert.equal(schedule().length,0);
 page.setSchedule({...data,quoteReceivedAt:data.sourceReceivedAt});assert.equal(schedule().length,1);
 page.setNow(start+1000);assert.equal(schedule().length,0);
 page.setSchedule({...data,businessDate:'2026-10-24',quoteReceivedAt:data.sourceReceivedAt});
 assert.equal(schedule().length,1);assert.match(words(page.render()),/今日官方赛程 · 2026-10-24 · 1 场/);
});
async function center(){
 const p=memoryPorts();await createRuntime(p,{validators}).publishingCycle();
 const view=compile('../src/services/recommendationCenterView.ts',require),data=view.parseRecommendationCenter({recommendationCenter:p.state.view});
 const publishedResults=compile('../src/services/publishedMatchRecommendation.ts',require);
 let now=p.now,index=0,interval,props={selectedTab:'two'},readCenter=()=>({data,loading:false,failed:false,authorizationRequired:false,refresh(){}});
 const state=[],effects=[],queued=[];
 class Clock extends Date{static now(){return now;}}
 const mod=compile('../src/components/recommendations/RecommendationCenter.tsx',id=>{
  if(id==='react')return{useState:initial=>{const i=index++;if(!(i in state))state[i]=initial;return[state[i],v=>{state[i]=typeof v==='function'?v(state[i]):v;}];},useEffect:(fn,deps)=>{const i=index++,old=effects[i];if(!old||deps.some((v,k)=>v!==old.deps[k]))queued.push(()=>{old?.cleanup?.();effects[i]={deps,cleanup:fn()};});}};
  if(id==='react/jsx-runtime')return jsx;
  if(id.endsWith('/useRecommendationCenter'))return{useRecommendationCenter:day=>readCenter(day)};
  if(id.endsWith('/useRecommendationReviewPage'))return{useRecommendationReviewPage:()=>({data:null,loading:false,failed:false})};
  if(id==='./SelectionQualityNote')return require('./fixtures/selection-quality-note-module.cjs');
  if(id==='./DayCoverage')return{DayCoverage:()=>null};
  if(id==='./MarketComparison')return{MarketComparison:()=>null};
  if(id==='./PrdPaperDirections')return{PrdPaperDirections:()=>null};
  if(id==='./DualResearchV2')return{DualResearchV2:()=>null};
  if(id.endsWith('/recommendationCenterView'))return view;
  if(id.endsWith('/publishedMatchRecommendation'))return publishedResults;
  if(id.endsWith('/TeamBadge'))return{TeamBadge:()=>null};if(id.endsWith('/FollowButton'))return{FollowButton:()=>null};
  if(id==='lucide-react'||id.endsWith('.css'))return{};throw Error(id);
 },{Date:Clock,window:{setTimeout:()=>1,clearTimeout(){},setInterval:fn=>{interval=fn;return 1;},clearInterval:()=>{interval=null;}}});
 return{data,initialNow:p.now,setNow:value=>{now=value;},tick:()=>interval?.(),stop:()=>effects.forEach(e=>e?.cleanup?.()),setProps:value=>{props={...props,...value};},setCenter:fn=>{readCenter=fn;},render:()=>{index=0;const tree=mod.RecommendationCenter({language:'zh',onSelectMatch:()=>{},...props});queued.splice(0).forEach(fn=>fn());return tree;}};
}
const combos=t=>nodes(t,n=>n.type?.name==='ComboCard');
test('review date navigation survives a failed day read, preserves only that day\'s details, and clears the directory on access denial', async()=>{
 const h=await center(),day1='2026-08-01',day2='2026-08-02',days=[day1,day2];
 const coverage={tracks:{manual:{days:days.map(businessDate=>({businessDate,publishedRecords:1}))}}};
 const history={businessDate:day1,records:[{eventId:'first-day-only'}]};
 let status=503;
 h.setProps({mode:'review',selectedTab:'single'});
 h.setCenter(day=>day===day2?{data:null,loading:false,failed:true,authorizationRequired:status===403,refresh(){}}
   :{data:{...h.data,publishedCoverage:coverage,reviewedAnalysisHistory:history},loading:false,failed:false,authorizationRequired:false,refresh(){}});
 const panel=()=>nodes(h.render(),n=>n.type?.name==='ReviewedHistoryPanel')[0]?.props;
 const first=panel();assert.equal(first.history,history);first.onSelectDay(day2);
 const failed=panel();assert.equal(failed.failed,true);assert.equal(failed.history,undefined);
 assert.deepEqual(failed.coverage.tracks.manual.days.map(row=>row.businessDate),days);
 failed.onSelectDay(day1);assert.equal(panel().history,history);
 panel().onSelectDay(day2);status=403;assert.equal(panel(),undefined);
 status=503;assert.equal(panel().coverage,undefined);assert.equal(panel().history,undefined);h.stop();
});
test('controlled combo tab responds immediately to URL navigation and click callback',async()=>{
 const h=await center();let selected;h.setProps({onTabChange:value=>{selected=value;}});assert.equal(combos(h.render())[0].props.combo.size,2);
 h.setProps({selectedTab:'three'});assert.equal(combos(h.render())[0].props.combo.size,3);
 nodes(h.render(),n=>n.type==='button'&&words(n).startsWith('2串1'))[0].props.onClick();assert.equal(selected,'two');h.setProps({selectedTab:selected});assert.equal(combos(h.render())[0].props.combo.size,2);h.stop();
});
test('idle clock expiry explains the 15-minute quote limit without calling it insufficient matches',async()=>{
 const h=await center();assert.equal(combos(h.render()).length,1);h.setNow(h.initialNow+15*60000);h.tick();assert.equal(combos(h.render()).length,1);
 h.setNow(h.initialNow+15*60000+1);h.tick();const t=h.render();assert.equal(combos(t).length,0);assert.match(words(t),/报价已超过15分钟有效期，等待新报价后自动重算/);assert.doesNotMatch(words(t),/今日无合格组合|当前可用.*需要/);h.stop();
});
test('source freshness failure stays distinct from SP floor failure and retains frozen records',async()=>{
 const h=await center(),preview=h.data.previews[0];h.data.previews=[];h.data.lanes.combos.status='error';h.data.lanes.combos.errorCode='SOURCE_STALE';h.data.lanes.combos.candidateCount=0;
 assert.match(words(h.render()),/当前报价未通过新鲜度校验/);assert.doesNotMatch(words(h.render()),/当前可用0场/);
 h.setNow(h.initialNow+16*60000);assert.match(words(h.render()),/报价已超过15分钟/);
 h.data.todayCombos=[{combo:{...preview,frozenAt:new Date(h.initialNow).toISOString()},settlement:{state:'PENDING'}}];assert.equal(combos(h.render()).length,1);assert.equal(combos(h.render())[0].props.combo.id,preview.id);h.stop();
});
test('genuinely fresh empty pool keeps its candidate shortage or SP-floor explanation',async()=>{
 const h=await center();h.data.previews=[];h.data.lanes.combos.candidateCount=1;assert.match(words(h.render()),/本轮通过筛选的候选为1场，2串1需要2场不同比赛/);assert.doesNotMatch(words(h.render()),/报价已超过15分钟/);
 h.data.lanes.combos.candidateCount=3;assert.match(words(h.render()),/今日无合格组合/);assert.match(words(h.render()),/SP≥2.50/);h.stop();
});
