"use strict";
// Synthetic integrity fixtures only. No generated result is production evidence.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const p = require("../scripts/modelLearningProspective.cjs");
const l = require("../scripts/candidateProspectiveLedger.cjs");
const r = require("../scripts/residualMarketModel.cjs");
const features = require("../scripts/modelLearningFeatures.cjs");
const { fittedCandidate, contract } = require("./fixtures/model-learning-status.cjs");
const { buildPromotionEvidenceRecord, buildPromotionEvidenceManifest } = require("../src/services/promotionEvidenceManifest.cjs");
const { normalizeMarketSourceProvenance } = require("../src/services/marketSourceProvenance.cjs");
const { createCollectorAttestationTestContext } = require("../scripts/collectorAttestationTestFixture.cjs");
const { buildWalkForwardValidation } = require("../scripts/walkForwardValidation.cjs");
const collectorContext = createCollectorAttestationTestContext({ keyId: "synthetic-residual-prospective-test" });
const PROMOTION_MIN_EVIDENCE_ROWS = 500;
const clone = value => JSON.parse(JSON.stringify(value));
const at = minute => new Date(Date.parse("2026-07-16T03:00:00.000Z") + minute * 60000).toISOString();
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "residual-prospective-synthetic-"));
// The following synthetic evidence/snapshot constructors are shared with the
// existing promotion and prospective verifier fixtures; the builders validate
// their complete records. Their data is never written outside a test temp dir.
const syntheticWalkForwardRows = (count) => {
  const start = Date.parse("2025-01-01T00:00:00.000Z");
  return Array.from({ length: count }, (_, index) => {
    const kickoff = start + index * 24 * 60 * 60 * 1000;
    const actual = ["1", "X", "2"][index % 3];
    const triplet = (confidence) => ({
      "1": actual === "1" ? confidence : (1 - confidence) / 2,
      X: actual === "X" ? confidence : (1 - confidence) / 2,
      "2": actual === "2" ? confidence : (1 - confidence) / 2,
    });
    return {
      sourceMatchId: `promotion-wf-${index + 1}`,
      kickoffTime: new Date(kickoff).toISOString(),
      forecastTime: new Date(kickoff - 2 * 60 * 60 * 1000).toISOString(),
      resultObservedAt: new Date(kickoff + 3 * 60 * 60 * 1000).toISOString(),
      actual,
      marketProbabilities: triplet(0.55),
      modelProbabilities: triplet(0.64),
    };
  });
};

const syntheticWalkForwardValidation = (count = 320) => {
  const rows = syntheticWalkForwardRows(count);
  return buildWalkForwardValidation({
    rows,
    candidates: [{
      id: "promotion-real-builder-model",
      role: "shadow-model-candidate",
      weights: { market: 0.9, model: 0.1 },
      featureSet: ["sporttery-market", "independent-model"],
      rowsForValidation: rows.map((row) => ({
        ...row,
        probabilities: row.modelProbabilities,
      })),
    }],
  });
};

