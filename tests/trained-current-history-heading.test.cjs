'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript');
const React = require('react'), render = require('react-dom/server').renderToStaticMarkup;
const root = path.resolve(__dirname, '..'), baseline = process.env.FOOTBALL_HEADING_TEST_BASELINE || root;
const native = require('node:module').createRequire(path.join(baseline, 'package.json'));
const now = Date.parse('2026-10-23T12:30:00Z'), day = '2026-10-23';
function fixture(count = 4, modelDay = day) {
  const records = Array.from({ length: count }, (_, index) => ({ id: 'synthetic-' + index, businessDate: modelDay,
    modelHash: String(index + 1).repeat(64), recordHash: 'a'.repeat(64), parametersHash: 'b'.repeat(64),
    homeTeamName: 'Synthetic home ' + index, awayTeamName: 'Synthetic away ' + index, direction: '1',
    had: { 1: 0.5, X: 0.25, 2: 0.25 }, scoreTop3: [], cutoffAt: '2026-10-23T18:00:00Z', modelVersion: 'synthetic-ui-only' }));
  return { businessDate: day, updatedAt: new Date(now).toISOString(), inputAsOf: new Date(now).toISOString(),
    lanes: { publish: { status: 'ok' }, combos: { status: 'ok' }, settlement: { status: 'ok' } },
    current: [], previews: [], todayCombos: [], todayDualResearch: [], review: { singles: [], combos: [], statistics: {} },
    strategySwitch: { activeReferenceStrategy: 'league-trained-baseline-v1', modelAdoptionCount: count },
    leagueBaseline: { businessDate: modelDay, records }, reviewedAnalysis: { businessDate: day, records: [] },
    reviewedAnalysisHistory: { businessDate: '2026-10-22', combos: [], threeCombos: [], records: Array.from({ length: 11 }, (_, index) => ({
      eventId: 'history-' + index, eventVersion: '2026-10-22T18:00:00Z', businessDate: '2026-10-22', matchNum: String(index),
      homeTeamName: 'Historical home', awayTeamName: 'Historical away', market: 'HAD', selection: 'h',
      sp: 2, originalSp: 2, scores: [[1, 0]], reason: 'Synthetic editorial layout fixture', limitations: ['synthetic-only'],
      analysisUrl: 'https://example.invalid/synthetic', quoteObservedAt: '2026-10-22T12:00:00Z', cutoffAt: '2026-10-22T18:00:00Z' })) } };
}
function renderCenter(data, { failed = false, authorizationRequired = false, transitioning = false, reviewDenied = false, tab = 'single', language = 'zh', mode = 'recommendations' } = {}) {
  const cache = new Map();
  function compile(relative) {
    if (cache.has(relative)) return cache.get(relative).exports;
    const primary = path.join(root, relative), file = fs.existsSync(primary) ? primary : path.join(baseline, relative);
    const module = { exports: {} }; cache.set(relative, module);
    const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), { compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
    vm.runInNewContext(code, { module, exports: module.exports, Date: class extends Date { static now() { return now; } }, Intl, Set,
      require(id) {
        if (id === '../../hooks/useRecommendationCenter') return { useRecommendationCenter: () => ({ data, loading: false, failed, authorizationRequired, transitioning, refresh() {} }) };
        if (id === '../../hooks/useRecommendationReviewPage') return { useRecommendationReviewPage: () => ({ data: null, loading: false, failed: reviewDenied, authorizationRequired: reviewDenied, refresh() {} }) };
        if (id.endsWith('.css')) return {};
        if (id === 'lucide-react' || id.startsWith('../') && !id.includes('/services/') || id.startsWith('./') && !['./LeagueBaselineDirections', './ReviewedAnalysis'].includes(id)) return new Proxy({}, { get: () => () => null });
        if (id.startsWith('.')) for (const suffix of ['', '.ts', '.tsx', '.cjs']) {
          const next = path.join(path.dirname(relative), id + suffix), candidate = path.join(baseline, next);
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return /\.tsx?$/.test(next) ? compile(next) : native(candidate);
        }
        return native(id);
      } }, { filename: file });
    return module.exports;
  }
  return render(React.createElement(compile('src/components/recommendations/RecommendationCenter.tsx').RecommendationCenter,
    { language, onSelectMatch() {}, selectedTab: tab, mode }));
}
test('today trained rows own the heading while yesterday editorial remains explicitly historical and unchanged', () => {
  const data = fixture(), before = JSON.stringify(data), html = renderCenter(data);
  assert.match(html, /<h1 id="rc-title">今日推荐<\/h1>/); assert.match(html, /比赛日 2026-10-23/);
  assert.equal((html.match(/class="rc-paper__record" data-model-hash=/g) || []).length, 4);
  assert.match(html, /data-reviewed-business-date="2026-10-22" data-reviewed-history="true"/);
  assert.match(html, /href="\/review\?historyDay=2026-10-22">查看 2026-10-22 竞彩日复盘/);
  assert.match(html, /11 场原冻结记录 · 历史记录，非今日新荐/); assert.equal(JSON.stringify(data), before);
});
test('a retained snapshot after Beijing midnight keeps the revisions paired to its own publication', () => {
  const data = fixture(0), publication = data.reviewedAnalysisHistory, original = publication.records[0];
  const revisions = (record, revision) => ({ state: 'verified', combos: [], singles: [{
    key: 'revision-' + revision, eventId: record.eventId, revision, publishedAt: record.quoteObservedAt,
    decision: { ...record, sp: 2 + revision / 10 }, settlement: { state: 'PENDING' }
  }] });
  data.businessDate = publication.businessDate;
  data.reviewedAnalysis = publication;
  data.reviewedRevisions = revisions(original, 1);
  const older = { ...original, businessDate: '2026-10-21', quoteObservedAt: '2026-10-21T12:00:00Z',
    cutoffAt: '2026-10-21T18:00:00Z', eventVersion: '2026-10-21T18:00:00Z' };
  data.reviewedAnalysisHistory = { ...publication, businessDate: older.businessDate, records: [older] };
  data.reviewedRevisionsHistory = revisions(older, 2);
  const retained = renderCenter(data);
  assert.match(retained, /data-reviewed-revision="1"/);
  assert.doesNotMatch(retained, /data-reviewed-revision="2"/);
  assert.match(retained, /href="\/review\?historyDay=2026-10-22"/);
  data.reviewedAnalysis = { ...publication, records: [] };
  const fallback = renderCenter(data);
  assert.match(fallback, /data-reviewed-revision="2"/);
  assert.doesNotMatch(fallback, /data-reviewed-revision="1"/);
  assert.match(fallback, /href="\/review\?historyDay=2026-10-21"/);
});
test('failure and access recovery links keep the requested pick type', () => {
  for (const tab of ['two', 'three']) {
    const html = renderCenter(null, { tab, failed: true, authorizationRequired: true });
    assert.ok(html.includes('href="/review?tab=' + tab + '"'));
    assert.ok(html.includes('href="/auth?returnTo=' + encodeURIComponent('/best?tab=' + tab) + '"'));
  }
});
test('no new picks today leaves old publications in their own dated archive', () => {
  const html = renderCenter(fixture(0));
  assert.match(html, /<h1 id="rc-title">今日推荐<\/h1>/);
  assert.match(html, /比赛日 2026-10-23/);
  assert.match(html, /今日暂无新推荐/);
  assert.match(html, /<details[^>]+data-reviewed-archive="2026-10-22"><summary>.*历史推荐 · 2026-10-22/);
  assert.match(html, /历史记录，非今日新荐/);
});
test('old model rows cannot claim the current heading or appear as current records', () => {
  const html = renderCenter(fixture(4, '2026-10-22')); assert.match(html, /<h1 id="rc-title">今日推荐<\/h1>/);
  assert.match(html, /今日暂无新推荐/);
  assert.equal((html.match(/class="rc-paper__record" data-model-hash=/g) || []).length, 0);
});
test('English heading uses today while preserving the historical editorial date', () => {
  const html = renderCenter(fixture(), { language: 'en' }); assert.match(html, /Today’s Recommendations/); assert.match(html, /MATCH DAY 2026-10-23/);
});
test('combo tabs keep today as the heading and link to their own historical date', () => {
  for (const tab of ['two', 'three']) {
    const html = renderCenter(fixture(), { tab });
    assert.match(html, /<h1 id="rc-title">今日推荐<\/h1>/); assert.match(html, /比赛日 2026-10-23/);
    assert.match(html, /历史推荐 · 2026-10-22/);
    assert.ok(html.includes('href="/review?tab=' + tab + '&amp;historyDay=2026-10-22"'));
  }
});
test('verified archives survive a transient outage but authorizations fail closed for both requests', () => {
  const retained = renderCenter(fixture(), { failed: true });
  assert.match(retained, /刷新失败，保留上次核验的历史记录/);
  assert.match(retained, /data-reviewed-history="true"/);
  assert.doesNotMatch(retained, /data-model-hash=|今日暂无新推荐/);
  for (const options of [{ authorizationRequired: true }, { mode: 'review', authorizationRequired: true }, { mode: 'review', reviewDenied: true }]) {
    const html = renderCenter(fixture(), options);
    assert.match(html, /登录/);
    assert.doesNotMatch(html, /data-model-hash=|data-reviewed-history=|2026-10-22|推荐同步|赛果核对/);
  }
});

