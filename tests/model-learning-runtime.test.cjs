"use strict";

// Synthetic integrity fixtures only. Nothing in this file is a production
// result, a performance claim, or permission to lower the live promotion gates.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  applyLearningCandidate, buildCandidateFromEvaluation, createLearningRegistry, rollbackChampion,
  sha256, stableStringify, validateLearningRegistry, canonicalCandidateArtifact,
} = require("../scripts/modelLearningRegistry.cjs");
const {
  createModelLearningRuntime, installedRuntimeContract, verifyRuntimeRegistry,
  sealLearningSummary, verifyLearningSummary, writePrivateJson,
  writeApprovalEvidence, evaluateFormalProductionGate,
  publicLearningEvaluation,
} = require("../scripts/modelLearningRuntime.cjs");
const { fittedCandidate, actor, contract: fixtureContract } = require("./fixtures/model-learning-status.cjs");
const { predict } = require("../scripts/residualMarketModel.cjs");
const {
  createHistoricalFeatureBuilder, attachHistoricalModelFeatures,
  frozenTriplet, sameTriplet, residualInputFromDecision, verifyPredictionReceipt, frozenResidualInputFromDecision,
} = require("../scripts/modelLearningFeatures.cjs");
const { trainingForExecution, main: runLearning } = require("../scripts/runModelLearningCycle.cjs");
const { syntheticPromotionReadyEvaluation, collectorContext: collector } = require("../scripts/verifyModelPromotionGate.cjs");
const optimizer = require("../scripts/optimizePredictionStrategy.cjs");
const sync = require("../scripts/syncData.cjs");
const { buildCandidateDecisionSnapshot } = require("../src/services/decisionSnapshot.cjs");
const clone = value => JSON.parse(JSON.stringify(value));
const digest = value => sha256(stableStringify(value));
const at = offset => new Date(Date.parse("2026-07-16T03:00:00.000Z") + offset * 60000).toISOString();
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "formal-runtime-synthetic-"));
const installed = installedRuntimeContract();
const evaluations = new Map();
function fullFixture(strength = 1, registry = createLearningRegistry({ createdAt: at(-60) }), promotedAt = at(0)) {
  const evaluation = syntheticPromotionReadyEvaluation();
  evaluation.residualMarketWalkForward = fittedCandidate(strength).evaluation.residualMarketWalkForward;
  evaluation.modelLearningContract = installed;
  const candidate = buildCandidateFromEvaluation(evaluation, installed);
  const promotion = applyLearningCandidate({ registry, candidate, evaluation, productionContract: installed,
    at: promotedAt, actor });
  assert.equal(promotion.decision.status, "promoted", JSON.stringify(promotion.decision.blockers));
  const authority = optimizer.modelLearningActivationAuthorityFromRegistry(evaluation, promotion.registry);
  const selected = optimizer.buildResidualBoundModelSignalCandidate(evaluation, authority);
  // This is explicitly a synthetic complete-gate fixture, not a mutation of
  // production evidence or a way to nominate a model in the real pipeline.
  evaluation.shadowCandidates.bestCandidate = selected;
  evaluation.shadowCandidates.bestModelCandidate = selected;
  evaluation.shadowCandidates.candidates.push(selected);
  evaluation.shadowCandidates.robustness.selectedCandidate.id = selected.id;
  const gate = evaluateFormalProductionGate(evaluation, promotion.registry, { checkedAt: at(30) });
  assert.equal(gate.eligible, true, JSON.stringify(gate.blockers));
  evaluations.set(candidate.artifactHash, evaluation);
  return { evaluation, candidate, promotion };
}
const { evaluation, candidate, promotion: promoted } = fullFixture();

