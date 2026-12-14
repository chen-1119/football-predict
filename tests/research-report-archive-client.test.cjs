'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { createResearchWriteService, decodeRequest } = require('../server/researchWriteService.cjs');
const retry = require('../server/researchArchiveRetry.cjs');
const store = require('../server/researchReportStore.cjs');
const component = ts.transpileModule(fs.readFileSync(require.resolve('../src/components/ResearchEvidenceArchive.tsx'), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } }).outputText;
const hash = text => crypto.createHash('sha256').update(text).digest('hex');
function entry(businessDate = '2026-10-14', changes = {}) {
  const json = JSON.stringify({ version: store.VERSION, businessDate, reportKind: store.KINDS[0],
    generatedAt: '2026-10-14T02:30:00.000Z', contents: { text: '核对 原始字节' }, ...changes }, null, 2) + '\r\n';
  const version = 'research-broker-request-v1', sha256 = hash(json);
  return { request: ' ' + JSON.stringify({ version, action: 'archive', sha256, json }, null, 2) + '\n',
    readRequest: JSON.stringify({ version, action: 'archive-read', sha256, businessDate, reportKind: store.KINDS[0] }) + '\n' };
}

// Exercise the real archive codec and store against isolated in-memory SQL rows only.
function inMemoryService(rows) {
  const pool = { async connect() {
    let staged;
    return { release() {}, async query(sql, args = []) {
      if (sql.startsWith('BEGIN')) staged = new Map(rows);
      else if (sql === 'COMMIT') { for (const [key, value] of staged) rows.set(key, value); }
      else if (sql.includes('clock_timestamp')) return { rows: [{ now: new Date().toISOString() }] };
      else if (sql.startsWith('INSERT')) {
        const [artifact_key, artifact_version, generated_at, updated_at, payload_json, payload_sha256, payload_bytes] = args;
        assert.equal(staged.has(artifact_key), false);
        staged.set(artifact_key, { artifact_key, artifact_version, generated_at, updated_at, payload_json,
          payload_sha256, payload_bytes, actual_bytes: Buffer.byteLength(payload_json) });
      } else if (sql.includes('private_model_artifacts')) return { rows: [staged.get(args[0])].filter(Boolean) };
      else assert.match(sql, /^(SET |SELECT pg_advisory|ROLLBACK)/);
      return { rows: [] };
    } };
  } };
  return createResearchWriteService({ pool, runExclusive: callback => callback() });
}
const flatten = node => Array.isArray(node) ? node.flatMap(flatten) : node && typeof node === 'object'
  ? [node, ...flatten(node.props.children)] : [];
const words = node => Array.isArray(node) ? node.map(words).join('') : node && typeof node === 'object'
  ? words(node.props.children) : node == null || typeof node === 'boolean' ? '' : String(node);
