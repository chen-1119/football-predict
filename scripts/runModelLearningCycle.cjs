"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  applyLearningCandidate, buildCandidateFromEvaluation, buildLearningEvidenceFromEvaluation,
  createLearningRegistry, sha256, stableStringify,
} = require("./modelLearningRegistry.cjs");
const {
  RUN_VERSION, RUNTIME_VERSION, BACKTEST_RUN_VERSION, installedRuntimeContract,
  verifyRuntimeRegistry, sealLearningSummary, verifyLearningSummary, privateArtifactPath, writePrivateJson,
  evaluateFormalProductionGate, writeApprovalEvidence,
} = require("./modelLearningRuntime.cjs");
const rootDir = path.resolve(__dirname, "..");
const { strictInstant } = require("../src/services/strictInstant.cjs");
const time = value => Date.parse(strictInstant(value) || "");
const digest = value => sha256(stableStringify(value));
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));

const prospectiveSummary = source => source ? {
  version: source.version, status: source.status, frozenAt: source.frozenAt || null,
  artifactHash: source.artifactHash || null, modelHash: source.modelHash || null,
  ledgerId: source.ledgerId || null, candidateRevisionId: source.candidateRevisionId || null,
  formalPromotionEligible: source.formalPromotionEligible === true && source.audit?.chainValid === true,
  chainValid: typeof source.audit?.chainValid === "boolean" ? source.audit.chainValid : null,
  cohort: source.audit?.cohort || null, windows: source.audit?.metrics?.windowEvaluation || null,
  thresholds: source.thresholds || null, blockers: source.blockers || [],
} : null;

const trainingForExecution = ({ evaluation, receipt, executionId, startedAt }) => {
  const unknown = {
    attempted: null, trained: null, status: "unknown", trainingRows: null, newLabels: null,
    fitCount: null, finalFitPerformed: null, labelDataHash: null, backtestExecutionId: executionId || null,
    reasonCodes: ["current-backtest-execution-not-bound"],
  };
  if (!executionId || !verifyLearningSummary(receipt, BACKTEST_RUN_VERSION)
    || receipt.executionId !== executionId || evaluation?.modelLearningExecution?.executionId !== executionId
    || receipt.evaluationHash !== digest(evaluation)
    || receipt.contractHash !== evaluation.modelLearningContract?.contractHash
    || !(time(receipt.startedAt) <= time(receipt.finishedAt))
    || !(time(receipt.finishedAt) <= time(startedAt))) return unknown;
  const execution = evaluation.modelLearningExecution;
  for (const field of ["startedAt", "finishedAt", "trainingAttempted", "fitCount", "trained", "trainingRows",
    "finalFitPerformed", "newLabels", "labelDataHash", "modelHash", "contractHash", "eligibleInputRows"]) {
    if (execution[field] !== receipt[field]) return unknown;
  }
  if (!Number.isSafeInteger(receipt.fitCount) || receipt.fitCount < 0
    || !Number.isSafeInteger(receipt.trainingRows) || receipt.trainingRows < 0
    || receipt.trained !== (receipt.fitCount > 0)
    || receipt.trainingAttempted !== true || typeof receipt.finalFitPerformed !== "boolean"
    || (receipt.finalFitPerformed && !receipt.trained)
    || JSON.stringify(execution.reasonCodes) !== JSON.stringify(receipt.reasonCodes)) return unknown;
  return {
    attempted: receipt.trainingAttempted === true, trained: receipt.trained,
    status: receipt.trained ? "trained" : "blocked", trainingRows: receipt.trainingRows,
    newLabels: receipt.newLabels, fitCount: receipt.fitCount, finalFitPerformed: receipt.finalFitPerformed,
    labelDataHash: receipt.labelDataHash, modelHash: receipt.modelHash,
    backtestExecutionId: executionId, backtestStartedAt: receipt.startedAt, backtestFinishedAt: receipt.finishedAt,
    eligibleInputRows: receipt.eligibleInputRows ?? null,
    reasonCodes: receipt.trained ? [] : [...new Set(receipt.reasonCodes || ["no-fit-completed"])],
  };
};

