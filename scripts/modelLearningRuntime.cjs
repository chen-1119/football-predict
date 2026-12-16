"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  HASH_PATTERN, canonicalCandidateArtifact, sha256, stableStringify, validateLearningRegistry,
} = require("./modelLearningRegistry.cjs");
const residual = require("./residualMarketModel.cjs");
const features = require("./modelLearningFeatures.cjs");
const { MULTI_FACTOR_POLICY_VERSION } = require("../src/services/multiFactorRecommendation.cjs");
const { normalizeMarketSourceProvenance, isStrictMarketSourceProvenance } = require("../src/services/marketSourceProvenance.cjs");
const { strictInstant } = require("../src/services/strictInstant.cjs");

const ROOT_DIR = path.resolve(__dirname, "..");
const RUNTIME_VERSION = "model-learning-runtime-v1";
const RUN_VERSION = "model-learning-run-v1";
const BACKTEST_RUN_VERSION = "model-backtest-run-v1";
const APPROVAL_EVIDENCE_VERSION = "formal-model-approval-evidence-v1";
const CONTRACT_VERSION = "formal-residual-runtime-contract-v1";
const clone = value => JSON.parse(JSON.stringify(value));
const digest = value => sha256(stableStringify(value));
const instant = value => strictInstant(value) || null;
const millis = value => Date.parse(instant(value) || "");
const unique = values => [...new Set(values)].sort();
const sealLearningSummary = body => ({ ...body, contentHash: digest(body) });
const verifyLearningSummary = (summary, expectedVersion) => {
  if (!summary || typeof summary !== "object" || summary.version !== expectedVersion) return false;
  const { contentHash, ...body } = summary;
  return HASH_PATTERN.test(contentHash || "") && contentHash === digest(body);
};

// This is a commitment to installed code, not a declaration copied from a
// candidate. The sync entry point must actually call the adapter. Its receipt
// is subsequently required by the learning runner before activation.
const installedRuntimeContract = () => {
  const entryFiles = [
    "scripts/modelLearningRuntime.cjs", "scripts/modelLearningFeatures.cjs",
    "scripts/residualMarketModel.cjs", "scripts/syncData.cjs", "scripts/runModelBacktest.cjs",
    "scripts/optimizePredictionStrategy.cjs", "scripts/modelLearningRegistry.cjs",
    "src/services/decisionSnapshot.cjs", "src/services/probabilityVector.cjs",
    "src/services/multiFactorRecommendation.cjs", "scripts/asOfResultTimeline.cjs",
    "src/services/matchLifecycle.cjs", "src/services/marketSourceProvenance.cjs",
    "src/services/collectorAttestation.cjs", "src/services/strictInstant.cjs",
  ];
  // Include local implementation dependencies of the fitter, gate and actual
  // entry point. A gate change must invalidate an old compatibility claim too.
  const implementations = {};
  const visit = file => {
    if (Object.hasOwn(implementations, file)) return;
    const absolute = path.join(ROOT_DIR, file), source = fs.readFileSync(absolute, "utf8");
    implementations[file] = sha256(Buffer.from(source));
    for (const match of source.matchAll(/require\(\s*["'](\.[^"']+)["']\s*\)/g)) {
      let resolved;
      try { resolved = require.resolve(path.resolve(path.dirname(absolute), match[1])); } catch { continue; }
      if (!resolved.startsWith(`${ROOT_DIR}${path.sep}`) || !/\.[cm]?js$/.test(resolved)) continue;
      visit(path.relative(ROOT_DIR, resolved).split(path.sep).join("/"));
    }
  };
  entryFiles.forEach(visit);
  const entryPoint = fs.readFileSync(path.join(ROOT_DIR, "scripts/syncData.cjs"), "utf8");
  if (!entryPoint.includes("modelLearningRuntime.apply(") || !entryPoint.includes("modelLearningRuntime.persist(")) {
    throw new Error("formal-runtime-entry-point-not-installed");
  }
  const body = {
    version: CONTRACT_VERSION, runtimeVersion: RUNTIME_VERSION,
    inferenceImplementationHash: digest({ runtimeVersion: RUNTIME_VERSION, implementations }),
    featureSchemaVersion: residual.FEATURE_SCHEMA_VERSION,
    featureSchemaHash: residual.stableHash(residual.FEATURE_SCHEMA),
    featureInputVersion: features.FEATURE_INPUT_VERSION,
    policyVersion: MULTI_FACTOR_POLICY_VERSION, implementations,
  };
  return { ...body, contractHash: digest(body) };
};