function mount({ clock, trusted = new Map(), markers = new Map(), rows = new Map(), role = 'operator', admit, respond = (_, value) => value, locked = false } = {}) {
  const calls = [], states = [], refs = [], service = inMemoryService(rows);
  let index, tree, cancel, held;
  const react = { useState(initial) {
    const i = index++; if (!(i in states)) states[i] = initial;
    return [states[i], v => { states[i] = typeof v === 'function' ? v(states[i]) : v; }];
  }, useRef(initial) { return refs[index++] ??= { current: initial }; }, useEffect(f) { cancel = f(); } };
  const jsx = (type, props) => ({ type, props });
  const exports = {};
  vm.runInNewContext(component, { exports, require: name => {
    if (name === 'react') return react;
    if (name === 'react/jsx-runtime') return { jsx, jsxs: jsx, Fragment: 'fragment' };
    if (name.endsWith('/researchEvidenceArchiveClient')) return {};
    throw Error(name);
  }, setTimeout, clearTimeout, ...clock, crypto: crypto.webcrypto, TextEncoder, TextDecoder, AbortController, AbortSignal,
  location: { origin: 'https://football.example' },
  localStorage: { getItem: key => markers.get(key) ?? null, setItem: (k, v) => markers.set(k, v),
    removeItem(key) { assert.equal(held?.name, key); assert.equal(held?.mode, 'exclusive'); markers.delete(key); } },
  navigator: { locks: { async request(key, options, callback) {
    held = locked ? null : { name: key, mode: 'exclusive' };
    try { return await callback(held); } finally { held = null; }
  } } },
  fetch: async (url, init) => {
    calls.push({ url, ...init });
    assert.equal(init.mode, 'same-origin'); assert.equal(init.credentials, 'same-origin');
    assert.equal(init.redirect, 'error'); assert.equal(init.cache, 'no-store');
    if (!['/api/operator/research/report', '/api/operator/research/report-retry'].includes(url)) assert.equal(init.headers['x-archive-attempt'], undefined);
    let value;
    if (url === '/api/account/me') {
      assert.equal(init.method, 'GET');
      value = { ok: true, user: { id: 'u', role, status: 'active' }, csrfToken: 'x'.repeat(43),
        sessionExpiresAt: new Date(Date.now() + 600000).toISOString() };
    } else {
      assert.equal(init.method, 'POST'); assert.equal(init.headers['x-csrf-token'], 'x'.repeat(43));
      const raw = Buffer.from(init.body), { action } = decodeRequest(raw);
      const routes = { archive: 'report', 'archive-read': 'report-read', 'archive-retry': 'report-retry' };
      assert.ok(Object.hasOwn(routes, action));
      assert.equal(url, '/api/operator/research/' + routes[action]);
      if (action === 'archive-retry') {
        const id = init.headers['x-archive-attempt'];
        assert.match(id, /^[a-f0-9]{32}$/);
        assert.equal(markers.get(held.name.replace('archive-attempt:', 'archive-retry-attempt:')), 'read-only:' + id);
        const refusal = await admit?.(init, held);
        if (refusal) return refusal;
        try { retry.verifyFailure(decodeRequest(raw), name => trusted.get(name)); }
        catch { return Response.json({ ok: false, retryWriteAutomatically: false }, { status: 403 }); }
      }
      if (action === 'archive') {
        const id = init.headers['x-archive-attempt'];
        assert.match(id, /^[a-f0-9]{32}$/); assert.equal(markers.get(held.name), 'read-only:' + id);
        const refusal = await admit?.(init, held);
        if (refusal) return refusal;
      }
      value = { ok: true, ...await service.execute(raw) };
    }
    const output = await respond(url, value, calls.length);
    if (output instanceof Response) return output;
    return Object.defineProperty(Response.json(output), 'url', { value: 'https://football.example' + url });
  } });
  function render() { index = 0; tree = exports.ResearchReportArchive({ userId: 'u' }); }
  const find = predicate => flatten(tree).find(predicate);
  const button = name => find(node => node.type === 'button' && words(node) === name);
  const confirm = () => { find(n => n.props.type === 'checkbox').props.onChange({ target: { checked: true } }); render(); };
  async function click(name, twice) {
    const current = button(name);
    assert.equal(current?.props.disabled, false);
    current.props.onClick();
    if (twice) current.props.onClick();
    for (let i = 0; i < 1000; i++) {
      render();
      if (!find(n => n.props.id === 'research-report-file').props.disabled) return;
      await new Promise(resolve => setTimeout(resolve, 1));
    }
    assert.fail('UI did not finish');
  }
  render();
  return { calls, markers, rows, button, confirm, cancel: () => cancel(), text: () => words(tree),
    posts: () => calls.filter(c => c.method === 'POST').map(c => c.body),
    async preview(text, file = false) {
      const data = Buffer.from(text);
      const target = file ? { files: [{ size: data.length, arrayBuffer: async () => Uint8Array.from(data).buffer }] } : { value: text };
      find(n => n.props.id === (file ? 'research-report-file' : 'research-report-text')).props.onChange({ target });
      render(); await click('本地核对并预览报告');
    },
    read: () => click('仅独立读回报告'), recover: (twice = false) => click('仅恢复已核对的 55P03 失败报告', twice),
    submit: (twice = false) => { confirm(); return click('核对后仅归档报告', twice); } };
}