function historicalMatches() {
  return Array.from({ length: 24 }, (_, i) => {
    const kickoffTime = new Date(Date.parse("2026-06-01T12:00:00.000Z") + i * 86400000).toISOString();
    return {
      id: `synthetic-history-${i}`, sourceMatchId: `synthetic-history-${i}`, kickoffTime, eventVersion: kickoffTime,
      source: "sporttery", sourceUrl: "https://webapi.sporttery.cn/gateway/uniform/fb/getMatchDataPageListV1.qry?method=result",
      resultSource: "sporttery:official-api", status: "FINISHED", homeTeamName: "Arsenal", awayTeamName: "Chelsea",
      scoreHome: 1 + (i % 3), scoreAway: i % 2,
      resultObservedAt: new Date(Date.parse(kickoffTime) + 7200000).toISOString(),
      resultObservationSource: "sporttery-relay-endpoint-fetched-at",
    };
  });
}
function matchInput() {
  const odds = { odds1: 1.9, oddsX: 3.3, odds2: 4.1 };
  return {
    id: "sporttery_synthetic-next", sourceMatchId: "synthetic-next", status: "SCHEDULED", source: "sporttery",
    kickoffTime: at(240), eventVersion: at(240), buyEndTime: at(230), homeTeam: "Arsenal", awayTeam: "Chelsea",
    homeTeamName: "Arsenal", awayTeamName: "Chelsea", leagueName: "英超", leagueNameEn: "Premier League",
    odds, oddsSource: "sporttery:HAD", oddsSourceMethod: "official-api", oddsObservedAt: at(35), oddsReceivedAt: at(36),
    oddsMarketProvenance: collector.buildSignedMarketProvenance({
      poolCode: "HAD", sourceMatchId: "synthetic-next", odds, sourceUrl: "https://webapi.sporttery.cn/test",
      providerObservedAt: at(35), sourceTiming: { sourceCycleId: "synthetic-cycle", requestedAt: at(34), receivedAt: at(36) },
    }),
    eloSnapshot: { probabilities: { home: 0.55, draw: 0.25, away: 0.2 }, homeRating: 1600, awayRating: 1450,
      homeMatches: 20, awayMatches: 20, historicalSource: { source: "synthetic-signed-result-history" } },
    leaguePrior: { source: "synthetic-signed-result-history", matches: 100, homeGoalsAvg: 1.6, awayGoalsAvg: 1.1 },
  };
}
function harness(registry = promoted.registry, options = {}) {
  const storeDir = temp(), registryFile = path.join(storeDir, "model-artifacts", "model-learning-registry.json");
  writePrivateJson(registryFile, registry, storeDir);
  for (const entry of registry.entries || []) {
    const evaluation = evaluations.get(entry.candidateArtifactHash);
    const candidate = registry.artifacts.find(row => row.artifactHash === entry.candidateArtifactHash);
    if (evaluation && candidate && entry.status === "promoted") writeApprovalEvidence({
      storeDir, candidate, evaluation, evidenceHash: entry.evidenceHash, at: at(-5),
    });
  }
  const runtime = createModelLearningRuntime({ storeDir, registryFile, historyMatches: historicalMatches(),
    collectorTrustRegistry: collector.registry, loadedAt: at(30), ...options });
  return { storeDir, registryFile, runtime };
}
const application = (runtime, overrides = {}) => runtime.apply({
  match: matchInput(), baseProbabilities: { home: 58, draw: 24, away: 18 },
  baseModelGeneratedAt: at(39), predictionAt: at(40), inputSufficient: true, ...overrides,
});
function resealRegistry(registry) {
  let previous = null;
  for (const entry of registry.entries) {
    entry.previousEntryHash = previous;
    const { entryHash, ...body } = entry;
    entry.entryHash = digest(body); previous = entry.entryHash;
  }
  registry.headEntryHash = previous;
  const { registryHash, ...body } = registry;
  registry.registryHash = digest(body);
  return registry;
}

