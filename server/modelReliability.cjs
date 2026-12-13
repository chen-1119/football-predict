"use strict";

// Treat producer numbers as typed evidence. In particular, null, booleans and
// display strings are never an observed rate or a settled row count.
const count = (n) => Number.isSafeInteger(n) && n >= 0 ? n : 0;
const rate = (n) => Number.isFinite(n) && n >= 0 && n <= 1 ? n : null;
const instant = (value) => {
  if (typeof value !== "string") return NaN;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return NaN;
  const iso = new Date(ms).toISOString();
  return value === iso || value === iso.replace(".000Z", "Z") ? ms : NaN;
};

function coverage(model, warehouse, ratio, postgres) {
  const modelRows = count(model);
  const warehouseRows = count(warehouse);
  const floor = Math.floor(warehouseRows * ratio);
  const minRows = floor / warehouseRows >= ratio ? floor : Math.ceil(warehouseRows * ratio);
  return {
    modelRows, warehouseRows, [postgres ? "postgresRows" : "sqliteRows"]: warehouseRows,
    minRows,
    coverageRatio: warehouseRows ? Number(Math.min(1, modelRows / warehouseRows).toFixed(4)) : null,
    ok: warehouseRows > 0 && modelRows > 0 && modelRows >= minRows
  };
}

// One scheduled evaluation interval plus the worker's existing one-minute
// clock allowance. A newer publication need not trigger a backtest every sync.
function evaluationClock(evaluation, now, env) {
  const configured = Number(env.MODEL_BACKTEST_ON_SYNC_MIN_INTERVAL_MINUTES || 120);
  const minutes = Number.isFinite(configured) ? Math.max(5, configured) : 120;
  const at = instant(evaluation?.generatedAt);
  const until = at + minutes * 60_000 + 60_000;
  const clockMatched = Number.isFinite(at) && at <= now && instant(evaluation?.riskTiers?.generatedAt) === at;
  const validUntil = Number.isSafeInteger(until) && until <= 8.64e15 ? new Date(until).toISOString() : null;
  return { clockMatched, validUntil, current: clockMatched && validUntil !== null && now <= until };
}

function evaluationHealth(evaluation, warehouse, { ratio, postgres, now, env }) {
  const sample = evaluation?.sample || {};
  const sources = sample.dataSources || {};
  const oddsSource = sources.oddsHistory || {};
  const predictions = sources.predictionSnapshots || {};
  const odds = coverage(oddsSource.warehouseRows ?? oddsSource.sqliteRows ?? sample.oddsHistoryRows,
    warehouse?.counts?.oddsSnapshots, ratio, postgres);
  const predictionSnapshots = coverage(predictions.warehouseRows ?? predictions.sqliteRows ?? sample.predictionSnapshots,
    warehouse?.counts?.predictionSnapshots, ratio, postgres);
  const coverageOk = warehouse?.available === true && warehouse?.baseReady === true && odds.ok && predictionSnapshots.ok;
  const audit = evaluation?.inputAudit;
  const inputAuditOk = audit?.ok === true && audit.violationCount === 0;
  const clock = evaluationClock(evaluation, now, env);
  const riskTier = evaluation?.riskTiers?.overall?.tier || null;
  return {
    ok: evaluation?.ok === true && clock.current && coverageOk && inputAuditOk
      && ["stable", "watch", "degraded"].includes(riskTier),
    generatedAt: evaluation?.generatedAt || null,
    version: evaluation?.version || null,
    source: evaluation?.source || null,
    ...clock, coverageOk, minCoverageRatio: ratio, odds, predictionSnapshots, inputAuditOk, riskTier,
    probabilityRows: count(sample.probabilityRows),
    marketBaselineRows: count(sample.marketBaselineRows),
    promotionEligibleRows: count(audit?.coverage?.promotionEligibleRows)
  };
}

// Fail closed on a missing counterpart or a stale/contradictory 'stable' flag.
// The caller always retains a more conservative tier (including degraded).
function evidenceFloor(publication, latest, now, env) {
  const validated = (item) => {
    const audit = item?.inputAudit;
    const sample = item?.sample;
    const reasons = item?.riskTiers?.overall?.reasons;
    return item?.ok === true && evaluationClock(item, now, env).current
      && Array.isArray(reasons) && reasons.length > 0 && reasons.every((r) => r?.tier === "stable")
      && audit?.ok === true && audit.violationCount === 0 && audit.promotionEligible === true
      && count(audit.coverage?.promotionEligibleRows) >= 500
      && audit.coverage.promotionEligibleRows <= count(sample?.probabilityRows)
      && count(sample?.marketBaselineRows) >= 500 && sample.marketBaselineRows <= sample.probabilityRows
      && count(sample.predictionRows) > 0;
  };
  return publication?.riskTiers?.overall?.tier === "stable" && latest?.riskTiers?.overall?.tier === "stable"
    && validated(publication) && validated(latest)
    && instant(latest.generatedAt) >= instant(publication.generatedAt) ? "stable" : "watch";
}