test('file preview binds all bytes, keeps both original requests and submits at most once per slot', async () => {
  const entries = [entry(), entry('2026-10-15')], data = JSON.stringify({ entries });
  const ui = mount({ role: 'admin' });
  await ui.preview(data, true);
  assert.equal(ui.calls.length, 0); assert.equal(ui.button('核对后仅归档报告').props.disabled, true);
  for (const { request } of entries) {
    const { json, sha256 } = JSON.parse(request);
    assert.ok(ui.text().includes(sha256)); assert.ok(ui.text().includes(Buffer.byteLength(json) + ' 字节'));
    assert.ok(ui.text().includes(JSON.parse(json).businessDate)); assert.ok(ui.text().includes(store.KINDS[0]));
  }
  await ui.submit(true);
  assert.equal(ui.calls.length, 12); assert.equal(ui.rows.size, 2);
  assert.deepEqual(ui.posts(), entries.flatMap(e => [e.readRequest, e.request, e.readRequest]));
  assert.equal(ui.text().match(/归档及读回已核对/g).length, 2);
  const ids = ui.calls.filter(c => c.url.endsWith('/report')).map(c => c.headers['x-archive-attempt']);
  assert.equal(new Set(ids).size, 2);
  assert.deepEqual([...ui.markers.values()], ids.map(id => 'read-only:' + id));
  const fresh = mount({ rows: ui.rows });
  await fresh.preview(data); await fresh.submit();
  assert.deepEqual(fresh.posts(), entries.map(e => e.readRequest));
  assert.equal(fresh.text().match(/原件已核对/g).length, 2);
});

test('independent read does not write even when no entry was observed', async () => {
  const ui = mount(), e = entry();
  await ui.preview(JSON.stringify({ entries: [e] })); await ui.read();
  assert.deepEqual(ui.posts(), [e.readRequest]); assert.match(ui.text(), /当前未查到/);
  assert.equal(ui.markers.size, 0); assert.equal(ui.rows.size, 0);
});

test('rejects altered identities, actions, digests, duplicate slots, excess size and incomplete inputs locally', async () => {
  const e = entry();
  const bad = (part, fields) => ({ ...e, [part]: JSON.stringify({ ...JSON.parse(e[part]), ...fields }) });
  for (const entries of [[], [e, e], [e, entry('2026-10-15'), entry('2026-10-16')],
    [{ ...e, request: JSON.parse(e.request) }], [{ ...e, request: e.request.slice(0, -3) }],
    [{ ...e, request: ' '.repeat(1024 * 1024) + e.request }],
    [entry('2026-02-31')], [entry('2026-10-14', { contents: { text: '字'.repeat(175000) } })],
    [bad('request', { action: 'publish' })], [bad('readRequest', { action: 'archive' })],
    [bad('readRequest', { reportKind: store.KINDS[1] })], [bad('readRequest', { businessDate: '2026-10-15' })],
    [bad('request', { json: JSON.parse(e.request).json.trim() })], [e, bad('readRequest', { sha256: '0'.repeat(64) })]]) {
    const ui = mount();
    await ui.preview(JSON.stringify({ entries }));
    assert.equal(ui.calls.length, 0); assert.equal(ui.button('仅独立读回报告'), undefined);
    assert.equal(ui.button('核对后仅归档报告'), undefined);
  }
});

test('a wrong session, a competing operation, a failed or ambiguous read stops before write', async () => {
  const e = entry(), data = JSON.stringify({ entries: [e, entry('2026-10-15')] });
  for (const options of [{ role: 'user' }, { locked: true },
    ...[{ key: 'wrong' }, { ok: false }, { retryWriteAutomatically: true }, { sha256: '0'.repeat(64) }, { state: 'unknown' }]
      .map(change => ({ respond: (_, value, n) => n === 2 ? { ...value, ...change } : value })),
    ...[429, 503].map(status => ({ respond: (_, value, n) => n === 2 ? new Response('', { status }) : value })),
    { respond: (_, value, n) => n === 3 ? { ...value, csrfToken: 'y'.repeat(43) } : value },
    { respond: (_, value, n) => n === 3 ? { ...value, user: { ...value.user, id: 'someone-else' } } : value }]) {
    const ui = mount(options); await ui.preview(data); await ui.submit();
    assert.deepEqual(ui.posts(), options.role ? [] : [e.readRequest]); assert.equal(ui.rows.size, 0);
    assert.match(ui.text(), /本批已停止/);
  }
});