test("an actual fitted promoted artifact executes residual.predict and records published use separately", () => {
  const { runtime } = harness();
  assert.equal(runtime.summary().status, "ready-unused");
  const result = application(runtime);
  assert.equal(result.applied, true, JSON.stringify(result.blockers));
  assert.equal(verifyPredictionReceipt(result.receipt), true);
  const raw = predict(candidate.model, result.receipt.input);
  assert.notDeepEqual(result.receipt.outputProbabilities, result.receipt.input.currentModelProbabilities);
  assert.ok(Math.abs(result.probabilities.home - raw.probabilities["1"]) < 0.0011);
  assert.equal(runtime.summary().appliedMatches, 0, "intermediate inference is not published use");
  runtime.observePublished([{ ...matchInput(), probabilityModel: { modelLearning: result.receipt,
    oneXTwo: { final: result.percentProbabilities, unifiedPosterior: result.percentProbabilities } } }]);
  const summary = runtime.persist();
  assert.equal(summary.status, "applied");
  assert.equal(summary.appliedMatches, 1);
  assert.equal(summary.appliedArtifactHash, candidate.artifactHash);
  assert.equal(verifyLearningSummary(summary, "model-learning-runtime-v1"), true);
  assert.equal(JSON.stringify(summary).includes('"parameters"'), false);
});

test("semantic replay rejects a validly rehashed stale champion pointer and inconsistent transitions", () => {
  const { promotion: second } = fullFixture(0.9, promoted.registry, at(5));
  const stale = resealRegistry({ ...clone(second.registry), championArtifactHash: candidate.artifactHash });
  assert.equal(validateLearningRegistry(stale).valid, true, "legacy structural validator alone accepts this stale pointer");
  assert.equal(verifyRuntimeRegistry(stale).valid, false);
  const altered = clone(second.registry); altered.entries[1].previousChampionArtifactHash = null;
  assert.equal(verifyRuntimeRegistry(resealRegistry(altered)).valid, false);
  const rollback = rollbackChampion({ registry: second.registry, targetArtifactHash: candidate.artifactHash,
    reason: "synthetic rollback test", at: at(10), actor: { type: "operator", id: "synthetic-operator" } });
  assert.equal(verifyRuntimeRegistry(rollback.registry).valid, true);
  assert.equal(verifyRuntimeRegistry(rollback.registry).championArtifactHash, candidate.artifactHash);
  assert.equal(harness(rollback.registry).runtime.summary().availableAt, at(10));
});

test("unpromoted shadow, mismatched installed contract, and complete model tampering cannot load", () => {
  const shadow = applyLearningCandidate({ registry: createLearningRegistry({ createdAt: at(-60) }), candidate,
    evaluation, productionContract: {}, at: at(0), actor });
  assert.equal(harness(shadow.registry).runtime.summary().status, "blocked");
  const staleContract = fittedCandidate();
  const foreign = applyLearningCandidate({ registry: createLearningRegistry({ createdAt: at(-60) }),
    candidate: staleContract.candidate, evaluation: staleContract.evaluation,
    productionContract: fixtureContract, at: at(0), actor });
  assert.equal(foreign.decision.status, "promoted");
  assert.equal(harness(foreign.registry).runtime.summary().loadedArtifactHash, null);
  const damaged = clone(promoted.registry); damaged.artifacts[0].model.parameters.bias["1"] += 1;
  assert.equal(harness(damaged).runtime.summary().loadedArtifactHash, null);
  const missing = clone(promoted.registry); delete missing.artifacts[0].model;
  assert.equal(harness(missing).runtime.summary().status, "blocked");
  // Re-sealing the outer artifact and entire ledger must still fail the inner
  // fitted-model hash. The model commitment is independently recomputed.
  const inner = clone(promoted.registry), changed = clone(inner.artifacts[0]);
  delete changed.artifactHash;
  changed.model.parameters.bias["1"] += 1;
  inner.artifacts[0] = canonicalCandidateArtifact(changed);
  inner.championArtifactHash = inner.artifacts[0].artifactHash;
  inner.entries[0].candidateArtifactHash = inner.championArtifactHash;
  inner.entries[0].nextChampionArtifactHash = inner.championArtifactHash;
  inner.entries[0].eventKey = digest({ type: "candidate-evaluation", artifactHash: inner.championArtifactHash,
    evidenceHash: inner.entries[0].evidenceHash, status: "promoted", actor: inner.entries[0].actor });
  resealRegistry(inner);
  assert.equal(validateLearningRegistry(inner).valid, true);
  const innerStatus = harness(inner).runtime.summary();
  assert.equal(innerStatus.loadedArtifactHash, null);
  assert.ok(innerStatus.blockers.includes("model-content-hash-mismatch"), JSON.stringify(innerStatus.blockers));
});

