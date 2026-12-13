'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),ts=require('typescript');
const {createRuntime}=require('../scripts/recommendationPlatform/runtime.cjs');
const {NOW,match,publication,memoryPorts,validators}=require('./recommendationFixture.cjs');
const {makeDecision}=require('../scripts/recommendationPlatform/decision.cjs');
function compile(file,requireFn){const module={exports:{}};vm.runInNewContext(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText,{module,exports:module.exports,require:id=>id.endsWith('/reviewedPresentation')?require('../scripts/lib/loadReviewTsForVerification.cjs')(ts,require.resolve('../src/services/reviewedPresentation.ts')):['./PublishedReviewCoverage','./ReviewedAnalysis','./LeagueBaselineDirections','./DailyBulletinPanel'].includes(id)?compile(require.resolve('../src/components/recommendations/'+id.slice(2)+'.tsx'),requireFn):(id==='./publishedReviewCoverage.ts'||id==='../../services/publishedReviewCoverage')?require('../src/services/publishedReviewCoverage.ts'):id.endsWith('/coherentPrimarySelection.cjs')?require('../src/services/coherentPrimarySelection.cjs'):id.endsWith('/publishedRecommendationStatus.cjs')?require('../src/services/publishedRecommendationStatus.cjs'):requireFn(id),Date,window:{setInterval:()=>0,clearInterval:()=>{},setTimeout:fn=>{fn();return 0;},clearTimeout:()=>{}}});return module.exports;}
const publishedResults=compile(require.resolve('../src/services/publishedMatchRecommendation.ts'),require);
function aggregate(rows){const values=rows.map(row=>row.settlement?.state||'PENDING'),count=state=>values.filter(value=>value===state).length;const won=count('WON'),lost=count('LOST'),settled=won+lost;return{published:rows.length,settled,won,lost,pending:count('PENDING'),void:count('VOID'),disputed:count('DISPUTED'),hitRate:settled?won/settled:null};}
async function harness({missingInputEvidence=false,reviewFailure=false,withHandicap=false,mode='review',initialReview,onReviewChange,onSelectMatch=()=>{}}={}){
  const p=memoryPorts();if(missingInputEvidence)for(const m of p.current){const {version,generatedAt,oneXTwo}=m.probabilityModel;m.probabilityModel={version,generatedAt,oneXTwo};}
  if(withHandicap)p.current[0]={...p.current[0],handicapLine:1,handicapOdds:{odds1:1.65,oddsX:3.8,odds2:4.8},handicapOddsSource:'sporttery:HHAD',handicapOddsUpdatedAt:new Date(p.now).toISOString(),probabilityModel:{...p.current[0].probabilityModel,calculationTrace:{poisson:{lambdas:{home:1.7,away:.8}}}}};
  await createRuntime(p,{validators}).publishingCycle();
  const view=compile(require.resolve('../src/services/recommendationCenterView.ts'),require),data=view.parseRecommendationCenter({recommendationCenter:p.state.view});
  const original=data.current[0];data.review.singles=Array.from({length:69},(_,index)=>({...original,decision:{...original.decision,decisionId:'ui-'+index,sourceMatchId:String(index+1),homeTeamName:index===68?'目标球队':'主队'+(index+1),awayTeamName:'客队'+(index+1)},settlement:{state:index%2===0?'WON':'LOST',score:'1-0'}}));
  data.review.statistics.single={published:69,settled:69,won:35,lost:34,pending:0,void:0,disputed:0,hitRate:35/69};
  let cursor=0;const state=[],versionKey='a'.repeat(64);
  const reviewPage=filters=>{
    if(reviewFailure)return {data:null,loading:false,failed:true,authorizationRequired:false,refresh:()=>{}};
    const all=filters.kind==='single'?data.review.singles:data.review.combos.filter(row=>row.combo.size===(filters.kind==='two'?2:3));
    const marketRows=all.filter(row=>{
      if(filters.kind==='single')return filters.market!=='MIXED'&&(filters.market!=='HHAD'||Boolean(row.decision.handicapAnalysis?.tipCode));
      if(filters.market==='ALL')return true;
      const markets=new Set((row.combo.selections||[]).map(s=>s.market));
      return filters.market==='MIXED'?markets.size>1:markets.size===1&&markets.has(filters.market);
    });
    const cohort=marketRows.filter(row=>!filters.version||filters.version===versionKey),needle=filters.q.toLocaleLowerCase();
    const selectedSettlement=row=>filters.kind==='single'&&filters.market==='HHAD'?row.handicapSettlement??null:row.settlement;
    const filtered=cohort.filter(row=>(!filters.date||(row.decision?.businessDate||row.combo?.businessDate)===filters.date)&&(!needle||[...(row.decision?[row.decision]:row.combo.legs)].flatMap(d=>[d.homeTeamName,d.awayTeamName,d.matchNo,d.sourceMatchId]).join(' ').normalize('NFKC').toLocaleLowerCase().includes(needle))&&(filters.state==='ALL'||selectedSettlement(row)?.state===filters.state));
    const rows=filtered.slice((filters.page-1)*filters.pageSize,filters.page*filters.pageSize).map(row=>({...row,selectedMarket:filters.kind==='single'?(filters.market==='HHAD'?'HHAD':'HAD'):'HAD',selectedSettlement:selectedSettlement(row),selectedOdds:row.decision?.odds||row.combo?.totalOdds||null,oddsState:'available',versionKey,versionLabel:'fixture-model · fixture-policy'}));
    const summary=aggregate(cohort.map(row=>({...row,settlement:selectedSettlement(row)})));
    return {data:{rows,total:filtered.length,page:filters.page,pageCount:Math.ceil(filtered.length/filters.pageSize),summary:{all:summary,windows:{last7:summary,last30:summary}},versions:[{key:versionKey,label:'fixture-model · fixture-policy',count:all.length}]},loading:false,failed:false,authorizationRequired:false,refresh:()=>{}};
  };
  const component=compile(require.resolve('../src/components/recommendations/RecommendationCenter.tsx'),id=>{
    if(id==='react')return {useEffect:callback=>callback(),useState:initial=>{const index=cursor++;if(!(index in state))state[index]=typeof initial==='function'?initial():initial;return [state[index],value=>{state[index]=typeof value==='function'?value(state[index]):value;}];}};
    if(id==='react/jsx-runtime')return {jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props}),Fragment:'fragment'};
    if(id==='./SelectionQualityNote')return require('./fixtures/selection-quality-note-module.cjs');
    if(id==='./DayCoverage')return {DayCoverage:()=>null};
    if(id==='./MarketComparison')return {MarketComparison:()=>null};
    if(id==='./PrdPaperDirections')return {PrdPaperDirections:()=>null};
    if(id==='../../hooks/useRecommendationCenter')return {useRecommendationCenter:()=>({data,loading:false,failed:false,authorizationRequired:false,refresh:()=>{}})};
    if(id==='../../hooks/useRecommendationReviewPage')return {useRecommendationReviewPage:reviewPage};
    if(id==='../FollowButton')return {FollowButton:()=>null};
    if(id==='../TeamBadge')return {TeamBadge:({team,size})=>({type:'span',props:{'data-badge-name':team.name.zh,'data-badge-id':team.id,'data-badge-size':size}})};
    if(id==='../../services/publishedMatchRecommendation')return publishedResults;
    if(id==='../../services/recommendationCenterView')return view;if(id==='./DualResearchV2')return {DualResearchV2:()=>null};if(id==='lucide-react')return new Proxy({},{get:()=>()=>null});if(id.endsWith('.css'))return {};throw Error(id);
  });
  const expand=node=>Array.isArray(node)?node.map(expand):node&&typeof node==='object'?(typeof node.type==='function'?expand(node.type(node.props)):{...node,props:{...node.props,children:expand(node.props?.children)}}):node;
  return {data,render(){cursor=0;return expand(component.RecommendationCenter({language:'zh',mode,onSelectMatch,initialReview,onReviewChange}));},renderSettled(){this.render();return this.render();}};
}
function nodes(node,predicate){if(!node||typeof node!=='object')return [];if(Array.isArray(node))return node.flatMap(n=>nodes(n,predicate));return [...(predicate(node)?[node]:[]),...nodes(node.props?.children,predicate)];}
function words(node){if(node==null||typeof node==='boolean')return '';if(Array.isArray(node))return node.map(words).join('');return typeof node==='object'?words(node.props?.children):String(node);}
const byClass=(tree,name)=>nodes(tree,n=>(n.props?.className||'').split(' ').includes(name));
const button=(tree,label)=>nodes(tree,n=>n.type==='button'&&words(n)===label)[0];

