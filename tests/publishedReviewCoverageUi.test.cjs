'use strict';
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),ts=require('typescript'),test=require('node:test'),a=require('node:assert/strict');
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server');
const cache=new Map();
function load(file){file=path.resolve(__dirname,file);if(cache.has(file))return cache.get(file).exports;const m=new Module(file,module);cache.set(file,m);m.filename=file;m.paths=Module._nodeModulePaths(path.dirname(file));const fallback=m.require.bind(m);m.require=name=>{if(name.endsWith('.css'))return {};if(name.startsWith('.')){const base=path.resolve(path.dirname(file),name),found=['.ts','.tsx',''].map(ext=>base+ext).find(p=>fs.existsSync(p));if(found&&/\.tsx?$/.test(found))return load(found);}return fallback(name);};m._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2023}}).outputText,file);return m.exports;}
const api=load('../src/services/publishedReviewCoverage.ts'),{PublishedReviewCoveragePanel}=load('../src/components/recommendations/PublishedReviewCoverage.tsx'),{DailyBulletinPanel}=load('../src/components/recommendations/DailyBulletinPanel.tsx');
const c=require('../scripts/recommendationPlatform/publishedReviewCoverage.cjs'),f=require('./fixtures/coverageFixtures.cjs');
function fixture(){const v=f.setup({size:1}),out=c.aggregate({manual:[v.manual],trained:[f.trained(v)],legacy:[f.legacy()],asOf:v.asOf,trustRegistry:v.trustRegistry});const {rows,...data}=out;return {...data,version:'published-review-coverage-v1',selectionConflicts:data.selectionConflicts||[]};}
test('real signed fixture aggregate parses into union and separate track denominators',()=>{const r=api.parsePublishedReviewCoverage(fixture());a.equal(r.overall.distinctEvents,1);a.equal(r.overall.selectedTrackRecords,3);a.equal(r.overall.hitRate,null);a.equal(r.tracks.manual.pending,1);a.equal(r.tracks.trained.settled,0);});
for(const [name,change]of [
 ['settled mismatch',d=>d.tracks.manual.settled=1],['lost pending',d=>d.tracks.manual.lost=1],['invented hit rate',d=>d.tracks.manual.hitRate=1],
 ['market mismatch',d=>d.tracks.manual.markets.HAD.publishedRecords=2],['day mismatch',d=>d.tracks.manual.days=[]],
 ['combined hit rate',d=>d.overall.hitRate=.5],['inflated union',d=>d.overall.distinctEvents=4],['hidden conflict',d=>d.identityConflicts=['unresolved']],
])test('parser rejects '+name,()=>{const d=fixture();change(d);a.throws(()=>api.parsePublishedReviewCoverage(d));});
test('incomplete or future missing day is unknown, complete observed missing day is zero',()=>{const d=api.parsePublishedReviewCoverage(fixture());a.equal(api.coverageDay(d,'manual','2026-09-16').publishedRecords,0);a.equal(api.coverageDay(d,'manual','2026-09-19'),undefined);d.complete=false;a.equal(api.coverageDay(d,'manual','2026-09-16'),undefined);});
test('coverage panel labels union and track denominators without confidence labels',()=>{const html=renderToStaticMarkup(React.createElement(PublishedReviewCoveragePanel,{data:api.parsePublishedReviewCoverage(fixture()),failed:false}));for(const text of ['累计独立比赛','人工审核','训练模型参考','旧策略归档','已发布','已结算','待核验赛果','胜平负 HAD','让球胜平负 HHAD'])a(html.includes(text));a(!html.includes('信心'));a(!html.includes('269'));});
test('missing coverage does not substitute legacy totals or a zero',()=>{const html=renderToStaticMarkup(React.createElement(PublishedReviewCoveragePanel,{failed:false}));a(html.includes('尚未接入'));a(!html.includes('累计独立比赛'));});
test('incomplete coverage and refresh failure are explicit',()=>{const data=api.parsePublishedReviewCoverage(fixture());data.complete=false;const html=renderToStaticMarkup(React.createElement(PublishedReviewCoveragePanel,{data,failed:true}));a(html.includes('完整总数待核'));a(html.includes('保留上次统计'));});
test('daily review uses Beijing previous date and published count despite missing results',()=>{const html=renderToStaticMarkup(React.createElement(DailyBulletinPanel,{now:Date.parse('2026-09-18T03:00:00Z'),failed:false,review:true,publishedCoverage:api.parsePublishedReviewCoverage(fixture())}));a(html.includes('2026-09-17'));a(html.includes('人工审核'));a(html.includes('已发布 1'));a(html.includes('已结算 0'));a(html.includes('待核验赛果 1'));a(!html.includes('信心'));});
test('daily review without new coverage declares boundary',()=>{const html=renderToStaticMarkup(React.createElement(DailyBulletinPanel,{now:Date.parse('2026-09-18T03:00:00Z'),failed:false,review:true}));a(html.includes('不能将缺失数据记为零成绩'));});

test('coverage initial load does not claim that the source is disconnected',()=>{
 const html=renderToStaticMarkup(React.createElement(PublishedReviewCoveragePanel,{loading:true,failed:false}));
 a.match(html,/正在读取历史命中率/);a.doesNotMatch(html,/尚未接入|累计独立比赛/);
});

test('a selected day without publications is distinct from pending settlements and the all-time ledger',()=>{
 const data=api.parsePublishedReviewCoverage(fixture());
 const render=(selectedDay,failed=false)=>renderToStaticMarkup(React.createElement(PublishedReviewCoveragePanel,{data,selectedDay,failed}));
 const empty=render('2026-09-16'),dayOnly=empty.split('<details')[0];
 a.match(dayOnly,/2026-09-16/);a.match(dayOnly,/暂无可核验的单场发布/);
 a.doesNotMatch(dayOnly,/已发布 0|0[ /]+0|累计独立比赛/);a.match(empty,/累计独立比赛 1/);
 const pending=render('2026-09-17').split('<details')[0];
 a.match(pending,/待核验赛果 1/);a.match(pending,/已结算 0/);a.doesNotMatch(pending,/0\/0|0%|暂无可核验的单场发布/);
 a.match(render('2026-09-16',true),/发布数据待核验/);
 data.complete=false;
 a.match(render('2026-09-16'),/发布数据待核验/);
 a.doesNotMatch(render('2026-09-16'),/暂无可核验的单场发布/);
});
