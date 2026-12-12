import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Heart, RefreshCw, Search, X } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { filterFollowing, followGroup } from '../services/accountApi';
import type { FollowRow } from '../services/accountApi';
import { useAccount } from '../context/AccountContext';
import { useApp } from '../context/AppContextCore';
import '../styles/account.css';
import '../styles/following.css';

const tabs = ['all', 'upcoming', 'pending', 'settled'] as const;
type Tab = typeof tabs[number];
const dateFormat = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Shanghai',
});
function kickoffDay(row: FollowRow) {
  const time = Date.parse(row.kickoffTime);
  return Number.isFinite(time) ? dateFormat.format(time) : '';
}

function savedPick(decision: NonNullable<FollowRow['decision']>, zh: boolean) {
  const handicap = decision.market === 'HHAD';
  const pick = decision.tipCode === '1' ? (zh ? handicap ? '让胜' : '主胜' : 'Home')
    : decision.tipCode === 'X' ? (zh ? handicap ? '让平' : '平局' : 'Draw')
    : decision.tipCode === '2' ? (zh ? handicap ? '让负' : '客胜' : 'Away')
    : zh ? '未提供' : 'Unavailable';
  const line = decision.handicapLine;
  const prefix = handicap && typeof line === 'number' && Number.isFinite(line)
    ? (zh ? '主队 ' : 'Home ') + (line > 0 ? '+' : '') + line + ' · '
    : handicap ? (zh ? '让球 · ' : 'Handicap · ') : '';
  return prefix + pick;
}