test('each frozen legacy leg opens its own match without expanding metadata or losing the combo',async()=>{
  const opened=[],ui=await harness({onSelectMatch:id=>opened.push(id)});
  const original=ui.data.previews.find(row=>row.size===3);
  const combo={...original,frozenAt:original.generatedAt};
  ui.data.review.combos=[{combo,settlement:{state:'PENDING'}}];
  button(ui.render(),'3串1').props.onClick();
  const card=byClass(ui.render(),'rc-combo')[0];
  assert.equal(card.props['data-combo-id'],combo.id);
  const links=byClass(card,'rc-leg-link');
  assert.equal(links.length,3);
  links.forEach((link,i)=>{
    assert.equal(link.type,'button');
    assert.ok(link.props['aria-label'].includes(combo.legs[i].homeTeamName));
    link.props.onClick();
  });
  assert.deepEqual(opened,Array.from(combo.legs,leg=>leg.matchId));
  assert.equal(byClass(ui.render(),'rc-combo')[0].props['data-combo-id'],combo.id);
});

test('reviewed combo disclosures bind the exact original and revised legs, never a later single',()=>{
  const React=require('react'),render=require('react-dom/server').renderToStaticMarkup;
  const {ReviewedAnalysisPanel}=require('../scripts/lib/loadReviewTsForVerification.cjs')(ts,require.resolve('../src/components/recommendations/ReviewedAnalysis.tsx'));
  const businessDate='2030-02-06',now=Date.parse('2030-02-06T08:00:00Z');
  const records=['101','102'].map((eventId,i)=>({
    businessDate,eventId,matchNum:'周三00'+(i+1),homeTeamName:'主队'+i,awayTeamName:'客队'+i,
    eventVersion:'2030-02-06T13:00:00Z',cutoffAt:'2030-02-06T12:30:00Z',quoteObservedAt:'2030-02-06T07:00:00Z',
    reason:'原版依据'+i,market:'HAD',selection:'h',sp:1.8,limitations:['首发未核实'],scores:[[1,0],[2,0]],analysisUrl:'https://example.org/source'
  }));
  const makeCombo=rows=>({band:2.5,legs:rows.map(({eventId,matchNum,market,selection,sp})=>({eventId,matchNum,market,selection,sp})),product:rows[0].sp*rows[1].sp});
  const revised=records.map((r,i)=>({...r,reason:'本次复核依据'+i,selection:'a',sp:3.5}));
  const data={businessDate,records,combos:[makeCombo(records)]};
  const revisions={state:'verified',singles:[{eventId:'101',decision:{...records[0],reason:'后来的单场'}}],
    combos:[{key:'revision-one',revision:1,decisions:revised,combo:makeCombo(revised),settlement:{state:'PENDING'}}]};
  const before=JSON.stringify({data,revisions});
  const draw=()=>render(React.createElement(ReviewedAnalysisPanel,{data,revisions,tab:'two',now,failed:false}));
  const html=draw();
  assert.equal((html.match(/<details[^>]+data-combo-leg=/g)||[]).length,4);
  assert.doesNotMatch(html,/后来的单场|<details[^>]* open/);
  assert.doesNotMatch(html,/原版依据|本次复核依据/);
  const rendered=ReviewedAnalysisPanel({data,revisions,tab:'two',now,failed:false});
  const disclosures=nodes(rendered,n=>n.type?.name==='ReviewedComboLegs').flatMap(component=>
    nodes(component.type(component.props),n=>n.type==='details'));
  assert.equal(disclosures.length,4);
  const slots=disclosures.map(()=>({textContent:''}));
  const toggle=(index,open)=>disclosures[index].props.onToggle({currentTarget:{open,querySelector:()=>slots[index]}});
  toggle(0,true);toggle(3,true);
  assert.deepEqual(slots.map(s=>s.textContent),['原版依据0','','','本次复核依据1']);
  toggle(0,false);assert.equal(slots[0].textContent,'');assert.equal(slots[3].textContent,'本次复核依据1');
  assert.equal(JSON.stringify({data,revisions}),before);
  revised[0].sp=2.8;
  assert.match(draw(),/本版单场依据暂时无法核验/);
  assert.doesNotMatch(draw(),/本次复核依据0/);
});