test('unknown acknowledgement or conflicting independent readback leaves this slot read-only after reload', async () => {
  const e = entry(), data = JSON.stringify({ entries: [e, entry('2026-10-15')] });
  for (const [at, change] of [[4, null], [4, { commitAcknowledged: false }], [6, { key: 'other' }],
    [6, { originalJson: 'changed' }], [6, { bytes: 1 }], [6, { receivedAt: '2026-10-15T00:00:00.000Z' }],
    [6, { published: true }], [6, { state: 'not-observed' }], [6, { sha256: '0'.repeat(64) }]]) {
    const ui = mount({ respond(_, value, n) { if (n !== at) return value;
      if (change === null) throw Error('lost reply');
      return { ...value, ...change };
    } });
    await ui.preview(data); await ui.submit();
    assert.deepEqual(ui.posts(), [e.readRequest, e.request, e.readRequest].slice(0, at / 2));
    assert.equal(ui.rows.size, 1); assert.match(ui.text(), /本批已停止/); assert.doesNotMatch(ui.text(), /归档及读回已核对/);
    const next = mount({ rows: ui.rows, markers: ui.markers });
    await next.preview(JSON.stringify({ entries: [e] }));
    assert.equal(next.button('核对后仅归档报告'), undefined);
    await next.read(); assert.match(next.text(), /原件已核对/); assert.deepEqual(next.posts(), [e.readRequest]);
  }
});

test('unmount after dispatch stops all follow-on operations without clearing the slot marker', async () => {
  const e = entry(), ui = mount({ respond(_, value, n) { if (n === 4) ui.cancel(); return value; } });
  await ui.preview(JSON.stringify({ entries: [e, entry('2026-10-15')] })); await ui.submit();
  assert.deepEqual(ui.posts(), [e.readRequest, e.request]); assert.equal(ui.markers.size, 1);
  assert.equal(ui.button('核对后仅归档报告'), undefined);
});

// The only reversible case is a pre-broker refusal bound to this exact dispatch.
const recoverButton = '仅恢复已核对的 55P03 失败报告';
function failedArchive(trusted, day = '2026-10-14', failure = '55P03') {
  const original = entry(day);
  const originalRequestJson = original.request, originalRequestSha256 = hash(originalRequestJson);
  const releaseSha = 'a'.repeat(64), requestSha = originalRequestSha256;
  const intent = { version: 'research-broker-intent-v1', requestSha, releaseSha, automaticWriteRetry: false,
    admittedAt: '2026-10-16T10:41:00.000Z' };
  const receipt = { version: 'research-broker-result-v1', requestSha, releaseSha, automaticWriteRetry: false,
    finishedAt: '2026-10-16T10:41:02.000Z', code: 1, overflow: false, stdout: '',
    stderr: JSON.stringify({ ok: false, error: failure, retryWriteAutomatically: false }) + '\n' };
  const base = '/var/lib/football-research-broker/' + requestSha;
  const receiptBytes = Buffer.from(JSON.stringify(receipt) + '\n');
  trusted.set(base + '.receipt.json', receiptBytes);
  trusted.set(base + '.intent.json', Buffer.from(JSON.stringify(intent)));
  const retryRequest = { version: 'research-broker-request-v1', action: 'archive-retry',
    originalRequestJson, originalRequestSha256, failedReceiptSha256: hash(receiptBytes) };
  return { request: ' ' + JSON.stringify(retryRequest, null, 2) + '\r\n', readRequest: original.readRequest };
}
function revise(e, fields) {
  return { ...e, request: JSON.stringify({ ...JSON.parse(e.request), ...fields }) };
}
test('reject ambiguous HTTP 200 session and pre-read bodies before writing either report action', async () => {
  for (const retrying of [true, false]) {
    for (const [stage, patch] of [[1, { duplicate: 'ok' }], [2, { duplicate: 'state' }], [2, { duplicate: 'key' }],
      [2, { url: 'https://another.example/api/operator/research/report-read' }],
      [2, { url: 'https://football.example/api/operator/research/report' }], [2, { redirected: true }], [2, { type: 'text/html' }]]) {
      const trusted = new Map(), e = retrying ? failedArchive(trusted) : entry();
      const ui = mount({ trusted, respond(url, value, n) {
        if (n !== stage) return value;
        const body = JSON.stringify(value);
        const text = patch.duplicate ? '{"' + patch.duplicate + '":"report-archived",' + body.slice(1) : body;
        return Object.defineProperties(new Response(text, { headers: { 'Content-Type': patch.type ?? 'application/json' } }),
          { url: { value: patch.url ?? 'https://football.example' + url }, redirected: { value: !!patch.redirected } });
      } });
      await ui.preview(JSON.stringify({ entries: [e] }));
      if (retrying) { ui.confirm(); await ui.recover(); } else await ui.submit();
      assert.deepEqual(ui.posts(), stage === 1 ? [] : [e.readRequest]);
      assert.equal(ui.markers.size, 0); assert.equal(ui.rows.size, 0);
    }
  }
});

