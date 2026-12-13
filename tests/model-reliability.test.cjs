'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { evaluationHealth, evidenceFloor, recommendationEvidence } = require('../server/modelReliability.cjs');
const { summarizeStrategyForSyncMeta } = require('../scripts/syncMetaStrategySummary.cjs');

const now = Date.parse('2026-12-13T10:00:00.000Z');
const iso = (delta = 0) => new Date(now + delta).toISOString();
const hash = 'b'.repeat(64);
const identity = {
  mode: 'active-generation', generationId: 'g-' + hash, manifestHash: hash, sourceCycleId: 'test', committedAt: iso(-5000)
};
const input = { selectedSource: 'postgres', publication: identity, warehouseRows: 95 };
const db = { available: true, baseReady: true, publication: identity, counts: { oddsSnapshots: 100, predictionSnapshots: 100 } };
const config = { ratio: 0.95, postgres: true, now, env: {} };
function model(tier = 'stable', at = iso()) {
  return {
    ok: true, generatedAt: at, version: 'rolling-backtest-v19',
    sample: { probabilityRows: 550, marketBaselineRows: 501, predictionRows: 31,
      dataSources: { matches: input, predictionSnapshots: input, oddsHistory: input } },
    inputAudit: { ok: true, violationCount: 0, promotionEligible: true, coverage: { promotionEligibleRows: 500 } },
    riskTiers: { generatedAt: at, overall: { tier, reasons: [{ tier, code: 'input-audit-passed' }] } },
    promotionEvidenceAudit: { manifest: { manifestHash: hash } }
  };
}

function metadata() {
  return {
    modelCalibration: { sample: { rows: 34, best: 31, oneXTwo: 21, hhad: 10, recommendationPool: 30 } },
    recommendationPublicationLedger: {
      version: 'recommendation-publication-ledger-v1', valid: true, missing: false,
      rows: 45, sourceRows: 45, errors: [], headHash: hash
    },
    modelStrategy: {
      sample: { officialRows: 35, recommendationRows: 29, bestRows: 34 },
      activation: { onlineEffect: 'guarded-active', promotionGate: {
        status: 'eligible', onlineEffect: 'guarded-active', eligibleScope: 'model-signal', reasons: [],
        modelSignal: { status: 'candidate-positive', onlineEffect: 'guarded-active', readyForGuardedUse: true },
        thresholds: { configValid: true, minMarketBaselineRows: 500, minIndependentRollingWindows: 6,
          minRollingPassRate: 0.6, minPromotionEvidenceRows: 500 },
        sourceEvaluationVersion: model().version, sourceEvaluationGeneratedAt: iso(), sourceEvidenceHash: hash,
        sample: { probabilityRows: 550, marketBaselineRows: 501, rollingWindows: 6, inputAuditOk: true,
          inputAuditViolationCount: 0, candidateRows: 500, modelCandidateRows: 500,
          promotionEvidenceEligibleRows: 500, productionPolicyReplay: true, recommendationSelectionEligible: true,
          shadowCandidateFormalPromotionEligible: true, walkForwardWatermarkVerified: true,
          promotionEvidenceManifestValid: true, promotionEvidenceDecisionClocksVerified: true,
          modelLearningChampionVerified: true, modelSignalCandidateChampionIdentityVerified: true },
        metrics: { rollingPassRate: 0.6, bestModelRollingPassRate: 0.6 }
      } }
    }
  };
}

const evidence = (meta, env = {}) => recommendationEvidence({
  ...meta, modelStrategy: summarizeStrategyForSyncMeta(meta.modelStrategy)
}, evaluationHealth(model(), db, config), env, hash);

test('coverage needs live integer denominators and exact fractions, independent of risk tier', () => {
  const watched = evaluationHealth(model('watch'), db, config);
  assert.equal(watched.ok, true);
  assert.equal(watched.odds.minRows, 95);
  for (const bad of [undefined, null, 0, -1, 1.5, '100', true, NaN, Infinity, 101]) {
    const badDb = { ...db, counts: { ...db.counts, oddsSnapshots: bad } };
    assert.equal(evaluationHealth(model(), badDb, config).coverageOk, false, String(bad));
  }
  assert.equal(evaluationHealth(model(), { ...db, baseReady: false }, config).ok, false);
  assert.equal(evaluationHealth(model(), { ...db, available: false }, config).ok, false);
  const invalid = model();
  invalid.inputAudit.violationCount = 1;
  assert.equal(evaluationHealth(invalid, db, config).ok, false);
  const fractional = model();
  fractional.sample.dataSources.oddsHistory = { warehouseRows: 1.5 };
  assert.equal(evaluationHealth(fractional, db, config).odds.modelRows, 0);
});

