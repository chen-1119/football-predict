'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const ts = require('typescript');
const loadReviewTs = require('../scripts/lib/loadReviewTsForVerification.cjs');
const { buildPublicModelLearningStatus: project } = require('../server/modelLearningStatus.cjs');
const { applyLearningCandidate } = require('../scripts/modelLearningRegistry.cjs');
const fixture = require('./fixtures/model-learning-status.cjs');
const { ModelLearningStatus } = loadReviewTs(ts, path.join(__dirname, '../src/components/predictions/ModelLearningStatus.tsx'));
const first = fixture.promotedFixture();
const render = (learning, language = 'zh') => renderToStaticMarkup(React.createElement(ModelLearningStatus, { learning, language }));
const view = (changes = {}) => project({ checkedAt: fixture.CHECKED, registry: first.registry,
  run: fixture.runSummary(first.registry), runtime: fixture.runtimeSummary(first.registry), ...changes });

test('actual component renders missing records as unavailable in a keyboard-native closed disclosure', () => {
  for (const learning of [undefined, null, project({ checkedAt: fixture.CHECKED })]) {
    const html = render(learning);
    assert.match(html, /^<details[^>]*data-learning-availability="unavailable"/);
    assert(!/^<details[^>]*\bopen(?:=|>)/.test(html));
    assert.match(html, /<summary><strong>模型学习记录<\/strong>/);
    assert.match(html, /尚无运行记录/);
    assert.match(html, /拟合结果未核实/);
    assert.match(html, /<dd data-learning-applied="unavailable">未取得<\/dd>/);
    assert(!html.includes('本轮确实完成拟合'));
    assert(!html.includes('未取得 / 0'));
  }
});

test('unknown, skipped and completed fit evidence produce different user-facing claims', () => {
  const unknown = render(view());
  assert.match(unknown, /拟合结果未核实/);
  const skipped = view({ run: fixture.runSummary(first.registry, { status: 'skipped', training: {
    attempted: false, trained: false, status: 'blocked', trainingRows: 0, newLabels: 0,
    backtestExecutionId: null, reasonCodes: ['no-new-training-labels'],
  } }) });
  const skippedHtml = render(skipped);
  assert.match(skippedHtml, /本轮跳过训练/);
  assert.match(skippedHtml, /本轮未生成新拟合结果/);
  assert.match(skippedHtml, /没有新增合格训练样本/);
  const fitted = view({ run: fixture.runSummary(first.registry, { training: {
    attempted: true, trained: true, status: 'trained', trainingRows: 560, newLabels: 12,
    backtestExecutionId: 'synthetic-status-ui-execution-only', reasonCodes: [],
  } }) });
  assert.match(render(fitted), /本轮确实完成拟合/);
  assert.match(render(fitted), /560 \/ 12/);
  const tampered = { ...fixture.runSummary(first.registry), status: 'failed' };
  const invalid = render(view({ run: tampered }));
  assert.match(invalid, /记录待核验/);
  assert(!invalid.includes('本轮确实完成拟合'));
});

test('registered and loaded candidate stays separate from a verified applied prediction version', () => {
  const ready = render(view());
  assert.match(ready, new RegExp(`<dd data-learning-registered="verified"><code title="${first.candidate.artifactHash}"`));
  assert.match(ready, /<dd data-learning-applied="unavailable">未取得<\/dd>/);
  assert.match(ready, /等待后续预测使用登记版本/);
  assert(!ready.includes('已有预测应用记录'));
  const used = view({ runtime: fixture.runtimeSummary(first.registry, { status: 'applied', appliedMatches: 2,
    appliedArtifactHash: first.candidate.artifactHash, appliedAt: fixture.APPLIED }) });
  const html = render(used);
  assert.match(html, new RegExp(`<dd data-learning-applied="verified"><code title="${first.candidate.artifactHash}"`));
  assert.match(html, /已有预测应用记录/);
  assert.match(html, /12:00:00/, 'UTC receipt time is rendered in Asia/Shanghai');
  assert.match(html, /状态核验时间：2026\/07\/16 16:00:00/);
  for (const privateField of ['parameters', 'coefficients', 'implementations', 'synthetic-status-test-only']) assert(!html.includes(privateField));
});

test('the English view preserves verified evidence boundaries and escapes symbolic reasons', () => {
  const data = view({ run: fixture.runSummary(first.registry, { reasonCodes: ['same-match-rows:17<500',
    'new-condition:1>0', '/private/weights.json', '<script>unsafe</script>'] }) });
  const html = render(data, 'en');
  assert.match(html, /Model learning records/);
  assert.match(html, /Fit result unverified/);
  assert.match(html, /Waiting for predictions to use the registered version/);
  assert.match(html, /same-match-rows:17&lt;500/);
  assert.match(html, /new-condition:1&gt;0/);
  assert.match(html, /Times are shown in Beijing time/);
  assert(!html.includes('/private/'));
  assert(!html.includes('<script>'));
});

test('an unchanged applied champion is not described as unused after a blocked registry entry', () => {
  const blocked = applyLearningCandidate({ registry: first.registry, candidate: first.candidate,
    evaluation: { ...first.evaluation, inputAudit: { ok: false, promotionEligible: false } },
    productionContract: fixture.contract, at: '2026-07-16T05:00:00.000Z', actor: fixture.actor });
  const data = view({ registry: blocked.registry, runtime: fixture.runtimeSummary(first.registry, {
    status: 'applied', appliedMatches: 2, appliedArtifactHash: first.candidate.artifactHash, appliedAt: fixture.APPLIED,
  }) });
  const html = render(data);
  assert.match(html, /已使用登记版本，等待确认最新登记记录/);
  assert.match(html, /最近预测使用记录与当前版本登记快照尚未对齐/);
  assert(!html.includes('等待后续预测使用登记版本'));
  assert.match(html, new RegExp(`<dd data-learning-applied="verified"><code title="${first.candidate.artifactHash}"`));
  assert.match(html, /12:00:00 \/ 2/);
});

test('residual prospective UI uses only its bound trial and keeps the original fixed trial separate', () => {
  const data = view({ run: fixture.runSummary(first.registry, { prospective: fixture.prospectiveSummary(first.candidate.artifactHash) }) });
  const html = render(data);
  assert.match(html, /当前残差候选前瞻验证/);
  assert.match(html, /data-learning-prospective="collecting"/);
  assert.match(html, /4 \/ 7 \/ 9/);
  assert.match(html, /6 \/ 0 \/ 0/);
  assert.match(html, /有效结算样本尚未达到门槛 \(4&lt;500\)/);
  assert.match(html, /此处仅统计该残差候选的独立试验/);
  for (const forbidden of ['999', 'parameters', 'private-prospective-weight', '/private/']) assert(!html.includes(forbidden));
  const missing = render(view());
  assert.match(missing, /尚未取得独立残差候选的前瞻记录/);
  assert.match(missing, /data-learning-prospective="unavailable"/);
  assert(!missing.includes('4 / 7 / 9'));
  const page = fs.readFileSync(path.join(__dirname, '../src/pages/PredictionsList.tsx'), 'utf8');
  assert(page.includes('原固定候选前瞻验证'));
  assert(page.includes('当前残差候选另有独立前瞻记录，场次与窗口分别统计'));
  assert(page.includes('<CandidatePromotionGaps candidate={candidateProspective} language={language} />'));
});