const syntheticPromotionEvidenceAudit = (count = PROMOTION_MIN_EVIDENCE_ROWS) => {
  const records = Array.from({ length: Math.max(1, count) }, (_, index) => {
    const sourceCycleId = `promotion-cycle-${index + 1}`;
    const observedAt = "2026-07-15T00:00:00.000Z";
    const receivedAt = "2026-07-15T00:01:00.000Z";
    const baseModelGeneratedAt = "2026-07-15T00:02:00.000Z";
    const unifiedPosteriorGeneratedAt = "2026-07-15T00:03:00.000Z";
    const capturedAt = "2026-07-15T00:04:00.000Z";
    const decisionAt = "2026-07-15T00:05:00.000Z";
    const cutoffTime = "2026-07-15T01:00:00.000Z";
    const kickoffTime = "2026-07-15T02:00:00.000Z";
    const odds = { "1": 2.1, X: 3.2, "2": 3.4 };
    const probabilities = { "1": 0.48, X: 0.28, "2": 0.24 };
    const sourceMatchId = `promotion-source-${index + 1}`;
    const marketProvenance = collectorContext.buildSignedMarketProvenance({
      poolCode: "HAD",
      sourceMatchId,
      odds,
      handicapLine: 0,
      sourceUrl: "https://webapi.sporttery.cn/gateway/model-promotion-fixture.qry",
      providerObservedAt: observedAt,
      sourceTiming: {
        sourceCycleId,
        requestedAt: "2026-07-14T23:59:00.000Z",
        receivedAt,
        sourceRequest: { method: "GET", page: 1, role: "model-promotion-fixture" },
        httpStatus: 200,
        rawSha256: "a".repeat(64),
        rawBytes: 2048 + index,
      },
    });
    const normalizedMarketProvenance = normalizeMarketSourceProvenance(
      marketProvenance,
      { trustRegistry: collectorContext.registry },
    );
    const decisionSnapshot = {
      version: "candidate-decision-snapshot-v2",
      sourceCycleId,
      policyVersion: "multi-factor-market-evidence-v2",
      modelVersion: "residual-market-softmax-v1",
      calibrationVersion: "synthetic-calibration-v1",
      capturedAt,
      decisionAt,
      cutoffTime,
      kickoffTime,
      sourceTimestamps: {
        modelGeneratedAt: unifiedPosteriorGeneratedAt,
        baseModelGeneratedAt,
        unifiedPosteriorGeneratedAt,
        hadObservedAt: observedAt,
        hadReceivedAt: receivedAt,
      },
      markets: {
        HAD: {
          observedAt,
          receivedAt,
          line: 0,
          odds,
          provenance: marketProvenance,
          provenanceHash: marketProvenance.hash,
        },
      },
      probabilities: { HAD: probabilities },
      clockAudit: {
        version: "decision-clock-audit-v1",
        eligible: true,
        blockers: [],
        sourceCycleId,
        capturedAt,
        decisionAt,
        cutoffTime,
        kickoffTime,
        modelGeneratedAt: unifiedPosteriorGeneratedAt,
        baseModelGeneratedAt,
        unifiedPosteriorGeneratedAt,
        markets: {
          HAD: {
            observedAt,
            receivedAt,
            sourceCycleId,
            provenanceHash: marketProvenance.hash,
            provenanceEligible: true,
          },
        },
      },
    };
    return buildPromotionEvidenceRecord({
      identity: {
        matchId: `promotion-match-${index + 1}`,
        sourceMatchId,
        eventVersion: kickoffTime,
        market: "HAD",
        handicapLine: 0,
      },
      clocks: {
        capturedAt,
        decisionAt,
        cutoffTime,
        kickoffTime,
        modelGeneratedAt: unifiedPosteriorGeneratedAt,
        oddsObservedAt: observedAt,
        oddsReceivedAt: receivedAt,
        resultObservedAt: "2026-07-15T05:00:00.000Z",
        resultObservationSource: "sporttery-final-feed",
        resultObservationFallback: false,
      },
      provenance: {
        snapshotVersion: "candidate-decision-snapshot-v2",
        policyVersion: "multi-factor-market-evidence-v2",
        modelVersion: "residual-market-softmax-v1",
        calibrationVersion: "synthetic-calibration-v1",
        sourceCycleId,
        phase: "final",
        marketProvenanceVersion: normalizedMarketProvenance.version,
        marketProvenanceHash: normalizedMarketProvenance.hash,
        collectorAttestationKeyId: normalizedMarketProvenance.strict.collectorAttestationKeyId,
        collectorAttestationKeyFingerprint: normalizedMarketProvenance.strict.collectorAttestationKeyFingerprint,
        collectorAttestationCommitmentHash: normalizedMarketProvenance.strict.collectorAttestationCommitmentHash,
        marketExtractionHash: normalizedMarketProvenance.extraction.hash,
        collectorTrustBoundary: normalizedMarketProvenance.strict.trustBoundary,
      },
      decisionClockAuditEligible: true,
      decisionSnapshot,
      featureSnapshot: { version: "synthetic-feature-snapshot-v1", sourceCycleId },
      odds,
      probabilities,
      result: {
        official: true,
        trusted: true,
        provider: "sporttery",
        provenanceValidated: true,
        eventVersion: kickoffTime,
        eventVersionConsistent: true,
        status: "FINISHED",
        scoreHome: 2,
        scoreAway: 1,
        outcomeCode: "1",
        source: "sporttery",
      },
    });
  });
  const manifest = buildPromotionEvidenceManifest(records, {
    generatedAt: "2026-07-16T02:45:00.000Z",
  });
  return {
    version: "promotion-evidence-audit-v2",
    generatedAt: manifest.generatedAt,
    records,
    manifest,
    summary: {
      eligibleRows: manifest.eligibleRows,
      conflictingDuplicateKeys: manifest.conflictingDuplicateKeys,
      manifestPromotionEligible: manifest.promotionEligible,
    },
  };
};