test('legacy combo tool bookmarks use canonical tabs and discard unrelated navigation parameters',()=>{
  for(const [search,expected] of [['','/best?tab=two'],['tab=three','/best?tab=three'],['tab=unknown&returnTo=https://example.com','/best?tab=two']]){
    const jsx=(type,props)=>typeof type==='function'?type(props):({type,props});
    const ui=compile(require.resolve('../src/pages/BetSlipGenerator.tsx'),id=>{
      if(id==='react/jsx-runtime')return{jsx,jsxs:jsx};
      if(id.endsWith('/AppContextCore'))return{useApp:()=>({language:'zh'})};
      if(id==='react-router-dom')return{Navigate:'navigate',useInRouterContext:()=>true,useSearchParams:()=>[new URLSearchParams(search)]};
      if(id.endsWith('/RecommendationCenter'))return{RecommendationCenter:'center'};
      throw Error(id);
    });
    const result=ui.BetSlipGenerator({onSelectMatch:()=>{}});
    assert.equal(result.type,'navigate');assert.equal(result.props.to,expected);assert.equal(result.props.replace,true);
  }
});

test('recommendation and review share the coverage entry and collapse legacy metrics without changing counts',async()=>{
 for(const mode of ['recommendations','review']){
  const ui=await harness({mode}),before=JSON.stringify(ui.data.review.statistics),tree=ui.render();
  assert.equal(nodes(tree,n=>n.props?.['aria-label']==='已发布推荐统计').length,1);
  const archive=nodes(tree,n=>n.props?.['data-legacy-statistics']==='archive');assert.equal(archive.length,1);
  assert.equal(archive[0].type,'details');assert.notEqual(archive[0].props.open,true);
  assert.match(words(archive[0]),/近期人工审核和训练模型参考/);
  assert.equal(JSON.stringify(ui.data.review.statistics),before);
 }
});

