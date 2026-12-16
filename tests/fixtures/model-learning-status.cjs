'use strict';

// Synthetic, deterministic inputs for integrity and presentation tests only.
// The real fitter, registry builder and adoption gates still run. These rows
// and metrics must never be exported as production training or performance.
const {
  applyLearningCandidate, buildCandidateFromEvaluation, createLearningRegistry,
  sha256, stableStringify,
} = require('../../scripts/modelLearningRegistry.cjs');
const { evaluateResidualMarketWalkForward } = require('../../scripts/residualMarketWalkForward.cjs');
const { FEATURE_SCHEMA_VERSION } = require('../../scripts/residualMarketModel.cjs');
const { sealLearningSummary } = require('../../scripts/modelLearningRuntime.cjs');

const CREATED = '2026-07-16T02:00:00.000Z';
const ADOPTED = '2026-07-16T03:00:00.000Z';
const LOADED = '2026-07-16T03:30:00.000Z';
const APPLIED = '2026-07-16T04:00:00.000Z';
const GENERATED = '2026-07-16T04:30:00.000Z';
const CHECKED = '2026-07-16T08:00:00.000Z';
const actor = { type: 'automation', id: 'synthetic-status-test-only' };
const digest = value => sha256(stableStringify(value));
const contractBody = {
  version: 'formal-residual-runtime-contract-v1', runtimeVersion: 'model-learning-runtime-v1',
  inferenceImplementationHash: 'a'.repeat(64), featureSchemaVersion: FEATURE_SCHEMA_VERSION,
  policyVersion: 'multi-factor-market-evidence-v2',
};
const contract = { ...contractBody, contractHash: digest(contractBody) };

function syntheticRows(strength = 1) {
  const start = Date.parse('2024-01-01T08:00:00.000Z');
  const outcomes = ['1', 'X', '2'];
  const shifted = (base, one, draw) => ({ '1': base['1'] + one, X: base.X + draw, '2': base['2'] - one - draw });
  return Array.from({ length: 560 }, (_, index) => {
    const forecast = start + index * 86400000;
    const market = { '1': 0.39 + (index % 5) * 0.012, X: 0.29 + (index % 3) * 0.008,
      '2': 0.32 - (index % 5) * 0.012 - (index % 3) * 0.008 };
    const outcome = outcomes[(index * 5 + Math.floor(index / 3)) % 3];
    return {
      sourceMatchId: `synthetic-status-${strength}-${index}`,
      forecastTime: new Date(forecast).toISOString(), featureObservedAt: new Date(forecast - 3600000).toISOString(),
      kickoffTime: new Date(forecast + 7200000).toISOString(), resultObservedAt: new Date(forecast + 18000000).toISOString(),
      resultObservedAtFallback: false,
      actual: index % 9 === 0 ? outcomes[(outcomes.indexOf(outcome) + 1) % 3] : outcome,
      marketProbabilities: market,
      currentModelProbabilities: shifted(market, outcome === '1' ? 0.07 * strength : -0.025 * strength, outcome === 'X' ? 0.055 * strength : -0.015 * strength),
      historicalModelProbabilities: shifted(market, outcome === '1' ? 0.035 * strength : -0.012 * strength, outcome === 'X' ? 0.025 * strength : -0.008 * strength),
      openingMarketProbabilities: shifted(market, -0.015, 0.008),
    };
  });
}

function fittedCandidate(strength = 1) {
  const residual = evaluateResidualMarketWalkForward(syntheticRows(strength), {
    minTrainingRows: 30, holdoutRows: 85, minFolds: 6, iterations: 60,
  });
  const evaluation = {
    version: 'synthetic-status-integrity-test-v1', generatedAt: '2026-07-16T02:45:00.000Z',
    residualMarketWalkForward: residual, inputAudit: { ok: true, promotionEligible: true },
    promotionEvidenceAudit: { manifest: { promotionEligible: true, eligibleRows: residual.aggregate.rows,
      conflictingDuplicateKeys: 0, manifestHash: 'e'.repeat(64) }, summary: { eligibleRows: residual.aggregate.rows } },
    recommendationSelection: { gate: { eligible: true } }, riskTiers: { overall: { tier: 'stable' } },
  };
  return { evaluation, candidate: buildCandidateFromEvaluation(evaluation, contract) };
}

function promotedFixture() {
  const { candidate, evaluation } = fittedCandidate();
  const result = applyLearningCandidate({ registry: createLearningRegistry({ createdAt: CREATED }),
    candidate, evaluation, productionContract: contract, at: ADOPTED, actor });
  if (result.decision.status !== 'promoted') throw new Error(`synthetic fixture unexpectedly blocked: ${result.decision.blockers.join(',')}`);
  return { candidate, evaluation, registry: result.registry };
}

function runSummary(registry, changes = {}) {
  return sealLearningSummary({ version: 'model-learning-run-v1', startedAt: '2026-07-16T02:59:59.000Z', finishedAt: '2026-07-16T03:00:01.000Z', status: 'promoted',
    training: { attempted: true, trained: null, status: 'unknown', trainingRows: null, newLabels: null,
      reasonCodes: [], backtestExecutionId: null }, idempotent: false,
    decision: { at: ADOPTED, status: 'promoted', artifactHash: registry.championArtifactHash, blockers: [] },
    registry: { registryHash: registry.registryHash, championArtifactHash: registry.championArtifactHash, entries: registry.entries.length },
    reasonCodes: [], ...changes });
}

function runtimeSummary(registry, changes = {}) {
  const candidate = registry.artifacts.find(row => row.artifactHash === registry.championArtifactHash);
  return sealLearningSummary({ version: 'model-learning-runtime-v1', generatedAt: GENERATED, status: 'ready-unused',
    registryHash: registry.registryHash, registeredChampionArtifactHash: registry.championArtifactHash,
    loadedArtifactHash: candidate.artifactHash, loadedModelHash: candidate.modelHash,
    loadedAt: LOADED, availableAt: ADOPTED, contract, contractHash: contract.contractHash,
    inferenceImplementationHash: contract.inferenceImplementationHash, featureSchemaVersion: contract.featureSchemaVersion,
    policyVersion: contract.policyVersion, appliedArtifactHash: null, appliedMatches: 0, appliedAt: null, blockers: [], ...changes });
}

function prospectiveSummary(artifactHash) {
  return { version: 'model-learning-prospective-v1', status: 'collecting', frozenAt: '2026-07-16T02:30:00.000Z',
    artifactHash, chainValid: true, formalPromotionEligible: false,
    cohort: { shadow: { settled: 999, finalized: 999, pending: 999 },
      formal: { settled: 4, finalized: 7, pending: 9, denominatorReconciled: true } },
    windows: { registeredWindows: 6, eligibleWindows: 0, winningWindows: 0 },
    thresholds: { minimumFormalSettled: 500, windows: 6, windowDays: 30, minimumRowsPerWindow: 50, requiredWinningWindows: 5 },
    blockers: ['formal-settled:4<500', 'independent-calendar-windows:0<6'],
    parameters: { bias: 'private-prospective-weight' }, registryFile: '/private/residual-registry.json',
  };
}

module.exports = { CREATED, ADOPTED, LOADED, APPLIED, GENERATED, CHECKED, actor, contract, digest,
  fittedCandidate, promotedFixture, runSummary, runtimeSummary, prospectiveSummary, sealLearningSummary };
