import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createEvidenceArchiveClient, EVIDENCE_REQUEST_LIMIT, prepareEvidenceUpload, type PreparedEvidenceUpload } from '../services/researchEvidenceArchiveClient';

export function ResearchEvidenceArchive({ userId }: { userId: string }) {
  const [file, setFile] = useState<File | null>(null), [expectedHash, setExpectedHash] = useState('');
  const [prepared, setPrepared] = useState<PreparedEvidenceUpload | null>(null), [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  const client = useRef<ReturnType<typeof createEvidenceArchiveClient> | null>(null), operation = useRef<AbortController | null>(null);
  const latch = useRef(false), generation = useRef(0);
  if (!client.current) client.current = createEvidenceArchiveClient();
  useEffect(() => {
    generation.current++;
    operation.current?.abort();
    setFile(null); setExpectedHash(''); setPrepared(null); setConfirmed(false); setError(''); setNotice('');
    return () => { generation.current++; operation.current?.abort(); };
  }, [userId]);
  function resetPrepared() { setPrepared(null); setConfirmed(false); setError(''); setNotice(''); }
  async function validateFile(event: FormEvent) {
    event.preventDefault();
    if (latch.current || !file) return;
    latch.current = true; setBusy(true); resetPrepared();
    const stamp = generation.current;
    try {
      if (file.size > EVIDENCE_REQUEST_LIMIT) throw Error('文件超过 1 MiB，不能截断上传。');
      const value = await prepareEvidenceUpload(new Uint8Array(await file.arrayBuffer()), expectedHash.trim());
      if (stamp === generation.current) { setPrepared(value); setNotice('文件及原文摘要已通过本地校验；事实、来源资格和时效仍须服务端重放。'); }
    } catch (cause) { if (stamp === generation.current) setError(cause instanceof Error ? cause.message : '文件校验失败。'); }
    finally { latch.current = false; setBusy(false); }
  }
  async function execute(write: boolean) {
    if (latch.current || !prepared || (write && (!confirmed || !client.current!.canArchive(prepared, userId)))) return;
    latch.current = true; setBusy(true); setError(''); setNotice('');
    const stamp = generation.current, controller = new AbortController(); operation.current = controller;
    try {
      const result = await client.current![write ? 'archive' : 'read'](prepared, userId, controller.signal);
      if (stamp === generation.current) setNotice(result.state === 'committed-readback-verified'
        ? `仅证据归档已独立读回验证；不是推荐发布。归档时间 ${result.archivedAt}，读回时间 ${result.observedAt}。`
        : '本次未观察到该原件；不等于此前提交失败，不会自动再次写入。');
    } catch (cause) { if (stamp === generation.current) setError(`${cause instanceof Error ? cause.message : '结果未确认。'} 已尝试的提交只能独立读回，不会自动重试写入。`); }
    finally { operation.current = null; latch.current = false; setBusy(false); }
  }
  return <><section className="account-card" aria-labelledby="research-evidence-heading">
    <h2 id="research-evidence-heading">研究证据原件归档</h2>
    <p>仅保存已有证据包，不生成方向、不发布推荐、不配置投注或串关，也不替代缺失资料。使用当前运营/管理员登录会话，服务器仍执行原权限、来源和时效门禁。</p>
    <form className="account-form" onSubmit={validateFile}>
      <label htmlFor="research-evidence-file">已有 packet / evidence-archive 请求 JSON（完整文件不超过 1 MiB）</label>
      <input key={userId} id="research-evidence-file" type="file" accept=".json,application/json" disabled={busy} onChange={event => { setFile(event.target.files?.[0] ?? null); resetPrepared(); }} />
      <label htmlFor="research-evidence-hash">从原件清单核对的文件 SHA-256</label>
      <input id="research-evidence-hash" value={expectedHash} maxLength={64} autoComplete="off" spellCheck={false} disabled={busy} onChange={event => { setExpectedHash(event.target.value); resetPrepared(); }} />
      <button type="submit" className="account-secondary" disabled={busy || !file || !/^[a-f0-9]{64}$/.test(expectedHash.trim())}>仅本地校验文件</button>
    </form>
    {prepared && <>
      <p>{prepared.eventLabel} · 请求 {prepared.requestBytes.toLocaleString()} 字节</p>
      <details><summary>核对原件与请求摘要</summary><dl className="account-facts">
        <dt>文件 SHA-256</dt><dd style={{ overflowWrap: 'anywhere' }}>{prepared.fileSha256}</dd>
        <dt>原件 payload SHA-256</dt><dd style={{ overflowWrap: 'anywhere' }}>{prepared.payloadSha256}</dd>
        <dt>contentHash</dt><dd style={{ overflowWrap: 'anywhere' }}>{prepared.contentHash}</dd>
        <dt>请求 SHA-256</dt><dd style={{ overflowWrap: 'anywhere' }}>{prepared.requestSha256}</dd>
        <dt>归档 key</dt><dd style={{ overflowWrap: 'anywhere' }}>{prepared.key}</dd>
      </dl></details>
      <label className="account-check"><input type="checkbox" checked={confirmed} disabled={busy || !client.current.canArchive(prepared, userId)} onChange={event => setConfirmed(event.target.checked)} />我已核对原件；此次仅归档，不是发布。结果未知时只读回，不重复提交。</label>
      <button type="button" className="account-primary" disabled={busy || !confirmed || !client.current.canArchive(prepared, userId)} onClick={() => void execute(true)}>仅归档，不发布</button>{' '}
      <button type="button" className="account-secondary" disabled={busy} onClick={() => void execute(false)}>独立读回（不写入）</button>
      {!client.current.canArchive(prepared, userId) && <p className="account-note">本浏览器标签页已保留尝试标记，或无法安全保存该标记；此原件只可读回。刷新或换文件后重选不会自动重试。</p>}
    </>}
    {busy && <p role="status">正在处理… <button type="button" className="account-secondary" disabled={!operation.current} onClick={() => operation.current?.abort()}>停止等待</button>；停止等待不代表服务器已取消，之后请独立读回。</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
    {notice && <p className="account-note" role="status">{notice}</p>}
  </section>
  <ResearchReportArchive key={userId} userId={userId} /></>;
}


// Report requests have a separate byte contract and quota. Never rebuild either request body.
type JsonObject = Record<string, unknown>;
const reportKinds = new Map([
  ['morning-1100-review-and-early', '早间复盘与补充'],
  ['weekday-2000-selected-two', '工作日精选'], ['weekday-2100-full', '工作日完整'],
  ['weekend-2100-selected-two', '周末精选'], ['weekend-2200-full', '周末完整'],
]);
const requestVersion = 'research-broker-request-v1';
class ReportError extends Error {}
class ReportNotAdmitted extends ReportError {}
const archivePath = '/api/operator/research/report';
type ArchiveAttempt = { id: string; report: Report; lock: Lock | null };
async function sha256Hex(bytes: ReturnType<typeof utf8>) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
}
function check(value: unknown, message: string): asserts value {
  if (!value) throw new ReportError(message);
}
function record(value: unknown, fields?: string): asserts value is JsonObject {
  check(value && typeof value === 'object' && !Array.isArray(value)
    && (!fields || Object.keys(value).sort().join(',') === fields), '原件或回执字段不符，已停止。');
}
function timestamp(value: unknown) {
  check(typeof value === 'string' && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value, '时间格式不符。');
  return Date.parse(value);
}
function utf8(value: unknown, limit: number) {
  check(typeof value === 'string' && value.length <= limit, '请提供未超限的原始 JSON 字符串。');
  const bytes = new TextEncoder().encode(value);
  check(bytes.length >= 2 && bytes.length <= limit && new TextDecoder().decode(bytes) === value, '原件编码或字节数不符。');
  return bytes;
}
function original(value: string, fields?: string) {
  utf8(value, 1024 * 1024);
  const result: unknown = JSON.parse(value);
  record(result, fields);
  return result;
}
type Recovery = Readonly<{ originalRequestSha256: string; failedReceiptSha256: string }>;
type Report = Readonly<{
  key: string; businessDate: string; reportKind: string; generatedAt: string; sha256: string;
  bytes: number; json: string; request: string; readRequest: string; recovery?: Recovery;
}>;
async function prepareReportBatch(text: string) {
  check(text.length <= 8 * 1024 * 1024, '请拆分清单。');
  const input: unknown = JSON.parse(text);
  record(input, 'entries');
  check(Array.isArray(input.entries) && input.entries.length >= 1 && input.entries.length <= 2, '每批只能核对 1 至 2 份报告。');
  const reports: Report[] = [];
  for (const entry of input.entries) {
    record(entry, 'readRequest,request');
    const { request, readRequest } = entry;
    check(typeof request === 'string' && typeof readRequest === 'string', '请使用两个原始请求字符串。');
    let write = original(request);
    let recovery: Recovery | undefined;
    if (write.action === 'archive-retry') {
      record(write, 'action,failedReceiptSha256,originalRequestJson,originalRequestSha256,version');
      const { originalRequestJson, originalRequestSha256, failedReceiptSha256 } = write;
      check(write.version === requestVersion && typeof originalRequestJson === 'string'
        && typeof originalRequestSha256 === 'string' && /^[a-f0-9]{64}$/.test(originalRequestSha256)
        && typeof failedReceiptSha256 === 'string' && /^[a-f0-9]{64}$/.test(failedReceiptSha256)
        && await sha256Hex(utf8(originalRequestJson, 1024 * 1024)) === originalRequestSha256,
      '恢复请求或原请求摘要不符。');
      // Only the broker can compare this digest with the trusted failed receipt and intent.
      recovery = Object.freeze({ originalRequestSha256, failedReceiptSha256 });
      write = original(originalRequestJson, 'action,json,sha256,version');
    } else {
      record(write, 'action,json,sha256,version');
    }
    check(!recovery || input.entries.length === 1, '失败补存必须逐份确认，每次仅限一份。');
    const read = original(readRequest, 'action,businessDate,reportKind,sha256,version');
    check(write.version === requestVersion && read.version === requestVersion && write.action === 'archive'
      && read.action === 'archive-read' && typeof write.json === 'string', '只接受研究报告归档和读回请求。');
    const bytes = utf8(write.json, 512 * 1024);
    const report: unknown = JSON.parse(write.json);
    record(report, 'businessDate,contents,generatedAt,reportKind,version');
    record(report.contents);
    const { businessDate, reportKind, generatedAt } = report;
    check(report.version === 'cloud-research-report-v1' && typeof businessDate === 'string'
      && /^\d{4}-\d{2}-\d{2}$/.test(businessDate) && Number.isFinite(Date.parse(businessDate))
      && new Date(businessDate).toISOString().slice(0, 10) === businessDate
      && typeof reportKind === 'string' && reportKinds.has(reportKind) && typeof generatedAt === 'string'
      && timestamp(generatedAt) <= Date.now(),
    '报告日期、类型或生成时间无效。');
    const sha256 = await sha256Hex(bytes);
    check(read.businessDate === businessDate && read.reportKind === reportKind
      && write.sha256 === sha256 && read.sha256 === sha256, '报告与读回请求的日期、类型或摘要不符。');
    const key = `research-report-${businessDate}-${reportKind}`;
    check(!reports.some(r => r.key === key), '同一日期与类型不能重复。');
    reports.push(Object.freeze({ key, businessDate, reportKind, generatedAt, sha256, bytes: bytes.length,
      json: write.json, request, readRequest, recovery }));
  }
  return Object.freeze(reports);
}

function canSubmitReport(report: Report) {
  try {
    return !!navigator.locks && localStorage.getItem('archive-retry-attempt:' + report.key) === null
      && (!!report.recovery || localStorage.getItem('archive-attempt:' + report.key) === null);
  }
  catch { return false; }
}
async function verifyReport(result: JsonObject, report: Report, write: boolean, signal: AbortSignal, sessionExpiresAt: number) {
  check(result.ok === true && result.key === report.key && result.retryWriteAutomatically === false, '回执标识或状态不符。');
  if (!write && result.state === 'not-observed') {
    record(result, 'key,ok,retryWriteAutomatically,state');
    return null;
  }
  const fields = ['bytes', 'generatedAt', 'key', 'ok', 'originalJson', 'published', 'readbackVerified', 'receivedAt',
    'recommendationEligibilityVerified', 'retryWriteAutomatically', 'sha256', 'state', 'verificationScope'];
  if (write) {
    fields.push('inserted');
    check(typeof result.inserted === 'boolean', '归档结果字段不符。');
    if (report.recovery) {
      fields.push('explicitRetry', 'originalRequestSha256', 'submitted');
      check(result.explicitRetry === true && result.originalRequestSha256 === report.recovery.originalRequestSha256
        && typeof result.submitted === 'boolean' && (result.submitted || !result.inserted), '恢复回执与原请求不符。');
      if (result.replayedReceipt === true) {
        fields.push('replayedReceipt', 'originalFinishedAt');
        check(timestamp(result.originalFinishedAt) >= timestamp(result.receivedAt), '历史回执时间不符。');
      }
    }
    if (!report.recovery || result.submitted === true) {
      fields.push('commitAcknowledged');
      check(result.commitAcknowledged === true, '归档提交未确认。');
    }
  }
  record(result, fields.sort().join(','));
  check(result.state === 'report-archived' && result.sha256 === report.sha256 && result.originalJson === report.json
    && result.bytes === report.bytes && result.generatedAt === report.generatedAt
    && typeof result.receivedAt === 'string' && timestamp(result.receivedAt) >= timestamp(report.generatedAt)
    && result.readbackVerified === true && result.verificationScope === 'archive-byte-integrity-only'
    && result.published === false && result.recommendationEligibilityVerified === false, '原文或归档回执不符。');
  // Wait locally once for a small clock lead. Never advance the acceptance
  // clock, extend a session or repeat the request to obtain a new receipt.
  signal.throwIfAborted();
  const received = timestamp(result.receivedAt);
  const finished = result.replayedReceipt === true ? timestamp(result.originalFinishedAt) : received;
  const delay = finished - Date.now();
  if (delay > 0) {
    check(delay <= 1500, '回执时间超前，请核对设备时间并独立读回。');
    await new Promise<void>((resolve, reject) => {
      function abort() {
        clearTimeout(timer);
        reject(signal.reason);
      }
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', abort);
        resolve();
      }, delay);
      signal.addEventListener('abort', abort, { once: true });
    });
  }
  signal.throwIfAborted();
  const now = Date.now();
  check(received <= now && finished <= now && sessionExpiresAt > now, '回执或会话时间不符，请独立读回。');
  const outcome = result.replayedReceipt === true ? 'replayed'
    : result.inserted === true ? 'inserted' : 'existing';
  return { receivedAt: result.receivedAt, outcome };
}