function franceResultRow(){
  const source=match(2041806,NOW,{homeTeamName:'法国',awayTeamName:'比利时',odds:{odds1:1.32,oddsX:4.6,odds2:6.3},
    handicapLine:-1,handicapOdds:{odds1:2.4,oddsX:3.3,odds2:2.74},handicapOddsSource:'sporttery:HHAD',handicapOddsUpdatedAt:new Date(NOW).toISOString(),
    probabilityModel:{version:'coherent-result-ui-regression',generatedAt:new Date(NOW).toISOString(),oneXTwo:{final:{home:45.6,draw:26.4,away:28}},calculationTrace:{poisson:{lambdas:{home:1.7175127632029212,away:1.3237417615322957}}}}});
  const decision=makeDecision(source,{now:NOW,publication:publication(NOW),primaryPolicy:'coherent-market-primary-v1'}).decision;
  assert.equal(decision.coherentPrimary.anchorMarket,'HHAD');assert.equal(decision.coherentPrimary.hhadCode,'2');assert.equal(decision.tipCode,'2');
  return {decision,settlement:{state:'LOST',score:'1-1',actual:'X',resultEventId:'france-1-1'},handicapSettlement:{state:'WON',score:'1-1',actual:'2',resultEventId:'france-1-1'}};
}

test('current center shows the won HHAD primary and lost HAD companion while statistics remain HAD-only',async()=>{
  const ui=await harness({mode:'recommendations'}),row=franceResultRow();
  ui.data.current=[row];ui.data.businessDate=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  ui.data.review.statistics.single=aggregate([row]);
  const before=JSON.stringify(ui.data),tree=ui.render(),card=byClass(tree,'rc-pick')[0];assert(card);
  const primary=nodes(card,node=>node.props?.['data-result-market']==='HHAD');assert.equal(primary.length,1);
  assert.equal(words(primary[0]),'让球 · 主方向：命中');assert.match(primary[0].props.className,/rc-state--WON/);
  const companion=nodes(card,node=>node.props?.['data-companion-result-market']==='HAD');assert.equal(companion.length,1);
  assert.equal(words(companion[0]),'胜平负 · 条件分支：未命中');
  const stats=byClass(tree,'rc-stats-wrap')[0];assert.match(words(stats),/胜平负归档统计（HAD）/);assert.match(words(stats),/沿用 HAD 冻结方向结算，不代表当前主方向汇总/);
  assert.match(words(byClass(stats,'rc-stats')[0]),/0\.0%.*0 \/ 1/);assert.equal(JSON.stringify(ui.data),before);
});