const verifyRuntimeRegistry = registry => {
  let base;
  try { base = validateLearningRegistry(registry); }
  catch { return { valid: false, errors: ["registry-validation-failed"], championArtifactHash: null, championAvailableAt: null }; }
  const errors = [...base.errors];
  if (!instant(registry?.createdAt)) errors.push("registry-created-at-strict-clock-invalid");
  let champion = null, availableAt = null, priorAt = millis(registry?.createdAt);
  const promoted = new Set();
  const artifacts = new Map((Array.isArray(registry?.artifacts) ? registry.artifacts : []).map(artifact => [artifact.artifactHash, artifact]));
  for (const entry of Array.isArray(registry?.entries) ? registry.entries : []) {
    const suffix = `:${entry.sequence}`;
    const at = millis(entry.at);
    if (!Number.isFinite(at) || at < priorAt) errors.push(`entry-time-invalid${suffix}`);
    priorAt = at;
    if (entry.previousChampionArtifactHash !== champion) errors.push(`entry-previous-champion-mismatch${suffix}`);
    if (!entry.actor?.id || !["automation", "operator"].includes(entry.actor?.type)) errors.push(`entry-actor-invalid${suffix}`);
    if (!Array.isArray(entry.blockers)) errors.push(`entry-blockers-invalid${suffix}`);
    if (entry.type === "candidate-evaluation" && ["promoted", "shadow-blocked"].includes(entry.status)) {
      if (!HASH_PATTERN.test(entry.evidenceHash || "")) errors.push(`entry-evidence-hash-invalid${suffix}`);
      const expectedKey = digest({ type: entry.type, artifactHash: entry.candidateArtifactHash,
        evidenceHash: entry.evidenceHash, status: entry.status, actor: entry.actor });
      if (expectedKey !== entry.eventKey) errors.push(`entry-event-key-mismatch${suffix}`);
      if (entry.status === "promoted") {
        if (entry.blockers?.length !== 0) errors.push(`promoted-entry-has-blockers${suffix}`);
        if (entry.nextChampionArtifactHash !== entry.candidateArtifactHash) errors.push(`promoted-target-mismatch${suffix}`);
        const artifact = artifacts.get(entry.candidateArtifactHash);
        if (!artifact || !Number.isFinite(millis(artifact.generatedAt)) || millis(artifact.generatedAt) >= at) {
          errors.push(`promoted-artifact-unavailable${suffix}`);
        }
        champion = entry.candidateArtifactHash;
        promoted.add(champion);
        availableAt = entry.at;
      } else {
        if (!entry.blockers?.length) errors.push(`blocked-entry-missing-blockers${suffix}`);
        if (entry.nextChampionArtifactHash !== champion) errors.push(`blocked-entry-changes-champion${suffix}`);
      }
    } else if (entry.type === "rollback" && entry.status === "rollback") {
      if (!String(entry.reason || "").trim() || entry.blockers?.length !== 0 || entry.evidenceHash !== null
        || !promoted.has(entry.candidateArtifactHash) || entry.nextChampionArtifactHash !== entry.candidateArtifactHash) {
        errors.push(`rollback-event-invalid${suffix}`);
      }
      const expectedKey = digest({ type: "rollback", target: entry.candidateArtifactHash, reason: entry.reason, actor: entry.actor });
      if (expectedKey !== entry.eventKey) errors.push(`rollback-event-key-mismatch${suffix}`);
      champion = entry.candidateArtifactHash;
      availableAt = entry.at;
    } else errors.push(`entry-type-or-status-invalid${suffix}`);
  }
  if ((registry?.championArtifactHash || null) !== champion) errors.push("registry-final-champion-replay-mismatch");
  return { valid: errors.length === 0, errors: unique(errors), championArtifactHash: champion, championAvailableAt: availableAt };
};

