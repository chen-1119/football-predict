"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildFixedMarketHoldout, summarizeProbabilityRows } = require("../scripts/walkForwardValidation.cjs");

const fixture = (n, overrides = {}) => {
  const t = Date.UTC(2026, 0, 1 + n);
  return {
    matchId: String(n), sourceMatchId: "event-" + n,
    strictDecisionClockEligible: true, promotionAudit: { eligible: true },
    resultObservationPromotionEligible: true, resultObservationFallback: false,
    strictDecisionAt: new Date(t).toISOString(), kickoffTime: new Date(t + 3600_000).toISOString(),
    resultObservedAt: new Date(t + 4 * 3600_000).toISOString(),
    strictModelProbabilities: { 1: .8, X: .1, 2: .1 },
    strictMarketProbabilities: { 1: .4, X: .4, 2: .2 },
    actual: "1", ...overrides,
  };
};
const fixtures = count => Array.from({ length: count }, (_, i) => fixture(i));

test("same held-out events and fixed weights for model, market and candidate", () => {
  const rows = fixtures(200);
  const result = buildFixedMarketHoldout(rows);
  assert.equal(result.status, "research-only");
  assert.equal(result.onlineEffect, "none");
  assert.equal(result.promotionEligible, false);
  assert.equal(result.sample.referenceRows, 160);
  assert.equal(result.sample.holdoutRows, 40);
  for (const metric of Object.values(result.holdout)) assert.equal(metric.rows, 40);
  assert.deepEqual(result.holdout.candidate, summarizeProbabilityRows(rows.slice(160).map(({ actual }) => ({
    probabilities: { 1: .5, X: .325, 2: .175 }, actual,
  }))));
  assert.ok(result.holdout.candidateVsModel.brierImprovement < 0);
  assert.ok(result.holdout.candidateVsMarket.logLossImprovement > 0);
  assert.deepEqual(buildFixedMarketHoldout([...rows].reverse()), result);
});

test("outcomes cannot move the cutoff or tune the candidate; ignore mutable probabilities", () => {
  const rows = fixtures(200);
  const before = buildFixedMarketHoldout(rows);
  const after = buildFixedMarketHoldout(rows.map((row, i) => ({
    ...row, actual: i < 160 ? "2" : row.actual, probabilities: { 1: 0, X: 0, 2: 1 },
    marketProbabilities: { 1: 0, X: 0, 2: 1 }, closingMarketProbabilities: { 1: 0, X: 0, 2: 1 },
  })));
  assert.deepEqual(after, before);
  const flipped = buildFixedMarketHoldout(rows.map(row => ({ ...row, actual: "2" })));
  assert.deepEqual(flipped.protocol, before.protocol);
  assert.deepEqual(flipped.sample, before.sample);
  assert.notEqual(flipped.holdout.candidate.logLoss, before.holdout.candidate.logLoss);
});

test("use Beijing decision days in mixed time zones and purge unsettled reference outcomes", () => {
  const rows = fixtures(10);
  rows[7].strictDecisionAt = "2026-01-07T17:00:00.000Z";
  rows[8].strictDecisionAt = "2026-01-08T22:00:00+08:00";
  rows[6].resultObservedAt = rows[7].strictDecisionAt;
  const result = buildFixedMarketHoldout(rows);
  assert.equal(result.sample.cutoffDay, "2026-01-08");
  assert.equal(result.sample.holdoutRows, 3);
  assert.equal(result.sample.holdoutDays, 2);
  assert.equal(result.sample.referenceRows, 6);
  assert.equal(result.sample.overlappingResultsExcluded, 1);
  assert.equal(result.status, "insufficient-sample");
  assert.deepEqual(result.blockers, ["reference-sample-small", "holdout-sample-small"]);
});

test("reject unknown identity, duplicate events, stale clocks and missing paired evidence", () => {
  const result = buildFixedMarketHoldout([
    fixture(0, { matchId: null, sourceMatchId: null }),
    fixture(1), fixture(1, { actual: "X" }),
    fixture(2, { strictDecisionAt: fixture(2).kickoffTime }),
    fixture(3, { resultObservedAt: null }),
    fixture(4, { strictDecisionClockEligible: false }),
    fixture(5, { resultObservationFallback: true }),
    fixture(6, { promotionAudit: { eligible: false } }),
    fixture(7, { strictMarketProbabilities: null }),
    fixture(8, { strictModelProbabilities: { 1: .5, X: .5, 2: -1 } }),
    fixture(9, { actual: null }),
  ]);
  assert.deepEqual(result.sample.excluded, {
    ineligible: 3, identity: 1, duplicate: 2, clock: 2, probabilities: 2, result: 1,
  });
  assert.deepEqual(result.holdout.market, { rows: 0, brier: null, logLoss: null, accuracy: null });
  assert.equal(result.holdout.candidateVsMarket.logLossImprovement, null);
  assert.equal(result.holdout.candidateVsModel.brierImprovement, null);
  assert.deepEqual(result.holdout, buildFixedMarketHoldout([]).holdout);
});