test('review HAD baseline and explicit HHAD filter override the coherent primary without relabeling historical aggregates',async()=>{
  const ui=await harness(),row=franceResultRow();ui.data.review.singles=[row];ui.data.review.statistics.single=aggregate([row]);
  ui.data.review.statistics.handicapBreakdown.coherentPrimaryV1=aggregate([{settlement:row.handicapSettlement}]);
  const before=JSON.stringify(ui.data);
  let tree=ui.render(),card=byClass(tree,'rc-pick')[0],result=nodes(card,node=>Boolean(node.props?.['data-result-market']))[0];
  // The review endpoint explicitly selects HAD for its default baseline.
  assert.equal(result.props['data-result-market'],'HAD');assert.equal(words(result),'胜平负 · 条件分支：未命中');assert.match(result.props.className,/rc-state--LOST/);
  assert.equal(nodes(card,node=>Boolean(node.props?.['data-companion-result-market'])).length,0);
  assert.match(words(byClass(tree,'rc-stats-wrap')[0]),/胜平负归档统计（HAD）/);assert.match(words(byClass(tree,'rc-stats')[0]),/0\.0%.*0 \/ 1/);
  const coherentBreakdown=nodes(tree,node=>node.type==='article'&&words(node).includes('兼容策略 · HHAD方向'));
  assert.equal(coherentBreakdown.length,1);assert.match(words(coherentBreakdown[0]),/含主方向与伴随方向，不是主方向汇总/);assert.match(words(coherentBreakdown[0]),/100\.0%.*1 \/ 1/);
  nodes(byClass(tree,'rc-review-tools')[0],node=>node.type==='select')[0].props.onChange({target:{value:'HHAD'}});tree=ui.render();card=byClass(tree,'rc-pick')[0];result=nodes(card,node=>Boolean(node.props?.['data-result-market']))[0];
  assert.equal(result.props['data-result-market'],'HHAD');assert.equal(words(result),'让球 · 主方向：命中');assert.match(result.props.className,/rc-state--WON/);
  assert.equal(nodes(card,node=>Boolean(node.props?.['data-companion-result-market'])).length,0);
  assert.match(words(byClass(tree,'rc-stats-wrap')[0]),/归档让球方向诊断.*不是主方向汇总/);assert.match(words(byClass(tree,'rc-stats')[0]),/100\.0%.*1 \/ 1/);
  nodes(byClass(tree,'rc-review-tools')[0],node=>node.type==='select')[2].props.onChange({target:{value:'LOST'}});tree=ui.render();assert.equal(byClass(tree,'rc-pick').length,0);
  assert.match(words(byClass(tree,'rc-stats')[0]),/100\.0%.*1 \/ 1/,'result filters retain the HHAD cohort denominator');
  button(tree,'清除筛选').props.onClick();tree=ui.renderSettled();result=nodes(byClass(tree,'rc-pick')[0],node=>Boolean(node.props?.['data-result-market']))[0];
  assert.equal(result.props['data-result-market'],'HAD');assert.equal(words(result),'胜平负 · 条件分支：未命中');assert.equal(JSON.stringify(ui.data),before);
});

test('current center leaves a missing HHAD primary unresolved beside the recorded HAD outcome',async()=>{
  const ui=await harness({mode:'recommendations'}),row=franceResultRow();delete row.handicapSettlement;
  ui.data.current=[row];ui.data.businessDate=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const card=byClass(ui.render(),'rc-pick')[0],result=nodes(card,node=>node.props?.['data-result-market']==='HHAD')[0];
  assert.match(words(result),/^让球 · 主方向：.*待核$/);assert.doesNotMatch(result.props.className,/rc-state--LOST|rc-state--WON/);
  assert.equal(words(nodes(card,node=>node.props?.['data-companion-result-market']==='HAD')[0]),'胜平负 · 条件分支：未命中');
});

test('review return loads the selected page and cohort on its first request',async()=>{
  const initialReview = {kind:'single',historyDay:'2026-10-03',date:'',q:'客队',page:3,
    state:'WON',market:'ALL',version:'a'.repeat(64)};
  let latest;
  const ui = await harness({initialReview,onReviewChange:value=>{latest=value;}});
  const page = ui.render();
  assert.match(words(page),/第 3 \/ 3 页/);
  assert.equal(byClass(page,'rc-pick')[0].props['data-decision-id'],'ui-48');
  assert.deepEqual({...latest},initialReview);
  button(page,'上一页').props.onClick();
  ui.render();
  assert.deepEqual({...latest},{...initialReview,page:2});
});

test('review reads real pages of twelve out of sixty-nine without changing aggregate statistics',async()=>{
  const ui=await harness();let tree=ui.render();assert.equal(byClass(tree,'rc-pick').length,12);assert.match(words(tree),/共 69 条明细 · 第 1 页，每页 12 条/);assert.match(words(byClass(tree,'rc-stats')[0]),/50\.7%/);
  const first=byClass(tree,'rc-pick')[0].props['data-decision-id'];
  button(tree,'下一页').props.onClick();tree=ui.render();assert.equal(byClass(tree,'rc-pick').length,12);assert.notEqual(byClass(tree,'rc-pick')[0].props['data-decision-id'],first);assert.match(words(tree),/第 2 \/ 6 页/);assert.match(words(byClass(tree,'rc-stats')[0]),/35 \/ 69/);
});