test('manual retry is single, preserves original marker and verifies independently', async () => {
  const trusted = new Map(), e = failedArchive(trusted), r = JSON.parse(e.request);
  const key = store.reportKey(JSON.parse(e.readRequest).businessDate, store.KINDS[0]);
  const markers = new Map([['archive-attempt:' + key, 'read-only']]);
  const data = JSON.stringify({ entries: [e] }), ui = mount({ trusted, markers });
  await ui.preview(data, true);
  assert.equal(ui.calls.length, 0); assert.equal(ui.button('核对后仅归档报告'), undefined);
  assert.ok(ui.text().includes(r.originalRequestSha256)); assert.ok(ui.text().includes(r.failedReceiptSha256));
  assert.equal(ui.button(recoverButton).props.disabled, true);
  ui.confirm(); await ui.recover(true);
  assert.deepEqual(ui.posts(), [e.readRequest, e.request, e.readRequest]);
  assert.equal(markers.get('archive-attempt:' + key), 'read-only');
  assert.equal(ui.markers.size, 2); assert.equal(ui.rows.size, 1);
  assert.match(ui.text(), /本次新增，恢复后已独立核对原件/);
  const already = mount({ rows: ui.rows, trusted });
  await already.preview(data); already.confirm(); await already.recover();
  assert.deepEqual(already.posts(), [e.readRequest]);
  assert.match(already.text(), /原已存在，本次未提交/); assert.doesNotMatch(already.text(), /本次新增/);
  const batch = mount({ trusted });
  await batch.preview(JSON.stringify({ entries: [e, failedArchive(trusted, '2026-10-15')] }));
  assert.equal(batch.button(recoverButton), undefined);
});
test('retry refusal must bind the current route, attempt, key and exact bytes and cannot clear markers', async () => {
  for (const error of ['REPORT_RETRY_NOT_ADMITTED_BUSY', 'REPORT_ARCHIVE_NOT_ADMITTED_BUSY']) {
    const trusted = new Map(), e = failedArchive(trusted), data = JSON.stringify({ entries: [e] });
    const ui = mount({ trusted, admit(init) {
      return refusal({ ...init, body: JSON.parse(init.body).originalRequestJson },
        { error, requestSha256: hash(init.body) }, { url: 'https://football.example/api/operator/research/report-retry' });
    } });
    await ui.preview(data); ui.confirm(); await ui.recover();
    assert.deepEqual(ui.posts(), [e.readRequest, e.request]); assert.equal(ui.rows.size, 0);
    assert.equal(ui.button(recoverButton), undefined); assert.equal(ui.markers.size, 1);
    assert.equal(ui.text().includes('本次补存未受理'), error === 'REPORT_RETRY_NOT_ADMITTED_BUSY');
  }
});
test('retry preflight rejects mixed batches, altered requests, nesting, invalid receipt hashes and foreign actions', async () => {
  const e = failedArchive(new Map()), inner = JSON.parse(e.request);
  const nested = JSON.stringify({ ...JSON.parse(inner.originalRequestJson), action: 'publish' });
  for (const entries of [[entry('2026-10-15'), e], [e, entry('2026-10-15')],
    [revise(e, { failedReceiptSha256: 'A'.repeat(64) })], [revise(e, { originalRequestSha256: '0'.repeat(64) })],
    [revise(e, { originalRequestJson: inner.originalRequestJson.trim() })],
    [revise(e, { originalRequestJson: e.request, originalRequestSha256: hash(e.request) })],
    [revise(e, { action: 'publication-retry' })], [revise(e, { submitted: true })],
    [revise(e, { originalRequestJson: nested, originalRequestSha256: hash(nested) })]]) {
    const ui = mount();
    await ui.preview(JSON.stringify({ entries }));
    assert.equal(ui.calls.length, 0); assert.equal(ui.button(recoverButton), undefined);
    assert.equal(ui.button('仅独立读回报告'), undefined);
  }
});

