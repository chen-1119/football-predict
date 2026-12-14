import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { ArrowRight, Bookmark, LockKeyhole, RefreshCw, Search } from 'lucide-react';
import { useAccount } from '../context/AccountContext';
import { useApp } from '../context/AppContextCore';
import { MatchTaskTabs } from '../components/MatchTaskTabs';
import { FollowButton } from '../components/FollowButton';
import { TeamBadge } from '../components/TeamBadge';
import { buildApiUrl } from '../services/runtimeUrls';
import { safeAccountReturnTo } from '../services/accountApi';
import { pickPath, reviewArchivePath, reviewPath } from '../services/reviewRoute';
import { createPollingController } from '../services/pollingController';
import type { Team } from '../services/mockData';
import '../styles/public-browse.css';

interface Fixture {archiveResult?:boolean;scoreHome?:number|null;scoreAway?:number|null;id:string;sourceMatchId:string;matchNo:string|null;businessDate:string|null;homeTeamName:string;awayTeamName:string;homeTeamNameEn?:string;awayTeamNameEn?:string;homeTeamLogo?:string;awayTeamLogo?:string;homeTeamId?:string;awayTeamId?:string;leagueName:string|null;status:string;effectiveStatus:string|null;kickoffTime:string|null;odds:{home:number|null;draw:number|null;away:number|null};sourceUpdatedAt?:string|null;saleState?:'open'|'closed'|'awaiting'|'unknown';quoteStatus?:'missing'|'unverified'|'recent'|'expired'|'archived'}
interface Example {decisionId:string;matchId:string;homeTeamName:string;awayTeamName:string;publishedAt:string;cutoffTime:string;tipCode:string;odds:number|null;state:string;score:string|null;quoteSource:string|null;quoteObservedAt?:string|null;probabilities?:Record<string,number|null>}
type TrackKey = 'manual'|'trained'|'legacy';
interface TrackCounts {
 published:number; settled:number; won:number; lost:number; pending:number;
 unknown:number; void:number; disputed:number; hitRate:number|null;
}
type HistoricalTracks=Record<TrackKey,TrackCounts>&{asOf:string};
const trackNames={manual:['人工审核','Editorial picks'],trained:['训练模型参考','Trained model'],legacy:['旧策略归档','Legacy picks']} as const;
const trackKeys:TrackKey[]=['manual','trained','legacy'];
function verifiedTrackTotals(tracks:HistoricalTracks|null|undefined):tracks is HistoricalTracks {
 if(!tracks || !Number.isFinite(Date.parse(tracks.asOf)))return false;
 return trackKeys.every(key=>{
  const row=tracks[key];
  if(!row)return false;
  const counts=[row.published,row.settled,row.won,row.lost,row.pending,row.unknown,row.void,row.disputed];
  return counts.every(n=>Number.isSafeInteger(n)&&n>=0) && row.won+row.lost===row.settled
   && row.settled+row.pending+row.unknown+row.void+row.disputed===row.published
   && (row.settled===0 ? row.hitRate===null : typeof row.hitRate==='number' && Math.abs(row.hitRate-row.won/row.settled)<1e-9);
 });
}
interface Overview {reviewStatus?:'ready'|'transition'|'retained'|'unavailable';scheduleAvailable?:boolean;businessDate:string;sourceUpdatedAt:string|null;stale:boolean;matches:Fixture[];review:{updatedAt:string|null;tracks?:HistoricalTracks|null;summary:{settled:number;won:number;pending:number|null;hitRate:number|null}|null;example:Example|null}}
const time=(value:string|null|undefined)=>value&&Number.isFinite(Date.parse(value))?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(value)):'待更新';
function team(match:Fixture,side:'home'|'away'):Team {const name=match[`${side}TeamName`];return {id:match[`${side}TeamId`]||`${match.id}:${side}`,name:{zh:name,en:match[`${side}TeamNameEn`]||name},shortName:{zh:name,en:name},logo:match[`${side}TeamLogo`]||'',value:'',color:'#64748b'};}

// Keep only the last in-tab list position. A different router entry must start fresh.
type FixturePosition = { key:string; path:string; id:string; top:number; scrollY:number };
let lastFixture: FixturePosition | undefined;