test("a registry promotion cannot bypass full production gates or authorize a different selected candidate", () => {
  const noRecords = clone(evaluation); delete noRecords.promotionEvidenceAudit.records;
  assert.equal(evaluateFormalProductionGate(noRecords, promoted.registry).eligible, false);
  const noProspective = clone(evaluation); noProspective.shadowCandidates.robustness.formalPromotionEligible = false;
  assert.ok(evaluateFormalProductionGate(noProspective, promoted.registry).blockers.includes("shadow-candidate-prospective-confirmation-missing"));
  const noHhad = clone(evaluation); noHhad.recommendationSelection.productionValidation.validatedMarkets = ["HAD"];
  assert.ok(evaluateFormalProductionGate(noHhad, promoted.registry).blockers.includes("recommendation-market-HHAD-unvalidated"));
  const marketOnly = clone(evaluation);
  marketOnly.shadowCandidates.bestCandidate = marketOnly.shadowCandidates.candidates.find(row => row.id === "synthetic-market-calibration");
  marketOnly.shadowCandidates.robustness.selectedCandidate.id = marketOnly.shadowCandidates.bestCandidate.id;
  const marketGate = evaluateFormalProductionGate(marketOnly, promoted.registry);
  assert.equal(marketGate.gate.modelSignal.readyForGuardedUse, true);
  assert.equal(marketGate.eligible, false);
  assert.ok(marketGate.blockers.includes("formal-selected-candidate-not-registered-champion"));
});

test("the learner never persists a tentative champion which fails the original complete gate", (t) => {
  const storeDir = temp(), artifacts = path.join(storeDir, "model-artifacts");
  createModelLearningRuntime({ storeDir }).persist();
  const source = clone(evaluation);
  source.shadowCandidates.robustness.formalPromotionEligible = false;
  writePrivateJson(path.join(artifacts, "evaluation.json"), source, storeDir);
  t.mock.method(console, "log", () => {});
  const result = runLearning({ SERVER_STORE_DIR: storeDir });
  assert.equal(result.status, "shadow-blocked");
  assert.equal(result.registry.championArtifactHash, null);
  assert.equal(result.training.trained, null, "a prior candidate is not evidence of this run fitting");
  assert.ok(result.reasonCodes.includes("shadow-candidate-prospective-confirmation-missing"));
  const registry = JSON.parse(fs.readFileSync(path.join(artifacts, "model-learning-registry.json"), "utf8"));
  assert.equal(registry.entries.length, 1);
  assert.equal(registry.entries[0].status, "shadow-blocked");
  assert.equal(fs.existsSync(path.join(artifacts, "model-learning-evaluations")), false);
});

test("future model, frozen matches, and unverified market or feature clocks fail closed", () => {
  const { runtime } = harness();
  for (const overrides of [
    { predictionAt: at(0) }, { predictionAt: at(29) }, { baseModelGeneratedAt: at(41) },
    { inputSufficient: false }, { locked: true },
    { match: { ...matchInput(), status: "FINISHED" } },
    { match: { ...matchInput(), predictionMeta: { decisionId: "already-frozen" } } },
    { match: { ...matchInput(), oddsMarketProvenance: null } },
    { match: { ...matchInput(), odds: { odds1: 2.4, oddsX: 3.3, odds2: 4.1 } } },
    { predictionAt: at(35) },
  ]) assert.equal(application(runtime, overrides).applied, false, JSON.stringify(overrides));
  assert.equal(harness(promoted.registry, { loadedAt: at(-1) }).runtime.summary().status, "blocked");
  const futureHistory = historicalMatches().map(row => ({ ...row, resultObservedAt: at(41) }));
  assert.equal(application(harness(promoted.registry, { historyMatches: futureHistory }).runtime).applied, false);
});