test('stale, future, rollover, or mismatched evaluation and risk clocks fail closed', () => {
  const ttl = 121 * 60_000;
  assert.equal(evaluationHealth(model('stable', iso(-ttl)), db, config).ok, true);
  for (const bad of [iso(-ttl - 1), iso(1), '2026-02-30T00:00:00Z', '2026', null, 0]) {
    assert.equal(evaluationHealth(model('stable', bad), db, config).ok, false, String(bad));
  }
  const crossed = model();
  crossed.riskTiers.generatedAt = iso(-1);
  assert.equal(evaluationHealth(crossed, db, config).ok, false);
  assert.equal(evaluationHealth(model('stable', iso(-360001)), db,
    { ...config, env: { MODEL_BACKTEST_ON_SYNC_MIN_INTERVAL_MINUTES: '5' } }).ok, false);
});

test('stable cannot mask unavailable, rolled-back, insufficient or internally contradictory evidence', () => {
  assert.equal(evidenceFloor(model('stable', iso(-100)), model(), now, {}), 'stable');
  const invalid = [null, model('watch'), model('stable', iso(1))];
  for (const change of [
    x => { x.inputAudit.promotionEligible = false; }, x => { x.inputAudit.coverage.promotionEligibleRows = 499; },
    x => { x.riskTiers.overall.reasons[0].tier = 'watch'; }, x => { x.sample.predictionRows = 0; },
    x => { x.sample.marketBaselineRows = 499; }, x => { x.sample.probabilityRows = 499; }
  ]) { const item = model(); change(item); invalid.push(item); }
  for (const item of invalid) {
    assert.equal(evidenceFloor(item, model(), now, {}), 'watch');
    assert.equal(evidenceFloor(model(), item, now, {}), 'watch');
  }
  assert.equal(evidenceFloor(model(), model('stable', iso(-1)), now, {}), 'watch');
});

test('only settled calibration samples backed by a complete ledger qualify', () => {
  assert.equal(evidence(metadata()).calibrationReady, true);
  for (const patch of [{ missing: true }, { valid: false }, { headHash: '' }, { sourceRows: 46 },
    { rows: 29, sourceRows: 29 }, { errors: ['invalid'] }]) {
    const meta = metadata();
    Object.assign(meta.recommendationPublicationLedger, patch);
    assert.equal(evidence(meta).calibrationReady, false);
  }
  for (const bad of [0, 29, '30', 30.1, 32, Infinity, null]) {
    const meta = metadata();
    meta.modelCalibration.sample.recommendationPool = bad;
    assert.equal(evidence(meta).calibrationReady, false);
  }
  const empty = metadata();
  empty.modelStrategy.sample = { bestRows: 90, recommendationRows: 0 };
  empty.modelCalibration = null;
  const state = evidence(empty);
  assert.equal(state.strategyRecommendationSample, 0);
  assert.equal(state.calibrationSample, 0);
  assert.equal(state.promotionBaselineRows, 501);
});

test('promotion needs the exact approved evaluation, valid windows and both rolling rates', () => {
  assert.equal(evidence(metadata()).promotionReady, true);
  for (const bad of [undefined, null, NaN, Infinity, -1, '0.8', true, 0.599, 1.01]) {
    for (const key of ['rollingPassRate', 'bestModelRollingPassRate']) {
      const meta = metadata();
      meta.modelStrategy.activation.promotionGate.metrics[key] = bad;
      assert.equal(evidence(meta).promotionReady, false, key + ' ' + String(bad));
    }
  }
  for (const mutate of [
    g => { g.sourceEvidenceHash = 'a'.repeat(64); }, g => { delete g.sourceEvaluationGeneratedAt; },
    g => { g.sourceEvaluationGeneratedAt = iso(-1); }, g => { g.sourceEvaluationVersion = 'old'; },
    g => { g.sample.marketBaselineRows = 500; }, g => { g.sample.rollingWindows = 5; },
    g => { g.sample.modelLearningChampionVerified = false; }, g => { g.thresholds.configValid = false; },
    g => { g.eligibleScope = 'market-calibration-only'; }, g => { g.status = 'shadow'; },
    g => { g.reasons.push('unverified'); }, g => { g.sample.promotionEvidenceEligibleRows = 499; }
  ]) {
    const meta = metadata();
    mutate(meta.modelStrategy.activation.promotionGate);
    assert.equal(evidence(meta).promotionReady, false, String(mutate));
  }
  assert.equal(evidence(metadata(), { MODEL_PROMOTION_MIN_ROLLING_PASS_RATE: '0' }).promotionReady, false);
  assert.equal(evidence(metadata(), { MODEL_RELIABILITY_MIN_ROWS: '1' }).calibrationReady, false);
});

