// Browser adapter for the existing, same-origin v4 operator endpoints.
// No script supplied with a draft is ever evaluated or sent.
const version = 'research-broker-request-v1';
const encoder = new TextEncoder();
const hex = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const day = (n: number) => new Date(n + 8 * 3600000).toISOString().slice(0, 10);
const exact = (object: object, fields: string[]) => Object.keys(object).sort().join(',') === fields.sort().join(',');
function check(ok: unknown, message: string): asserts ok { if (!ok) throw Error(message); }
async function sha(s: string) {
  const hash = await crypto.subtle.digest('SHA-256', encoder.encode(s));
  return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, '0')).join('');
}
function sorted(value: unknown, depth = 0): unknown {
  check(depth < 32, '文件结构过深。');
  if (Array.isArray(value)) return value.map(x => sorted(x, depth + 1));
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(k => [k, sorted((value as Record<string, unknown>)[k], depth + 1)]));
}
export const maxPublicationBytes = 1024 * 1024;
export async function prepareManualPublication(bytes: Uint8Array) {
  check(bytes.length > 0 && bytes.length <= maxPublicationBytes, '请选择 1 MiB 以内的发布请求原件。');
  const raw = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  const r = JSON.parse(raw);
  check(r && JSON.stringify(r) === raw && Object.keys(r).sort().join(',') === 'action,draftHash,json,sha256,version'
    && r.version === version && r.action === 'publish' && typeof r.json === 'string' && hex(r.sha256) && hex(r.draftHash),
    '只接受 publish-request.json 原件，不能上传脚本、归档或重试包。');
  const draft = JSON.parse(r.json);
  check(JSON.stringify(draft) === r.json && await sha(r.json) === r.sha256 &&
    await sha(JSON.stringify(sorted(draft))) === r.draftHash, '发布原件摘要不符。');
  check(draft.version === 4 && draft.reportKind === 'manual-prematch-batch' &&
    draft.predictionScope === 'reviewed-online-reference' && draft.eventAuthority === 'signed-official-events-v1' &&
    typeof draft.originalArchive === 'string' && await sha(draft.originalArchive) === draft.originalArchiveSha256 &&
    /^\d{4}-\d\d-\d\d$/.test(draft.businessDate) && Number.isFinite(Date.parse(draft.frozenAt)) &&
    Array.isArray(draft.singles) && draft.singles.length > 0 && draft.singles.length <= 32, '需提供有官方场次依据的人工赛前原件。');
  const original = JSON.parse(draft.originalArchive);
  check(original.businessDate === draft.businessDate && original.frozenAt === draft.frozenAt &&
    typeof original.reportKind === 'string' && Array.isArray(original.singles) &&
    JSON.stringify(sorted(original.singles.map((s: object) => ({...s, classification:'manual-prematch-research'})))) === JSON.stringify(sorted(draft.singles)),
    '报告原件与拟发布的场次不一致。');
  const ids = new Set<string>();
  const rows = draft.singles.map((s: Record<string, unknown>) => {
    check(typeof s.eventId === 'string' && /^\d{1,20}$/.test(s.eventId) && !ids.has(s.eventId) &&
      s.businessDate === draft.businessDate && Array.isArray(s.teams) && s.teams.length === 2 &&
      s.teams.every(t => typeof t === 'string' && t.length > 0 && t.length <= 100) &&
      typeof s.matchNum === 'string' && typeof s.kickoff === 'string' && Number.isFinite(Date.parse(s.kickoff)) &&
      (s.selection === 'h' || s.selection === 'd' || s.selection === 'a') &&
      ((s.market === 'HAD' && s.handicap === null) || (s.market === 'HHAD' && Number.isSafeInteger(s.handicap))) &&
      typeof s.sp === 'number' && s.sp > 1 && s.formalEligible === false, '有场次的身份、方向或时间无效。');
    ids.add(s.eventId);
    const market = s.market === 'HAD' ? '胜平负' : '让球 ' + s.handicap;
    return Object.freeze({ id: s.eventId, start: Date.parse(s.kickoff), sp:s.sp, market:s.market, handicap:s.handicap, selection:s.selection,
      label: [s.matchNum, s.teams.join(' 对 '), market, {h:'主胜',d:'平',a:'客胜'}[s.selection], '原稿 SP', s.sp,
        s.comboEligible === true ? '允许入串' : '限单场'].join(' ') });
  }) as {id:string; start:number; sp:number; market:string; handicap:unknown; selection:string; label:string}[];
  const recordKey = 'reviewed-analysis-' + draft.businessDate + '-batch-' + r.draftHash;
  const readBody = JSON.stringify({ version, action:'publication-read', recordKey, draftHash:r.draftHash });
  return Object.freeze({ raw, readBody, recordKey, rows: Object.freeze(rows), kind:String(original.reportKind), frozenAt: String(draft.frozenAt),
    date:String(draft.businessDate), draftHash:r.draftHash, requestSha:await sha(raw) });
}
export type ManualPublication = Awaited<ReturnType<typeof prepareManualPublication>>;
const prefix = '/api/operator/research/';
const marker = (item: ManualPublication) => 'football.manual.attempt.v1.' + item.draftHash;
export function canAttempt(item: ManualPublication) {
  try {
    return day(Date.now()) === item.date && Date.parse(item.frozenAt) <= Date.now() &&
      item.rows.every(r => r.start > Date.now()) && !localStorage.getItem(marker(item)) && Boolean(navigator.locks);
  } catch { return false; }
}