test('recovery remains read-only without permission, for ambiguous reads, or after changed consent', async () => {
  const trusted = new Map(), e = failedArchive(trusted), data = JSON.stringify({ entries: [e] });
  const viewer = mount({ trusted, role: 'user' });
  await viewer.preview(data); viewer.confirm(); await viewer.recover(); assert.equal(viewer.posts().length, 0);
  const ui = mount({ trusted, respond: (_, value, n) => n === 2 ? { ...value, explicitRetry: true } : value });
  await ui.preview(data); ui.confirm(); await ui.recover();
  assert.deepEqual(ui.posts(), [e.readRequest]); assert.equal(ui.rows.size, 0);
  const readOnly = mount({ trusted });
  await readOnly.preview(data); readOnly.confirm(); await readOnly.read();
  assert.deepEqual(readOnly.posts(), [e.readRequest]); assert.equal(readOnly.button(recoverButton).props.disabled, true);
});

test('only broker-verified original failure hashes and a completed 55P03 may reach the write service', async () => {
  for (const failure of ['wrong-hash', 'REPORT_COMMIT_UNKNOWN_READ_BEFORE_RETRY', 'REPORT_COMMITTED_READBACK_UNVERIFIED', '42P01']) {
    const trusted = new Map(), seed = failedArchive(trusted, '2026-10-14', failure === 'wrong-hash' ? '55P03' : failure);
    const e = failure === 'wrong-hash' ? revise(seed, { failedReceiptSha256: 'f'.repeat(64) }) : seed;
    const ui = mount({ trusted });
    await ui.preview(JSON.stringify({ entries: [e] })); ui.confirm(); await ui.recover();
    assert.deepEqual(ui.posts(), [e.readRequest, e.request]); assert.equal(ui.rows.size, 0);
    assert.equal(ui.button(recoverButton), undefined); assert.match(ui.text(), /本批已停止/);
  }
});

test('receipt clock checks wait locally once and preserve the write marker and independent read', async () => {
  for (const mode of ['ahead', 'local-ahead', 'replayed', 'far', 'invalid', 'stalled', 'abort', 'expired']) {
    const trusted = new Map(), e = failedArchive(trusted);
    const base = Date.now();
    let now = base, waits = 0, cleared = 0;
    const clock = {
      Date: class extends Date { static now() { return now; } },
      setTimeout(fn, delay) {
        waits++;
        assert.equal(delay, 480);
        queueMicrotask(() => {
          if (mode === 'abort') return ui.cancel();
          if (mode !== 'stalled') now += delay;
          fn();
        });
        return 1;
      },
      clearTimeout(id) { assert.equal(id, 1); cleared++; },
    };
    const ui = mount({ clock, trusted, respond(_, value, n) {
      if (mode === 'expired' && n === 3) return { ...value, sessionExpiresAt: new Date(base + 100).toISOString() };
      if (n !== 4 && n !== 6) return value;
      const lead = ['replayed', 'local-ahead'].includes(mode) ? -50 : mode === 'far' ? 60000 : 480;
      const reply = { ...value, receivedAt: new Date(base + lead).toISOString() };
      if (mode === 'invalid') reply.published = true;
      if (mode === 'replayed' && n === 4)
        return { ...reply, replayedReceipt: true, originalFinishedAt: new Date(base + 480).toISOString() };
      return reply;
    } });
    await ui.preview(JSON.stringify({ entries: [e] })); ui.confirm(); await ui.recover();
    const ok = ['ahead', 'local-ahead', 'replayed'].includes(mode);
    assert.deepEqual(ui.posts(), ok ? [e.readRequest, e.request, e.readRequest] : [e.readRequest, e.request], mode);
    assert.equal(waits, ['local-ahead', 'invalid', 'far'].includes(mode) ? 0 : 1, mode);
    assert.equal(cleared, Number(mode === 'abort'));
    assert.equal(ui.markers.size, 1);
    if (ok) assert.match(ui.text(), mode === 'replayed' ? /历史回执，已独立核对原件/ : /本次新增/);
  }
});