function isPlainClick(event: React.MouseEvent<HTMLAnchorElement>) {
 return event.button===0&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey&&!event.defaultPrevented;
}

function fixtureTime(match: Fixture) {
 const start=Date.parse(match.kickoffTime||'');
 return Number.isFinite(start)?start:Infinity;
}

export function PublicBrowse(){
 const account=useAccount(),{language}=useApp(),location=useLocation(),{matchId}=useParams(),[params,setParams]=useSearchParams();
 const [data,setData]=useState<Overview|null>(null),[detail,setDetail]=useState<{requestedId:string;match:Fixture}|null>(null),[failure,setFailure]=useState<{requestedId:string;message:string}|null>(null),[settledRoute,setSettledRoute]=useState<string|null>(null);
 const refreshRequest=useRef(()=>undefined);
 const [checkedAt,setCheckedAt]=useState(()=>Date.now());
 const zh=language==='zh',review=location.pathname==='/review',recommendations=location.pathname==='/best',query=params.get('q')||'',date=params.get('date')||'';
 const archiveDate=matchId ? date : '';
 const requestedId=(matchId||'')+(archiveDate?'@'+archiveDate:''),loading=settledRoute!==requestedId,error=failure?.requestedId===requestedId?failure.message:'';
 useEffect(()=>{
  let active=true;
  const controller=createPollingController<{overview:Overview;match:Fixture|null}>({
   intervalMs:30000,timeoutMs:15000,maxRetryMs:120000,isVisible:()=>document.visibilityState==='visible',
   nextIntervalMs:({overview})=>!matchId && (overview.reviewStatus==='transition'||overview.reviewStatus==='retained')?3000:30000,
   request:async signal=>{
    async function readOverview():Promise<Overview> {
      const response=await fetch(buildApiUrl('/api/public/overview'),{signal,cache:'no-store'});
      if(!response.ok)throw Object.assign(new Error('Public overview unavailable'),{status:response.status});
      const overview=await response.json() as Overview;
      if(!overview||!Array.isArray(overview.matches)||!overview.review)throw new Error('Invalid public overview');
      return overview;
    }
    if(!matchId)return {overview:await readOverview(),match:null};
    const suffix=archiveDate?'?date='+encodeURIComponent(archiveDate):'';
    const matchResponse=await fetch(buildApiUrl(`/api/public/matches/${encodeURIComponent(matchId)}`+suffix),{signal,cache:'no-store'});
    if(!matchResponse.ok)throw Object.assign(new Error('Public match unavailable'),{status:matchResponse.status});
    const result=await matchResponse.json();
    if(!result?.match||typeof result.match.id!=='string')throw new Error('Invalid public match');
    if(result.match.archiveResult===true){
      const overview:Overview={businessDate:result.match.businessDate,sourceUpdatedAt:null,stale:false,matches:[],review:{updatedAt:null,summary:null,example:null}};
      return {overview,match:result.match};
    }
    const overview=await readOverview();
    return {overview:{...overview,sourceUpdatedAt:result.sourceUpdatedAt??null,stale:result.stale!==false},match:result.match};
   },
   onData:result=>{if(!active)return;setCheckedAt(Date.now());setData(result.overview);setDetail(matchId&&result.match?{requestedId,match:result.match}:null);setFailure(null);setSettledRoute(requestedId);},
   onError:failure=>{if(!active)return;setCheckedAt(Date.now());const notFound=typeof failure==='object'&&failure!==null&&'status' in failure&&failure.status===404;
    if(notFound&&matchId)setDetail(null);
    setFailure({requestedId,message:notFound&&matchId?(zh?'暂时没有这场比赛的资料。':'Match information is unavailable.'):(zh?'内容更新失败，已读取内容可能滞后，请重试。':'Refresh failed; previously loaded content may be delayed. Please retry.')});setSettledRoute(requestedId);},
  });
  refreshRequest.current=()=>{controller.refresh();return undefined;};
  const wake=()=>controller.visibilityChanged();
  document.addEventListener('visibilitychange',wake);window.addEventListener('focus',wake);controller.start();
  return()=>{active=false;controller.stop();document.removeEventListener('visibilitychange',wake);window.removeEventListener('focus',wake);refreshRequest.current=()=>undefined;};
 },[matchId,zh,archiveDate,requestedId]);
 const activeDetail=detail&&detail.requestedId===requestedId?detail.match:null;
 const update=(key:string,value:string)=>{const next=new URLSearchParams(params);if(value)next.set(key,value);else next.delete(key);setParams(next,{replace:true});};
 const days=[...new Set((data?.matches||[]).map(m=>m.businessDate).filter((d):d is string=>Boolean(d)))].sort();
 const selectedDay=/^\d{4}-\d{2}-\d{2}$/.test(date)?date:(days.includes(data?.businessDate||'')?data?.businessDate:days.at(-1));
 const search=query.trim().normalize('NFKC').toLocaleLowerCase();
 const matches=(data?.matches||[]).filter(m=>(!selectedDay||m.businessDate===selectedDay)&&(!search||`${m.homeTeamName} ${m.awayTeamName} ${m.homeTeamNameEn||''} ${m.awayTeamNameEn||''} ${m.matchNo||''} ${m.leagueName||''}`.normalize('NFKC').toLocaleLowerCase().includes(search)));
 const returnTo=location.pathname+location.search+location.hash,example=data?.review.example,summary=data?.review.summary;
 const tracks=data?.review.tracks;
 const hasTracks=verifiedTrackTotals(tracks);
 const switching=data?.reviewStatus==='transition'||data?.reviewStatus==='retained';
 const missingReview=!hasTracks && (switching||data?.reviewStatus==='unavailable');
 const loginReturn=review?safeAccountReturnTo(reviewPath(params),'/review'):returnTo;
 const cta=`${account.user?'/account':'/auth'}?returnTo=${encodeURIComponent(loginReturn)}`;
 const accessExpired=Boolean(account.access.expiresAt)&&Date.parse(account.access.expiresAt!)<=checkedAt;
 const accessLabel=!account.user?(zh?'尚未登录':'Sign in required'):account.access.trialAvailable?(zh?'尚未领取体验':'Trial not activated'):accessExpired?(zh?'内容权益已到期':'Content access expired'):(zh?'暂无有效内容权益':'No active content access');
 const accessAction=!account.user?(zh?'登录 / 注册后查看':'Sign in / Register'):account.access.trialAvailable?(zh?'领取3天体验':'Claim a 3-day trial'):(zh?'管理内容权益':'Manage content access');
 const routeState=location.state as {fromPath?:string;publicListKey?:string}|null;
 const fallback=archiveDate&&/^\d{4}-\d{2}-\d{2}$/.test(archiveDate)?'/fixtures/history?date='+archiveDate:'/fixtures';
 const source=safeAccountReturnTo(routeState?.fromPath,fallback);
 const backPath=source.startsWith('/match/')?fallback:source;
 const sourcePage=backPath.split(/[?#]/)[0];
 const backLabel=sourcePage==='/best'?(zh?'返回今日':'Back to today')
  :sourcePage==='/following'?(zh?'返回关注':'Back to following')
  :sourcePage==='/review'?(zh?'返回复盘':'Back to review')
  :sourcePage==='/fixtures/history'?(zh?'返回历史赛果':'Back to results')
  :(zh?'返回赛程':'Back to fixtures');

 useEffect(()=>{
  const saved=lastFixture;
  if(!saved||matchId||loading||!data||saved.key!==location.key||saved.path!==returnTo)return;
  const link=document.getElementById('public-match-'+saved.id);
  if(link){
   // Hold the same fixture at the same point even if the feed added earlier games.
   window.scrollTo({top:Math.max(0,window.scrollY+link.getBoundingClientRect().top-saved.top),behavior:'instant'});
   link.focus({preventScroll:true});
  }else{
   window.scrollTo({top:saved.scrollY,behavior:'instant'});
  }
  lastFixture=undefined;
 },[location.key,returnTo,matchId,loading,data]);

 const preview=recommendations&&!search;
 const visibleMatches=preview?matches.slice().sort((a,b)=>fixtureTime(a)-fixtureTime(b)).slice(0,4):matches;
 const allParams=new URLSearchParams();
 if(selectedDay)allParams.set('date',selectedDay);
 if(query)allParams.set('q',query);
 const allPath='/fixtures'+(allParams.size?'?'+allParams.toString():'');
 const heading=matchId?(zh?'比赛资料':'Match information')
  :review?(zh?'历史推荐与命中率':'Recommendation history and hit rates')
  :recommendations?(zh?'今日看点':'Today’s highlights')
  :(zh?'竞彩日赛程':'Match-day fixtures');
 const matchup=(m:Fixture)=>{
  const sides=<>
   <span><TeamBadge team={team(m,'home')} size={matchId?'md':'sm'}/><strong>{zh?m.homeTeamName:m.homeTeamNameEn||m.homeTeamName}</strong></span>
   <small>VS</small>
   <span><TeamBadge team={team(m,'away')} size={matchId?'md':'sm'}/><strong>{zh?m.awayTeamName:m.awayTeamNameEn||m.awayTeamName}</strong></span>
  </>;
  if(matchId)return <h2 className="public-matchup">{sides}</h2>;
  return <Link className="public-matchup" id={'public-match-'+m.id}
   to={`/match/${encodeURIComponent(m.id)}`}
   state={{openedFromList:true,fromPath:returnTo,publicListKey:location.key}}
   onClick={event=>{
    if(isPlainClick(event))lastFixture={key:location.key,path:returnTo,id:m.id,
     top:event.currentTarget.getBoundingClientRect().top,scrollY:window.scrollY};
   }}>
   {sides}
  </Link>;
 };
 const [section, setSection]=useState<{id:string;key:'odds'|'access'|'history'}|null>(null);
 const selectedTask=section?.id===requestedId ? section.key : params.get('tab')==='history' ? 'history' : 'odds';
 const tasks=[
  {key:'odds',label:zh?'赔率快照':'Odds'},
  {key:'access',label:zh?'分析与阵容':'Analysis'},
  {key:'history',label:zh?'历史与复盘':'Results'}
 ] as const;
 const prices=(m:Fixture)=><>
  <div className="public-odds">{(['home','draw','away'] as const).map((key,i)=><span key={key}>{(zh?['主胜','平局','客胜']:['Home','Draw','Away'])[i]}<strong>{typeof m.odds?.[key]==='number'&&Number.isFinite(m.odds[key])&&m.odds[key]!>1?m.odds[key]?.toFixed(2):'—'}</strong></span>)}</div>
  <p className="public-caption public-quote-note" role="status">{m.quoteStatus==='missing'
    ?(zh?'胜平负 SP 有缺项；缺失项不补算。':'Some 1X2 prices are missing; missing values are not inferred.')
    :m.quoteStatus==='unverified'
    ?(zh?'赛程胜平负 SP 已取得，报价时间未核验；推荐详情以发布时冻结 SP 为准。':'All fixture 1X2 prices are available, but their observation time is unverified; recommendation details use frozen publication SP.')
    :(zh?'赛程赔率快照；推荐详情以发布时冻结 SP 为准。':'Fixture quote snapshot; recommendation details use frozen publication SP.')}
    {m.quoteStatus==='expired'?(zh?' · 报价已超过15分钟':' · Quote older than 15 minutes'):''}
    {m.quoteStatus==='archived'?(zh?' · 已过赛前截止':' · Pre-match cutoff passed'):''}
    {m.sourceUpdatedAt?` · ${zh?'报价记录':'Recorded'} ${time(m.sourceUpdatedAt)}`:''}</p>
 </>;
 const details=(m:Fixture)=><div className="public-match-tasks">
   <MatchTaskTabs prefix="guest" label={zh?'比赛资料':'Match information'} active={selectedTask} tabs={tasks}
    onChange={key=>setSection({id:requestedId,key})}/>
   <section role="tabpanel" tabIndex={0} id="guest-panel" aria-labelledby={'guest-tab-'+selectedTask}>
    {selectedTask==='odds'?<>
     <h3>{zh?'胜平负 · 赛程快照':'1X2 · Fixture snapshot'}</h3>
     {prices(m)}
    </>:selectedTask==='access'?<>
     <h3>{zh?'赛前分析与球队资料':'Analysis and team news'}</h3>
     <p>{zh?'完整分析、伤停和确认首发需有内容权益才能查看。可用资料以本场实际采集和发布记录为准。':'Analysis, absences and confirmed lineups require access and verified records for this fixture.'}</p>
     <p>{accessLabel}</p>
    </>:<>
     <h3>{zh?'按球队查历史赛果':'Find past results by team'}</h3>
     <p>{zh?'进入赛果页后可切换竞彩日。':'Change the match day on the results page.'}</p>
     <div className="public-team-history">
       {(['home','away'] as const).map(side=><Link key={side} to={'/fixtures/history?q='+encodeURIComponent(side==='home'?m.homeTeamName:m.awayTeamName)}>
        {team(m,side).name[zh?'zh':'en']} <ArrowRight size={15} aria-hidden="true"/>
       </Link>)}
     </div>
     <Link to="/review">{zh?'查看历史推荐与命中率':'Review past picks'} <ArrowRight size={15} aria-hidden="true"/></Link>
    </>}
   </section>
   <Link className="public-cta" to={cta}>{accessAction}<ArrowRight size={17} aria-hidden="true"/></Link>
  </div>;
 const card=(m:Fixture)=>m.archiveResult?<article className="public-fixture" key={m.id}><p className="public-fixture-meta">{m.businessDate} · {m.matchNo} · {m.leagueName}</p><div className="public-matchup"><span><strong>{m.homeTeamName}</strong></span><b>{m.status==='FINISHED'?m.scoreHome+' : '+m.scoreAway:'—'}</b><span><strong>{m.awayTeamName}</strong></span></div><p className="public-caption">{m.status==='FINISHED'?(zh?'全场比分':'Full time'):m.status==='VOID'?(zh?'官方作废':'Voided'):m.status==='CONFLICT'?(zh?'归档记录冲突，比分待核':'Conflicting records'):(zh?'终场比分待核':'Final score unverified')} · {time(m.kickoffTime)} {zh?'北京时间':'Beijing'}</p></article>:<article className="public-fixture" key={m.id}>
  <div className="public-fixture-meta"><span>{m.matchNo||(zh?'赛事':'Fixture')} · {m.leagueName||(zh?'联赛待更新':'League pending')}</span><time>{time(m.kickoffTime)}</time></div>
  {matchup(m)}
  {!matchId&&prices(m)}
  <footer>
   <span>{({SCHEDULED:zh?'未开赛':'Upcoming',LIVE:zh?'进行中':'Live',FINISHED:zh?'已结束':'Finished',PENDING_RESULT:zh?'待核实赛果':'Result pending',CANCELLED:zh?'已取消':'Cancelled'} as Record<string,string>)[m.effectiveStatus||m.status]|| (zh?'赛程记录':'Fixture')}{m.saleState&&<> · {({open:zh?'官方当前在售 · 赛程展示不代表推荐已发布':'Currently on sale · Fixture only',closed:zh?'官方当前停售':'Official sales closed',awaiting:zh?'待开售':'Sales not open yet',unknown:zh?'售卖状态待核实':'Sale status unverified'})[m.saleState]}</>}</span>
   <FollowButton matchId={m.id}/>
  </footer>
  {matchId&&details(m)}
 </article>;
 return <section className="public-browse public-matchday">
  {matchId&&<Link className="public-back" to={backPath} replace onClick={event=>{
   // A true history return preserves the router entry key for scroll restoration.
   // Direct visits, reloads and new tabs always have the validated link fallback.
   if(isPlainClick(event)&&lastFixture&&lastFixture.key===routeState?.publicListKey&&lastFixture.path===backPath&&lastFixture.id===matchId){
    event.preventDefault();
    window.history.back();
   }
  }}>← {backLabel}</Link>}
  <header className="public-section-title public-heading">
   <div>
    <h1>{heading}</h1>
    {review?<small>{zh?'赛果统计更新':'Results updated'} · {time(hasTracks?tracks.asOf:data?.review.updatedAt)} · {zh?'北京时间':'Beijing time'}</small>
     :<small>{activeDetail?.archiveResult?(zh?'历史比赛归档':'Historical fixture archive'):zh?'赛程源更新':'Fixture source updated'}{!activeDetail?.archiveResult&&<> · {time(data?.sourceUpdatedAt)} · {zh?'北京时间':'Beijing time'}</>}</small>}
   </div>
   <button type="button" onClick={()=>refreshRequest.current()}><RefreshCw size={15}/>{zh?'刷新资料':'Refresh data'}</button>
  </header>
  {recommendations&&<section className="public-combos" aria-label={zh?'每日串关入口':'Daily combo access'}>
   <div className="public-mode">
    <strong>{zh?'单场赛程':'Fixtures'}</strong>
    {(['two','three'] as const).map(tab=>{
     const target=`/best?tab=${tab}`,href=`${account.user?'/account':'/auth'}?returnTo=${encodeURIComponent(target)}`;
     const label=tab==='two'?(zh?'2串1':'2-leg combo'):(zh?'3串1':'3-leg combo');
     const minimum=tab==='two'?'2.50':'5.00';
     return <Link key={tab} to={href} aria-label={`${accessAction} · ${label} · SP≥${minimum}`}>
      <span><LockKeyhole size={12} aria-hidden="true"/>{label}</span><small>SP≥{minimum}</small>
     </Link>;
    })}
   </div>
   <details>
    <summary>{accessLabel} · {accessAction} · {zh?'串关说明':'Combo details'}</summary>
    <p className="public-caption">{zh?'参考推荐 · 完整组合在有效体验或内容权益下查看。未登录或未开通权益不代表今天没有组合。领取体验后仍需等待合格报价，没有符合条件的比赛或报价过期时，会显示具体原因，不保证每天生成组合。':'Reference picks require an active trial or content access. Restricted access does not mean there are no combos today. Eligible quotes are required. Insufficient matches or expired quotes are explained. Combos are not guaranteed every day.'}</p>
   </details>
  </section>}
  {error&&<div className="public-notice" role="alert">{error}<button type="button" onClick={()=>refreshRequest.current()}><RefreshCw size={15}/>{zh?'重试':'Retry'}</button></div>}
  {data?.stale&&data.scheduleAvailable!==false&&<p className="public-notice" role="status">{zh?'赛程更新滞后，当前展示最近一次快照。':'Fixture updates are delayed; showing the latest available snapshot.'}</p>}
  {!data?(loading?<div className="public-empty" role="status">{zh?'正在读取赛程与复盘…':'Loading fixtures and review…'}</div>:null):<>
   {matchId?<>{activeDetail?card(activeDetail):!loading&&!error&&<p className="public-empty">{zh?'暂时没有这场比赛的资料。':'Match information is unavailable.'}</p>}
   </>:
   !review&&data.scheduleAvailable===false?<p className="public-notice" role="status">{zh?'本次未取得赛程数据，请稍后刷新。':'The fixture feed is unavailable. Refresh to try again.'}</p>:!review&&<section aria-label={zh?'竞彩日赛程':'Match-day fixtures'}>
    <div className="public-filters">
     {(!recommendations||date)&&<label><span>{zh?'竞彩日':'Match day'}</span>
      <select value={selectedDay||''} onChange={e=>update('date',e.target.value)}>
       {days.map(d=><option key={d}>{d}</option>)}
       {selectedDay&&!days.includes(selectedDay)&&<option value={selectedDay}>{selectedDay} · {zh?'暂无赛程':'No fixtures'}</option>}
       {!days.length&&<option value="">{zh?'暂无赛程':'No fixtures'}</option>}
      </select>
     </label>}
     <label className="public-search">
      <Search size={17} aria-hidden="true"/>
      <input aria-label={zh?'搜索球队或比赛编号':'Search team or match number'} placeholder={zh?'搜索球队、联赛或编号':'Search team, league or number'} value={query} onChange={e=>update('q',e.target.value)}/>
      {query&&<button type="button" className="public-search-clear" aria-label={zh?'清除搜索':'Clear search'} onClick={()=>update('q','')}>×</button>}
     </label>
     {recommendations&&<Link className="public-back" to={allPath}>{zh?'全部赛程':'All fixtures'} <ArrowRight size={15}/></Link>}
    </div>
    {recommendations&&selectedDay&&<p className="public-count" role="status">
     {zh?'竞彩日':'Match day'} {selectedDay} · {search?(zh?`找到 ${matches.length} 场`:`${matches.length} matches`):zh?`按开赛时间展示 ${visibleMatches.length} / ${matches.length} 场`:`By kickoff · ${visibleMatches.length} / ${matches.length}`}
    </p>}
    <div className="public-grid">{visibleMatches.map(card)}</div>
    {!matches.length&&!loading&&!error&&<div className="public-empty"><strong>{search?(zh?'没有匹配的比赛':'No matching fixtures'):(zh?'这个竞彩日暂无比赛':'No fixtures for this match day')}</strong><p>{zh?'可切换日期或清除搜索。数据更新后会在这里显示。':'Choose another date or clear the search. New data appears here when available.'}</p>{query&&<button onClick={()=>update('q','')}>{zh?'清除搜索':'Clear search'}</button>}</div>}
    {visibleMatches.length<matches.length&&<Link className="public-show-all" to={allPath}>{zh?`查看全部 ${matches.length} 场比赛`:`View all ${matches.length} fixtures`} <ArrowRight size={15}/></Link>}
   </section>}
  {!matchId&&<nav className="public-journey" aria-label={zh?'复盘入口':'Review links'}>
    <Link to={review?reviewArchivePath(params):'/fixtures/history'}>{zh?'历史比赛与赛果':'Historical fixtures and results'} <ArrowRight size={14}/></Link>
    {review?<Link to={pickPath('/best',params)}>{zh?'查看今日推荐':'Today’s picks'} <ArrowRight size={14}/></Link>
      :<Link to={recommendations?pickPath('/review',params):'/review'}>{zh?'历史推荐与命中率':'Recommendation history and hit rates'} <ArrowRight size={14}/></Link>}
    <Link to="/following?tab=settled"><Bookmark size={15}/>{zh?'我的关注复盘':'My followed results'}</Link>
  </nav>}
   {!matchId&&<section className="public-review"><div className="public-section-title"><h2>{hasTracks||missingReview?(zh?'历史预测命中率':'Historical hit rates'):(zh?'旧策略单场 · 公开复盘':'Legacy single picks · Public review')}</h2><small>{zh?'赛果统计更新':'Results updated'} · {time(hasTracks?tracks.asOf:data.review.updatedAt)}</small></div>
    {switching&&<p className="public-notice" role="status">{hasTracks
      ?(zh?'数据切换中，暂时显示上次核验的历史统计。完成后会自动更新。':'Refreshing data. Showing the last verified historical totals until the update completes.')
      :(zh?'数据切换中，正在重新读取结算和命中统计。':'Refreshing settlements and hit rates.')}</p>}
    {data.reviewStatus==='unavailable'&&<p className="public-notice" role="status">{zh?'暂时无法读取复盘统计，将自动重试。':'Review statistics are temporarily unavailable. Retrying automatically.'}</p>}
    {missingReview?null:hasTracks?<div className="public-history-tracks">{trackKeys.map(key=>{
      const row=tracks[key];
      return <article key={key}><h3>{trackNames[key][zh?0:1]}</h3>
        <strong>{row.hitRate===null?(zh?'暂无已结算':'No settled picks'):`${(row.hitRate*100).toFixed(1)}%`}</strong>
        {row.settled>0&&<p>{zh?'命中 / 已结算':'Wins / settled'} {row.won} / {row.settled}</p>}
        <small>{zh?'已发布':'Published'} {row.published} · {zh?'待结算':'Pending'} {row.pending}</small>
        {(row.unknown+row.void+row.disputed)>0&&<p>{zh?'未核实':'Unknown'} {row.unknown} · {zh?'作废':'Void'} {row.void} · {zh?'争议':'Disputed'} {row.disputed}</p>}
      </article>;
    })}</div>:<div className="public-stats"><div><span>{zh?'已结算单场':'Settled singles'}</span><strong>{summary?.settled??'—'}</strong></div><div><span>{zh?'命中 / 已结算':'Won / settled'}</span><strong>{summary&&summary.settled>0?`${summary.won} / ${summary.settled}`:'—'}</strong></div><div><span>{zh?'历史命中率':'Historical hit rate'}</span><strong>{summary&&summary.settled>0&&typeof summary.hitRate==='number'?`${(summary.hitRate*100).toFixed(1)}%`:'—'}</strong></div><div><span>{zh?'待结算':'Pending'}</span><strong>{summary?.pending??'—'}</strong></div></div>}
    <p className="public-caption">{hasTracks ? (zh?'人工审核与训练模型按首个合资格赛前版本统计，旧策略按截止前最后发布版本统计。各组仅以已结算场次计算命中率。':'Editorial and trained records use the first eligible pre-match pick. Legacy records use the last publication before cutoff. Each rate uses its own settled picks.') : (zh?'旧策略按截止前最后发布的单场方向统计，命中率为命中场数除以已结算场数。':'Legacy outcomes use the last single pick published before cutoff. Hit rate is wins divided by settled picks.')}</p>
    {!missingReview&&!hasTracks&&!summary&&<p role="status">{zh?'旧策略历史统计暂不可用。':'Legacy statistics are currently unavailable.'}</p>}
    {!hasTracks&&summary?.settled===0&&<p role="status">{zh?'尚无已结算单场可用于计算命中率。':'The hit rate will be available after a single pick has settled.'}</p>}
    {review&&<p className="public-caption">
      {zh?'公开预览展示单场历史汇总，不按日期或串关筛选。开通内容权益后可按竞彩日查看已发布的人工推荐。':'The public preview summarizes historical singles across all days. Active content access includes editorial publication history by match day.'}
      {' '}<Link to={cta}>{accessAction}</Link>
    </p>}
    {example?<article className="public-example"><div><span className="public-eyebrow">{zh?'旧策略最近结算样例 · 按发布时间排序':'LATEST SETTLED LEGACY EXAMPLE · BY PUBLICATION TIME'}</span><h3>{example.homeTeamName} <small>vs</small> {example.awayTeamName}</h3><p>{zh?'赛前方向':'Pre-match pick'}：{({1:zh?'主胜':'Home',X:zh?'平局':'Draw',2:zh?'客胜':'Away'} as Record<string,string>)[example.tipCode]} · SP {example.odds?.toFixed(2)||'—'} · {example.score||'—'} · {({WON:zh?'命中':'Won',LOST:zh?'未命中':'Lost',VOID:zh?'已作废':'Void',DISPUTED:zh?'赛果待核':'Disputed',PENDING:zh?'等待赛果':'Pending'} as Record<string,string>)[example.state]||(zh?'状态待核':'Unverified state')}</p><details><summary>{zh?'查看发布时间与冻结版本':'Publication time & frozen version'}</summary><p>{zh?'发布':'Published'} {time(example.publishedAt)} · {zh?'截止':'Cutoff'} {time(example.cutoffTime)}</p><p>{zh?'SP来源：':'SP source: '}{example.quoteSource||(zh?'来源未标注':'Source unavailable')} · {zh?'采集：':'Observed: '}{time(example.quoteObservedAt)}</p><p>{zh?'发布时胜平负模型概率（参考）':'Published model probabilities (reference)'}</p><div className="public-odds">{(['1','X','2'] as const).map((code,i)=><span key={code}>{(zh?['主胜','平局','客胜']:['Home','Draw','Away'])[i]}<strong>{typeof example.probabilities?.[code]==='number'&&Number.isFinite(example.probabilities[code])&&example.probabilities[code]!>=0&&example.probabilities[code]!<=1?`${(example.probabilities[code]!*100).toFixed(1)}%`:'—'}</strong></span>)}</div><code>{example.decisionId}</code></details></div><FollowButton matchId={example.matchId} decisionId={example.decisionId}/></article>:<div className="public-empty">{zh?'暂时没有可核验的已结算样例，数据到达后展示。':'No verifiable settled example is available yet.'}</div>}
   </section>}
  </>}
 </section>;
}