function recommendationEvidence(meta, evaluation, env, manifestHash) {
  const calibration = meta?.modelCalibration?.sample;
  const ledger = meta?.recommendationPublicationLedger;
  const strategy = meta?.modelStrategy;
  const activation = strategy?.activation;
  const gate = activation?.promotionGate;
  const sample = gate?.sample;
  const limits = gate?.thresholds;
  const calibrationSample = count(calibration?.recommendationPool);
  const strategyRecommendationSample = count(strategy?.sample?.recommendationRows);
  const minRecommendationRows = Number(env.MODEL_RELIABILITY_MIN_ROWS || 30);
  const ledgerOk = ledger?.version === "recommendation-publication-ledger-v1"
    && ledger.valid === true && ledger.missing === false && count(ledger.rows) > 0
    && ledger.sourceRows === ledger.rows && typeof ledger.headHash === "string"
    && /^[a-f0-9]{64}$/.test(ledger.headHash) && Array.isArray(ledger.errors) && !ledger.errors.length;
  const calibrationReady = ledgerOk && count(minRecommendationRows) >= 30
    && calibrationSample >= minRecommendationRows && calibrationSample <= ledger.rows
    && calibrationSample <= count(calibration?.best) && calibrationSample <= count(calibration?.rows)
    && calibrationSample <= count(calibration?.oneXTwo) + count(calibration?.hhad);
  const promotionBaselineRows = count(sample?.marketBaselineRows);
  const promotionRollingPassRate = rate(gate?.metrics?.rollingPassRate);
  const promotionModelSignalReady = gate?.modelSignal?.readyForGuardedUse === true
    && gate.modelSignal.onlineEffect === "guarded-active" && gate.eligibleScope === "model-signal";
  const minRows = Number(env.MODEL_PROMOTION_MIN_BASELINE_ROWS || 500);
  const minRate = Number(env.MODEL_PROMOTION_MIN_ROLLING_PASS_RATE || 0.6);
  // These clocks identify the evaluated input, not the later strategy build.
  const promotionMatched = !!evaluation.version && gate?.sourceEvaluationVersion === evaluation.version
    && typeof manifestHash === "string" && /^[a-f0-9]{64}$/.test(manifestHash)
    && gate.sourceEvidenceHash === manifestHash
    && instant(gate.sourceEvaluationGeneratedAt) === instant(evaluation.generatedAt)
    && promotionBaselineRows === evaluation.marketBaselineRows && sample?.probabilityRows === evaluation.probabilityRows;
  const promotionReady = activation?.onlineEffect === "guarded-active"
    && gate?.status === "eligible" && gate.onlineEffect === "guarded-active" && promotionModelSignalReady
    && promotionMatched && Array.isArray(gate.reasons) && !gate.reasons.length
    && gate.modelSignal.status === "candidate-positive" && count(strategy.sample?.officialRows) >= 12
    && limits?.configValid === true && sample?.inputAuditOk === true && sample.inputAuditViolationCount === 0
    && count(minRows) >= 500 && count(limits.minMarketBaselineRows) >= 500
    && promotionBaselineRows >= Math.max(minRows, limits.minMarketBaselineRows)
    && count(sample.candidateRows) >= Math.max(minRows, limits.minMarketBaselineRows)
    && count(sample.modelCandidateRows) >= Math.max(minRows, limits.minMarketBaselineRows)
    && sample.productionPolicyReplay === true && sample.recommendationSelectionEligible === true
    && sample.shadowCandidateFormalPromotionEligible === true && sample.walkForwardWatermarkVerified === true
    && sample.promotionEvidenceManifestValid === true && sample.promotionEvidenceDecisionClocksVerified === true
    && sample.modelLearningChampionVerified === true && sample.modelSignalCandidateChampionIdentityVerified === true
    && count(limits.minPromotionEvidenceRows) >= 500 && count(sample.promotionEvidenceEligibleRows) >= limits.minPromotionEvidenceRows
    && count(limits.minIndependentRollingWindows) >= 6 && count(sample.rollingWindows) >= limits.minIndependentRollingWindows
    && rate(minRate) >= 0.6 && rate(limits.minRollingPassRate) >= 0.6
    && rate(gate.metrics?.bestModelRollingPassRate) >= Math.max(minRate, limits.minRollingPassRate)
    && promotionRollingPassRate !== null && promotionRollingPassRate >= Math.max(minRate, limits.minRollingPassRate);
  return {
    calibrationSample, strategyRecommendationSample, calibrationReady, ledgerOk,
    minRecommendationRows: count(minRecommendationRows) >= 30 ? minRecommendationRows : null,
    promotionBaselineRows, promotionRollingPassRate, promotionModelSignalReady, promotionMatched, promotionReady
  };
}

module.exports = { evaluationHealth, evidenceFloor, recommendationEvidence };
