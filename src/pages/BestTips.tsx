import { useApp } from '../context/AppContextCore';
import { useSearchParams } from 'react-router-dom';
import { RecommendationCenter } from '../components/recommendations/RecommendationCenter';
import { useEffect, useState } from 'react';
import { useOfficialSchedule } from '../hooks/useOfficialSchedule';
import { OfficialScheduleCard, scheduleMatchesReference } from '../components/recommendations/OfficialSchedule';
import { OfficialReferenceCard } from '../components/recommendations/OfficialEditorialReferences';
import { useOfficialEditorialReferences } from '../hooks/useOfficialEditorialReferences';
import { reviewedLatestRecord } from '../services/publishedMatchRecommendation';
import { EveningComboSeries } from '../components/recommendations/EveningComboSeries';
interface BestTipsProps {onSelectMatch:(matchId:string)=>void}
export function BestTips({onSelectMatch}:BestTipsProps){
 const {language}=useApp(),[params,setParams]=useSearchParams();
 const [,setClockTick]=useState(0);
 useEffect(()=>{
  const wake=()=>setClockTick(tick=>tick+1);
  const id=window.setInterval(wake,15000);
  document.addEventListener('visibilitychange',wake);
  window.addEventListener('focus',wake);
  return()=>{window.clearInterval(id);document.removeEventListener('visibilitychange',wake);window.removeEventListener('focus',wake);};
 },[]);
 const now=Date.now();
 const day=new Date(now+8*3600000).toISOString().slice(0,10),schedule=useOfficialSchedule(day);
 const references=useOfficialEditorialReferences(day);
 const view=schedule.data?.businessDate===day&&now-Date.parse(schedule.data.sourceReceivedAt)<=900000&&now-Date.parse(schedule.data.quoteReceivedAt)<=900000?schedule.data:null;
 const requested=params.get('tab'),tab=requested==='two'||requested==='three'?requested:'single';
 return <><RecommendationCenter language={language} onSelectMatch={onSelectMatch} selectedTab={tab} onTabChange={next=>{const query=new URLSearchParams(params);if(next==='single')query.delete('tab');else query.set('tab',next);setParams(query);}}/>
  {tab!=='single'&&<EveningComboSeries businessDate={day} size={tab==='two'?2:3} now={now} onSelect={onSelectMatch}/>}
  {tab==='single'&&view&&view.events.length>0&&<section className="league-stack" aria-label="今日官方赛程" data-today-official-schedule>
   <header><h2>今日官方赛程 · {view.businessDate} · {view.events.length} 场</h2><p>选择比赛查看官方 SP、售卖状态和已发布分析。</p></header>
   {view.events.map(event=>{const first=references.data?.records.find(record=>scheduleMatchesReference(event,record));return first
    ?<OfficialReferenceCard key={event.eventId} record={reviewedLatestRecord(first,references.data?.revisions)} now={now} onSelect={onSelectMatch}/>
    :<OfficialScheduleCard key={event.eventId} event={event} view={view} now={now} onSelect={onSelectMatch} analysisState={references.failed?'failed':references.loading?'loading':references.data?'unpublished':'unknown'}/>;})}
  </section>}
  {tab==='single'&&!view&&<p role="status">{schedule.loading?'正在读取今日官方赛程…':'今日官方赛程暂时无法核验，请稍后重试。'}</p>}
  {tab==='single'&&view&&view.events.length===0&&<p role="status">今日官方赛程暂无比赛。</p>}
 </>;
}