export async function checkManualPublication(item: ManualPublication, userId: string, confirm: boolean, signal: AbortSignal) {
  const request = async (path: string, csrf?: string, body?: string, limit = 15000) => {
    const response = await fetch(path, {
      credentials:'same-origin', mode:'same-origin', redirect:'error', cache:'no-store',
      signal:AbortSignal.any([signal, AbortSignal.timeout(limit)]), method:body ? 'POST' : 'GET', body,
      headers:csrf ? {'Content-Type':'application/json','x-csrf-token':csrf} : {},
    });
    check(response.status === 200 && response.redirected === false && response.url === location.origin + path &&
      /^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(response.headers.get('Content-Type') ?? ''),
      '服务器未确认请求。请检查账号、场次及报价，再独立读回。');
    const bytes = new Uint8Array(await response.arrayBuffer());
    check(bytes.length > 0 && bytes.length <= maxPublicationBytes && !signal.aborted, '响应不完整或超出上限。');
    const text = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(bytes);
    const data = JSON.parse(text);
    check(data?.ok === true && JSON.stringify(data) === text, '响应字段重复或结构异常，请独立读回。');
    return data;
  };
  const session = async () => {
    const account = await request('/api/account/me');
    check(userId && account.user?.id === userId && account.user.status === 'active' &&
      ['admin','operator'].includes(account.user.role) && Date.parse(account.sessionExpiresAt) > Date.now() &&
      typeof account.csrfToken === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(account.csrfToken),
      '请使用当前有效的运营或管理员账号。');
    return account.csrfToken as string;
  };
  let verified = '发布记录与回执已独立核验，页面展示仍需另行确认。';
  const read = async (csrf: string) => {
    const v = await request(prefix+'publication-read', csrf, item.readBody);
    check(v.recordKey === item.recordKey && v.retryWriteAutomatically === false, '独立读回与原件不符。');
    const fields = ['ok','state','recordKey','verified','retryWriteAutomatically'];
    if (v.state === 'not-observed' && v.verified === false) {
      check(exact(v, fields), '空记录与回执字段冲突，未发起发布。');
      return false;
    }
    check(exact(v, [...fields,'payloadSha256','ackSha256','recordHash','records','frozenAt','publishedAt','modelAdoption','formalEligible']) &&
      v.frozenAt === item.frozenAt && Date.parse(v.publishedAt) >= Date.parse(item.frozenAt) &&
      day(Date.parse(v.publishedAt)) === item.date, '发布回执字段或时间与原件不符。');
    check(v.state === 'committed-and-acknowledged' && v.verified === true && hex(v.payloadSha256) &&
      hex(v.ackSha256) && hex(v.recordHash) && v.formalEligible === false && v.modelAdoption === false,
      '发布记录或回执不完整，请仅独立读回。');
    check(Array.isArray(v.records) && v.records.length === item.rows.length, '回执场次数量不符。');
    const changes: string[] = [];
    for (const row of item.rows) {
      const record = v.records.find((r: Record<string,unknown>) => r.eventId === row.id);
      check(record && record.businessDate === item.date && record.market === row.market && record.selection === row.selection &&
        (record.handicap ?? null) === row.handicap && record.originalSp === row.sp && Number.isFinite(record.sp) && record.sp > 1,
        '回执中的场次或方向与原件不一致。');
      if (record.sp !== row.sp) changes.push(row.id+'（'+row.sp+' → '+record.sp+'）');
    }
    if (changes.length) verified += ' 发布 SP 变化场次 '+changes.join('、');
    return true;
  };
  const token = await session();
  if (await read(token)) return verified;
  if (!confirm) return '尚未查到已确认的发布记录。';
  check(canAttempt(item), '原件已过期、已尝试或当前浏览器无法防重。仅允许独立读回。');
  return navigator.locks.request(marker(item), {ifAvailable:true}, async lock => {
    check(lock && canAttempt(item), '此原件正在提交或已尝试，仅允许独立读回。');
    const started = performance.now(), utc = Date.now();
    const elapsed = () => Math.max(performance.now() - started, Date.now() - utc);
    while (elapsed() < 90000) {
      check(!signal.aborted && canAttempt(item), '操作已取消或发布窗口已结束。');
      const current = await session();
      check(current === token, '登录会话已改变，请重新核对原件。');
      const before = performance.now(), wall = Date.now();
      const v = await request(prefix+'publish-readiness', current, item.raw);
      const age = Math.max(performance.now()-before, Date.now()-wall);
      const readyFields = ['version','ok','recordKey','requestSha256','draftHash','submitAllowed','submitted',
        'retryWriteAutomatically','state','verified','observedAt'];
      if (v.state==='ready' || v.state==='waiting') readyFields.push('sourceAgeMs');
      check(exact(v, readyFields) && Number.isFinite(Date.parse(v.observedAt)) && day(Date.parse(v.observedAt)) === item.date &&
        Date.parse(v.observedAt) >= Date.parse(item.frozenAt), '核验字段或时间与本期不符。');
      check(v.version === 'research-publish-readiness-v1' && v.requestSha256 === item.requestSha &&
        v.draftHash === item.draftHash && v.recordKey === item.recordKey && v.submitAllowed === false &&
        v.submitted === false && v.retryWriteAutomatically === false, '核验结果与原件不符。');
      if (v.state === 'complete' && v.verified === true && await read(current)) return verified;
      check((v.state === 'waiting' || v.state === 'ready') && v.verified === false, '需先核查已有记录，未发起发布。');
      if (v.state === 'ready' && age >= 0 && age <= 4000 && Date.now() >= wall && Number.isFinite(v.sourceAgeMs) &&
          v.sourceAgeMs >= 0 && v.sourceAgeMs+age <= 10000 && elapsed() < 90000) {
        check(!signal.aborted && canAttempt(item), '发布条件已变化，请独立读回。');
        localStorage.setItem(marker(item), '1');
        check(localStorage.getItem(marker(item)) === '1', '无法保存防重标记。');
        // A lost response consumes the attempt. Only independent reads may follow.
        try { await request(prefix+'publish', current, item.raw, 90000); } catch { /* outcome unknown */ }
        try { if (await read(await session())) return verified; } catch { /* remain locked */ }
        return '已尝试提交，尚未核实完整回执。仅可独立读回，请勿重发。';
      }
      await new Promise<void>(resolve => setTimeout(resolve, 3500));
    }
    return '本轮未等到合格报价，未发起发布。';
  });
}
