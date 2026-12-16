"use strict";

// An independent, zero-online-effect trial of one already fitted artifact.
// Formal decisions, settlement rules and prospective thresholds belong to the
// existing ledger. This adapter supplies its frozen residual evaluator only.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const residual = require("./residualMarketModel.cjs");
const features = require("./modelLearningFeatures.cjs");
const registryTools = require("./modelLearningRegistry.cjs");
const { verifyManifestHash } = require("./residualMarketWalkForward.cjs");
const { buildShadowCandidateRobustness } = require("./shadowCandidateRobustness.cjs");
const { strictInstant } = require("../src/services/strictInstant.cjs");
const VERSION = "model-learning-prospective-v1";
const DEFINITION_VERSION = "frozen-residual-prospective-candidate-v1";
const FORECAST_VERSION = "frozen-residual-prospective-forecast-v1";
const ROOT = path.resolve(__dirname, "..");
const HASH = /^[a-f0-9]{64}$/;
const clone = value => JSON.parse(JSON.stringify(value));
const digest = value => residual.stableHash(value);
const time = value => Date.parse(strictInstant(value) || "");
const same = (a, b) => digest(a) === digest(b);
const ledgerTools = () => require("./candidateProspectiveLedger.cjs");
const unique = values => [...new Set(values)].sort();
const activeLedger = registry => registry?.ledgers?.find(row => row.ledgerId === registry.activeLedgerId
  && !row.events.some(event => event.type === "retirement")) || null;
const defaultRegistryFile = storeDir => path.join(storeDir, "model-artifacts", "model-learning-prospective-registry.json");
const archiveFile = (storeDir, hash) => {
  if (!HASH.test(hash || "")) throw new Error("residual-prospective-archive-hash-invalid");
  return path.join(storeDir, "model-artifacts", "model-learning-prospective-evaluations", `${hash}.json`);
};
const privatePath = (file, storeDir) => require("./modelLearningRuntime.cjs").privateArtifactPath(file, storeDir);
const writePrivate = (file, value, storeDir) => require("./modelLearningRuntime.cjs").writePrivateJson(file, value, storeDir);
const isResidualCandidate = candidate => candidate?.residualProspective?.version === DEFINITION_VERSION;

function residualProspectiveSemanticHash() {
  const files = ["scripts/modelLearningProspective.cjs", "scripts/modelLearningFeatures.cjs",
    "scripts/residualMarketModel.cjs", "src/services/probabilityVector.cjs", "src/services/strictInstant.cjs"];
  return digest(Object.fromEntries(files.map(file => [file, crypto.createHash("sha256")
    .update(fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\r\n?/g, "\n")).digest("hex")])));
}

function artifactBlockers(proof) {
  const blockers = [];
  if (!proof || proof.version !== DEFINITION_VERSION) return ["residual-definition-missing"];
  const artifact = proof.artifact;
  try {
    const canonical = registryTools.canonicalCandidateArtifact(artifact);
    if (canonical.validationBlockers.length || canonical.artifactHash !== artifact?.artifactHash) blockers.push("residual-complete-artifact-invalid");
    if (!artifact?.candidateReady || !artifact?.model?.candidateReady || artifact.model.eligible !== true
      || artifact.model.shadowOnly !== true || artifact.model.productionEligible !== false) blockers.push("residual-fitted-model-not-ready");
    if (!(time(artifact.trainedThrough) < time(artifact.generatedAt))
      || !(time(artifact.generatedAt) < time(proof.frozenAt))) blockers.push("residual-model-unavailable-at-freeze");
    if (!HASH.test(proof.contractHash || "") || !HASH.test(proof.archiveHash || "")
      || !HASH.test(proof.evaluationHash || "")) blockers.push("residual-definition-binding-invalid");
    residual.predict(artifact.model, { marketProbabilities: { "1": 0.4, X: 0.3, "2": 0.3 } });
  } catch { blockers.push("residual-fitted-model-invalid"); }
  return unique(blockers);
}

function quantizedPrediction(model, input) {
  const probabilities = residual.predict(model, input).probabilities;
  const percent = Object.fromEntries([["home", "1"], ["draw", "X"], ["away", "2"]]
    .map(([name, code]) => [name, Number((probabilities[code] * 100).toFixed(1))]));
  return features.frozenTriplet(percent);
}