export function Following({ onOpenMatch }: { onOpenMatch?: () => void } = {}) {
  const account = useAccount(), { language } = useApp(), zh = language === 'zh';
  const [params, setParams] = useSearchParams();
  const group = tabs.find(key => key === params.get('tab')) || 'all';
  const query = params.get('q') || '', date = params.get('date') || '', savedOnly = params.get('saved') === '1';
  const hasFilters = Boolean(query || date || savedOnly || group !== 'all');
  const requestedLimit = Number(params.get('limit'));
  const limit = Number.isSafeInteger(requestedLimit) && requestedLimit > 12 && requestedLimit % 12 === 0 ? requestedLimit : 12;
  const fromPath = '/following' + (params.size ? '?' + params.toString() : '');
  const detailLink = { state: { openedFromList: true, fromPath }, onClick: onOpenMatch };
  const updateFilters = (next: { q?: string; tab?: Tab; date?: string; saved?: string; limit?: string }) => {
    const search = new URLSearchParams(params);
    search.delete('limit');
    for (const [key, value] of Object.entries(next)) {
      if (value && !(key === 'tab' && value === 'all')) search.set(key, value);
      else search.delete(key);
    }
    setParams(search, { replace: true });
  };
  const reset = () => updateFilters({ q: '', tab: 'all', date: '', saved: '' });
  const [now, setNow] = useState(Date.now());
  const [confirmId, setConfirmId] = useState('');
  const [busy, setBusy] = useState('');
  const [notice, setNotice] = useState<{ userId: string; error?: string; removed?: FollowRow } | null>(null);
  const userId = account.user?.id;
  const { following, followingError, followingLoading, refreshFollowing } = account;
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!userId) return;
    const refresh = () => {
      if (document.visibilityState !== 'hidden') void refreshFollowing();
    };
    refresh();
    const timer = window.setInterval(refresh, 60000);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [userId, refreshFollowing]);

  const dates = useMemo(() => [...new Set(following.map(kickoffDay).filter(Boolean))].sort(), [following]);
  const { counts, filtered } = useMemo(() => {
    const rows = filterFollowing(following, query, 'all', now)
      .filter(row => (!date || kickoffDay(row) === date) && (!savedOnly || row.decision));
    const counts = { all: rows.length, upcoming: 0, pending: 0, settled: 0 };
    const filtered = rows.filter(row => {
      const key = followGroup(row, now);
      counts[key]++;
      return group === 'all' || key === group;
    });
    // Keep the original follow order in All. Use actual kickoff in each status view.
    if (group !== 'all') filtered.sort((a, b) => {
      const delta = Date.parse(a.kickoffTime) - Date.parse(b.kickoffTime);
      return group === 'upcoming' ? delta : -delta;
    });
    return { counts, filtered };
  }, [following, query, group, date, savedOnly, now]);

  const format = (value?: string | null) => value && Number.isFinite(Date.parse(value))
    ? new Date(value).toLocaleString(zh ? 'zh-CN' : 'en-GB', {
      month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Shanghai',
    }) : '—';
  const labels = zh ? { all: '全部', upcoming: '待开赛', pending: '待赛果', settled: '已结算' }
    : { all: 'All', upcoming: 'Upcoming', pending: 'Pending', settled: 'Settled' };

  async function changeFollow(row: FollowRow, remove: boolean) {
    if (!userId || busy) return;
    setBusy(row.id);
    try {
      if (remove) {
        await account.unfollowMatch(row.id);
        setNotice({ userId, removed: row });
      } else {
        // Re-request the original decision. Never fall back to a newer pick on failure.
        await account.followMatch(row.matchId, row.decision?.decisionId);
        setNotice(null);
      }
      setConfirmId('');
    } catch (cause) {
      const error = cause instanceof Error ? cause.message : zh ? '操作未完成，请重试。' : 'Please try again.';
      setNotice({ userId, error, removed: remove ? undefined : row });
    } finally {
      setBusy('');
    }
  }

  if (account.loading) return <div className="account-page"><p className="account-empty" role="status">
    {zh ? '正在读取账号…' : 'Loading your account…'}
  </p></div>;
  if (!account.user) return <div className="account-page following-page">
    <section className="account-card account-welcome">
      <Heart size={30} aria-hidden="true" />
      <h1>{zh ? '我的关注' : 'Following'}</h1>
      <p>{zh ? '登录后跨设备保存比赛，跟踪开赛时间和赛果，赛后回看关注时的记录。'
        : 'Sign in to save matches across devices, track kickoffs and compare results with saved picks.'}</p>
      <Link className="account-primary" to={`/auth?returnTo=${encodeURIComponent(fromPath)}`}>
        {zh ? '登录 / 注册' : 'Sign in / Register'}<ArrowRight size={16} />
      </Link>
      <Link className="account-text-link" to="/fixtures">{zh ? '先看赛程' : 'Browse fixtures'}</Link>
    </section>
  </div>;

  const removed = notice?.userId === userId ? notice?.removed : undefined;
  const error = notice?.userId === userId ? notice?.error : undefined;
  const emptyError = followingError && !following.length;
  return <div className="account-page following-page">
    <header className="account-heading account-heading-row">
      <div>
        <h1>{zh ? '我的关注' : 'Following'}</h1>
        <p>{zh ? '北京时间 · 待赛果不计为未命中' : 'Beijing time · Pending results do not count as losses'}</p>
      </div>
      <button type="button" className="account-secondary" onClick={() => refreshFollowing()} disabled={followingLoading}>
        <RefreshCw size={16} className={followingLoading ? 'account-spin' : ''} aria-hidden="true" />
        {followingLoading ? (zh ? '更新中' : 'Updating') : (zh ? '刷新' : 'Refresh')}
      </button>
    </header>

    {followingError && <div className="account-error" role="alert">
      <span>{followingError} {following.length > 0 && (zh ? '当前显示上次读取的记录。' : 'Showing the last loaded records.')}</span>
      <button type="button" onClick={() => refreshFollowing()} disabled={followingLoading}>{zh ? '重新读取' : 'Retry'}</button>
    </div>}

    {following.length > 0 && <section className="account-card following-toolbar">
      <div className="account-tabs" role="group" aria-label={zh ? '比赛状态' : 'Match status'}>
        {tabs.map(key => <button type="button" key={key} aria-pressed={group === key}
          onClick={() => { setConfirmId(''); updateFilters({ tab: key }); }}>
          {labels[key]}<small>{counts[key]}</small>
        </button>)}
      </div>
      <div className="following-filters">
        <label className="account-search">
          <Search size={16} aria-hidden="true" />
          <span className="account-sr-only">{zh ? '搜索球队或比赛编号' : 'Search teams or match ID'}</span>
          <input type="search" value={query} onChange={event => updateFilters({ q: event.target.value })}
            placeholder={zh ? '球队或比赛编号' : 'Team or match ID'} />
        </label>
        <select value={date} onChange={event => updateFilters({ date: event.target.value })}
          aria-label={zh ? '开赛日（北京时间）' : 'Kickoff date (Beijing)'}>
          <option value="">{zh ? '全部开赛日' : 'All dates'}</option>
          {date && !dates.includes(date) && <option value={date}>{date}</option>}
          {dates.map(day => <option key={day} value={day}>{day}</option>)}
        </select>
        <label className="following-saved">
          <input type="checkbox" checked={savedOnly} onChange={event => updateFilters({ saved: event.target.checked ? '1' : '' })} />
          {zh ? '仅看有推荐记录的比赛' : 'With saved picks only'}
        </label>
        {hasFilters && <button type="button" className="account-text-link" onClick={reset}>{zh ? '清除筛选' : 'Clear filters'}</button>}
      </div>
    </section>}

    {followingLoading && !following.length ? <p className="account-empty" role="status">
      {zh ? '正在读取我的关注…' : 'Loading followed matches…'}
    </p> : emptyError ? <p className="account-empty">{zh ? '关注列表暂时无法读取' : 'Following is unavailable'}</p>
      : !filtered.length ? <section className="account-card account-welcome">
        <Heart size={28} aria-hidden="true" />
        <h2>{following.length ? (zh ? '没有符合条件的比赛' : 'No matching matches') : (zh ? '还没有关注比赛' : 'No followed matches yet')}</h2>
        {following.length ? <p>{zh ? '试试其他球队、开赛日或比赛状态。' : 'Try another team, date or status.'}</p>
          : <><p>{zh ? '在赛程或推荐卡点击“关注比赛”，就能在这里追踪结果。' : 'Follow a fixture or pick to track it here.'}</p>
            <Link className="account-primary" to="/fixtures">{zh ? '去看今日赛程' : 'Browse fixtures'}<ArrowRight size={16} /></Link></>}
      </section> : <div className="following-list" aria-busy={followingLoading}>
        {filtered.slice(0, limit).map(row => {
          const key = followGroup(row, now), settled = key === 'settled', decision = row.decision;
          const result = row.result, state = result?.state;
          const resultLabel = state === 'WON' && decision ? (zh ? '命中' : 'Won')
            : state === 'LOST' && decision ? (zh ? '未命中' : 'Lost')
            : state === 'VOID' ? (zh ? '已作废' : 'Void')
            : state === 'DISPUTED' ? (zh ? '赛果待核' : 'Result disputed')
            : settled ? (zh ? '正式结果' : 'Official result')
            : key === 'upcoming' ? (zh ? '尚未开赛' : 'Not started')
            : zh ? '等待正式赛果' : 'Awaiting official result';
          const checked = result?.asOf || result?.updatedAt || result?.checkedAt;
          const path = '/match/' + encodeURIComponent(row.matchId);
          return <article className="account-card following-match" key={row.id} data-follow-id={row.id}>
            <header>
              <span>{format(row.kickoffTime)}{row.sourceMatchId && <span className="following-id"> · #{row.sourceMatchId}</span>}</span>
              <span className={`account-pill is-${key}`}>{labels[key]}</span>
            </header>
            <h2><Link {...detailLink} to={path}>{row.homeTeamName}<span> vs </span>{row.awayTeamName}</Link></h2>
            <div className="following-comparison">
              <section>
                <h3>{zh ? '关注时记录' : 'Record when followed'}</h3>
                {decision ? <>
                  <strong>{savedPick(decision, zh)}</strong>
                  {typeof decision.odds === 'number' && Number.isFinite(decision.odds) &&
                    <p>{zh ? '发布时 SP ' : 'Published SP '}{decision.odds.toFixed(2)}</p>}
                  <p>{zh ? '发布于 ' : 'Published '}{format(decision.publishedAt)}</p>
                  <details><summary>{zh ? '查看记录版本' : 'Record version'}</summary><code>{decision.decisionId}</code></details>
                </> : <>
                  <strong>{zh ? '当时没有可保存的推荐' : 'No pick was available at the time'}</strong>
                  <p>{zh ? '仅关注比赛，不补记后续推荐。' : 'Fixture only. Later picks are not added.'}</p>
                </>}
              </section>
              <section>
                <h3>{zh ? '当前正式结果' : 'Current official result'}</h3>
                <strong className={state === 'WON' && decision ? 'is-won' : state === 'LOST' && decision ? 'is-lost' : ''}>
                  {resultLabel}
                </strong>
                {settled && state !== 'VOID' && result?.score && <p className="following-score">{result.score}</p>}
                {!decision && settled && result?.score && <p>{zh ? '仅展示比赛结果，不计个人命中。' : 'Fixture result only; no personal hit counted.'}</p>}
                {result?.source && <p>{zh ? '来源 · ' : 'Source · '}{result.source}</p>}
                {checked && <p>{zh ? '核对于 ' : 'Checked '}{format(checked)}</p>}
              </section>
            </div>
            <footer>
              {confirmId === row.id ? <>
                <span className="following-confirm">{zh ? '取消后会删除这条关注记录。' : 'Remove this saved follow record?'}</span>
                <button type="button" className="account-text-link" disabled={Boolean(busy)} onClick={() => setConfirmId('')}>
                  {zh ? '保留' : 'Keep'}
                </button>
                <button type="button" className="account-text-link account-danger" disabled={Boolean(busy)} onClick={() => changeFollow(row, true)}>
                  {busy === row.id ? (zh ? '处理中…' : 'Working…') : (zh ? '确认取消' : 'Confirm removal')}
                </button>
              </> : <>
                <Link className="account-text-link" {...detailLink} to={settled ? path + '?tab=history' : path}>
                  {settled ? (zh ? '查看复盘' : 'Review match') : (zh ? '查看详情' : 'Match details')}<ArrowRight size={15} />
                </Link>
                <button type="button" className="account-text-link account-muted" disabled={Boolean(busy)} onClick={() => setConfirmId(row.id)}>
                  {zh ? '取消关注' : 'Unfollow'}
                </button>
              </>}
            </footer>
          </article>;
        })}
      </div>}
    {filtered.length > limit && <div className="account-load-more">
      <span>{zh ? `已显示 ${limit} / ${filtered.length} 场` : `${limit} / ${filtered.length} shown`}</span>
      <button className="account-secondary" onClick={() => updateFilters({ limit: String(limit + 12) })}>
        {zh ? '再显示 12 场' : 'Show 12 more'}
      </button>
    </div>}
    {(removed || error) && <div className={`following-notice ${error ? 'account-error' : 'account-success'}`} role={error ? 'alert' : 'status'}>
      <span>{error || (removed && <>{zh ? '已取消关注 · ' : 'Unfollowed · '}{removed.homeTeamName} vs {removed.awayTeamName}</>)}</span>
      {removed && <button type="button" disabled={Boolean(busy)} onClick={() => changeFollow(removed, false)}>
        {zh ? '重新关注' : 'Follow again'}
      </button>}
      <button type="button" disabled={Boolean(busy)} aria-label={zh ? '关闭提示' : 'Dismiss'} onClick={() => setNotice(null)}><X size={16} /></button>
    </div>}
  </div>;
}