test('65 percent progress is a closed review-only panel with separate versions, empty rates and no automatic promotion claim',async()=>{
 const ui=await harness(),target=ui.data.review.qualityReport.hitRateTarget;
 const empty={published:3,settled:0,won:0,pending:3,hitRate:null,hitRateInterval95:null,independentMatchDays:0,numericTargetReached:null,sampleSufficient:false,evidenceSufficient:false};
 const measured={...empty,published:100,settled:100,won:65,pending:0,hitRate:.65,hitRateInterval95:{lower:.5525,upper:.7364},independentMatchDays:7,numericTargetReached:true,sampleSufficient:true,evidenceSufficient:false};
 const group=(modelVersion,row)=>({modelVersion,overall:row,windows:{last7:{...row,from:'2026-09-11',through:'2026-09-17'},last30:{...row,from:'2026-08-19',through:'2026-09-17'}}});
 target.byModelVersion=[group('model-a',measured),group('model-b',empty)];
 let tree=ui.render();const panel=nodes(tree,n=>n.props?.['data-hit-rate-target']==='observational')[0];
 assert.equal(panel.type,'details');assert.notEqual(panel.props.open,true);const copy=words(panel);
 assert.match(copy,/65%目标进度/);assert.match(copy,/model-a/);assert.match(copy,/model-b/);assert.match(copy,/65\.0%/);assert.match(copy,/65 \/ 100/);assert.match(copy,/数值达标 · 证据不足/);assert.match(copy,/待积累赛果/);assert.match(copy,/不会自动转为正式推荐/);
 assert.equal(nodes(panel,n=>n.props?.['data-target-window']).length,4);assert.match(words(nodes(panel,n=>n.props?.['data-target-window']==='last7')[1]),/—.*0 \/ 0.*待赛果 3/);
 button(tree,'2串1SP≥2.50').props.onClick();assert.equal(nodes(ui.render(),n=>n.props?.['data-hit-rate-target']).length,0);
 const current=await harness({mode:'recommendations'});assert.equal(nodes(current.render(),n=>n.props?.['data-hit-rate-target']).length,0);
});

test('actual shared quality component distinguishes input readiness, price arithmetic and watch without rewriting the frozen pick',async()=>{
  const ready=await harness(),readyTree=ready.render(),readyNotes=byClass(readyTree,'selection-quality-note');
  assert.equal(readyNotes.length,12);assert(readyNotes.every(n=>n.props['data-selection-status']==='reference-qualified'));
  assert.match(words(readyNotes[0]),/模型方向 · 当前价格不支持/);assert.match(words(readyNotes[0]),/这不是校准、收益或命中率验证/);
  assert.equal(readyNotes[0].props['data-price-status'],'unsupported');
  const watch=await harness({missingInputEvidence:true}),before=JSON.stringify(watch.data),watchTree=watch.render(),watchNotes=byClass(watchTree,'selection-quality-note');
  assert.equal(watchNotes.length,12);assert(watchNotes.every(n=>n.props['data-selection-status']==='watch'));
  assert.match(words(watchNotes[0]),/低置信 · 保留唯一首选/);assert.match(words(watchNotes[0]),/本次模型输入计算尚未核验|本次模型输入依据尚未完整存档/);assert.match(words(watchNotes[0]),/暂不进入新串关/);
  assert.equal(JSON.stringify(watch.data),before);
});

test('negative model EV is prominent and input eligibility is not presented as price value',async()=>{
  const ui=await harness();
  assert(ui.data.review.singles[0].selectionQuality.expectedValue<0);
  ui.data.review.singles[1].selectionQuality={...ui.data.review.singles[1].selectionQuality,expectedValue:null};
  const tree=ui.render(),notes=byClass(tree,'selection-quality-note');
  assert.match(words(notes[0]),/模型概率最高只确定方向，不等于值得投注/);
  assert.match(words(notes[0]),/期望值为负；不能仅因 SP 低/);
  assert.match(words(notes[0]),/冻结发布模型期望值/);
  assert.equal(nodes(notes[0],n=>n.props?.['data-model-ev']==='negative').length,1);
  assert.equal(nodes(notes[1],n=>n.props?.['data-model-ev']==='negative').length,0);
});

test('missing market probability says favorite unavailable, not that the published pick differs',async()=>{
  const ui=await harness();
  ui.data.review.singles[0].selectionQuality={...ui.data.review.singles[0].selectionQuality,marketProbability:null,marketFavorite:false};
  const note=byClass(ui.render(),'selection-quality-note')[0],copy=words(note);
  assert.match(copy,/市场热门不可判定/);assert.doesNotMatch(copy,/方向与市场热门不同/);
});

test('HHAD review diagnostic does not inherit the HAD selection-quality label or EV',async()=>{
  const ui=await harness({withHandicap:true});
  let tree=ui.render();nodes(byClass(tree,'rc-review-tools')[0],n=>n.type==='select')[0].props.onChange({target:{value:'HHAD'}});tree=ui.render();
  const cards=byClass(tree,'rc-pick');assert.equal(cards.length,12);
  assert(cards.every(card=>card.props['data-selection-status']==='diagnostic'));
  assert.equal(byClass(tree,'selection-quality-note').length,0);
  assert.match(words(cards[0]),/让球归档诊断/);
  assert.doesNotMatch(words(cards[0]),/参考入选 · 待验证/);
});