test('server-observed existing row and exact historical receipt both require a fresh independent read', async () => {
  for (const mode of ['concurrent', 'receipt']) {
    const trusted = new Map(), e = failedArchive(trusted);
    const ui = mount({ trusted, respond(_, value, n) {
      if (n !== 4) return value;
      if (mode === 'receipt') return { ...value, replayedReceipt: true, originalFinishedAt: value.receivedAt };
      const reply = { ...value, submitted: false, inserted: false };
      delete reply.commitAcknowledged;
      return reply;
    } });
    await ui.preview(JSON.stringify({ entries: [e] })); ui.confirm(); await ui.recover();
    assert.deepEqual(ui.posts(), [e.readRequest, e.request, e.readRequest]);
    assert.match(ui.text(), mode === 'receipt' ? /历史回执，已独立核对原件/ : /原已存在，已独立核对原件/);
    assert.doesNotMatch(ui.text(), /本次新增/);
  }
});

test('lost, altered or ambiguous recovery responses stop and only allow independent reads', async () => {
  for (const change of [null, { explicitRetry: false }, { originalRequestSha256: 'e'.repeat(64) }, { submitted: false },
    { submitted: false, inserted: false }, { inserted: null }, { commitAcknowledged: false },
    { published: true }, { extra: true }, { replayedReceipt: true }, { originalFinishedAt: '2039-01-01T00:00:00.000Z' }]) {
    const trusted = new Map(), e = failedArchive(trusted), entries = [e];
    const ui = mount({ trusted, respond(_, value, n) {
      if (n !== 4) return value;
      if (change === null) throw Error('lost response');
      return { ...value, ...change };
    } });
    await ui.preview(JSON.stringify({ entries })); ui.confirm(); await ui.recover();
    assert.deepEqual(ui.posts(), [e.readRequest, e.request]); assert.equal(ui.rows.size, 1);
    assert.match(ui.text(), /本批已停止/);
    const next = mount({ rows: ui.rows, markers: ui.markers, trusted });
    await next.preview(JSON.stringify({ entries: [e] }));
    assert.equal(next.button(recoverButton), undefined);
    await next.read(); assert.deepEqual(next.posts(), [e.readRequest]); assert.match(next.text(), /原件已核对/);
    await next.preview(JSON.stringify({ entries: [entry()] }));
    assert.equal(next.button('核对后仅归档报告'), undefined);
  }
});

