import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApp } from '../context/AppContextCore';
import { RecommendationCenter, type ReviewView } from '../components/recommendations/RecommendationCenter';
import { HitAndWin as LegacyHitAndWin } from './LegacyHitAndWin';
import { readReviewView, reviewParams } from '../services/reviewRoute';

export function HitAndWin({onSelectMatch}: {onSelectMatch: (id: string) => void}) {
  const {language} = useApp();
  const [legacy, setLegacy] = useState(false);
  const [params, setParams] = useSearchParams();
  const search = params.toString();
  // Keep input focus on our own filter edits. A link or history navigation
  // must initialize the new view before the old filters can write back.
  const [route, setRoute] = useState({ search, pending: null as string | null, key: 0 });
  if (route.search !== search) {
    setRoute({ search, pending: null, key: route.pending === search ? route.key : route.key + 1 });
  }
  const saveReview = useCallback((view: ReviewView) => {
    const next = reviewParams(view);
    const pending = next.toString();
    if (pending === search) return;
    setRoute(current => current.pending === pending ? current : { ...current, pending });
    setParams(next, { replace: true });
  }, [search, setParams]);
  return <>
  <RecommendationCenter key={route.key} language={language} mode="review" onSelectMatch={onSelectMatch}
    initialReview={readReviewView(params)} onReviewChange={saveReview}/>
  <details className="rc-legacy" onToggle={event=>setLegacy(event.currentTarget.open)}><summary>{language==='zh'?'查看升级前的原始复盘口径（不混入新成绩）':'Original pre-upgrade records (separate cohort)'}</summary>{legacy&&<LegacyHitAndWin/>}</details>
</>;}