test('current match-day concentration warning disappears for mixed or too-small slates',async()=>{
  const ui=await harness({mode:'recommendations'});
  ui.data.businessDate=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  assert.equal(new Set(ui.data.current.map(row=>row.decision.tipCode)).size,1);
  let tree=ui.render(),warnings=byClass(tree,'rc-notice--concentration');
  assert.equal(warnings.length,1);
  assert.match(words(warnings[0]),/原冻结HAD记录同向：当前竞彩日 3 场胜平负记录均为/);
  assert.match(words(warnings[0]),/其中可能包含条件分支/);
  assert.match(words(warnings[0]),/这不是当前主方向汇总/);
  assert.match(words(warnings[0]),/不能据此判断命中率/);
  ui.data.current[2].decision={...ui.data.current[2].decision,tipCode:'2'};
  tree=ui.render();assert.equal(byClass(tree,'rc-notice--concentration').length,0);
  ui.data.current=ui.data.current.slice(0,2);
  tree=ui.render();assert.equal(byClass(tree,'rc-notice--concentration').length,0);
});

test('server-side team and result filters compose, retain the cohort denominator, and clear',async()=>{
  const ui=await harness();let tree=ui.render();nodes(byClass(tree,'rc-review-tools')[0],n=>n.type==='input'&&n.props.type==='search')[0].props.onChange({target:{value:'目标球队'}});tree=ui.renderSettled();assert.equal(byClass(tree,'rc-pick').length,1);assert.match(words(tree),/共 1 条符合条件的明细/);assert.match(words(byClass(tree,'rc-stats')[0]),/35 \/ 69/);
  nodes(byClass(tree,'rc-review-tools')[0],n=>n.type==='select')[2].props.onChange({target:{value:'LOST'}});tree=ui.render();assert.equal(byClass(tree,'rc-pick').length,0);assert.match(words(tree),/此条件暂无复盘记录/);assert.doesNotMatch(words(tree),/暂时没有可展示的推荐/);
  button(tree,'清除筛选').props.onClick();tree=ui.renderSettled();assert.equal(byClass(tree,'rc-pick').length,12);assert.equal(nodes(byClass(tree,'rc-review-tools')[0],n=>n.type==='select')[2].props.value,'ALL');assert.equal(nodes(byClass(tree,'rc-review-tools')[0],n=>n.type==='input'&&n.props.type==='search')[0].props.value,'');
});

test('match-day filter resets pagination and keeps seven/thirty-day summaries visible',async()=>{
  const ui=await harness();let tree=ui.render();button(tree,'下一页').props.onClick();tree=ui.render();assert.match(words(tree),/第 2 \/ 6 页/);
  nodes(byClass(tree,'rc-review-tools')[0],n=>n.type==='input'&&n.props.type==='date')[0].props.onChange({target:{value:'2026-09-18'}});tree=ui.render();
  assert.match(words(tree),/共 0 条符合条件的明细 · 第 1 页/);assert.equal(byClass(tree,'rc-pick').length,0);
  assert.match(words(tree),/近7日/);assert.match(words(tree),/近30日/);
  assert.equal(nodes(byClass(tree,'rc-review-tools')[0],n=>n.type==='select').length,3);
});

test('failed review read with archived records never claims zero or no matching history',async()=>{
  const ui=await harness({reviewFailure:true});
  assert.equal(ui.data.review.singles.length,69);
  const tree=ui.render(),copy=words(tree);
  assert.match(copy,/当前筛选读取失败，条数不可用/);
  assert.match(copy,/复盘暂不可用/);
  assert.match(copy,/重试读取/);
  assert.doesNotMatch(copy,/共 0 条/);
  assert.doesNotMatch(copy,/此条件暂无复盘记录|没有符合条件的串关/);
  assert.equal(byClass(tree,'rc-pick').length,0);
});

test('versioned performance and per-match probability details are closed by default while their contents remain available',async()=>{
  const ui=await harness(),tree=ui.render();const insights=byClass(tree,'rc-review-insights').find(node=>words(node).includes('让球复盘与模型校准'));assert.equal(insights.type,'details');assert.notEqual(insights.props.open,true);assert.match(words(insights),/分母：全部该版已结算场次/);assert.match(words(insights),/仅胜平负首选命中的场次/);
  const spReview=nodes(tree,node=>node.props?.['data-sp-band-review']==='observational')[0];assert.equal(spReview.type,'details');assert.notEqual(spReview.props.open,true);assert.match(words(spReview),/SP ≤ 1.45/);assert.match(words(spReview),/不是提高 SP 的选场规则/);
  assert.equal(byClass(tree,'rc-analysis').length,12);assert(byClass(tree,'rc-analysis').every(node=>node.type==='details'&&!node.props.open));assert(byClass(tree,'rc-details').every(node=>!node.props.open));
  const first=byClass(tree,'rc-pick')[0],sections=nodes(first,node=>node.props?.className==='rc-pick__main'||node.props?.className==='rc-primary-picks');assert.deepEqual(sections.map(node=>node.props.className),['rc-pick__main','rc-primary-picks']);assert.match(words(first),/1 : 0/);
});

