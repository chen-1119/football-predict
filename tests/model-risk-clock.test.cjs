'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const source = fs.readFileSync(require.resolve('../src/services/healthExplanations.ts'), 'utf8');
const ui = {};
vm.runInNewContext(ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText, { exports: ui, Date: class extends Date { static now() { return Date.parse('2026-12-13T09:12:00Z'); } } });

const clock = '2026-12-13T09:11:10.561Z';
function fixture(generatedAt = clock, tier = 'watch') {
  const version = 'rolling-backtest-v19';
  const reasons = [
    { tier: 'stable', code: 'market-baseline-ready' },
    { tier: 'watch', code: 'probability-sample-small', evidence: { probabilityRows: 495, targetRows: 500 } },
  ];
  return {
    modelEvaluationFresh: true, modelRiskStable: false,
    modelHealth: { evaluation: { ok: true, coverageOk: true, version, generatedAt, riskTier: tier } },
    modelEvaluation: {
      ok: true, generatedAt,
      backtest: { version, generatedAt, riskTiers: { generatedAt, overall: { tier, reasons } } },
    },
  };
}

test('the backtest payload and risk summary share one generatedAt without running the backtest', () => {
  // This script has top-level side effects. Inspect its clock wiring without loading it.
  const producer = fs.readFileSync(require.resolve('../scripts/runModelBacktest.cjs'), 'utf8');
  assert.match(producer, /const generatedAt = new Date\(\)\.toISOString\(\);\s*const riskTiers = summarizeModelRiskTiers\(\{\s*generatedAt,/);
  assert.match(producer, /const summarizeModelRiskTiers = \(\{\s*generatedAt,/);
  assert.match(producer, /version: "model-risk-tier-v1",\s*generatedAt,\s*overall:/);
  assert.match(producer, /const payload = \{\s*ok: true,\s*version: VERSION,\s*generatedAt,[\s\S]*?\n\s*riskTiers,/);
});

test('only current risk blockers are shown, without passing checks or duplicate messages', () => {
  const data = fixture();
  const reasons = data.modelEvaluation.backtest.riskTiers.overall.reasons;
  reasons.push(null, reasons[1]);
  assert.deepEqual([...ui.modelNotes(data, 'zh')], ['概率回测样本不足 495/500']);
  assert.deepEqual([...ui.modelNotes(data, 'en')], ['Probability sample below target 495/500']);
});

test('one millisecond of disagreement on any clock suppresses details', () => {
  for (const field of ['health', 'evaluation', 'backtest', 'risk']) {
    const data = fixture();
    const evaluation = data.modelEvaluation;
    const clocks = { health: data.modelHealth.evaluation, evaluation, backtest: evaluation.backtest, risk: evaluation.backtest.riskTiers };
    clocks[field].generatedAt = '2026-12-13T09:11:10.560Z';
    assert.match(ui.modelNotes(data, 'en').join(' '), /Matching details are pending/, field);
    delete clocks[field].generatedAt;
    assert.doesNotMatch(ui.modelNotes(data, 'zh').join(' '), /495/, field);
  }
});

test('invalid dates, coverage failures, missing checks and mismatched metadata hide old reasons', () => {
  for (const invalid of ['2026-02-30T00:00:00.000Z', '2026-12-13', 'bad', '2026-12-13T09:12:00.001Z', null]) {
    assert.doesNotMatch(ui.modelNotes(fixture(invalid), 'zh').join(' '), /495/);
  }
  for (const change of [
    d => { d.modelEvaluationFresh = false; },
    d => { delete d.modelEvaluationFresh; },
    d => { d.modelHealth.evaluation.ok = false; },
    d => { d.modelHealth.evaluation.coverageOk = false; },
    d => { delete d.modelHealth.evaluation.coverageOk; },
    d => { d.modelHealth.evaluation.odds = { ok: false }; },
    d => { d.modelHealth.evaluation.predictionSnapshots = { ok: false }; },
    d => { d.modelEvaluation.ok = false; },
    d => { d.modelEvaluation.backtest.version = 'other'; },
    d => { d.modelEvaluation.backtest.riskTiers.overall.tier = 'degraded'; },
    d => { d.modelEvaluation.backtest.riskTiers.overall.reasons = {}; },
  ]) {
    const data = fixture();
    change(data);
    assert.doesNotMatch(ui.modelNotes(data, 'en').join(' '), /495/, String(change));
  }
});

test('degraded, missing and publication risk checks have Chinese and English explanations', () => {
  const data = fixture(clock, 'degraded');
  const overall = data.modelEvaluation.backtest.riskTiers.overall;
  for (const code of [
    'input-audit-failed', 'probability-sample-critical', 'market-baseline-critical', 'market-comparison-missing',
    'shadow-candidate-missing', 'calibration-buckets-missing', 'calibration-error-high', 'clv-sample-critical',
    'clv-sample-small', 'recommendation-buckets-degraded', 'recommendation-buckets-watch', 'publication-risk-floor',
  ]) {
    overall.reasons = [{ code, evidence: { probabilityRows: 9, marketBaselineRows: 9, clvRows: 9, minimumRows: 30, targetRows: 30 } }];
    const zh = ui.modelNotes(data, 'zh').join(' ');
    const en = ui.modelNotes(data, 'en').join(' ');
    assert.doesNotMatch(zh, /其他风险|等待对应/, code);
    assert.doesNotMatch(en, /Additional risk|pending/, code);
    assert.match(zh, /[\u4e00-\u9fff]/, code);
    assert.match(en, /[A-Za-z]/, code);
    if (/sample|baseline/.test(code)) assert.match(zh, /9\/30/, code);
  }
});
