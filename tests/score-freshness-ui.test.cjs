'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

function load(file) {
  const output = ts.transpileModule(fs.readFileSync(require.resolve(file), 'utf8'), {
    fileName: file,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX }
  });
  const exports = {};
  vm.runInNewContext(output.outputText, { exports, require: id => id.endsWith('.css') ? {} : require(id) });
  return exports;
}
const { buildLiveScorePresentation } = load('../src/services/liveScorePresentation.ts');
const { MatchSummaryRow } = load('../src/components/predictions/MatchSummaryRow.tsx');
const at = '2026-12-13T05:00:00.000Z';
const now = Date.parse(at);
const observation = Object.freeze({ trusted: true, settlementEligible: false, scoreHome: 2, scoreAway: 0,
  statusCode: '2H', phase: 'second-half', minute: 67, observedAt: at });
function render(match, age = 0, language = 'zh') {
  const liveScore = buildLiveScorePresentation(Object.freeze(match), language, now + age * 1000);
  const html = renderToStaticMarkup(React.createElement(MatchSummaryRow, {
    language, liveScore, teams: 'Home v Away', eventKey: 'fixture', tone: 'fixture', result: 'Official result pending'
  }));
  return { html, liveScore };
}

test('list passes a live presentation to the team cell and reserves plain scores for official results', () => {
  const list = fs.readFileSync(require.resolve('../src/pages/PredictionsList.tsx'), 'utf8');
  assert.match(list, /liveScore=\{liveScore\}/);
  assert.match(list, /match.status === 'LIVE' \? buildLiveScorePresentation\(match, language, nowMs\) : null/);
  assert.match(list, /hasOfficialScore\(match\) \? match.scoreHome \+ ':' \+ match.scoreAway\s*: ''/);
  assert.doesNotMatch(list, /liveScore(?:\?)?\.scoreText/);
});

for (const [age, expected, label] of [[90, 'fresh', '实时'], [91, 'delayed', '稍有延迟'],
  [180, 'delayed', '稍有延迟'], [181, 'stale', '更新延迟']]) {
  test('display-only score and observation age at ' + age + ' seconds', () => {
    const { html } = render({ status: 'LIVE', liveScore: observation }, age);
    assert.match(html, /data-live-score-settlement-eligible="false"/);
    assert.match(html, /role="status" aria-atomic="true"/);
    assert.match(html, /<strong>2:0<\/strong>/);
    assert.match(html, /67′/);
    assert.ok(html.includes('live-score-card is-' + expected));
    assert.ok(html.includes('13:00:00 · ' + label));
    assert.match(html, /仅供参考，不用于结算/);
    assert.match(html, /is-result"[^>]*>[^]*?Official result pending/);
  });
}

test('fixture refresh or receipt time cannot make missing or future score observations fresh', () => {
  for (const observedAt of [null, 'invalid', new Date(now + 1000).toISOString()]) {
    const { html } = render({ status: 'LIVE', sourceObservedAt: at, firstInPlayObservedAt: at,
      liveScore: { ...observation, minute: null, observedAt, receivedAt: at } }, 0, 'en');
    assert.match(html, /is-unknown/);
    assert.match(html, /Update time unknown/);
    assert.match(html, /not for settlement/);
    assert.doesNotMatch(html, /0′|is-fresh|13:00:00/);
  }
});

test('invalid, partial and untrusted observations do not render zero, minutes, or mixed-source scores', () => {
  for (const patch of [{ trusted: false }, { settlementEligible: true }, { scoreHome: null },
    { scoreAway: '' }, { scoreHome: false }, { scoreAway: undefined }]) {
    const { html } = render({ status: 'LIVE', scoreHome: 7, scoreAway: 8, liveScore: { ...observation, ...patch } });
    assert.match(html, /未收到可信实时观测/);
    assert.doesNotMatch(html, /<strong>\d+:\d+|67′|is-fresh/);
  }
});

test('legacy live pairs stay visible without an inferred time or trusted status', () => {
  const { html } = render({ status: 'LIVE', scoreHome: 0, scoreAway: 0, sourceObservedAt: at });
  assert.match(html, /<strong>0:0<\/strong>/);
  assert.match(html, /未收到可信实时观测/);
  assert.match(html, /is-unknown/);
  assert.doesNotMatch(html, /13:00:00|0′/);
});

test('a stale nested observation cannot turn a scheduled, finished, pending or void row into a live game', () => {
  for (const match of [{ status: 'SCHEDULED' }, { status: 'PENDING_RESULT' }, { status: 'FINISHED' },
    { status: 'LIVE', resultDisposition: 'VOID' }]) {
    assert.doesNotMatch(render({ ...match, liveScore: observation }).html, /live-score-card|2:0/);
  }
});

test('both compact layout and active card override stack at 1080px', () => {
  for (const [file, rule] of [
    ['predictions', '.compact-match-row .is-market-odds { grid-column: 1 / -1; }'],
    ['matchday-cards', 'grid-template-areas: "time result" "teams teams" "market market" "pick sp" "action action"']
  ]) {
    const css = fs.readFileSync(require.resolve('../src/styles/' + file + '.css'), 'utf8');
    assert.ok(css.split('@media (max-width: 1080px)')[1]?.split('@media')[0].includes(rule));
  }
});