const privateArtifactPath = (file, storeDir) => {
  const resolved = path.resolve(file), store = path.resolve(storeDir);
  const contained = (parent, child) => child === parent || child.startsWith(`${parent}${path.sep}`);
  if (!contained(store, resolved) || contained(path.join(ROOT_DIR, "public"), resolved)
    || contained(path.join(ROOT_DIR, ".git"), resolved)) throw new Error("model-learning-private-path-required");
  let ancestor = path.dirname(resolved);
  while (!fs.existsSync(ancestor) && ancestor !== path.dirname(ancestor)) ancestor = path.dirname(ancestor);
  const realAncestor = fs.realpathSync(ancestor);
  if (contained(path.join(ROOT_DIR, "public"), realAncestor) || contained(path.join(ROOT_DIR, ".git"), realAncestor)) {
    throw new Error("model-learning-private-path-required");
  }
  if (fs.existsSync(resolved) && fs.lstatSync(resolved).isSymbolicLink()) throw new Error("model-learning-artifact-symlink-rejected");
  return resolved;
};

const writePrivateJson = (file, body, storeDir) => {
  const destination = privateArtifactPath(file, storeDir);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(temporary, destination);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
};

const publicLearningEvaluation = value => {
  if (Array.isArray(value)) return value.map(publicLearningEvaluation);
  if (!value || typeof value !== "object") return value;
  const privateKeys = new Set(["parameters", "fittedParameters", "privateEvaluation", "evaluation", "_oosRows"]);
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !privateKeys.has(key))
    .map(([key, child]) => [key, publicLearningEvaluation(child)]));
};

const validateChampion = (artifact, contract) => {
  const blockers = [];
  let canonical;
  try { canonical = canonicalCandidateArtifact(artifact); }
  catch { return ["champion-candidate-payload-invalid"]; }
  blockers.push(...canonical.validationBlockers);
  if (canonical.artifactHash !== artifact.artifactHash) blockers.push("champion-complete-artifact-hash-mismatch");
  const model = artifact.model;
  if (!model || model.version !== residual.RESIDUAL_MARKET_MODEL_VERSION || model.status !== "trained-shadow"
    || model.eligible !== true || model.candidateReady !== true || artifact.candidateReady !== true
    || model.productionEligible !== false || artifact.productionEligible !== false
    || model.shadowOnly !== true || artifact.shadowOnly !== true
    || !Array.isArray(model.blockers) || model.blockers.length || model.internalCandidateBlockers?.length) {
    blockers.push("champion-fitted-model-not-ready");
  }
  if (residual.stableHash(model?.featureSchema) !== residual.stableHash(residual.FEATURE_SCHEMA)) blockers.push("champion-feature-schema-mismatch");
  for (const field of ["inferenceImplementationHash", "featureSchemaVersion", "policyVersion"]) {
    if (artifact[field] !== contract[field]) blockers.push(`champion-${field}-mismatch`);
  }
  if (!Number.isSafeInteger(model?.sample?.acceptedRows) || model.sample.acceptedRows < residual.DEFAULT_MIN_ROWS) blockers.push("champion-training-sample-invalid");
  if (!Number.isFinite(millis(model?.trainedThrough)) || millis(model.trainedThrough) >= millis(model?.evaluationTime)) blockers.push("champion-training-watermark-invalid");
  const parameters = model?.parameters;
  if (!parameters || Object.keys(parameters).sort().join() !== "bias,coefficients"
    || Object.keys(parameters.bias || {}).sort().join() !== ["1", "X", "2"].sort().join()
    || Object.keys(parameters.coefficients || {}).sort().join() !== [...residual.FEATURE_NAMES].sort().join()
    || [...Object.values(parameters.bias || {}), ...Object.values(parameters.coefficients || {})].some(value => typeof value !== "number" || !Number.isFinite(value))) {
    blockers.push("champion-fitted-parameters-invalid");
  }
  if (!blockers.length) {
    try { residual.predict(model, { marketProbabilities: { "1": 0.4, X: 0.3, "2": 0.3 } }); }
    catch { blockers.push("champion-model-hash-or-predict-invalid"); }
  }
  return unique(blockers);
};