test("training and serving share historical input, and immutable base cannot be replaced by learned output", () => {
  const rows = [{ ...matchInput(), matchId: matchInput().id, forecastTime: at(40), strictDecisionAt: at(40) }];
  attachHistoricalModelFeatures(rows, historicalMatches());
  const { runtime } = harness();
  const result = application(runtime);
  assert.deepEqual(rows[0].strictHistoricalBlendProbabilities, result.receipt.input.historicalModelProbabilities);
  const frozen = buildCandidateDecisionSnapshot({ ...matchInput(), predictionMeta: { generatedAt: at(41), decisionGeneratedAt: at(41) },
    probabilityModel: { generatedAt: at(39), modelLearning: result.receipt,
      oneXTwo: { final: result.percentProbabilities, unifiedPosterior: result.percentProbabilities },
      unifiedPosterior: { generatedAt: at(40), candidates: [] } } }, at(41), { collectorTrustRegistry: collector.registry });
  const extracted = residualInputFromDecision(frozen);
  assert.ok(extracted);
  assert.deepEqual(extracted.currentModelProbabilities, { "1": 0.58, X: 0.24, "2": 0.18 });
  assert.notDeepEqual(extracted.currentModelProbabilities, frozen.probabilities.HAD);
  const tampered = clone(frozen); tampered.modelLearning.input.currentModelProbabilities = frozen.probabilities.HAD;
  assert.equal(residualInputFromDecision(tampered), null);
  const changedOutput = clone(frozen); changedOutput.probabilities.HAD = { "1": 0.1, X: 0.1, "2": 0.8 };
  assert.equal(residualInputFromDecision(changedOutput), null);
});

test("real predictionSet adopts the same final, posterior, trace and frozen decision; locked rebuild preserves bytes", (t) => {
  const { storeDir, registryFile } = harness();
  const runtime = sync.initializeModelLearningRuntime({ storeDir, registryFile, historyMatches: historicalMatches(),
    collectorTrustRegistry: collector.registry, loadedAt: at(30) });
  t.mock.method(Date, "now", () => Date.parse(at(40)));
  const match = matchInput();
  const result = sync.predictionSet(match);
  assert.ok(result.probabilityModel.modelLearning, JSON.stringify(result.probabilityModel.modelLearningRuntime));
  const model = result.probabilityModel;
  assert.deepEqual(model.oneXTwo.final, model.oneXTwo.unifiedPosterior);
  assert.equal(model.calculationTrace.modelLearning.artifactHash, candidate.artifactHash);
  assert.equal(model.calculationTrace.modelLearning.receiptHash, model.modelLearning.contentHash);
  const finalMatch = { ...match, probabilityModel: model, predictions: result.predictions,
    predictionMeta: { generatedAt: at(41), decisionGeneratedAt: at(41) } };
  const frozen = buildCandidateDecisionSnapshot(finalMatch, at(41), { collectorTrustRegistry: collector.registry });
  assert.ok(sameTriplet(frozen.probabilities.HAD, model.modelLearning.outputProbabilities));
  assert.ok(residualInputFromDecision(frozen));
  assert.ok(frozenResidualInputFromDecision(frozen));
  const locked = { ...finalMatch, predictionMeta: { ...finalMatch.predictionMeta, lockedAt: at(42) } };
  const before = JSON.stringify(locked);
  assert.strictEqual(sync.rebuildPublishedPredictionModel(locked), locked);
  assert.equal(JSON.stringify(locked), before);
  runtime.observePublished([locked]);
  assert.equal(runtime.summary().appliedMatches, 1);
});