const main = (env = process.env) => {
  const startedAt = new Date().toISOString();
  const storeDir = path.resolve(env.SERVER_STORE_DIR || path.join(rootDir, "server-data"));
  const artifacts = path.join(storeDir, "model-artifacts");
  const evaluationFile = path.resolve(env.MODEL_LEARNING_EVALUATION_FILE || path.join(artifacts, "evaluation.json"));
  const registryFile = path.resolve(env.MODEL_LEARNING_REGISTRY_FILE || path.join(artifacts, "model-learning-registry.json"));
  const statusFile = path.resolve(env.MODEL_LEARNING_RUN_STATUS_FILE || path.join(artifacts, "model-learning-run.json"));
  const runtimeFile = path.resolve(env.MODEL_LEARNING_RUNTIME_STATUS_FILE || path.join(artifacts, "model-learning-runtime.json"));
  const backtestFile = path.resolve(env.MODEL_BACKTEST_RUN_STATUS_FILE || path.join(artifacts, "model-backtest-run.json"));
  let training = trainingForExecution({ evaluation: null, receipt: null, executionId: null, startedAt });
  try {
    // Public evaluation is a redacted display artifact, never activation input.
    const evaluation = readJson(privateArtifactPath(evaluationFile, storeDir));
    const installed = installedRuntimeContract();
    let runtime = null, backtest = null;
    try { runtime = readJson(privateArtifactPath(runtimeFile, storeDir)); } catch { /* explicit blocker below */ }
    try { backtest = readJson(privateArtifactPath(backtestFile, storeDir)); } catch { /* training stays unknown */ }
    training = trainingForExecution({ evaluation, receipt: backtest,
      executionId: env.MODEL_LEARNING_BACKTEST_EXECUTION_ID || null, startedAt });
    const contractBlockers = [];
    if (!verifyLearningSummary(runtime, RUNTIME_VERSION)
      || !["blocked", "ready-unused", "applied"].includes(runtime.status)
      || digest(runtime.contract) !== digest(installed) || runtime.contractHash !== installed.contractHash
      || !(time(runtime.loadedAt) <= time(runtime.generatedAt))
      || !(time(runtime.generatedAt) <= time(startedAt))) {
      contractBlockers.push("installed-formal-runtime-receipt-missing-or-stale");
    }
    if (!evaluation.modelLearningContract || digest(evaluation.modelLearningContract) !== digest(installed)) {
      contractBlockers.push("backtest-runtime-contract-mismatch");
    }
    const overrideFields = {
      MODEL_LEARNING_PRODUCTION_INFERENCE_HASH: "inferenceImplementationHash",
      MODEL_LEARNING_PRODUCTION_FEATURE_SCHEMA_VERSION: "featureSchemaVersion",
      MODEL_LEARNING_PRODUCTION_POLICY_VERSION: "policyVersion",
    };
    for (const [variable, field] of Object.entries(overrideFields)) {
      if (env[variable] && env[variable] !== installed[field]) contractBlockers.push(`configured-production-${field}-mismatch`);
    }
    // Keep the contract of the execution that fitted the model. Never label an
    // old candidate with the currently installed implementation's hash.
    const candidateContract = evaluation.modelLearningContract || {};
    const productionContract = contractBlockers.length ? {} : installed;
    const registry = fs.existsSync(registryFile)
      ? readJson(privateArtifactPath(registryFile, storeDir)) : createLearningRegistry({ createdAt: startedAt });
    const validation = verifyRuntimeRegistry(registry);
    if (!validation.valid) throw new Error(`model learning registry failed validation: ${validation.errors.join(", ")}`);
    const candidate = buildCandidateFromEvaluation(evaluation, candidateContract);
    const evidence = buildLearningEvidenceFromEvaluation(evaluation, candidateContract);
    const transitionInput = {
      registry, candidate, evaluation: evidence, productionContract, at: new Date().toISOString(),
      actor: { type: "automation", id: env.MODEL_LEARNING_ACTOR_ID || "football-sync-worker" },
    };
    let result = applyLearningCandidate(transitionInput);
    let formalGate = null;
    if (result.decision.status === "promoted") {
      // This tentative transition is in memory only. The historical registry
      // gates are necessary but not sufficient to change live probabilities.
      formalGate = evaluateFormalProductionGate(evaluation, result.registry);
      if (!formalGate.eligible) {
        result = applyLearningCandidate({ ...transitionInput,
          evaluation: { ...evidence, productionPolicyReplayEligible: false,
            formalProductionGate: { eligible: false, blockers: formalGate.blockers } },
        });
      }
    }
    if (!verifyRuntimeRegistry(result.registry).valid) throw new Error("model learning transition failed runtime semantic validation");
    if (result.decision.status === "promoted") {
      // Archive before switching the champion pointer. Subsequent blocked
      // evaluations must not replace the evidence needed to serve or roll back.
      writeApprovalEvidence({ storeDir, candidate, evaluation, evidenceHash: result.decision.evidenceHash });
    }
    if (!result.idempotent) writePrivateJson(registryFile, result.registry, storeDir);
    const status = sealLearningSummary({
      version: RUN_VERSION, startedAt, finishedAt: new Date().toISOString(), status: result.decision.status,
      training, idempotent: result.idempotent, evaluationHash: digest(evaluation),
      prospective: prospectiveSummary(evaluation.modelLearningProspective),
      decision: { at: result.transition.at, status: result.decision.status,
        artifactHash: result.decision.candidateArtifactHash, blockers: result.decision.blockers },
      registry: { registryHash: result.registry.registryHash, championArtifactHash: result.registry.championArtifactHash,
        entries: result.registry.entries.length },
      formalGate: formalGate ? { eligible: formalGate.eligible, status: formalGate.gate.status,
        selectedMatchesChampion: formalGate.selectedMatchesChampion, blockers: formalGate.blockers } : null,
      contractHash: installed.contractHash, reasonCodes: [...new Set([
        ...contractBlockers, ...result.decision.blockers, ...(formalGate?.blockers || []),
      ])],
    });
    writePrivateJson(statusFile, status, storeDir);
    console.log(JSON.stringify({ ok: true, ...status }, null, 2));
    return status;
  } catch (error) {
    const status = sealLearningSummary({
      version: RUN_VERSION, startedAt, finishedAt: new Date().toISOString(), status: "error", training,
      decision: null, registry: null, reasonCodes: [error.code === "ENOENT" ? "private-evaluation-missing" : "learning-cycle-failed"],
    });
    writePrivateJson(statusFile, status, storeDir);
    throw error;
  }
};
if (require.main === module) {
  try { main(); }
  catch (error) { console.error(error?.stack || error?.message || String(error)); process.exitCode = 1; }
}
module.exports = { main, trainingForExecution, prospectiveSummary };
