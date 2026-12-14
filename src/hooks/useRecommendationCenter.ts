import { useMemo, useSyncExternalStore } from 'react';
import { getAccessAuthHeaders } from '../services/accessControl';
import { buildApiUrl } from '../services/runtimeUrls';
import { createPollingController } from '../services/pollingController';
import { parseRecommendationCenter, type RecommendationCenterData } from '../services/recommendationCenterView';

interface Snapshot {data:RecommendationCenterData|null;loading:boolean;failed:boolean;authorizationRequired:boolean;transitioning:boolean}
const empty:Snapshot=Object.freeze({data:null,loading:true,failed:false,authorizationRequired:false,transitioning:false});
export function createRecommendationCenterStore(reviewedBusinessDate?:string){
let snapshot=empty;
const listeners=new Set<()=>void>();
let dispose:(()=>void)|undefined;
let refreshRequest=()=>undefined;
const emit=(next:Snapshot)=>{snapshot=Object.freeze(next);listeners.forEach(fn=>fn());};
function start(){
  let newest=Number.NEGATIVE_INFINITY;
  // A publication switch is normally shorter than a history subscription's
  // backoff. After this bounded retry window the normal poller takes over.
  const transitionDelays=[3000,8000,15000];
  let transitionAttempts=0;
  let retry:number|undefined;
  const cancelRetry=()=>{if(retry!==undefined)window.clearTimeout(retry);retry=undefined;};
  const controller=createPollingController<RecommendationCenterData>({
    intervalMs:reviewedBusinessDate===undefined?15000:300000,timeoutMs:10000,maxRetryMs:120000,
    request:async signal=>{
      cancelRetry();
      const query=reviewedBusinessDate===undefined?'':'?reviewedBusinessDate='+encodeURIComponent(reviewedBusinessDate);
      const response=await fetch(buildApiUrl('/api/v1/daily-featured-combos'+query),{headers:getAccessAuthHeaders(),cache:'no-store',credentials:'include',signal});
      if(!response.ok){
        const detail=response.status===503?await response.json().catch(()=>null):null;
        throw Object.assign(new Error('Recommendation request failed'),{
          status:response.status,transitioning:detail?.error==='combo update pending',
        });
      }
      const data=parseRecommendationCenter(await response.json());
      if(reviewedBusinessDate!==undefined&&data.reviewedAnalysisHistory&&data.reviewedAnalysisHistory.businessDate!==reviewedBusinessDate)throw new Error('Historical business day mismatch');
      return data;
    },
    onData:data=>{
      const stamp=Date.parse(data.updatedAt);
      if(stamp<newest||stamp>Date.now()+300000)throw new Error('Regressed product snapshot');
      newest=stamp;
      cancelRetry();
      transitionAttempts=0;
      emit({data,loading:false,failed:false,authorizationRequired:false,transitioning:false});
    },
    onError:error=>{
      cancelRetry();
      const detail=typeof error==='object'&&error!==null&&'status' in error?error:null;
      const authorizationRequired=snapshot.authorizationRequired||detail?.status===401||detail?.status===403;
      const transitioning=!authorizationRequired&&detail?.status===503&&'transitioning' in detail&&detail.transitioning===true;
      if(transitioning&&transitionAttempts<transitionDelays.length){
        retry=window.setTimeout(()=>controller.refresh(),transitionDelays[transitionAttempts++]);
      }
      emit({data:authorizationRequired?null:snapshot.data,loading:false,failed:true,authorizationRequired,transitioning});
    },
    isVisible:()=>document.visibilityState==='visible',
  });
  refreshRequest=()=>{controller.refresh();return undefined;};
  const wake=()=>controller.visibilityChanged();
  document.addEventListener('visibilitychange',wake);window.addEventListener('focus',wake);controller.start();
  dispose=()=>{cancelRetry();controller.stop();document.removeEventListener('visibilitychange',wake);window.removeEventListener('focus',wake);refreshRequest=()=>undefined;};
}
function subscribe(listener:()=>void){listeners.add(listener);if(listeners.size===1)start();return ()=>{listeners.delete(listener);if(!listeners.size){dispose?.();dispose=undefined;snapshot=empty;}};}
const getSnapshot=()=>snapshot;
const getServerSnapshot=()=>empty;
return {subscribe,getSnapshot,getServerSnapshot,refresh:()=>refreshRequest()};
}
export function useRecommendationCenter(reviewedBusinessDate?:string){
 // The access boundary owns the lifetime of private data. A new subscriber
 // must not see a previous viewer's snapshot before their cleanup runs.
 const currentStore=useMemo(()=>createRecommendationCenterStore(),[]);
 const store=useMemo(()=>reviewedBusinessDate===undefined?currentStore:createRecommendationCenterStore(reviewedBusinessDate),[currentStore,reviewedBusinessDate]);
 const value=useSyncExternalStore(store.subscribe,store.getSnapshot,store.getServerSnapshot);
 return {...value,refresh:store.refresh};
}
