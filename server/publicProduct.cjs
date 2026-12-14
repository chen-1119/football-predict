'use strict';
// Public DTOs are allowlists. Never send full recommendation/collector payloads
// and rely on the browser to hide privileged fields.
const text=(value,max=160)=>typeof value==='string'?value.slice(0,max):null;
const finite=value=>typeof value==='number'&&Number.isFinite(value)?value:null;
const iso=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))?value:null;
const completeOdds=odds=>odds&&[odds.home,odds.draw,odds.away].every(value=>value!==null&&value>1);
function publicFixture(match,now=Date.now()){
 if(!match||typeof match.id!=='string')return null;
 const fields=['id','sourceMatchId','matchNo','businessDate','homeTeamId','awayTeamId','homeTeamName','homeTeamNameEn','awayTeamName','awayTeamNameEn','homeTeamLogo','awayTeamLogo','homeTeamLogoType','awayTeamLogoType','leagueName','leagueNameEn','leagueId','status','effectiveStatus','kickoffTime','buyEndTime'];
 const row=Object.fromEntries(fields.map(key=>[key,text(match[key],key.endsWith('Logo')?500:160)]));
 row.homeTeamName=row.homeTeamName||'主队待更新';row.awayTeamName=row.awayTeamName||'客队待更新';
 if(['open','closed','awaiting','unknown'].includes(match.saleState))row.saleState=match.saleState;
 row.odds={home:finite(match.odds?.odds1)??finite(match.odds?.home),draw:finite(match.odds?.oddsX)??finite(match.odds?.draw),away:finite(match.odds?.odds2)??finite(match.odds?.away)};
 // Fixture observation clocks do not prove when the odds themselves changed.
 row.sourceUpdatedAt=iso(match.oddsUpdatedAt);
 const cutoff=Date.parse(match.buyEndTime||match.kickoffTime||'');
 row.quoteStatus=!completeOdds(row.odds)?'missing':!row.sourceUpdatedAt?'unverified':Number.isFinite(cutoff)&&now>=cutoff?'archived':now-Date.parse(row.sourceUpdatedAt)>15*60000?'expired':'recent';
 // Settlement is attached by the established result pipeline, not inferred here.
 return row;
}
function publicSummary(value){
 if(!value||!Number.isSafeInteger(value.settled)||value.settled<0||!Number.isSafeInteger(value.won)||value.won<0||value.won>value.settled)return null;
 return {published:Number.isSafeInteger(value.published)?value.published:null,settled:value.settled,won:value.won,lost:Number.isSafeInteger(value.lost)?value.lost:null,pending:Number.isSafeInteger(value.pending)?value.pending:null,void:Number.isSafeInteger(value.void)?value.void:null,disputed:Number.isSafeInteger(value.disputed)?value.disputed:null,hitRate:value.settled?value.won/value.settled:null};
}
// Only publish reconciled cumulative counts; event rows, selections, versions,
// evidence and disputes remain available through the existing member routes.
function publicTrackTotals(coverage, now) {
 if (coverage?.version !== 'published-review-coverage-v1' || coverage.complete !== true ||
     !iso(coverage.asOf) || Date.parse(coverage.asOf) > now) return null;
 for (const key of ['rejected','identityConflicts','selectionConflicts']) {
  if (!Array.isArray(coverage[key]) || coverage[key].length) return null;
 }
 const totals = {asOf:coverage.asOf};
 let records = 0;
 for (const key of ['manual','trained','legacy']) {
  const row = coverage.tracks?.[key];
  if (!row) return null;
  const count = {published:row.publishedRecords, settled:row.settled, won:row.won, lost:row.lost,
   pending:row.pending, unknown:row.unknown, void:row.void, disputed:row.disputed};
  if (!Object.values(count).every(n=>Number.isSafeInteger(n) && n>=0) ||
      count.published !== row.distinctEvents || count.settled !== count.won+count.lost ||
      count.published !== count.settled+count.pending+count.unknown+count.void+count.disputed) return null;
  const hitRate = count.settled ? count.won/count.settled : null;
  if (hitRate === null ? row.hitRate !== null : !Number.isFinite(row.hitRate) || Math.abs(row.hitRate-hitRate)>1e-9) return null;
  totals[key] = {...count,hitRate};
  records += count.published;
 }
 return records===coverage.overall?.selectedTrackRecords ? totals : null;
}
function publicExample(row){
 const d=row?.decision,s=row?.settlement;
 if(!d||!['WON','LOST'].includes(s?.state)||!iso(d.publishedAt)||!iso(d.cutoffTime)||Date.parse(d.publishedAt)>=Date.parse(d.cutoffTime))return null;
 if(!text(d.decisionId)||!text(d.matchId))return null;
 return {decisionId:d.decisionId,matchId:d.matchId,homeTeamName:text(d.homeTeamName),awayTeamName:text(d.awayTeamName),matchNo:text(d.matchNo),publishedAt:d.publishedAt,cutoffTime:d.cutoffTime,kickoffTime:iso(d.kickoffTime),tipCode:['1','X','2'].includes(d.tipCode)?d.tipCode:null,odds:finite(d.odds),probabilities:{'1':finite(d.probabilities?.['1']),'X':finite(d.probabilities?.X),'2':finite(d.probabilities?.['2'])},quoteSource:text(d.quoteSource),quoteObservedAt:iso(d.quoteObservedAt),state:s.state,score:text(s.score),resultEventId:text(s.resultEventId),referenceOnly:true};
}
function publicOverview(current,payload,now=Date.now(),maxSourceAgeMs=20*60000){
 const center=payload?.recommendationCenter||payload;
 const examples=(center?.review?.singles||[]).map(publicExample).filter(Boolean).sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt)||a.decisionId.localeCompare(b.decisionId));
 // A persisted healthy flag cannot keep an old fixture snapshot fresh forever.
 // Result/review clocks and odds clocks do not establish fixture freshness.
 const sourceUpdatedAt=iso(current?.sourceUpdatedAt);
 const sourceAgeMs=sourceUpdatedAt===null?NaN:now-Date.parse(sourceUpdatedAt);
 const sourceFresh=Number.isFinite(sourceAgeMs)&&sourceAgeMs>=0&&Number.isFinite(maxSourceAgeMs)&&maxSourceAgeMs>0&&sourceAgeMs<=maxSourceAgeMs;
 return {ok:true,version:'public-product-v1',businessDate:new Date(now+8*3600000).toISOString().slice(0,10),sourceUpdatedAt,stale:current?.stale!==false||!sourceFresh,scheduleAvailable:Array.isArray(current?.rows),matches:(current?.rows||[]).map(match=>publicFixture(match,now)).filter(Boolean),review:{updatedAt:iso(center?.resultAsOf),summary:publicSummary(center?.review?.statistics?.single),example:examples[0]||null,tracks:publicTrackTotals(center?.publishedCoverage,now)},referenceOnly:true};
}
function isReviewTransition(error) {
 if (error?.code==='POSTGRES_PUBLICATION_TRANSITION') return true;
 const observed=error?.mismatchedPublication;
 return error?.code==='POSTGRES_REQUIRED_READ_UNAVAILABLE' && observed?.mode==='active-generation' &&
  /^[0-9a-f]{64}$/.test(observed.manifestHash) && observed.generationId==='g-'+observed.manifestHash &&
  typeof observed.sourceCycleId==='string' && observed.sourceCycleId.trim().length>0 && Boolean(iso(observed.committedAt));
}
async function readPublicOverview({readOfficial,readNative,readCenter,maxSourceAgeMs,clock=Date.now}) {
 async function fixtures() {
  const day=new Date(clock()+8*3600000).toISOString().slice(0,10);
  try { return publicOfficialCurrent(await readOfficial(day),clock()); }
  catch {
   const native=await readNative();
   return Array.isArray(native?.rows) ? {...native,stale:true} : null;
  }
 }
 const [schedule,history]=await Promise.allSettled([fixtures(),Promise.resolve().then(readCenter)]);
 const current=schedule.status==='fulfilled'?schedule.value:null;
 const center=history.status==='fulfilled'?history.value:null;
 if (!current && !center) throw Error('PUBLIC_DATA_UNAVAILABLE');
 const result=publicOverview(current,center,clock(),maxSourceAgeMs);
 // Keep valid zeroes distinct from an unavailable read. Never expose SQL errors.
 const error=history.status==='rejected'?history.reason:null;
 const switching=isReviewTransition(error);
 result.reviewStatus=center?'ready':switching?'transition':'unavailable';
 return result;
}