test('changing review kind resets pagination and searches archived combo legs',async()=>{
  const ui=await harness();const base=ui.data.previews.find(combo=>combo.size===2);ui.data.review.combos=Array.from({length:15},(_,index)=>({combo:{...base,id:'combo-ui-'+index,frozenAt:base.generatedAt,legs:base.legs.map((leg,i)=>({...leg,homeTeamName:index===14&&i===0?'指定串关球队':leg.homeTeamName}))},settlement:{state:index===14?'WON':'PENDING'}}));
  let tree=ui.render();button(tree,'下一页').props.onClick();tree=ui.render();button(tree,'2串1SP≥2.50').props.onClick();tree=ui.render();assert.equal(byClass(tree,'rc-combo').length,12);assert.match(words(tree),/共 15 条明细 · 第 1 页，每页 12 条/);
  nodes(byClass(tree,'rc-review-tools')[0],n=>n.type==='input'&&n.props.type==='search')[0].props.onChange({target:{value:'指定串关球队'}});tree=ui.renderSettled();assert.equal(byClass(tree,'rc-combo').length,1);assert.match(words(tree),/指定串关球队/);assert.match(words(tree),/冻结/);
});

test('single and combo badges use frozen team names without substituting current fixture identities',async()=>{
  const ui=await harness();
  const row=ui.data.review.singles[0];
  row.decision=Object.freeze({...row.decision,homeTeamName:'冻结主队',awayTeamName:'冻结客队'});
  ui.data.review.singles=[row];
  ui.data.current[0].decision={...ui.data.current[0].decision,homeTeamName:'当前不同主队',awayTeamName:'当前不同客队'};
  const base=ui.data.previews.find(combo=>combo.size===2);
  const combo={...base,frozenAt:base.generatedAt,legs:base.legs.map((leg,i)=>Object.freeze({...leg,homeTeamName:`历史串关主队${i}`,awayTeamName:`历史串关客队${i}`}))};
  ui.data.review.combos=[{combo,settlement:{state:'PENDING'}}];
  const before=JSON.stringify({row,combo});
  let tree=ui.render();
  const badges=()=>nodes(tree,node=>Boolean(node.props?.['data-badge-name']));
  assert.deepEqual(badges().map(node=>node.props['data-badge-name']),['冻结主队','冻结客队']);
  assert(badges().every(node=>node.props['data-badge-size']==='sm'));
  button(tree,'2串1SP≥2.50').props.onClick();tree=ui.render();
  assert.deepEqual(badges().map(node=>node.props['data-badge-name']),['历史串关主队0','历史串关客队0','历史串关主队1','历史串关客队1']);
  assert.equal(JSON.stringify({row,combo}),before);
});

test('review day, verified results, tab navigation and ledger filters have unambiguous scopes',async()=>{
 const day='2026-08-13',initialReview={kind:'single',historyDay:day,date:'2026-08-03',q:'',market:'ALL',state:'ALL',page:1,version:''};
 let latest;
 const h=await harness({initialReview,onReviewChange:value=>{latest=value;}});
 let tree=h.render();
 assert.match(words(byClass(tree,'rc-eyebrow')[0]),/复盘竞彩日 2026-08-13/);
 assert.equal(byClass(tree,'rc-review-days').length,1);
 assert.equal(nodes(tree,n=>n.props?.href==='/fixtures/history?date='+day).length,1);
 assert.equal(nodes(tree,n=>n.props?.['aria-label']==='已发布推荐统计').length,1);
 assert.doesNotMatch(words(tree),/行情更新|每日竞彩复盘/);
 const input=()=>nodes(byClass(tree,'rc-review-days')[0],n=>n.type==='input')[0];
 input().props.onChange({target:{value:'2099-09-01'}});tree=h.render();
 assert.equal(latest.historyDay,day);
 input().props.onChange({target:{value:'2026-08-07'}});tree=h.render();
 assert.equal(latest.historyDay,'2026-08-07');assert.equal(latest.date,initialReview.date);
 button(tree,'2串1SP≥2.50').props.onClick();tree=h.render();
 assert.equal(nodes(tree,n=>n.props?.href==='/fixtures/history?date=2026-08-07&tab=two').length,1);
 assert.equal(nodes(tree,n=>n.props?.href==='/best?tab=two').length,1);
 assert.equal(nodes(tree,n=>n.props?.['aria-label']==='已发布推荐统计').length,0);
 assert.equal(latest.date,initialReview.date);
});