function buildResidualProspectiveForecast({ candidate, decision, firstSeenAt, frozenAt, evaluatedAt, deadlineAt }) {
  const proof = candidate?.residualProspective;
  const blockers = artifactBlockers(proof);
  const input = features.frozenResidualInputFromDecision(decision);
  const envelope = decision?.residualLearningInput;
  if (!input) blockers.push("residual-frozen-input-missing-or-invalid");
  if (proof?.frozenAt !== frozenAt || !(time(proof?.frozenAt) < time(envelope?.capturedAt))
    || !(time(proof?.frozenAt) <= time(firstSeenAt))
    || !(time(firstSeenAt) <= time(deadlineAt))
    || !(time(decision?.decisionAt) <= time(deadlineAt))
    || !(time(deadlineAt) <= time(evaluatedAt))
    || !(time(evaluatedAt) < time(decision?.kickoffTime))) blockers.push("residual-prospective-clock-invalid");
  if (envelope?.contractHash !== proof?.contractHash
    || envelope?.inferenceImplementationHash !== proof?.artifact?.inferenceImplementationHash) blockers.push("residual-prospective-implementation-mismatch");
  if (blockers.length) return { probabilities: null, receipt: null, blockers: unique(blockers) };
  try {
    const probabilities = quantizedPrediction(proof.artifact.model, input);
    const body = { version: FORECAST_VERSION, onlineEffect: false, candidateDefinition: clone(candidate),
      artifactHash: proof.artifact.artifactHash, modelHash: proof.artifact.modelHash,
      frozenAt, recordedAt: evaluatedAt, firstSeenAt, deadlineAt,
      // The original immutable decision is retained privately for replay. A
      // mutable outer match cannot supply missing historical features later.
      decision: clone(decision), inputHash: digest(input), probabilities };
    return { probabilities, receipt: { ...body, contentHash: digest(body) }, blockers: [] };
  } catch { return { probabilities: null, receipt: null, blockers: ["residual-prospective-predict-failed"] }; }
}

function residualForecastEventBlockers(event, expectedDefinition = null) {
  const receipt = event?.residualForecast;
  if (!receipt) return expectedDefinition && isResidualCandidate(expectedDefinition)
    ? ["residual-forecast-receipt-missing"] : [];
  const blockers = [];
  const { contentHash, ...body } = receipt;
  if (receipt.version !== FORECAST_VERSION || receipt.onlineEffect !== false || digest(body) !== contentHash) blockers.push("residual-forecast-seal-invalid");
  if (!isResidualCandidate(receipt.candidateDefinition)
    || (expectedDefinition && !same(expectedDefinition, receipt.candidateDefinition))) blockers.push("residual-forecast-frozen-candidate-mismatch");
  const replay = buildResidualProspectiveForecast({ candidate: receipt.candidateDefinition,
    decision: receipt.decision, firstSeenAt: receipt.firstSeenAt, frozenAt: receipt.frozenAt,
    evaluatedAt: receipt.recordedAt, deadlineAt: receipt.deadlineAt });
  blockers.push(...replay.blockers);
  if (replay.receipt && (!same(replay.receipt, receipt) || !same(replay.probabilities, event.probabilities))) blockers.push("residual-forecast-prediction-replay-mismatch");
  const input = receipt.decision?.residualLearningInput?.input;
  if (receipt.recordedAt !== event.recordedAt || receipt.deadlineAt !== event.decisionDeadlineAt
    || receipt.firstSeenAt !== event.snapshotFirstSeenAt
    || receipt.decision?.sourceMatchId !== event.sourceMatchId
    || receipt.decision?.kickoffTime !== event.kickoffAt
    || !features.sameTriplet(input?.currentModelProbabilities, event.baseModelProbabilities)
    || !features.sameTriplet(input?.marketProbabilities, event.marketProbabilities)
    || input?.marketProvenanceHash !== event.marketProvenanceHash) blockers.push("residual-forecast-event-binding-mismatch");
  return unique(blockers);
}

function candidateIdentity(artifact) {
  return Object.fromEntries(["candidateId", "candidateType", "artifactHash", "modelHash", "trainingDataHash",
    "parametersHash", "featureSchemaHash", "metricsManifestHash", "trainedThrough"].map(key => [key, artifact[key]]));
}