test('a missing market clock is independent from the result clock and verified zero counts', () => {
  const data = fixture(0);
  data.inputAsOf = null;
  data.resultAsOf = '2026-10-23T12:19:00.000Z';
  data.lanes.publish.lastSuccessAt = '2026-10-23T12:21:00.000Z';
  data.coverage = { businessDate: day, targetCount: 6, missing: [], hasMore: true };
  const html = renderCenter(data);
  assert.match(html, /行情更新 等待赛前行情输入/);
  assert.match(html, /赛果核对 [^<]*20:19/);
  assert.match(html, /推荐同步 [^<]*20:21/);
  assert.match(html, /目标比赛<\/span><strong>6<\/strong>/);
  assert.match(html, /已发布方向<\/span><strong>0<\/strong>/);
  assert.doesNotMatch(html, /行情更新延迟|行情更新 —/);
  const pending = renderCenter(data, { failed: true });
  assert.match(pending, /今日推荐暂时无法核验/);
  assert.doesNotMatch(pending, /今日暂无新推荐|已发布方向<\/span><strong>0/);
  assert.match(pending, /赛果核对 [^<]*20:19/);
  for (const snapshot of [null, data]) {
    const transition = renderCenter(snapshot, { failed: true, transitioning: true });
    assert.match(transition, /数据切换中/);
    assert.doesNotMatch(transition, /今日暂无新推荐|今日推荐读取失败|今日暂无合格双选研究/);
    if (snapshot) assert.match(transition, /历史推荐 · 2026-10-22/);
  }
  data.coverage.targetCount = 0;
  assert.match(renderCenter(data), /当前竞彩日暂无目标比赛/);
  const empty = renderCenter(null, { failed: true });
  assert.match(empty, /今日推荐读取失败/);
  assert.doesNotMatch(empty, /今日暂无新推荐|已发布方向|赛果核对/);
});
module.exports = { fixture, renderCenter };