function writePath(report: Report) {
  return report.recovery ? archivePath + '-retry' : archivePath;
}
function markerKey(report: Report) {
  return (report.recovery ? 'archive-retry-attempt:' : 'archive-attempt:') + report.key;
}
async function runReportBatch(reports: readonly Report[], userId: string, archive: boolean,
  signal: AbortSignal, progress: (key: string, status: string) => void) {
  let csrf = '';
  async function request(path: string, body?: string, attempt?: ArchiveAttempt) {
    signal.throwIfAborted();
    const active = AbortSignal.any([signal, AbortSignal.timeout(90000)]);
    const response = await fetch(path, { credentials: 'same-origin', mode: 'same-origin', redirect: 'error',
      cache: 'no-store', signal: active, method: body ? 'POST' : 'GET',
      headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json', 'x-csrf-token': csrf }),
        ...(attempt && { 'x-archive-attempt': attempt.id }) }, body });
    check(response.status !== 429, '已达到研究接口共享限额，稍后请单独读回核对。');
    check(response.redirected === false && response.url === location.origin + path
      && /^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(response.headers.get('Content-Type') ?? ''),
    '响应来源、路径或类型不符。');
    if (response.status === 409 && attempt && path === writePath(attempt.report) && body === attempt.report.request) {
      // Only this exact pre-broker refusal may release this operation's own marker.
      const refused = '无法确认本次请求是否受理。';
      const raw = await response.arrayBuffer();
      check(raw.byteLength <= 4096, refused);
      const text = new TextDecoder('utf-8', { fatal: true }).decode(raw);
      const result: unknown = JSON.parse(text);
      record(result, 'admitted,attempt,error,key,ok,requestSha256,retryWriteAutomatically,submitted');
      check(text === JSON.stringify(result) && result.ok === false && result.error === (attempt.report.recovery ? 'REPORT_RETRY_NOT_ADMITTED_BUSY' : 'REPORT_ARCHIVE_NOT_ADMITTED_BUSY')
        && result.admitted === false && result.submitted === false && result.retryWriteAutomatically === false
        && result.attempt === attempt.id && result.key === attempt.report.key
        && result.requestSha256 === await sha256Hex(new TextEncoder().encode(body)), refused);
      active.throwIfAborted();
      const key = 'archive-attempt:' + attempt.report.key;
      check(attempt.lock?.name === key && attempt.lock.mode === 'exclusive'
        && localStorage.getItem(markerKey(attempt.report)) === 'read-only:' + attempt.id, refused);
      if (attempt.report.recovery) {
        // The refusal covers this attempt only. Keep both markers and never resubmit.
        throw new ReportNotAdmitted('数据库繁忙，本次补存未受理。原提交记录保留，仅可读回。');
      }
      localStorage.removeItem(key);
      check(localStorage.getItem(key) === null, refused);
      throw new ReportNotAdmitted('数据库繁忙，本次归档未受理。请稍后单独核对该报告并重新手动确认。');
    }
    check(response.status === 200, '服务器未确认操作。');
    const bytes = await response.arrayBuffer();
    signal.throwIfAborted();
    check(bytes.byteLength <= (body ? 4 * 1024 * 1024 : 16384), '回执超出上限。');
    // Both authenticated endpoints emit JSON.stringify. Match the exact bytes
    // before trusting any state, including a negative pre-read.
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const value: unknown = JSON.parse(text);
    record(value);
    check(text === JSON.stringify(value), '响应格式异常或字段重复。');
    return value;
  }
  async function post(report: Report, attempt?: ArchiveAttempt) {
    const session = await request('/api/account/me');
    record(session.user);
    check(session.ok === true && userId && session.user.id === userId && session.user.status === 'active'
      && (session.user.role === 'operator' || session.user.role === 'admin') && timestamp(session.sessionExpiresAt) > Date.now()
      && typeof session.csrfToken === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(session.csrfToken)
      && (!csrf || csrf === session.csrfToken), '请核对当前运营或管理员登录会话。');
    csrf = session.csrfToken;
    if (attempt) {
      signal.throwIfAborted();
      const key = 'archive-attempt:' + report.key;
      check(attempt.lock?.name === key && attempt.lock.mode === 'exclusive' && canSubmitReport(report),
        '已有提交尝试或无法锁定原件。');
      const marker = 'read-only:' + attempt.id;
      localStorage.setItem(markerKey(report), marker);
      check(localStorage.getItem(markerKey(report)) === marker, '未能保存防重复标记。');
    }
    const result = attempt ? await request(writePath(report), report.request, attempt)
      : await request('/api/operator/research/report-read', report.readRequest);
    return verifyReport(result, report, !!attempt, signal, timestamp(session.sessionExpiresAt));
  }
  for (const report of reports) {
    progress(report.key, '正在独立读回…');
    const observed = await post(report);
    if (observed) {
      progress(report.key, '原件已核对，原已存在，本次未提交。归档时间 ' + observed.receivedAt);
    } else if (!archive) {
      progress(report.key, '当前未查到，不代表此前提交失败。');
    } else {
      progress(report.key, '正在归档并独立读回…');
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('');
      const attempt: ArchiveAttempt = { report, id, lock: null };
      const received = await navigator.locks.request('archive-attempt:' + report.key, { ifAvailable: true }, lock => {
        check(lock, '另一窗口正在处理该原件。');
        attempt.lock = lock;
        return post(report, attempt);
      }).finally(() => { attempt.lock = null; });
      check(received && (await post(report))?.receivedAt === received.receivedAt, '独立读回与归档回执不符。');
      const status = received.outcome === 'replayed' ? '历史回执，已独立核对原件'
        : received.outcome === 'existing' ? '原已存在，已独立核对原件'
        : report.recovery ? '本次新增，恢复后已独立核对原件' : '本次新增，归档及读回已核对';
      progress(report.key, status + '，归档时间 ' + received.receivedAt);
    }
  }
}