const strictSnapshot = ({
  sourceMatchId,
  kickoffTime,
  capturedAt,
  firstSeenAt = capturedAt,
  receivedAt = capturedAt,
  clockEligible = true,
  withAttestation = true,
  withFeatureSnapshot = true,
}) => ({
  sourceMatchId,
  matchId: `sporttery_${sourceMatchId}`,
  kickoffTime,
  capturedAt,
  firstSeenAt,
  phase: "final",
  sourceCycleId: `cycle-${sourceMatchId}`,
  modelGeneratedAt: capturedAt,
  policyVersion: "prediction-policy-test-v1",
  promptVersion: "prediction-prompt-test-v1",
  modelVersion: "prediction-model-test-v1",
  calibrationVersion: "prediction-calibration-test-v1",
  best: {
    tipCode: "1",
    oddsPoolCode: "HAD",
    odds: 1.8,
    recommendationAction: "reference",
  },
  oneXTwo: {
    tipCode: "1",
    oddsPoolCode: "HAD",
    odds: 1.8,
    recommendationAction: "reference",
  },
  featureSnapshot: withFeatureSnapshot ? {
    version: "prediction-feature-snapshot-test-v1",
    capturedAt,
    modelGeneratedAt: capturedAt,
    sourceCycleId: `cycle-${sourceMatchId}`,
    modelVersion: "prediction-model-test-v1",
    calibrationVersion: "prediction-calibration-test-v1",
    modelInputs: {
      market: { home: 0.510729613734, draw: 0.270386266094, away: 0.218884120172 },
      form: { home: 1.8, away: 1.1 },
    },
  } : null,
  decisionSnapshot: {
    version: "candidate-decision-snapshot-v2",
    sourceMatchId,
    matchId: `sporttery_${sourceMatchId}`,
    kickoffTime,
    capturedAt,
    decisionAt: capturedAt,
    sourceCycleId: `cycle-${sourceMatchId}`,
    policyVersion: "prediction-policy-test-v1",
    promptVersion: "prediction-prompt-test-v1",
    modelVersion: "prediction-model-test-v1",
    calibrationVersion: "prediction-calibration-test-v1",
    sourceTimestamps: {
      modelGeneratedAt: capturedAt,
    },
    clockAudit: {
      version: "decision-clock-audit-v1",
      eligible: clockEligible,
      blockers: clockEligible ? [] : ["synthetic-clock-failure"],
    },
    probabilities: {
      HAD: { "1": 0.59, X: 0.25, "2": 0.16 },
      HHAD: {
        line: -1,
        outcomes: { "1": 0.39, X: 0.31, "2": 0.3 },
      },
    },
    markets: {
      HAD: {
        odds: { "1": 1.8, X: 3.4, "2": 4.2 },
        marketProbabilities: {
          "1": 0.510729613734,
          X: 0.270386266094,
          "2": 0.218884120172,
        },
        observedAt: receivedAt,
        receivedAt,
        provenanceHash: withAttestation ? "4".repeat(64) : null,
        provenance: withAttestation ? {
          hash: "4".repeat(64),
          strict: {
            collectorAttestationKeyId: "collector-a",
            collectorAttestationCommitmentHash: "5".repeat(64),
            trustedCollectorCount: 2,
          },
          extraction: { hash: "6".repeat(64) },
        } : null,
      },
      HHAD: {
        line: -1,
        odds: { "1": 2.45, X: 3.5, "2": 2.35 },
        marketProbabilities: {
          "1": 0.364623739333,
          X: 0.255236617533,
          "2": 0.380139643134,
        },
        observedAt: receivedAt,
        receivedAt,
        provenanceHash: withAttestation ? "7".repeat(64) : null,
        provenance: withAttestation ? {
          hash: "7".repeat(64),
          strict: {
            collectorAttestationKeyId: "collector-a",
            collectorAttestationCommitmentHash: "5".repeat(64),
            trustedCollectorCount: 2,
          },
          extraction: { hash: "8".repeat(64) },
        } : null,
      },
    },
    exposure: {
      shadowTracks: {
        HHAD_COMPANION: {
          selection: {
            code: "1",
            handicapLine: -1,
            odds: 2.45,
            modelProbability: 0.39,
            marketProbability: 0.364623739333,
          },
        },
      },
    },
  },
});