const evaluateFormalProductionGate = (evaluation, registry, { checkedAt = new Date().toISOString() } = {}) => {
  // Lazy import: optimizer itself imports the runtime's integrity primitives.
  const optimizer = require("./optimizePredictionStrategy.cjs");
  const authority = optimizer.modelLearningActivationAuthorityFromRegistry(evaluation, registry);
  const gate = optimizer.promotionGateFromEvaluation(evaluation, undefined, authority, { checkedAt });
  const expected = optimizer.buildResidualBoundModelSignalCandidate(evaluation, authority);
  const selected = evaluation?.shadowCandidates?.bestCandidate;
  const selectedMatchesChampion = Boolean(expected && selected)
    && Object.keys(expected).every(key => stableStringify(expected[key]) === stableStringify(selected[key]));
  const blockers = [...(authority.blockers || []), ...(gate.reasons || [])];
  if (gate.status !== "eligible" || gate.onlineEffect !== "guarded-active" || gate.eligibleScope !== "model-signal") {
    blockers.push("formal-model-signal-promotion-ineligible");
  }
  if (gate.modelSignal?.readyForGuardedUse !== true || gate.modelSignal?.onlineEffect !== "guarded-active"
    || gate.modelSignal?.championIdentityMatched !== true) blockers.push("formal-model-signal-champion-not-ready");
  if (!selectedMatchesChampion) blockers.push("formal-selected-candidate-not-registered-champion");
  return { eligible: blockers.length === 0, blockers: unique(blockers), authority, gate, selectedMatchesChampion };
};

const approvalEvidencePath = (storeDir, artifactHash, evidenceHash) => {
  if (!HASH_PATTERN.test(artifactHash || "") || !HASH_PATTERN.test(evidenceHash || "")) throw new Error("approval-artifact-or-evidence-hash-invalid");
  return path.join(storeDir, "model-artifacts", "model-learning-evaluations", artifactHash, `${evidenceHash}.json`);
};

const writeApprovalEvidence = ({ storeDir, candidate, evaluation, evidenceHash, at = new Date().toISOString() }) => {
  const file = approvalEvidencePath(storeDir, candidate.artifactHash, evidenceHash);
  const body = {
    version: APPROVAL_EVIDENCE_VERSION, artifactHash: candidate.artifactHash, modelHash: candidate.modelHash,
    evidenceHash, evaluationHash: digest(evaluation), createdAt: at, evaluation,
  };
  if (fs.existsSync(file)) {
    const prior = JSON.parse(fs.readFileSync(privateArtifactPath(file, storeDir), "utf8"));
    if (!verifyLearningSummary(prior, APPROVAL_EVIDENCE_VERSION)
      || prior.artifactHash !== body.artifactHash || prior.evaluationHash !== digest(prior.evaluation)
      || prior.evidenceHash !== evidenceHash) throw new Error("immutable-approval-evidence-conflict");
    return prior;
  }
  const receipt = sealLearningSummary(body);
  writePrivateJson(file, receipt, storeDir);
  return receipt;
};