const source = fs.readFileSync(path.join(__dirname, '../server/index.cjs'), 'utf8');
const slice = (a, b) => {
  const start = source.indexOf(a), end = source.indexOf(b, start);
  assert.ok(start !== -1 && end > start);
  return source.slice(start, end);
};

test('health and the evaluation endpoint share the conservative publication floor without mutating either input', async () => {
  const active = { context: {} };
  let published = model('degraded'), latest = model();
  const read = vm.runInNewContext(slice('const recommendationRiskTierRank =', 'const enforceCurrentRecommendationEvidence =')
    + '\nreadHealthEvaluation', {
    evidenceFloor, process: { env: {} }, path, dataDir: '.', Date: class extends Date { static now() { return now; } },
    readStablePublicationMetadata: () => published, readJsonFile: async () => latest
  });
  assert.equal((await read(active)).riskTiers.overall.tier, 'degraded');
  assert.equal(latest.riskTiers.overall.tier, 'stable');
  published = model();
  latest = model('degraded');
  assert.equal((await read(active)).riskTiers.overall.tier, 'degraded');
  latest = model();
  published = null;
  assert.equal((await read(active)).riskTiers.overall.tier, 'watch');
  latest = null;
  assert.equal(await read(active), null);
});

test('public health exposes real recommendation counts, respects the two proof paths and blocks mismatched inputs', async () => {
  const raw = model();
  const health = {
    meta: { ...metadata(), updatedAt: iso(), api: { sourceUpdatedAt: iso(), transport: 'direct' } },
    sources: { ok: true, officialSourceRedundancy: { validUntil: iso(60000) },
      sourceScores: { sporttery: { updatedAt: iso(), stale: false } } },
    currentRead: { count: 5, stale: false }, fastResultWatcher: {},
    storage: { primary: 'postgres', postgres: { ...db }, fastResultIntegrity: { valid: true } }
  };
  const training = { validationOk: true, sourceKind: 'signed-release-asset',
    entry: '.release-model-assets/historical-training-index.json', sha256: hash };
  const coverage = { coverageOk: true, projectionParity: { ok: true } };
  const build = vm.runInNewContext(
    slice('const describeEvaluationInputs =', 'const compactErrorList =') +
    slice('const buildPublicV1Health = async', 'const getPublicV1Health = async') + '\n buildPublicV1Health', {
      getPublicV1HealthBase: async () => ({ health, modelEvaluationRaw: raw }),
      buildCurrentRecommendationCoverage: async () => coverage,
      currentMetaTime: () => now, currentPublicationAgeSeconds: require('../server/publicationRefreshPolicy.cjs').currentPublicationAgeSeconds,
      sourceHealthFailure: null, ...require('../server/collectorQuorumEvidence.cjs'),
      boundedRuntimeEnv: (_env, _name, config) => config.fallback, Date: class extends Date { static now() { return now; } },
      timestampMs: value => Date.parse(value || '') || 0, process: { env: {} }, publicSourceHealth: x => x,
      sqlitePublicationMatches: (a, b) => JSON.stringify(a) === JSON.stringify(b),
      modelEvaluationCoverageMinRatio: 0.95, storageMode: { postgresOnly: true }, installedSignedTrainingAsset: training,
      evaluationHealth, recommendationEvidence, require: () => ({ predictionCaptureStorageHealth: () => ({}) })
    });
  const initial = await build();
  assert.equal(initial.status.recommendationReliable, true, JSON.stringify(initial.model.reliabilityDiagnostics));
  assert.equal(initial.model.recommendationSample, 30);
  assert.equal(initial.model.marketBaselineRows, 501);
  assert.equal(initial.model.reliabilitySource, 'calibration-sample');
  health.meta.recommendationPublicationLedger.missing = true;
  assert.equal((await build()).model.reliabilitySource, 'promotion-gate');
  raw.promotionEvidenceAudit.manifest.manifestHash = 'c'.repeat(64);
  assert.equal((await build()).status.recommendationReliable, false);
  health.meta.recommendationPublicationLedger.missing = false;
  training.validationOk = false;
  assert.equal((await build()).status.recommendationReliable, false);
  training.validationOk = true;
  coverage.projectionParity.ok = false;
  assert.equal((await build()).status.recommendationReliable, false);
  coverage.projectionParity.ok = true;
  health.storage.postgres.publication = { ...identity, manifestHash: 'c'.repeat(64),
    generationId: 'g-' + 'c'.repeat(64), committedAt: iso(-3000) };
  assert.equal((await build()).status.recommendationReliable, true);
  health.storage.postgres.publication.committedAt = iso(-10000);
  assert.equal((await build()).status.recommendationReliable, false);
  health.storage.postgres.publication = identity;
  raw.riskTiers.overall.tier = 'watch';
  assert.equal((await build()).status.recommendationReliable, false);
});