test('private route keys advance on identity changes without exposing viewer identifiers', () => {
  const app = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const code = app.slice(app.indexOf('function RequireAccess('), app.indexOf('const cardKeys ='));
  const source = ts.transpileModule('export ' + code, { compilerOptions: {
    jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const jsx = (type, props, key) => ({type, props, key});
  let appState = { isAccessVerified: true, accessSession: null };
  const account = { user: { id: 'first-member' }, loading: false };
  let state, dirty;
  const module = { exports: {} };
  vm.runInNewContext(source, {
    module, exports: module.exports, require: id => { assert.equal(id, 'react/jsx-runtime'); return { jsx, jsxs: jsx }; },
    useLocation: () => ({pathname: '/best', search: ''}), useAccount: () => account, useApp: () => appState,
    Fragment: 'fragment', PublicBrowse: 'preview',
    useState: initial => [state ??= initial, next => { state = next; dirty = true; }],
  });
  function draw() {
    const render = () => module.exports.RequireAccess({children: 'private'});
    dirty = false;
    const first = render();
    const result = dirty ? render() : first;
    assert.doesNotMatch(JSON.stringify(result), /member|token-/);
    return result;
  }
  const initial = draw();
  account.user = { id: 'first-member' };
  assert.equal(draw().key, initial.key);
  account.user = { id: 'second-member' };
  const next = draw();
  assert.notEqual(next.key, initial.key);
  account.user = null;
  appState.accessSession = { token:'token-one' };
  const codeOne = draw();
  assert.notEqual(codeOne.key, next.key);
  appState.accessSession = { token:'token-two' };
  assert.notEqual(draw().key, codeOne.key);
  appState = { isAccessVerified: false, accessSession: null };
  assert.equal(draw().type, 'preview');
});