function nominationFromEvaluation({ evaluation, contract, evaluatedAt, oosRows = [] }) {
  const blockers = [], r = evaluation?.residualMarketWalkForward, folds = r?.folds || [];
  let artifact = null, candidate = null;
  try {
    artifact = registryTools.buildCandidateFromEvaluation(evaluation, contract);
    candidate = require("./optimizePredictionStrategy.cjs").buildResidualBoundModelSignalCandidate(evaluation,
      { candidateIdentity: candidateIdentity(artifact) });
  } catch { blockers.push("residual-nomination-candidate-invalid"); }
  if (!same(evaluation?.modelLearningContract || null, contract || null)) blockers.push("residual-nomination-contract-mismatch");
  if (!r || !verifyManifestHash(r) || !r.candidateReady || !candidate || r.blockers?.length
    || r.internalCandidateBlockers?.length) blockers.push("residual-nomination-manifest-invalid");
  if (!Number.isSafeInteger(r?.aggregate?.rows) || r.aggregate.rows < 500) blockers.push("residual-nomination-paired-rows-below-500");
  if (!Array.isArray(folds) || folds.length < 6 || r.sample?.completeFolds !== folds.length) blockers.push("residual-nomination-valid-folds-below-6");
  for (const fold of folds) {
    const { foldManifestHash, ...body } = fold;
    if (digest(body) !== foldManifestHash || fold.blockers?.length || !Array.isArray(fold.blockers)
      || !fold.sampleGates?.completeHoldout || !fold.sampleGates?.completePredictionCoverage
      || !fold.sampleGates?.strictWatermark || !fold.window?.contiguousWithPrevious
      || !(time(fold.training?.trainedThrough) < time(fold.window?.startForecastTime))) blockers.push("residual-nomination-fold-evidence-invalid");
  }
  if (!(r?.aggregate?.improvement?.brier > 0) || !(r?.aggregate?.improvement?.logLoss > 0)) blockers.push("residual-nomination-improvement-not-positive");
  if (evaluation?.inputAudit?.ok !== true || evaluation.inputAudit.promotionEligible !== true
    || evaluation.inputAudit.violationCount !== 0) blockers.push("residual-nomination-input-audit-ineligible");
  const evidence = require("./optimizePredictionStrategy.cjs").promotionEvidenceStateFromEvaluation(evaluation);
  blockers.push(...evidence.blockers.map(code => `residual-nomination:${code}`));
  if (!(time(artifact?.generatedAt) < time(evaluatedAt))) blockers.push("residual-nomination-model-not-yet-available");
  const seen = new Set();
  if (!Array.isArray(oosRows) || oosRows.length !== r?.aggregate?.rows) blockers.push("residual-nomination-original-oos-rows-missing");
  for (const row of oosRows || []) {
    const fold = folds.find(value => value.fold === row.fold), key = String(row.sourceMatchId || "");
    if (!key || seen.has(key) || !fold || row.fittedModelHash !== fold.modelHash
      || row.trainedThrough !== fold.training?.trainedThrough || row.fitEvaluationTime !== fold.training?.evaluationTime
      || !(time(row.forecastTime) >= time(fold.window?.startForecastTime))
      || !(time(row.forecastTime) <= time(fold.window?.endForecastTime))
      || !(time(row.forecastTime) < time(row.resultObservedAt)) || !(time(row.resultObservedAt) < time(evaluatedAt))
      || row.resultObservedAtFallback !== false || !["1", "X", "2"].includes(row.actual)) blockers.push("residual-nomination-oos-row-binding-invalid");
    seen.add(key);
  }
  if (!blockers.length) {
    const actual = residual.metrics(oosRows), market = residual.metrics(oosRows.map(row => ({ ...row, probabilities: row.marketProbabilities })));
    if (!["rows", "brier", "logLoss", "accuracy"].every(key => actual[key] === r.aggregate.model[key]
      && market[key] === r.aggregate.market[key])) blockers.push("residual-nomination-oos-metrics-mismatch");
  }
  if (blockers.length) return { eligible: false, blockers: unique(blockers), artifact, candidate, robustness: null };
  Object.defineProperty(candidate, "_rows", { value: oosRows, enumerable: false });
  const baseline = { id: "market-baseline", role: "baseline", featureSet: [], weights: { market: 1, model: 0 } };
  const robustness = buildShadowCandidateRobustness({ candidates: [baseline, candidate], bestCandidateId: candidate.id });
  if (!robustness.candidateReadyForProspectiveTest) blockers.push(...robustness.nominationBlockers);
  // A trial must not freeze a candidate that can never clear the unchanged
  // retrospective gates. Build authority in memory only; no Champion is saved.
  // The single expected missing item here is future prospective confirmation.
  if (!blockers.length) {
    const optimizer = require("./optimizePredictionStrategy.cjs");
    const tentative = registryTools.applyLearningCandidate({
      registry: registryTools.createLearningRegistry({ createdAt: evaluatedAt }), candidate: artifact,
      evaluation, productionContract: contract, at: evaluatedAt,
      actor: { type: "automation", id: "residual-prospective-nomination-check-only" },
    });
    const nominatedEvaluation = { ...evaluation, shadowCandidates: {
      sample: { rows: r.aggregate.rows }, candidates: [baseline, candidate],
      bestCandidate: candidate, bestModelCandidate: candidate, robustness,
      summary: { modelCandidateCount: 1, balancedModelCandidateCount: 1 },
    } };
    const authority = optimizer.modelLearningActivationAuthorityFromRegistry(nominatedEvaluation, tentative.registry);
    const gate = optimizer.promotionGateFromEvaluation(nominatedEvaluation, undefined, authority, { checkedAt: evaluatedAt });
    blockers.push(...gate.reasons.filter(reason => reason !== "shadow-candidate-prospective-confirmation-missing")
      .map(reason => `residual-nomination:${reason}`));
  }
  return { eligible: !blockers.length, blockers: unique(blockers), artifact, candidate, robustness };
}