test("before any champion exists, genuine pre-match residual inputs freeze without changing probabilities", (t) => {
  const blank = createLearningRegistry({ createdAt: at(-60) });
  const { storeDir, registryFile } = harness(blank);
  sync.initializeModelLearningRuntime({ storeDir, registryFile, historyMatches: historicalMatches(),
    collectorTrustRegistry: collector.registry, loadedAt: at(30) });
  t.mock.method(Date, "now", () => Date.parse(at(40)));
  const match = matchInput(), result = sync.predictionSet(match), model = result.probabilityModel;
  assert.equal(model.modelLearning, undefined);
  assert.ok(model.residualLearningInput);
  assert.equal(model.modelLearningRuntime.applied, false);
  assert.ok(sameTriplet(frozenTriplet(model.oneXTwo.final), model.residualLearningInput.input.currentModelProbabilities));
  const frozen = buildCandidateDecisionSnapshot({ ...match, probabilityModel: model, predictions: result.predictions,
    predictionMeta: { generatedAt: at(41), decisionGeneratedAt: at(41) } }, at(41), { collectorTrustRegistry: collector.registry });
  assert.ok(frozenResidualInputFromDecision(frozen));
  const changed = clone(frozen); changed.residualLearningInput.input.currentModelProbabilities = { "1": 0.1, X: 0.1, "2": 0.8 };
  assert.equal(frozenResidualInputFromDecision(changed), null);
  delete changed.residualLearningInput;
  assert.equal(frozenResidualInputFromDecision(changed), null, "legacy snapshots cannot invent prospective inputs");
});

test("training claims require the current execution id and exact evaluation binding", () => {
  const execution = { executionId: "synthetic-execution", startedAt: at(1), finishedAt: at(2), trainingAttempted: true,
    fitCount: 0, trained: false, trainingRows: 0, newLabels: null, finalFitPerformed: false,
    labelDataHash: "a".repeat(64), modelHash: null, contractHash: installed.contractHash, reasonCodes: ["no-eligible-rows"] };
  const evaluation = { modelLearningContract: installed, modelLearningExecution: execution };
  const receipt = sealLearningSummary({ version: "model-backtest-run-v1", ...execution, evaluationHash: digest(evaluation) });
  const options = { evaluation, receipt, executionId: execution.executionId, startedAt: at(3) };
  assert.equal(trainingForExecution(options).trained, false);
  assert.equal(trainingForExecution(options).status, "blocked");
  assert.equal(trainingForExecution({ ...options, executionId: null }).trained, null);
  assert.equal(trainingForExecution({ ...options, evaluation: { ...evaluation, changed: true } }).trained, null);
  assert.equal(trainingForExecution({ ...options, receipt: { ...receipt, fitCount: 1, trained: true } }).trained, null);
});

test("private artifacts cannot be written to public paths and are not world readable", () => {
  const store = temp(), file = path.join(store, "model-artifacts", "receipt.json");
  writePrivateJson(file, { synthetic: true }, store);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  const root = path.resolve(__dirname, "..");
  assert.throws(() => writePrivateJson(path.join(root, "public", "data", "must-not-exist.json"), {}, root), /private-path/);
  const publicPayload = publicLearningEvaluation({ residualMarketWalkForward: { finalCandidate: candidate.model },
    shadowCandidates: { bestCandidate: { definition: { model: candidate.model } },
      candidates: [{ definition: { fittedModel: candidate.model, evaluation } }] } });
  const serialized = JSON.stringify(publicPayload);
  assert.equal(serialized.includes('"parameters"'), false);
  assert.equal(serialized.includes('"evaluation"'), false);
  assert.equal(publicPayload.residualMarketWalkForward.finalCandidate.modelHash, candidate.modelHash);
});