const match = ({
  sourceMatchId,
  kickoffTime,
  leagueName = "  测试   联赛  ",
  buyEndTime = null,
  cutoffTime = null,
  predictionCutoffTime = null,
  status = "SCHEDULED",
  scoreHome = null,
  scoreAway = null,
  trustedResult = true,
}) => ({
  id: `sporttery_${sourceMatchId}`,
  sourceMatchId,
  leagueName,
  kickoffTime,
  buyEndTime,
  cutoffTime,
  predictionMeta: predictionCutoffTime ? { cutoffTime: predictionCutoffTime } : undefined,
  status,
  scoreHome,
  scoreAway,
  resultObservedAt: status === "FINISHED"
    ? new Date(Date.parse(kickoffTime) + 2 * 60 * 60_000).toISOString()
    : null,
  resultProvenance: status === "FINISHED" ? {
    official: trustedResult,
    trusted: trustedResult,
    provider: trustedResult ? "sporttery" : "unknown",
    observedAt: new Date(Date.parse(kickoffTime) + 2 * 60 * 60_000).toISOString(),
    eventVersion: kickoffTime,
  } : null,
});

const fitted = fittedCandidate();
const evaluation = { ...fitted.evaluation, modelLearningContract: contract,
  sample: { marketBaselineRows: 510, probabilityRows: 510 },
  inputAudit: { ok: true, promotionEligible: true, violationCount: 0 },
  walkForwardValidation: syntheticWalkForwardValidation(),
  promotionEvidenceAudit: syntheticPromotionEvidenceAudit(),
  modelLearningExecution: { executionId: "synthetic-first", trained: true,
    modelHash: fitted.candidate.modelHash, fitCount: 7 },
  recommendationSelection: { gate: { eligible: true }, productionValidation: {
    eligible: true, samePolicyImplementation: true, validatedMarkets: ["HAD", "HHAD"],
    perMarket: Object.fromEntries(["HAD", "HHAD"].map(market => [market, {
      status: "validated", productionPolicyReplay: true, minimumRows: 100,
      sameSnapshotModelMarketRows: 100, exactReplayRows: 100,
    }])),
  } },
};
const oosRows = fitted.evaluation.residualMarketWalkForward._oosRows;
let prepared, storeDir, frozenRegistry, candidate;
test("real fold predictions nominate one fitted candidate without approving future evidence", () => {
  storeDir = temp();
  const nomination = p.nominationFromEvaluation({ evaluation, contract, evaluatedAt: at(0), oosRows });
  assert.equal(nomination.eligible, true, JSON.stringify(nomination.blockers));
  assert.ok(nomination.robustness.selectedCandidate.bootstrap.rows >= 500);
  prepared = p.prepareModelLearningProspective({ storeDir, evaluation, contract, evaluatedAt: at(0), oosRows });
  frozenRegistry = JSON.parse(fs.readFileSync(prepared.registryFile, "utf8"));
  candidate = prepared.evaluation.shadowCandidates.bestCandidate;
  assert.equal(l.verifyRegistry(frozenRegistry).valid, true);
  assert.equal(prepared.summary.status, "collecting");
  assert.equal(prepared.summary.formalPromotionEligible, false);
  assert.equal(prepared.summary.onlineEffect, false);
  assert.equal(prepared.summary.audit.cohort.formal.settled, 0);
  assert.deepEqual(prepared.summary.thresholds, { minimumFormalSettled: 500, windows: 6,
    windowDays: 30, minimumRowsPerWindow: 50, requiredWinningWindows: 5 });
  assert.equal(fs.statSync(prepared.registryFile).mode & 0o777, 0o600);
});

