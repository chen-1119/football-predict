import { useEffect, useRef, useState } from 'react';
import { canAttempt, checkManualPublication, maxPublicationBytes, prepareManualPublication, type ManualPublication } from '../services/manualPublication';

const beijing = new Intl.DateTimeFormat('zh-CN', {timeZone:'Asia/Shanghai', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hour12:false});
const editions: Record<string,string> = {
  'morning-1100-review-and-early':'早场', 'weekday-2000-selected-two':'工作日精选',
  'weekday-2100-full':'工作日完整版', 'weekend-2100-selected-two':'周末精选',
  'weekend-2200-full':'周末完整版', 'on-demand-prematch-supplement':'赛前补充',
};
export function ManualPublicationPanel({userId}: {userId: string}) {
  const [draft, setDraft] = useState<ManualPublication | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const operation = useRef<AbortController | null>(null);
  useEffect(() => {
    if (window.location.hash === '#manual-publication') document.getElementById('manual-publication')?.scrollIntoView({block:'start'});
    return () => operation.current?.abort();
  }, []);
  async function run(work: (signal: AbortSignal) => Promise<string>) {
    if (operation.current) return;
    const current = new AbortController();
    operation.current = current;
    setBusy(true); setConfirmed(false); setNotice(''); setError('');
    try {
      const message = await work(current.signal);
      if (!current.signal.aborted) setNotice(message);
    } catch (e) {
      if (!current.signal.aborted) setError(e instanceof SyntaxError ? '文件不是有效的 JSON 原件。' :
        e instanceof Error && /[\u4e00-\u9fff]/.test(e.message) ? e.message : '核验未完成，请检查文件或会话。提交后请仅独立读回。');
    } finally {
      operation.current = null;
      if (!current.signal.aborted) setBusy(false);
    }
  }
  function select(file?: File) {
    setDraft(null); setConfirmed(false); setNotice(''); setError('');
    if (!file) return;
    void run(async signal => {
      if (file.size > maxPublicationBytes) throw Error('文件大于 1 MiB，无法核验。');
      const item = await prepareManualPublication(new Uint8Array(await file.arrayBuffer()));
      if (!signal.aborted) setDraft(item);
      return '原件已在本地核对，尚未提交。';
    });
  }
  const eligible = draft && canAttempt(draft);
  return <section className="account-card" id="manual-publication" aria-labelledby="manual-title">
    <h2 id="manual-title">人工推荐发布</h2>
    <p>选择当日已审核的 publish-request.json 原件。仅核验文件不会发布，过期记录只能读回。</p>
    <div className="account-form">
      <label htmlFor="manual-file">发布请求原件</label>
      <input type="file" id="manual-file" accept=".json,application/json" disabled={busy} onChange={event => select(event.target.files?.[0])}/>
      {draft && <>
        <strong>{draft.date} · {editions[draft.kind] || draft.kind} · {draft.rows.length} 场人工参考</strong>
        <small>原稿冻结于 {beijing.format(Date.parse(draft.frozenAt))}，以下开球时间均为北京时间。</small>
        <ol>{draft.rows.map(row => <li key={row.id}>{beijing.format(row.start)} · {row.label}</li>)}</ol>
        <small style={{overflowWrap:'anywhere'}}>原件 SHA-256 {draft.requestSha}</small>
        <button type="button" className="account-secondary" disabled={busy}
          onClick={() => void run(signal => checkManualPublication(draft, userId, false, signal))}>独立读回发布记录</button>
        {eligible ? <>
          <label><input type="checkbox" style={{width:'auto',height:'auto'}} checked={confirmed} disabled={busy}
            onChange={event => setConfirmed(event.target.checked)}/> 已核对场次、方向与摘要，同意按发布时的官方签名报价发布一次。实际 SP 可能与原稿不同。</label>
          <button type="button" className="account-primary" disabled={busy || !confirmed}
            onClick={() => { if (confirmed) void run(signal => checkManualPublication(draft, userId, true, signal)); }}>核验并发布一次</button>
          <small>先查重，最多等待 90 秒核验新报价。提交后独立核实回执，结果不明时不会重发。</small>
        </> : <p>已过期、已尝试或浏览器无法防止重复提交。仅可读回。</p>}
      </>}
      {busy && <p role="status">正在处理，请保留此页…</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <p className="account-error" role="alert">{error}</p>}
    </div>
  </section>;
}