function publicModelLearningProspectiveEvaluation(evaluation) {
  const copy = clone(evaluation);
  const sanitize = value => {
    if (Array.isArray(value)) { for (const child of value) sanitize(child); return; }
    if (!value || typeof value !== "object") return;
    if (value.residualProspective) {
      value.residualProspective = { version: DEFINITION_VERSION, privateArtifact: true,
        artifactHash: value.residualProspective.artifact?.artifactHash || null,
        modelHash: value.residualProspective.artifact?.modelHash || null,
        frozenAt: value.residualProspective.frozenAt || null };
    }
    for (const child of Object.values(value)) sanitize(child);
  };
  sanitize(copy);
  return copy;
}

function verifiedTrialAdoption({ storeDir, active, evaluatedAt }) {
  const runtime = require("./modelLearningRuntime.cjs"), proof = active.header.candidateDefinition.residualProspective;
  const file = path.join(storeDir, "model-artifacts", "model-learning-registry.json");
  if (!fs.existsSync(file)) return false;
  try {
    const formal = JSON.parse(fs.readFileSync(privatePath(file, storeDir), "utf8"));
    if (!runtime.verifyRuntimeRegistry(formal).valid || formal.championArtifactHash !== proof.artifact.artifactHash) return false;
    const promotion = [...formal.entries].reverse().find(event => event.type === "candidate-evaluation"
      && event.status === "promoted" && event.nextChampionArtifactHash === proof.artifact.artifactHash);
    if (!promotion || !(time(promotion.at) <= time(evaluatedAt))) return false;
    const evidenceFile = runtime.approvalEvidencePath(storeDir, proof.artifact.artifactHash, promotion.evidenceHash);
    const approval = JSON.parse(fs.readFileSync(privatePath(evidenceFile, storeDir), "utf8"));
    if (!runtime.verifyLearningSummary(approval, "formal-model-approval-evidence-v1")
      || approval.artifactHash !== proof.artifact.artifactHash || approval.modelHash !== proof.artifact.modelHash
      || approval.evidenceHash !== promotion.evidenceHash || approval.evaluationHash !== digest(approval.evaluation)
      || approval.evaluation?.modelLearningProspective?.ledgerId !== active.ledgerId
      || !(time(approval.createdAt) <= time(evaluatedAt))) return false;
    const gate = runtime.evaluateFormalProductionGate(approval.evaluation, formal, { checkedAt: evaluatedAt });
    return gate.eligible === true && gate.authority?.evidenceHash === approval.evidenceHash;
  } catch { return false; }
}