function futureSnapshot(overrides = {}) {
  const snapshot = strictSnapshot({ sourceMatchId: "future-residual", kickoffTime: at(120), capturedAt: at(90), ...overrides });
  const d = snapshot.decisionSnapshot, market = features.marketTriplet(d.markets.HAD.odds);
  const input = { version: features.FEATURE_INPUT_VERSION, sourceMatchId: d.sourceMatchId,
    matchId: d.matchId, kickoffTime: d.kickoffTime, forecastTime: d.decisionAt,
    baseModelGeneratedAt: d.decisionAt, currentModelObservedAt: d.decisionAt,
    currentModelProbabilities: d.probabilities.HAD, marketProbabilities: market,
    marketProvenanceHash: d.markets.HAD.provenanceHash, marketObservedAt: d.decisionAt,
    marketReceivedAt: d.decisionAt, historicalModelObservedAt: at(-10),
    historicalModelProbabilities: { "1": 0.48, X: 0.28, "2": 0.24 },
    historicalFeatureSnapshot: { trainingMatches: 24, latestResultObservedAt: at(-10),
      cutoffPolicy: "trusted resultObservedAt only", resultTimeSources: { explicit: 24, kickoffPlusThreeHours: 0 } },
  };
  const body = { version: features.INPUT_ENVELOPE_VERSION, capturedAt: input.forecastTime,
    contractHash: contract.contractHash, inferenceImplementationHash: contract.inferenceImplementationHash,
    inputHash: r.stableHash(input), input };
  d.residualLearningInput = { ...body, contentHash: r.stableHash(body) };
  return snapshot;
}
function capture(snapshot = futureSnapshot()) {
  const m = match({ sourceMatchId: "future-residual", kickoffTime: at(120) });
  return l.updateCandidateProspectiveLedger({ priorRegistry: frozenRegistry, candidates: [], selectedCandidate: null,
    matches: [m], snapshots: [snapshot], evaluatedAt: at(112), trustedCollectorCount: 2 });
}

test("future frozen input produces a replayable shadow prediction then an exact official settlement", () => {
  const update = capture();
  assert.equal(update.chainValid, true, JSON.stringify(update.blockers));
  const ledger = update.registry.ledgers.at(-1), decision = ledger.events.find(event => event.type === "decision");
  assert.ok(decision, JSON.stringify(ledger.events.at(-1)));
  assert.equal(l.atomicDecisionRecordBlockers(decision, ledger.header.candidateDefinition).length, 0);
  assert.deepEqual(decision.probabilities, p.quantizedPrediction(candidate.residualProspective.artifact.model,
    decision.residualForecast.decision.residualLearningInput.input));
  assert.equal(decision.onlineEffect, false);
  assert.equal(update.audit.formalPromotionEligible, false);
  const settled = l.settleCandidateProspectiveRegistry({ priorRegistry: update.registry,
    matches: [match({ sourceMatchId: "future-residual", kickoffTime: at(120), status: "FINISHED", scoreHome: 2, scoreAway: 1 })],
    evaluatedAt: at(250) });
  assert.equal(settled.chainValid, true);
  assert.equal(settled.audit.cohort.formal.settled, 1);
  assert.equal(settled.audit.formalPromotionEligible, false);
  assert.deepEqual(settled.registry.ledgers.at(-1).events.find(event => event.type === "decision"), decision);
});

test("old or late inputs, wrong identity and model contract cannot be backfilled", () => {
  for (const mutate of [
    s => { delete s.decisionSnapshot.residualLearningInput; },
    s => { s.residualLearningInput = s.decisionSnapshot.residualLearningInput; delete s.decisionSnapshot.residualLearningInput; },
    s => { s.firstSeenAt = at(113); },
    s => { s.decisionSnapshot.residualLearningInput.input.sourceMatchId = "different-event"; },
    s => { s.decisionSnapshot.residualLearningInput.input.historicalModelObservedAt = at(119); },
    s => { s.decisionSnapshot.residualLearningInput.contractHash = "b".repeat(64); },
  ]) {
    const snapshot = futureSnapshot(); mutate(snapshot);
    const update = capture(snapshot), events = update.registry.ledgers.at(-1).events;
    assert.equal(events.some(event => event.type === "decision"), false);
    assert.equal(events.at(-1).type, "exclusion");
    assert.equal(update.audit.formalPromotionEligible, false);
  }
  const before = futureSnapshot({ capturedAt: at(-1) });
  assert.equal(capture(before).registry.ledgers.at(-1).events.some(event => event.type === "decision"), false);
});

