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
  const saveReview = useCallback((view: ReviewView) => {
    const next = reviewParams(view);
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [params, setParams]);
  return <>
  <RecommendationCenter language={language} mode="review" onSelectMatch={onSelectMatch}
    initialReview={readReviewView(params)} onReviewChange={saveReview}/>
  <details className="rc-legacy" onToggle={event=>setLegacy(event.currentTarget.open)}><summary>{language==='zh'?'查看升级前的原始复盘口径（不混入新成绩）':'Original pre-upgrade records (separate cohort)'}</summary>{legacy&&<LegacyHitAndWin/>}</details>
</>;}