function refusal(init, fields = {}, options = {}) {
  const { json, sha256 } = JSON.parse(init.body);
  const key = store.prepare(Buffer.from(json), sha256).key;
  const reply = { ok: false, error: 'REPORT_ARCHIVE_NOT_ADMITTED_BUSY', key, requestSha256: hash(init.body),
    attempt: init.headers['x-archive-attempt'], admitted: false, submitted: false, retryWriteAutomatically: false, ...fields };
  const text = JSON.stringify(reply);
  const response = new Response(options.body?.(text) ?? text, { status: options.status ?? 409,
    headers: { 'Content-Type': options.type ?? 'application/json; charset=utf-8' } });
  Object.defineProperties(response, { url: { value: options.url ?? 'https://football.example/api/operator/research/report' },
    redirected: { value: options.redirected ?? false } });
  return response;
}
test('explicit bound 409 stops the batch and requires fresh manual confirmation, pre-read and nonce', async () => {
  const e = entry(), other = entry('2026-10-15');
  let calls = 0;
  const ui = mount({ admit(init) { return calls++ === 0 ? refusal(init) : null; } });
  await ui.preview(JSON.stringify({ entries: [e, other] })); await ui.submit(true);
  assert.equal(ui.rows.size, 0); assert.equal(ui.markers.size, 0); assert.equal(calls, 1);
  assert.deepEqual(ui.posts(), [e.readRequest, e.request]);
  assert.match(ui.text(), /未受理/); assert.match(ui.text(), /重新手动确认/);
  assert.equal(ui.button('核对后仅归档报告').props.disabled, true);
  await ui.submit();
  assert.deepEqual(ui.posts(), [e.readRequest, e.request, e.readRequest, e.request, e.readRequest,
    other.readRequest, other.request, other.readRequest]);
  const attempts = ui.calls.filter(c => c.url.endsWith('/report')).map(c => c.headers['x-archive-attempt']);
  assert.equal(new Set(attempts).size, 3); assert.equal(ui.rows.size, 2);
});
test('a refusal replayed for the same exact request from an earlier attempt cannot clear a newer marker', async () => {
  const e = entry();
  let previous;
  const ui = mount({ admit(init) { previous ??= init.headers['x-archive-attempt']; return refusal(init, { attempt: previous }); } });
  await ui.preview(JSON.stringify({ entries: [e] })); await ui.submit();
  assert.equal(ui.markers.size, 0);
  await ui.submit();
  assert.equal(ui.markers.size, 1); assert.equal(ui.button('核对后仅归档报告'), undefined);
  assert.equal(ui.rows.size, 0); assert.deepEqual(ui.posts(), [e.readRequest, e.request, e.readRequest, e.request]);
  await ui.read(); assert.equal(ui.button('核对后仅归档报告'), undefined);
});
test('wrong refusal bindings, ambiguous JSON, status, origin or redirect always leave the slot read-only', async () => {
  const e = entry(), data = JSON.stringify({ entries: [e] });
  for (const [fields, options] of [
    [{ ok: true }], [{ error: 'REPORT_BUSY' }], [{ key: 'different' }], [{ requestSha256: hash(e.request.trim()) }],
    [{ requestSha256: hash(JSON.parse(e.request).json) }], [{ attempt: 'e'.repeat(64) }], [{ attempt: undefined }],
    [{ admitted: true }], [{ submitted: true }], [{ retryWriteAutomatically: true }], [{ submitted: 0 }],
    [{ extra: 'unexpected' }], [{}, { status: 200 }], [{}, { status: 429 }], [{}, { status: 503 }],
    [{}, { type: 'text/html' }], [{}, { redirected: true }], [{}, { url: 'https://other.example/api/operator/research/report' }],
    [{}, { url: 'https://football.example/api/operator/research/report-read' }],
    [{}, { body: text => text.replace('{', '{"submitted":true,') }], [{}, { body: () => '{' }],
  ]) {
    const ui = mount({ admit: init => refusal(init, fields, options) });
    await ui.preview(data); await ui.submit();
    assert.equal(ui.markers.size, 1); assert.equal(ui.rows.size, 0);
    assert.equal(ui.button('核对后仅归档报告'), undefined);
    assert.deepEqual(ui.posts(), [e.readRequest, e.request]); assert.doesNotMatch(ui.text(), /重新手动确认/);
  }
});
test('prior read-only markers, another owner, lock loss and abort cannot be undone by a 409', async () => {
  const e = entry(), data = JSON.stringify({ entries: [e] }), { json, sha256 } = JSON.parse(e.request);
  const key = 'archive-attempt:' + store.prepare(Buffer.from(json), sha256).key;
  const old = mount({ markers: new Map([[key, 'read-only']]) });
  await old.preview(data); assert.equal(old.button('核对后仅归档报告'), undefined);
  await old.read(); assert.equal(old.markers.get(key), 'read-only'); assert.deepEqual(old.posts(), [e.readRequest]);
  for (const scenario of ['another-owner', 'old-marker', 'lock-lost', 'cancelled']) {
    const markers = new Map();
    let expected;
    const ui = mount({ markers, admit(init, lock) {
      if (scenario === 'another-owner') markers.set(key, 'read-only:' + 'b'.repeat(32));
      if (scenario === 'old-marker') markers.set(key, 'read-only');
      if (scenario === 'lock-lost') lock.mode = 'shared';
      if (scenario === 'cancelled') ui.cancel();
      expected = markers.get(key);
      return refusal(init);
    } });
    await ui.preview(data); await ui.submit();
    assert.ok(expected); assert.equal(markers.get(key), expected);
    assert.equal(ui.button('核对后仅归档报告'), undefined); assert.equal(ui.rows.size, 0);
  }
});
