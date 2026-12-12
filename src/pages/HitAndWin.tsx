import { useCallback, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApp } from '../context/AppContextCore';
import { RecommendationCenter, type ReviewView } from '../components/recommendations/RecommendationCenter';
import { HitAndWin as LegacyHitAndWin } from './LegacyHitAndWin';
function readReviewView(params: URLSearchParams): ReviewView {
  const day = (value: string | null) => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return '';
    const date = new Date(value + 'T00:00:00Z');
    return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value) ? value : '';
  };
  const tab = params.get('tab'), market = params.get('market'), state = params.get('state');
  const page = Number(params.get('page')), version = params.get('version') || '';
  const kind = tab === 'two' || tab === 'three' ? tab : 'single';
  return {
    kind,
    historyDay: day(params.get('historyDay')),
    date: day(params.get('date')),
    q: (params.get('q') || '').trim().normalize('NFKC').slice(0, 80),
    page: Number.isInteger(page) && page > 0 && page <= 100000 ? page : 1,
    version: /^[a-f0-9]{64}$/.test(version) ? version : '',
    market: market === 'HHAD' || (kind !== 'single' && (market === 'HAD' || market === 'MIXED')) ? market : 'ALL',
    state: state === 'WON' || state === 'LOST' || state === 'VOID' || state === 'PENDING' || state === 'DISPUTED' ? state : 'ALL'
  };
}

export function HitAndWin({onSelectMatch}: {onSelectMatch: (id: string) => void}) {
  const {language} = useApp();
  const [legacy, setLegacy] = useState(false);
  const [params, setParams] = useSearchParams();
  const saveReview = useCallback((view: ReviewView) => {
    const next = new URLSearchParams(params);
    const updates = {
      tab: view.kind === 'single' ? '' : view.kind, historyDay: view.historyDay,
      q: view.q, date: view.date, version: view.version,
      page: view.page === 1 ? '' : String(view.page),
      state: view.state === 'ALL' ? '' : view.state, market: view.market === 'ALL' ? '' : view.market
    };
    for (const [key, value] of Object.entries(updates)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    if (next.toString() !== params.toString()) setParams(next, { replace: true });
  }, [params, setParams]);
  return <>
  <RecommendationCenter language={language} mode="review" onSelectMatch={onSelectMatch}
    initialReview={readReviewView(params)} onReviewChange={saveReview}/>
  <details className="rc-legacy" onToggle={event=>setLegacy(event.currentTarget.open)}><summary>{language==='zh'?'查看升级前的原始复盘口径（不混入新成绩）':'Original pre-upgrade records (separate cohort)'}</summary>{legacy&&<LegacyHitAndWin/>}</details>
</>;}