export function ResearchReportArchive({ userId }: { userId: string }) {
  const [text, setText] = useState(''), [file, setFile] = useState<File | null>(null);
  const [reports, setReports] = useState<readonly Report[]>([]);
  const [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [status, setStatus] = useState<Record<string, string>>({});
  const operation = useRef<AbortController | null>(null);
  useEffect(() => () => operation.current?.abort(), []);
  const recovery = reports[0]?.recovery;
  const writable = reports.length > 0 && reports.every(canSubmitReport);
  function reset() {
    setReports([]); setConfirmed(false); setStatus({}); setError('');
  }
  async function run(mode: 'preview' | 'read' | 'archive') {
    if (operation.current || (mode === 'archive' && (!confirmed || !writable))) return;
    const controller = new AbortController();
    operation.current = controller; setBusy(true); setError(''); setConfirmed(false); setStatus({});
    let current = '';
    try {
      if (mode === 'preview') {
        reset();
        check(!file || file.size <= 8 * 1024 * 1024, '请拆分清单。');
        const input = file ? new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()) : text;
        setReports(await prepareReportBatch(input));
      } else {
        await runReportBatch(reports, userId, mode === 'archive', controller.signal, (key, message) => {
          current = key;
          setStatus(previous => ({ ...previous, [key]: message }));
        });
      }
    } catch (cause) {
      if (cause instanceof ReportNotAdmitted) {
        setStatus(previous => ({ ...previous, [current]: '本次未受理，本批已停止。' }));
        setError(cause.message);
        return;
      }
      if (current) setStatus(previous => ({ ...previous, [current]: '核对未完成，本批已停止。' }));
      const message = cause instanceof ReportError ? cause.message : mode === 'preview' ? '无法校验原件，请检查 UTF-8 JSON 格式。' : '操作中断或回执不明。';
      setError(message + (mode === 'preview' ? '' : ' 已尝试归档的报告仅可独立读回，请勿重复提交。'));
    } finally { operation.current = null; setBusy(false); }
  }
  return <section className="account-card" aria-labelledby="research-report-heading">
    <h2 id="research-report-heading">研究报告原件归档</h2>
    <p>仅补存原始报告，不发布推荐。每批 1 至 2 份，正文每份不超过 512 KiB，每个请求不超过 1 MiB。</p>
    <p className="account-note">研究接口共用每账号 5 分钟 6 次额度。每份新报告需 3 次，请避开其他归档与发布。</p>
    <div className="account-form">
      <label htmlFor="research-report-file">选择一个原始操作包（JSON）</label>
      <input id="research-report-file" type="file" accept=".json,application/json" disabled={busy}
        onChange={event => { reset(); setText(''); setFile(event.target.files?.[0] ?? null); }} />
      {!file && <><label htmlFor="research-report-text">或粘贴清单，保留两个原始请求字符串</label>
        <textarea id="research-report-text" rows={3} value={text} disabled={busy} autoComplete="off" spellCheck={false}
          placeholder={'{"entries":[{"request":"…","readRequest":"…"}]}'}
          onChange={event => { reset(); setText(event.target.value); }} /></>}
      <button type="button" className="account-secondary" disabled={busy || (!file && !text)} onClick={() => void run('preview')}>本地核对并预览报告</button>
    </div>
    {recovery && <div style={{ overflowWrap: 'anywhere' }}>
      <strong>单份人工补存 · 仅限已确认的 55P03 锁超时</strong>
      <p>原请求 SHA-256 {recovery.originalRequestSha256}</p>
      <p>失败回执 SHA-256 {recovery.failedReceiptSha256}</p>
      <p>服务器将核验原回执及一次性记录。浏览器超时、结果不明的报告仅可读回。</p>
    </div>}
    {reports.length > 0 && <>
      {reports.map(r => <div key={r.key} style={{ overflowWrap: 'anywhere' }}>
        <p><strong>{r.businessDate} · {reportKinds.get(r.reportKind)}</strong>（{r.reportKind}） · {r.bytes} 字节</p>
        <p className="account-note">SHA-256 {r.sha256}</p>
        <p role="status">{status[r.key] ?? '仅本地校验通过'}</p>
      </div>)}
      <button type="button" className="account-secondary" disabled={busy} onClick={() => void run('read')}>仅独立读回报告</button>
      {writable ? <>
        <label className="account-check"><input type="checkbox" disabled={busy} checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />
          {recovery ? '我已核对原件、55P03 回执及本次单独授权，确认未补存过。仅在未查到原件时补存一次。'
            : '我已核对原件和摘要，确认此前未尝试提交。仅对当前未查到的报告首次归档，结果不明时只读回。'}</label>
        <button type="button" className="account-primary" disabled={busy || !confirmed} onClick={() => void run('archive')}>{recovery ? '仅恢复已核对的 55P03 失败报告' : '核对后仅归档报告'}</button>
      </> : <p className="account-note">本批已有尝试记录或无法保存防重复标记，仅可读回。其他未尝试的报告请单独核对。</p>}
    </>}
    {busy && <p role="status">正在核对，请勿重复操作。</p>}
    {error && <p className="account-error" role="alert">{error}</p>}
  </section>;
}
