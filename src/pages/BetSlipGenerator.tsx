import { useApp } from '../context/AppContextCore';
import { Navigate, useInRouterContext, useSearchParams } from 'react-router-dom';
import { RecommendationCenter } from '../components/recommendations/RecommendationCenter';
interface BetSlipGeneratorProps {onSelectMatch:(matchId:string)=>void}

// Old tool bookmarks must use today's URL-driven tabs and evening editions.
// Only forward the known tab, not arbitrary navigation parameters.
function TodayComboEntry(){
  const [params]=useSearchParams();
  return <Navigate replace to={params.get('tab')==='three'?'/best?tab=three':'/best?tab=two'}/>;
}

export function BetSlipGenerator({onSelectMatch}:BetSlipGeneratorProps){
  const {language}=useApp();
  const routed=useInRouterContext();
  if(routed)return <TodayComboEntry/>;
  return <RecommendationCenter language={language} initialTab="two" onSelectMatch={onSelectMatch}/>;
}
