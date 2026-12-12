import { useState, type ReactNode } from 'react';
import { MatchTaskTabs } from '../MatchTaskTabs';
import type { ReviewedAnalysisRecord } from '../../services/recommendationCenterView';
import { reviewedLabel } from '../../services/reviewedPresentation';
import { settlementResultLabel } from '../../services/publishedMatchRecommendation';
import { ReviewedMatchPick, ReviewedMatchPrice } from './ReviewedAnalysis';

const tasks = [
  { key: 'overview', label: '分析' },
  { key: 'probability', label: '赔率' },
  { key: 'evidence', label: '阵容' },
  { key: 'form', label: '历史' },
  { key: 'history', label: '复盘' },
] as const;
type Task = typeof tasks[number]['key'];

interface OfficialMatchTasksProps {
  initialTab?: string;
  record?: ReviewedAnalysisRecord | null;
  now: number;
  quotes?: ReactNode;
  unavailable?: ReactNode;
  sports: (section: 'lineup' | 'history') => ReactNode;
}

export function OfficialMatchTasks({ initialTab, record, now, quotes, unavailable, sports }: OfficialMatchTasksProps) {
  const [active, setActive] = useState<Task>(() => tasks.find(t => t.key === initialTab)?.key ?? 'overview');
  const review = record?.review;
  return <>
    <MatchTaskTabs tabs={tasks} active={active} onChange={setActive} label="比赛资料" prefix="official" />
    <div id="official-panel" role="tabpanel" aria-labelledby={'official-tab-' + active} tabIndex={0}>
      {active === 'overview' && <section className="card official-task-card">
        <h2>赛前分析</h2>
        {record ? <ReviewedMatchPick record={record} now={now}/> : unavailable}
        <p>首发、伤停和近期战绩可在阵容与历史中核对。赛后补充资料不计入原分析依据。</p>
      </section>}
      <section className="card official-task-card" hidden={active !== 'probability'}>
        {quotes && <><h2>赛程报价</h2>{quotes}</>}
        {record && <>
          <h2>发布时的赔率</h2>
          <p>{reviewedLabel(record)} · <ReviewedMatchPrice record={record} language="zh" /></p>
          <p>报价观察于 {new Date(record.quoteObservedAt).toLocaleString('zh-CN', {timeZone:'Asia/Shanghai'})} 北京时间</p>
        </>}
      </section>
      <div hidden={active !== 'evidence' && active !== 'form'}>
        {sports(active === 'form' ? 'history' : 'lineup')}
      </div>
      {active === 'history' && <section className="card official-task-card">
        <h2>本场复盘</h2>
        {record ? <>
          <p>{review ? '复核版 ' + review.revision : '发布记录'} · {reviewedLabel(record)} · {settlementResultLabel(review?.settlement, 'zh')}</p>
          {review?.settlement?.score && <p>结算比分 {review.settlement.score}</p>}
          <ReviewedMatchPick record={record} now={now} />
          {review && <details><summary>查看原始发布记录</summary><ReviewedMatchPick record={review.original} now={now}/></details>}
        </> : unavailable}
      </section>}
    </div>
  </>;
}
