'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { verifyModelLearningActivationContract } = require('../scripts/optimizePredictionStrategy.cjs');
const { RUNTIME_VERSION, sealLearningSummary } = require('../scripts/modelLearningRuntime.cjs');

// Synthetic clocks/contracts exercise admission only; these are not evidence
// of a trained, promoted, loaded, or production-applied model.
const at = '2026-12-16T04:00:00.000Z';
const contract = {
  version: 'formal-residual-runtime-contract-v1',
  inferenceImplementationHash: 'a'.repeat(64), featureSchemaVersion: 'fixture-feature-v1',
  policyVersion: 'fixture-policy-v1', contractHash: 'b'.repeat(64),
};
const evaluation = { generatedAt: '2026-12-16T03:59:00.000Z', modelLearningContract: contract };
const body = {
  version: RUNTIME_VERSION, generatedAt: '2026-12-16T03:55:01.000Z',
  loadedAt: '2026-12-16T03:55:00.000Z', status: 'blocked', appliedMatches: 0,
  contract, contractHash: contract.contractHash,
};
const inspect = (value = evaluation, receipt = sealLearningSummary(body)) =>
  verifyModelLearningActivationContract(value, receipt, { installedContract: contract, now: at });

test('an actually executed matching installation can authorize checking a future candidate without claiming application', () => {
  const result = inspect();
  assert.equal(result.eligible, true);
  assert.equal(result.receiptValid, true);
  assert.equal(result.runtimeLoadedAt, body.loadedAt);
  assert.equal(Object.hasOwn(result, 'applied'), false);
});

test('a public summary or old evaluation cannot borrow the current implementation hash', () => {
  const missing = inspect({ generatedAt: evaluation.generatedAt });
  assert.equal(missing.eligible, false);
  assert.ok(missing.blockers.includes('model-learning-evaluation-contract-missing'));
  const stale = inspect({ ...evaluation, modelLearningContract: { ...contract, inferenceImplementationHash: 'c'.repeat(64) } });
  assert.equal(stale.eligible, false);
  assert.ok(stale.blockers.includes('model-learning-evaluation-contract-mismatch'));
});

test('an absent, altered, or different runtime receipt cannot authorize activation', () => {
  for (const receipt of [null, { ...sealLearningSummary(body), appliedMatches: 1 },
    sealLearningSummary({ ...body, contractHash: 'd'.repeat(64) }),
    sealLearningSummary({ ...body, contract: { ...contract, policyVersion: 'changed' } }),
    sealLearningSummary({ ...body, version: 'unknown-runtime' }),
    sealLearningSummary({ ...body, status: 'enabled' })]) {
    assert.equal(inspect(evaluation, receipt).eligible, false);
  }
});

test('future or inconsistent execution clocks cannot authorize activation', () => {
  for (const changes of [
    { generatedAt: '2026-12-16T04:01:00.000Z' },
    { loadedAt: '2026-12-16T03:56:00.000Z' },
    { loadedAt: 'missing' },
    { loadedAt: '2026-12-16T03:54:00' },
    { loadedAt: '2026-02-30T03:54:00.000Z' },
  ]) {
    const result = inspect(evaluation, sealLearningSummary({ ...body, ...changes }));
    assert.equal(result.eligible, false);
    assert.ok(result.blockers.includes('model-learning-runtime-or-evaluation-clock-invalid'));
  }
  assert.equal(inspect({ ...evaluation, generatedAt: '2026-12-16T05:00:00.000Z' }).eligible, false);
});

test('legitimate rollback keeps the exact original promotion evidence without accepting another candidate evaluation', () => {
  const { promotedFixture, fittedCandidate, contract: fixtureContract, actor } = require('./fixtures/model-learning-status.cjs');
  const { applyLearningCandidate, rollbackChampion } = require('../scripts/modelLearningRegistry.cjs');
  const { modelLearningActivationAuthorityFromRegistry } = require('../scripts/optimizePredictionStrategy.cjs');
  const first = promotedFixture();
  const second = fittedCandidate(0.9);
  const promotedSecond = applyLearningCandidate({ registry: first.registry, candidate: second.candidate,
    evaluation: second.evaluation, productionContract: fixtureContract,
    at: '2026-07-16T05:00:00.000Z', actor });
  assert.equal(promotedSecond.decision.status, 'promoted');
  const rolledBack = rollbackChampion({ registry: promotedSecond.registry,
    targetArtifactHash: first.candidate.artifactHash, at: '2026-07-16T06:00:00.000Z',
    actor, reason: 'synthetic rollback authority test only' });
  const authority = modelLearningActivationAuthorityFromRegistry(first.evaluation, rolledBack.registry,
    { candidateContract: fixtureContract });
  assert.equal(authority.eligible, true, JSON.stringify(authority.blockers));
  assert.equal(authority.lastRelevantEvent.type, 'rollback');
  assert.equal(authority.evidenceHashMatches, true);
  assert.equal(authority.promotionEvidenceEvent.sequence, first.registry.entries[0].sequence);
  assert.equal(modelLearningActivationAuthorityFromRegistry(second.evaluation, rolledBack.registry,
    { candidateContract: fixtureContract }).eligible, false);
});

test('a later blocked evaluation cannot revoke the unchanged champion or borrow a different approval', () => {
  const { promotedFixture, contract: fixtureContract, actor } = require('./fixtures/model-learning-status.cjs');
  const { applyLearningCandidate } = require('../scripts/modelLearningRegistry.cjs');
  const { modelLearningActivationAuthorityFromRegistry } = require('../scripts/optimizePredictionStrategy.cjs');
  const first = promotedFixture();
  const failed = applyLearningCandidate({ registry: first.registry, candidate: first.candidate,
    evaluation: first.evaluation, productionContract: {}, at: '2026-07-16T05:00:00.000Z', actor });
  assert.equal(failed.decision.status, 'shadow-blocked');
  assert.equal(failed.registry.championArtifactHash, first.candidate.artifactHash);
  const authority = modelLearningActivationAuthorityFromRegistry(first.evaluation, failed.registry,
    { candidateContract: fixtureContract });
  assert.equal(authority.eligible, true, JSON.stringify(authority.blockers));
  assert.equal(authority.promotionEvidenceEvent.sequence, first.registry.entries[0].sequence);
  const changedEvaluation = { ...first.evaluation, riskTiers: { overall: { tier: 'degraded' } } };
  const changed = modelLearningActivationAuthorityFromRegistry(changedEvaluation, failed.registry,
    { candidateContract: fixtureContract });
  assert.equal(changed.eligible, false);
  assert.ok(changed.blockers.includes('model-learning-promotion-evidence-mismatch'));
});