test("changing output and recomputing ordinary hashes cannot bypass frozen-model replay", () => {
  const decision = clone(capture().registry.ledgers.at(-1).events.find(event => event.type === "decision"));
  decision.probabilities = { "1": 0.1, X: 0.2, "2": 0.7 };
  decision.residualForecast.probabilities = decision.probabilities;
  const { contentHash, ...body } = decision.residualForecast;
  decision.residualForecast.contentHash = r.stableHash(body);
  decision.atomicDecisionHash = l.atomicDecisionHashFor(decision);
  assert.ok(l.atomicDecisionRecordBlockers(decision).includes("residual-forecast-prediction-replay-mismatch"));
  const other = clone(candidate); other.residualProspective.artifact.model.parameters.bias["1"] += 1;
  assert.ok(p.artifactBlockers(other.residualProspective).length);
  assert.notEqual(l.buildCandidateCommitment(candidate).candidateSpecHash, l.buildCandidateCommitment(other).candidateSpecHash);
});

test("a later newly fitted candidate cannot replace the active trial or borrow its evidence", () => {
  const changed = clone(evaluation); changed.generatedAt = at(5);
  changed.residualMarketWalkForward = fittedCandidate(0.9).evaluation.residualMarketWalkForward;
  changed.modelLearningExecution = { executionId: "synthetic-new-fit", trained: true, fitCount: 7,
    modelHash: changed.residualMarketWalkForward.finalCandidate.modelHash };
  const next = p.prepareModelLearningProspective({ storeDir, evaluation: changed, contract, evaluatedAt: at(5), oosRows: [] });
  assert.equal(next.summary.ledgerId, prepared.summary.ledgerId);
  assert.equal(next.summary.artifactHash, prepared.summary.artifactHash);
  assert.deepEqual(next.evaluation.modelLearningExecution, changed.modelLearningExecution);
  assert.equal(next.evaluation.activationCandidate.fittedInCurrentExecution, false);
  assert.equal(next.summary.formalPromotionEligible, false);
});

test("insufficient or fabricated retrospective evidence never freezes a permanent trial", () => {
  for (const mutate of [
    e => { delete e.promotionEvidenceAudit.records; },
    e => { e.inputAudit.violationCount = 1; },
    e => { e.recommendationSelection.productionValidation.perMarket.HHAD.exactReplayRows = 99; },
    e => { e.residualMarketWalkForward.aggregate.rows = 120; },
    e => { e.residualMarketWalkForward.folds.length = 5; },
  ]) {
    const bad = clone(evaluation); mutate(bad);
    const dir = temp();
    const result = p.prepareModelLearningProspective({ storeDir: dir, evaluation: bad, contract, evaluatedAt: at(0), oosRows });
    assert.equal(result.summary.status, "waiting-for-retrospective-evidence");
    assert.equal(fs.existsSync(result.registryFile), false);
  }
  const result = p.nominationFromEvaluation({ evaluation, contract, evaluatedAt: at(0), oosRows: [] });
  assert.ok(result.blockers.includes("residual-nomination-original-oos-rows-missing"));
});

test("public summaries remove private fitted models from all candidate and inventory paths", () => {
  const safe = p.publicModelLearningProspectiveEvaluation(prepared.evaluation);
  for (const row of [safe.shadowCandidates.bestCandidate, safe.shadowCandidates.bestModelCandidate,
    ...safe.shadowCandidates.candidates, ...safe.shadowCandidates.robustness.family.inventory]) {
    assert.equal(row.residualProspective?.artifact, undefined);
    if (row.residualProspective) assert.equal(row.residualProspective.privateArtifact, true);
  }
  assert.equal(JSON.stringify(safe.shadowCandidates).includes('"parameters"'), false);
});

test("private prospective definition preserves exact optimizer Champion identity but cannot approve unobserved evidence", () => {
  const reg = require("../scripts/modelLearningRegistry.cjs");
  const runtime = require("../scripts/modelLearningRuntime.cjs");
  const value = prepared.evaluation;
  const artifact = reg.buildCandidateFromEvaluation(value, contract);
  const tentative = reg.applyLearningCandidate({ registry: reg.createLearningRegistry({ createdAt: at(0) }),
    candidate: artifact, evaluation: value, productionContract: contract, at: at(5),
    actor: { type: "automation", id: "synthetic-binding-check" } });
  const full = runtime.evaluateFormalProductionGate(value, tentative.registry, { checkedAt: at(6) });
  assert.equal(full.selectedMatchesChampion, true);
  assert.equal(full.gate.modelSignal.championIdentityMatched, true);
  assert.equal(full.eligible, false);
  assert.ok(full.blockers.includes("shadow-candidate-prospective-confirmation-missing"));
});