function prepareModelLearningProspective({ storeDir, evaluation, contract, evaluatedAt = new Date().toISOString(),
  oosRows = [], matches = [], snapshots = [], trustedCollectorCount = 1, trustedCollectorResolver = null } = {}) {
  const store = path.resolve(storeDir || process.env.SERVER_STORE_DIR || path.join(ROOT, "server-data"));
  const registryFile = privatePath(defaultRegistryFile(store), store), ledger = ledgerTools();
  return ledger.withCandidateProspectiveRegistryLock(registryFile, () => {
    const prior = fs.existsSync(registryFile) ? JSON.parse(fs.readFileSync(registryFile, "utf8")) : null;
    const validation = ledger.verifyRegistry(prior);
    if (!validation.valid) throw new Error("residual-prospective-registry-invalid");
    let active = activeLedger(prior);
    let archive, nomination, frozenCandidate, frozenAt;
    let retirement = null;
    if (active) {
      const proof = active.header?.candidateDefinition?.residualProspective;
      if (artifactBlockers(proof).length) throw new Error("residual-prospective-frozen-artifact-invalid");
      archive = JSON.parse(fs.readFileSync(privatePath(archiveFile(store, proof.archiveHash), store), "utf8"));
      if (digest(archive) !== proof.archiveHash || digest(archive.evaluation) !== proof.evaluationHash) throw new Error("residual-prospective-frozen-evaluation-invalid");
      const drift = !same(archive.evaluation.modelLearningContract, contract)
        || !same(active.header.candidateImplementation?.semanticHashes,
          ledger.candidateEvaluatorSemanticHashes(active.header.candidateDefinition));
      const previousAudit = ledger.auditLedger(active, { totalCandidatesEverTested: prior.candidateRegistry.length, evaluatedAt });
      const activation = active.events.find(event => event.type === "activation");
      const windows = activation?.windowBoundaries || [];
      const terminalWindowObserved = windows.length === ledger.WINDOW_COUNT
        && windows.every(window => time(window.endAt) < time(evaluatedAt))
        && previousAudit.cohort?.formal?.pending === 0;
      const adopted = previousAudit.formalPromotionEligible === true
        && verifiedTrialAdoption({ storeDir: store, active, evaluatedAt });
      const completed = adopted || (terminalWindowObserved && previousAudit.formalPromotionEligible !== true);
      if (drift || completed) {
        retirement = { type: "retirement", recordedAt: evaluatedAt, state: "RETIRED",
          reason: drift ? "residual-prospective-implementation-revision-changed"
            : adopted ? "residual-prospective-confirmed-champion-next-trial"
              : "residual-prospective-observed-trial-complete-without-promotion",
          previousCandidateArtifactHash: proof.artifact.artifactHash, replacementCandidateRevisionId: null,
          onlineEffect: false };
        ledger.appendEvent(active, retirement);
        prior.activeLedgerId = null; prior.updatedAt = evaluatedAt;
        if (!ledger.verifyRegistry(prior).valid) throw new Error("residual-prospective-retirement-invalid");
        writePrivate(registryFile, prior, store);
        active = null;
      }
    }
    if (active) {
      const proof = active.header.candidateDefinition.residualProspective;
      frozenAt = active.header.frozenAt;
      nomination = nominationFromEvaluation({ evaluation: archive.evaluation, contract, evaluatedAt: frozenAt, oosRows: archive.oosRows });
      frozenCandidate = { ...nomination.candidate, residualProspective: clone(proof) };
      if (!nomination.eligible) throw new Error("residual-prospective-frozen-nomination-invalid");
    } else {
      nomination = nominationFromEvaluation({ evaluation, contract, evaluatedAt, oosRows });
      const previousTrial = prior?.ledgers?.at(-1);
      const priorRetirement = previousTrial?.events?.find(event => event.type === "retirement");
      if (nomination.eligible && priorRetirement?.reason?.startsWith("residual-prospective-")
        && priorRetirement.reason !== "residual-prospective-implementation-revision-changed"
        && previousTrial.header?.candidateDefinition?.residualProspective?.artifact?.artifactHash === nomination.artifact.artifactHash) {
        nomination = { ...nomination, eligible: false, blockers: ["residual-nomination-new-fitted-artifact-required"] };
      }
      if (!nomination.eligible) return { evaluation, registryFile, summary: { version: VERSION, status: "waiting-for-retrospective-evidence",
        onlineEffect: false, formalPromotionEligible: false, retirement, blockers: nomination.blockers } };
      frozenAt = evaluatedAt;
      archive = { version: VERSION, evaluation: clone(evaluation), oosRows: clone(oosRows) };
      const archiveHash = digest(archive), destination = privatePath(archiveFile(store, archiveHash), store);
      if (fs.existsSync(destination)) {
        if (digest(JSON.parse(fs.readFileSync(destination, "utf8"))) !== archiveHash) throw new Error("residual-prospective-archive-conflict");
      } else writePrivate(destination, archive, store);
      frozenCandidate = { ...nomination.candidate, residualProspective: { version: DEFINITION_VERSION,
        frozenAt, artifact: nomination.artifact, contractHash: contract.contractHash,
        evaluationHash: digest(evaluation), archiveHash } };
    }
    const implementation = { commitmentVersion: ledger.CANDIDATE_IMPLEMENTATION_COMMITMENT_VERSION,
      semanticHashes: ledger.candidateEvaluatorSemanticHashes(frozenCandidate), sourceHashes: {}, dependencyLockHash: "" };
    const baseline = { id: "market-baseline", role: "baseline", featureSet: [], weights: { market: 1, model: 0 } };
    const candidates = [baseline, frozenCandidate];
    const inventory = ledger.candidateInventory(candidates, implementation);
    // Preserve the actual paired-bootstrap result, and separately bind that
    // audit to the full private fitted-model inventory used by the ledger.
    const robustness = { ...nomination.robustness, family: { ...nomination.robustness.family,
      statisticalInventoryHash: nomination.robustness.family.inventoryHash,
      inventoryHash: inventory.hash, inventory: inventory.definitions }, formalPromotionEligible: false };
    const update = ledger.updateCandidateProspectiveLedger({ priorRegistry: prior, candidates, selectedCandidate: frozenCandidate,
      robustness, matches, snapshots, evaluatedAt, implementationCommitment: implementation,
      nominationPolicyCommitment: { version: VERSION, independentTrial: true, freezeUntilTrialCompletes: true,
        minimumRetrospectivePairedRows: 500, minimumRetrospectiveFolds: 6, futureEvidenceOnly: true },
      trustedCollectorCount, trustedCollectorResolver });
    if (!update.chainValid) throw new Error("residual-prospective-update-invalid");
    if (update.changed || !prior) writePrivate(registryFile, update.registry, store);
    const audit = update.audit, current = activeLedger(update.registry);
    const formallyConfirmed = audit?.formalPromotionEligible === true && audit.chainValid === true
      && audit.baseCandidateId === frozenCandidate.id && audit.inventoryHashAtFreeze === inventory.hash;
    robustness.prospectiveConfirmation = audit;
    robustness.formalPromotionEligible = formallyConfirmed;
    const proof = frozenCandidate.residualProspective;
    const summary = { version: VERSION, status: formallyConfirmed ? "prospective-confirmed" : "collecting",
      onlineEffect: false, formalPromotionEligible: formallyConfirmed, frozenAt,
      ledgerId: current.ledgerId, candidateRevisionId: current.header.candidateRevisionId,
      artifactHash: proof.artifact.artifactHash, modelHash: proof.artifact.modelHash,
      evaluationHash: proof.evaluationHash, archiveHash: proof.archiveHash,
      registryHash: ledger.sha256(update.registry), audit, blockers: audit?.blockers || [],
      thresholds: { minimumFormalSettled: ledger.MIN_FORMAL_SETTLED, windows: ledger.MIN_WINDOWS,
        windowDays: ledger.WINDOW_DAYS, minimumRowsPerWindow: ledger.MIN_FORMAL_ROWS_PER_WINDOW,
        requiredWinningWindows: ledger.MIN_WINNING_WINDOWS } };
    const prepared = { ...clone(archive.evaluation), generatedAt: evaluation.generatedAt,
      modelLearningExecution: clone(evaluation.modelLearningExecution || {}),
      activationCandidate: { ...candidateIdentity(proof.artifact), frozenAt, evaluationHash: proof.evaluationHash,
        fittedInCurrentExecution: evaluation.modelLearningExecution?.modelHash === proof.artifact.modelHash
          && evaluation.modelLearningExecution?.trained === true },
      shadowCandidates: { version: "shadow-candidates-v6", generatedAt: evaluatedAt,
        sample: { rows: proof.artifact.model.sample.acceptedRows }, candidates,
        bestCandidateId: frozenCandidate.id, bestCandidate: frozenCandidate,
        bestModelCandidateId: frozenCandidate.id, bestModelCandidate: frozenCandidate,
        summary: { candidateCount: 2, modelCandidateCount: 1, balancedModelCandidateCount: 1 }, robustness },
      modelLearningProspective: summary };
    return { evaluation: prepared, registryFile, summary };
  });
}

module.exports = { VERSION, DEFINITION_VERSION, FORECAST_VERSION, defaultRegistryFile, archiveFile,
  isResidualCandidate, residualProspectiveSemanticHash, artifactBlockers, quantizedPrediction,
  buildResidualProspectiveForecast, residualForecastEventBlockers, nominationFromEvaluation,
  publicModelLearningProspectiveEvaluation, prepareModelLearningProspective };