// Only public, reconciled totals survive a known handoff. No selections, prices,
// examples, membership data or fixture clocks may cross the generation boundary.
function createPublicOverviewReader(load,clock=Date.now) {
 let cache, pending, previous;
 const day=now=>new Date(now+8*3600000).toISOString().slice(0,10);
 async function refresh() {
  const value=await load();
  const at=clock();
  if(value.businessDate!==day(at))throw Error('PUBLIC_DAY_CHANGED');
  const switching=value.reviewStatus==='transition';
  if(!switching) {
   const tracks=value.review.tracks;
   previous=value.reviewStatus==='ready' && tracks && Date.parse(tracks.asOf)<=at
    ? {day:value.businessDate,at,tracks} : null;
  }
  const retain=switching && previous && previous.day===value.businessDate &&
   at>=previous.at && at-previous.at<120000;
  const result=retain?{...value,reviewStatus:'retained',
   review:{updatedAt:null,summary:null,example:null,tracks:previous.tracks}}:value;
  const ttl=result.reviewStatus==='ready' && result.scheduleAvailable ? 10000 : 1500;
  cache={at,until:retain?Math.min(at+ttl,previous.at+120000):at+ttl,value:result};
  return result;
 }
 return async function getOverview(){
  const now=clock();
  if(cache && now>=cache.at && now<cache.until && cache.value.businessDate===day(now))return cache.value;
  if(!pending)pending=refresh().finally(()=>{pending=null;});
  return pending;
 };
}
// Consume only the installed reader's verified display view, never raw collector
// payloads or editorial records. Schedule IDs use the existing detail route.
function publicOfficialCurrent(view,now=Date.now(),day=new Date(now+8*3600000).toISOString().slice(0,10)){
 require('../src/services/officialSchedule.cjs').validateOfficialSchedule(view,day,now);
 const rows=view.events.map(event=>{
  const had=event.markets.find(m=>m.poolCode==='HAD');
  return {id:`schedule_${day.replaceAll('-','')}_${event.eventId}`,sourceMatchId:event.eventId,
   businessDate:day,matchNo:event.matchNum,homeTeamId:String(event.homeTeamId),awayTeamId:String(event.awayTeamId),
   homeTeamName:event.homeTeamName,awayTeamName:event.awayTeamName,leagueName:event.leagueName,
   kickoffTime:event.kickoff,buyEndTime:event.saleCutoffAt,saleState:event.saleState,
   status:now<Date.parse(event.kickoff)?'SCHEDULED':'PENDING_RESULT',
   odds:had?{home:had.h,draw:had.d,away:had.a}:{home:null,draw:null,away:null},
   oddsUpdatedAt:had?view.quoteReceivedAt:null};
 });
 return {rows,sourceUpdatedAt:view.sourceReceivedAt,stale:false};
}
async function resolvePublicScheduleIdentity(id,{readNative,readOfficial,now=Date.now()}){
 if(!/^schedule_\d{8}_[1-9]\d{0,19}$/.test(id))return null;
 const [,stamp,eventId]=id.split('_');
 const day=require('./researchArchiveRead.cjs').day(`${stamp.slice(0,4)}-${stamp.slice(4,6)}-${stamp.slice(6,8)}`);
 let signedMatch=null;
 try{signedMatch=publicOfficialCurrent(await readOfficial(day),now,day).rows.find(row=>row.id===id)||null;}
 catch{ /* Unavailable signed facts cannot establish a new identity. */ }
 const native=await readNative(`sporttery_${eventId}`);
 return native&&native.businessDate===day&&String(native.sourceMatchId)===eventId
  &&Number.isFinite(Date.parse(native.kickoffTime))
  &&(!native.eventVersion||Date.parse(native.eventVersion)===Date.parse(native.kickoffTime))
  &&(!signedMatch||(Date.parse(native.kickoffTime)===Date.parse(signedMatch.kickoffTime)
    &&native.homeTeamName===signedMatch.homeTeamName&&native.awayTeamName===signedMatch.awayTeamName))?{...native,id}:signedMatch;
}
module.exports={publicFixture,publicSummary,publicExample,publicOverview,readPublicOverview,createPublicOverviewReader,isReviewTransition,publicOfficialCurrent,resolvePublicScheduleIdentity};