test("residual semantics are isolated from legacy evaluators and capture detects residual drift", () => {
  const legacy = { id: "market-temperature-1_25", role: "shadow-feature-candidate",
    featureSet: ["sporttery-market", "temperature-calibration"], weights: { market: 1, model: 0, temperature: 1.25 } };
  assert.deepEqual(l.candidateEvaluatorSemanticHashes(), l.candidateEvaluatorSemanticHashes(legacy));
  assert.equal(Object.hasOwn(l.candidateEvaluatorSemanticHashes(legacy), "frozen-residual-prospective"), false);
  const current = frozenRegistry.ledgers.at(-1);
  const { implementationDrift } = require("../scripts/captureCandidateProspectiveDeadline.cjs");
  assert.deepEqual(implementationDrift(current), []);
  const changed = clone(current); changed.header.candidateImplementation.semanticHashes["frozen-residual-prospective"] = "0".repeat(64);
  assert.ok(implementationDrift(changed).includes("semantic-hash-mismatch:frozen-residual-prospective"));
});

test("contract drift retires the old trial and starts only a newly qualified revision", () => {
  const dir = temp();
  const first = p.prepareModelLearningProspective({ storeDir: dir, evaluation, contract, evaluatedAt: at(0), oosRows });
  const before = JSON.parse(fs.readFileSync(first.registryFile, "utf8")).ledgers[0];
  const nextContract = { ...contract, inferenceImplementationHash: "c".repeat(64), contractHash: "d".repeat(64) };
  const nextEvaluation = { ...clone(evaluation), modelLearningContract: nextContract, generatedAt: at(5) };
  const second = p.prepareModelLearningProspective({ storeDir: dir, evaluation: nextEvaluation, contract: nextContract,
    evaluatedAt: at(5), oosRows });
  const registry = JSON.parse(fs.readFileSync(second.registryFile, "utf8"));
  assert.notEqual(second.summary.ledgerId, first.summary.ledgerId);
  assert.notEqual(second.summary.artifactHash, first.summary.artifactHash);
  assert.deepEqual(registry.ledgers[0].events.slice(0, before.events.length), before.events);
  assert.equal(registry.ledgers[0].events.at(-1).type, "retirement");
  assert.equal(second.summary.audit.cohort.formal.settled, 0);
  assert.equal(second.summary.formalPromotionEligible, false);
});

test("unobserved trial windows keep A; a completed failed trial can nominate qualified B without transferring evidence", () => {
  const dir = temp(), fitB = fittedCandidate(0.9);
  const first = p.prepareModelLearningProspective({ storeDir: dir, evaluation, contract, evaluatedAt: at(0), oosRows });
  const fresh = { ...clone(evaluation), residualMarketWalkForward: fitB.evaluation.residualMarketWalkForward,
    generatedAt: at(60 * 24 * 29) };
  const waiting = p.prepareModelLearningProspective({ storeDir: dir, evaluation: fresh, contract,
    evaluatedAt: fresh.generatedAt, oosRows: fitB.evaluation.residualMarketWalkForward._oosRows });
  assert.equal(waiting.summary.ledgerId, first.summary.ledgerId);
  fresh.generatedAt = at(60 * 24 * 181);
  const next = p.prepareModelLearningProspective({ storeDir: dir, evaluation: fresh, contract,
    evaluatedAt: fresh.generatedAt, oosRows: fitB.evaluation.residualMarketWalkForward._oosRows });
  const saved = JSON.parse(fs.readFileSync(next.registryFile, "utf8"));
  assert.notEqual(next.summary.ledgerId, first.summary.ledgerId);
  assert.equal(saved.ledgers[0].events.at(-1).reason, "residual-prospective-observed-trial-complete-without-promotion");
  assert.equal(next.summary.audit.cohort.formal.settled, 0);
  assert.equal(next.summary.formalPromotionEligible, false);
  assert.equal(saved.ledgers[1].header.frozenAt, fresh.generatedAt);
});