const createModelLearningRuntime = ({
  storeDir = process.env.SERVER_STORE_DIR || path.join(ROOT_DIR, "server-data"),
  registryFile = process.env.MODEL_LEARNING_REGISTRY_FILE || path.join(storeDir, "model-artifacts", "model-learning-registry.json"),
  statusFile = process.env.MODEL_LEARNING_RUNTIME_STATUS_FILE || path.join(storeDir, "model-artifacts", "model-learning-runtime.json"),
  historyMatches = [], collectorTrustRegistry = null, loadedAt = new Date().toISOString(),
} = {}) => {
  const contract = installedRuntimeContract();
  const baseBlockers = [];
  let registry = null, champion = null, availableAt = null, approval = null, formalGate = null;
  try {
    registry = JSON.parse(fs.readFileSync(privateArtifactPath(registryFile, storeDir), "utf8"));
    const validation = verifyRuntimeRegistry(registry);
    if (!validation.valid) baseBlockers.push(...validation.errors);
    if (!registry.championArtifactHash) baseBlockers.push("registered-champion-missing");
    champion = registry.artifacts.find(artifact => artifact.artifactHash === validation.championArtifactHash) || null;
    if (champion) baseBlockers.push(...validateChampion(champion, contract));
    availableAt = validation.championAvailableAt;
    if (champion && baseBlockers.length === 0) {
      try {
        const promotion = [...registry.entries].reverse().find(entry => entry.type === "candidate-evaluation"
          && entry.status === "promoted" && entry.candidateArtifactHash === champion.artifactHash);
        approval = JSON.parse(fs.readFileSync(privateArtifactPath(approvalEvidencePath(storeDir, champion.artifactHash, promotion?.evidenceHash), storeDir), "utf8"));
        if (!verifyLearningSummary(approval, APPROVAL_EVIDENCE_VERSION)
          || approval.artifactHash !== champion.artifactHash || approval.modelHash !== champion.modelHash
          || approval.evaluationHash !== digest(approval.evaluation)
          || digest(approval.evaluation?.modelLearningContract) !== digest(contract)
          || !(millis(approval.createdAt) <= millis(loadedAt))) {
          baseBlockers.push("private-champion-approval-evidence-invalid");
        } else {
          formalGate = evaluateFormalProductionGate(approval.evaluation, registry, { checkedAt: loadedAt });
          if (!formalGate.eligible || formalGate.authority.evidenceHash !== approval.evidenceHash) {
            baseBlockers.push(...formalGate.blockers, "private-champion-complete-promotion-gate-failed");
          }
          if (millis(approval.createdAt) > millis(availableAt)) availableAt = approval.createdAt;
        }
      } catch { baseBlockers.push("private-champion-approval-evidence-missing-or-unreadable"); }
    }
    if (champion && (!Number.isFinite(millis(availableAt)) || millis(availableAt) > millis(loadedAt))) baseBlockers.push("champion-not-yet-available");
    if ((registry.entries || []).some(entry => millis(entry.at) > millis(loadedAt))) baseBlockers.push("registry-future-event");
  } catch (error) { baseBlockers.push(error.code === "ENOENT" ? "private-registry-missing" : "private-registry-unreadable-or-invalid"); }
  if (!Number.isFinite(millis(loadedAt))) baseBlockers.push("runtime-loaded-at-invalid");
  const historyAt = features.createHistoricalFeatureBuilder(historyMatches);
  const attempts = new Map(), published = new Map();
  const ready = baseBlockers.length === 0 && Boolean(champion);
  const apply = ({ match, baseProbabilities, baseModelGeneratedAt, predictionAt, locked = false, inputSufficient = false } = {}) => {
    const blockers = [], activationBlockers = [...baseBlockers], forecastMs = millis(predictionAt);
    const identity = `${match?.sourceMatchId || match?.id || "missing"}|${match?.kickoffTime || "missing"}`;
    if (!Number.isFinite(forecastMs)) blockers.push("prediction-time-invalid");
    if (!match?.sourceMatchId || !match?.id) blockers.push("prediction-event-identity-missing");
    if (locked || match?.predictionMeta?.lockedAt || match?.predictionMeta?.lockedReason
      || !["SCHEDULED", "NOT_STARTED"].includes(match?.status)
      || !(forecastMs < millis(match?.kickoffTime))
      || (match?.buyEndTime && !(forecastMs < millis(match.buyEndTime)))) blockers.push("prediction-locked-or-not-new");
    if (match?.predictionMeta?.decisionId || match?.predictionMeta?.immutableDecision
      || match?.predictionMeta?.dualMarketDecision || match?.predictionMeta?.dualMarketDecisionBinding
      || match?.predictionMeta?.immutableAnalysisReferenceDecision) blockers.push("existing-frozen-decision-preserved");
    if (!(millis(availableAt) < forecastMs) || !(millis(loadedAt) <= forecastMs)) activationBlockers.push("model-unavailable-at-prediction");
    if (inputSufficient !== true) blockers.push("prediction-feature-coverage-ineligible");
    if (!(millis(baseModelGeneratedAt) <= forecastMs)) blockers.push("base-model-feature-clock-invalid");
    const provenance = normalizeMarketSourceProvenance(match?.oddsMarketProvenance, { trustRegistry: collectorTrustRegistry });
    if (!isStrictMarketSourceProvenance(match?.oddsMarketProvenance, { trustRegistry: collectorTrustRegistry })) blockers.push("strict-market-provenance-required");
    const extraction = provenance?.extraction;
    const odds = match?.odds;
    const sourceId = String(match?.sourceMatchId || "");
    if (provenance?.market?.sourceMatchId !== sourceId || provenance?.market?.poolCode !== "HAD"
      || extraction?.sourceMatchId !== sourceId || extraction?.poolCode !== "HAD"
      || ["1", "X", "2"].some((code, index) => Number(extraction?.odds?.[code]) !== Number([odds?.odds1, odds?.oddsX, odds?.odds2][index]))) blockers.push("strict-market-extraction-mismatch");
    if (!(millis(provenance?.timing?.providerObservedAt) <= millis(provenance?.timing?.receivedAt))
      || !(millis(provenance?.timing?.receivedAt) <= forecastMs)) blockers.push("strict-market-clock-invalid");
    const current = features.frozenTriplet(baseProbabilities), market = features.marketTriplet(odds);
    if (!current || !market) blockers.push("prediction-probability-input-invalid");
    const historical = Number.isFinite(forecastMs) ? historyAt({ ...match, matchId: match.id }, forecastMs) : null;
    if (!historical || historical.featureSnapshot.trainingMatches < 20
      || !(millis(historical.featureSnapshot.latestResultObservedAt) <= forecastMs)
      || historical.featureSnapshot.resultTimeSources.kickoffPlusThreeHours !== 0) blockers.push("strict-historical-feature-unavailable");
    if (blockers.length) {
      const result = { status: "blocked", applied: false, blockers: unique([...blockers, ...activationBlockers]), evaluatedAt: predictionAt,
        registeredChampionArtifactHash: registry?.championArtifactHash || null, contractHash: contract.contractHash };
      attempts.set(identity, result);
      return result;
    }
    const input = {
      version: features.FEATURE_INPUT_VERSION, sourceMatchId: sourceId, matchId: match.id,
      kickoffTime: instant(match.kickoffTime), forecastTime: predictionAt,
      baseModelGeneratedAt: instant(baseModelGeneratedAt), currentModelObservedAt: instant(baseModelGeneratedAt),
      marketProvenanceHash: provenance.hash, marketReceivedAt: provenance.timing.receivedAt,
      marketObservedAt: provenance.timing.providerObservedAt,
      currentModelProbabilities: current, marketProbabilities: market,
      historicalModelProbabilities: historical.historicalBlendProbabilities,
      historicalModelObservedAt: historical.featureSnapshot.latestResultObservedAt,
      historicalFeatureSnapshot: historical.featureSnapshot,
    };
    // Prospective observation starts before a champion exists. Freeze the same
    // independently verified inputs without altering the public probabilities.
    const frozenInput = sealLearningSummary({
      version: features.INPUT_ENVELOPE_VERSION, capturedAt: predictionAt,
      contractHash: contract.contractHash, inferenceImplementationHash: contract.inferenceImplementationHash,
      inputHash: digest(input), input,
    });
    if (activationBlockers.length || !ready) {
      const result = { status: "blocked", applied: false, blockers: unique(activationBlockers), evaluatedAt: predictionAt,
        registeredChampionArtifactHash: registry?.championArtifactHash || null, contractHash: contract.contractHash,
        frozenInput };
      attempts.set(identity, result);
      return result;
    }
    try {
      const projection = residual.predict(champion.model, input);
      // Match the existing public/frozen probability precision before scoring.
      const percent = Object.fromEntries([["home", "1"], ["draw", "X"], ["away", "2"]]
        .map(([name, code]) => [name, Number((projection.probabilities[code] * 100).toFixed(1))]));
      const output = features.frozenTriplet(percent);
      if (!output) throw new Error("invalid learned probability vector");
      const receipt = features.sealPredictionReceipt({
        version: features.PREDICTION_RECEIPT_VERSION, status: "applied", appliedAt: predictionAt, loadedAt,
        availableAt, artifactHash: champion.artifactHash, modelHash: champion.modelHash,
        registryHash: registry.registryHash, contractHash: contract.contractHash,
        inferenceImplementationHash: contract.inferenceImplementationHash,
        input, featureInputHash: digest(input), outputProbabilities: output,
      });
      const result = { status: "applied", applied: true, blockers: [], receipt, frozenInput, probabilities: {
        home: output["1"], draw: output.X, away: output["2"],
      }, percentProbabilities: percent };
      attempts.set(identity, result);
      return result;
    } catch {
      const result = { status: "blocked", applied: false, blockers: ["residual-inference-failed"], evaluatedAt: predictionAt, frozenInput };
      attempts.set(identity, result);
      return result;
    }
  };
  // Count only the final published output, not intermediate calculations or a
  // prospective audit branch which may later be replaced by a frozen record.
  const observePublished = matches => {
    published.clear();
    for (const match of matches || []) {
      const receipt = match?.probabilityModel?.modelLearning;
      if (features.verifyPredictionReceipt(receipt) && receipt.loadedAt === loadedAt
        && receipt.artifactHash === champion?.artifactHash && receipt.registryHash === registry?.registryHash
        && features.sameTriplet(receipt.outputProbabilities, features.frozenTriplet(match.probabilityModel.oneXTwo?.final))
        && features.sameTriplet(receipt.outputProbabilities, features.frozenTriplet(match.probabilityModel.oneXTwo?.unifiedPosterior))) {
        published.set(`${match.sourceMatchId}|${match.kickoffTime}`, receipt);
      }
    }
  };
  const summary = () => {
    const applied = [...published.values()], attemptRows = [...attempts.values()];
    const blockers = unique([...baseBlockers, ...attemptRows.filter(row => !row.applied).flatMap(row => row.blockers || [])]);
    return sealLearningSummary({
      version: RUNTIME_VERSION, generatedAt: new Date().toISOString(), status: applied.length ? "applied" : ready ? "ready-unused" : "blocked",
      registryHash: registry?.registryHash || null, registeredChampionArtifactHash: registry?.championArtifactHash || null,
      loadedArtifactHash: ready ? champion.artifactHash : null, loadedModelHash: ready ? champion.modelHash : null,
      loadedAt, availableAt, contract, contractHash: contract.contractHash,
      inferenceImplementationHash: contract.inferenceImplementationHash, featureSchemaVersion: contract.featureSchemaVersion,
      policyVersion: contract.policyVersion, appliedArtifactHash: applied.length ? champion.artifactHash : null,
      appliedMatches: applied.length, appliedAt: applied.length ? applied.map(row => row.appliedAt).sort().at(-1) : null,
      attemptedMatches: attempts.size, inferredMatches: attemptRows.filter(row => row.applied).length, blockers,
      approvalEvidenceHash: approval?.contentHash || null, sourceEvaluationHash: approval?.evaluationHash || null,
      formalGate: formalGate ? { eligible: formalGate.eligible, selectedMatchesChampion: formalGate.selectedMatchesChampion,
        status: formalGate.gate.status, eligibleScope: formalGate.gate.eligibleScope, blockers: formalGate.blockers } : null,
    });
  };
  const persist = () => { const value = summary(); writePrivateJson(statusFile, value, storeDir); return value; };
  return { apply, observePublished, summary, persist, contract: clone(contract) };
};

module.exports = {
  RUNTIME_VERSION, RUN_VERSION, BACKTEST_RUN_VERSION, APPROVAL_EVIDENCE_VERSION, CONTRACT_VERSION, installedRuntimeContract,
  verifyRuntimeRegistry, validateChampion, createModelLearningRuntime, sealLearningSummary,
  verifyLearningSummary, privateArtifactPath, writePrivateJson, evaluateFormalProductionGate,
  approvalEvidencePath, writeApprovalEvidence,
  publicLearningEvaluation,
};
