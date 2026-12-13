"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const test = require("node:test");
const vm = require("node:vm");
const { createModelInputCollector, payloadRowKey } = require("../scripts/modelInputRows.cjs");
const decision = require("../src/services/decisionSnapshot.cjs");

// Evaluate only the pure selectors. Loading the CLI itself starts a backtest.
const source = readFileSync(require.resolve("../scripts/runModelBacktest.cjs"), "utf8");
function section(start, end) {
  const from = source.indexOf("const " + start + " =");
  const to = source.indexOf("const " + end + " =", from + 1);
  assert.ok(from >= 0 && to > from, start);
  return source.slice(from, to);
}
const api = vm.runInNewContext([
  section("probabilityTripletForSnapshot", "topProbabilityCode"),
  section("keyVariantsFor", "promotionProbabilityEligibility"),
  section("findPreMatchSnapshotFor", "PROBABILITY_SELECTION_AUDIT_VERSION"),
  section("findPreMatchDecisionSnapshotFor", "runStrictPromotionCohortSelfTest"),
  "({ buildSnapshotIndex, buildDecisionSnapshotIndex, buildOddsIndex, findLatestOddsBefore,",
  "   findPreMatchSnapshotFor, findPreMatchDecisionSnapshotFor, strictDecisionMarketPair })",
].join("\n"), {
  ...decision,
  ...require("../src/services/probabilityVector.cjs"),
  ...require("../src/services/decisionEventIdentity.cjs"),
  ...require("../src/services/oddsObservationTrail.cjs"),
});

const kickoff = "2026-07-01T12:00:00Z";
const shifted = "2026-07-02T12:00:00Z";
const sameKickoff = "2026-07-01T20:00:00+08:00";
const early = "2026-07-01T09:00:00Z";
const late = "2026-07-01T10:30:00Z";
const match = { id: "sporttery_917", sourceMatchId: "917", kickoffTime: kickoff, eventVersion: kickoff };
function snapshot(capturedAt, outer = {}, inner = {}) {
  const identity = { matchId: match.id, sourceMatchId: match.sourceMatchId, kickoffTime: kickoff };
  return {
    ...identity, phase: "pre", capturedAt, signature: "same", ...outer,
    decisionSnapshot: {
      ...identity, capturedAt, version: decision.DECISION_SNAPSHOT_VERSION,
      cutoffTime: "2026-07-01T11:00:00Z", policyHash: "same",
      probabilities: { HAD: { home: 45, draw: 30, away: 25 } }, ...inner,
    },
  };
}
const pick = rows => api.findPreMatchDecisionSnapshotFor(match, api.buildDecisionSnapshotIndex(rows));
const probability = rows => api.findPreMatchSnapshotFor(match, api.buildSnapshotIndex(rows));
const collect = (rows, preferLatestRows = true) => {
  const collector = createModelInputCollector("prediction_snapshots", { preferLatestRows, maxRowsPerMatch: 2 });
  for (const row of rows) collector.add({ payload: JSON.stringify(row) });
  return collector.finish();
};

test("conflicting envelope or decision never hides a same-event capture, even on a dedupe tie", () => {
  const valid = snapshot(early);
  for (const conflict of [
    { kickoffTime: shifted }, { eventVersion: shifted }, { sourceMatchId: "918" }, { matchId: "unknown_917" },
  ]) {
    for (const wrong of [snapshot(early, conflict), snapshot(early, {}, conflict),
      snapshot(late, conflict), snapshot(late, {}, conflict)]) {
      assert.equal(pick([wrong, valid]).snapshot, valid);
      assert.equal(probability([wrong, valid]).snapshot, valid);
      assert.equal(pick([wrong]), null);
      assert.equal(probability([wrong]), null);
      const retained = collect([wrong, valid]).rows;
      assert.equal(retained.length, 2);
      assert.deepEqual(pick(retained).snapshot, valid);
    }
  }
});

test("official aliases and equivalent kickoff offsets survive, but a newer failed audit cannot be skipped", () => {
  const valid = snapshot(early);
  const alias = { matchId: "fivehundred_917", kickoffTime: sameKickoff, sourceMatchId: 917 };
  const latest = snapshot(late, alias, { ...alias, clockAudit: { eligible: false } });
  const selected = pick([valid, latest]);
  assert.equal(selected.snapshot, latest);
  assert.equal(probability([valid, latest]).snapshot, latest);
  assert.equal(api.strictDecisionMarketPair(selected, match), null);
});

test("a missing kickoff never hides contradictory envelope or decision IDs", () => {
  const valid = snapshot(early);
  for (const conflict of [
    { matchId: "sporttery_918" }, { matchId: "fivehundred_918" }, { matchId: "unknown_917" },
    { matchId: "fivehundred_917", sourceMatchId: undefined }, { sourceMatchId: "918" },
  ]) {
    const partial = { kickoffTime: undefined, ...conflict };
    for (const wrong of [snapshot(late, partial), snapshot(late, {}, partial)]) {
      assert.equal(pick([wrong]), null);
      assert.equal(probability([wrong]), null);
      assert.equal(pick([valid, wrong]).snapshot, valid);
      assert.equal(probability([valid, wrong]).snapshot, valid);
    }
  }
  const alias = { matchId: "fivehundred_917", sourceMatchId: 917, kickoffTime: undefined };
  const latest = snapshot(late, alias, alias);
  const selected = pick([valid, latest]);
  assert.equal(selected.snapshot, latest);
  assert.equal(probability([valid, latest]).snapshot, latest);
  assert.equal(api.strictDecisionMarketPair(selected, match), null);
  assert.equal(latest.decisionSnapshot.kickoffTime, undefined);
});

test("unknown legacy clocks stay diagnostic and no clock is borrowed for promotion", () => {
  const latest = snapshot(late, { kickoffTime: undefined }, { kickoffTime: undefined, capturedAt: undefined });
  const selected = pick([snapshot(early), latest]);
  assert.equal(selected.snapshot, latest);
  assert.equal(api.strictDecisionMarketPair(selected, match), null);
  assert.equal(probability([latest]).snapshot, latest);
  assert.equal(latest.decisionSnapshot.kickoffTime, undefined);
  assert.equal(latest.decisionSnapshot.capturedAt, undefined);
  assert.equal(pick([snapshot(undefined)]), null);
  assert.equal(probability([snapshot(undefined)]), null);
});

test("post-cutoff and review decisions cannot displace an earlier pre-match decision", () => {
  const valid = snapshot(early);
  const postCutoff = snapshot("2026-07-01T11:01:00Z");
  const review = snapshot(late, { phase: "review" });
  const postKickoff = snapshot("2026-07-01T12:01:00Z", { firstSeenAt: late });
  assert.equal(pick([postCutoff, review, postKickoff, valid]).snapshot, valid);
  assert.equal(probability([review, postKickoff, valid]).snapshot, valid);
  assert.equal(probability([snapshot(late, {}, { capturedAt: postKickoff.capturedAt })]), null);
  const legacy = snapshot(undefined, { firstSeenAt: early });
  assert.equal(probability([legacy]).timeMs, Date.parse(early));
});

test("collector separates conflicting events before dedupe and caps equivalent instants together", () => {
  const valid = snapshot(early);
  const other = snapshot(early, { kickoffTime: shifted }, { kickoffTime: shifted });
  const nested = snapshot(early, {}, { kickoffTime: shifted });
  const alias = snapshot(early, { matchId: "fivehundred_917", kickoffTime: sameKickoff, eventVersion: sameKickoff });
  const duplicate = collect([other, nested, valid, alias]);
  assert.equal(duplicate.duplicateRows, 1);
  assert.equal(duplicate.rows.length, 3);
  assert.equal(pick(duplicate.rows).snapshot.kickoffTime, kickoff);
  const excess = [late, "2026-07-01T10:00:00Z", "2026-07-01T09:30:00Z"]
    .map(at => snapshot(at, { kickoffTime: shifted }, { kickoffTime: shifted }));
  for (const latestFirst of [true, false]) {
    const window = collect(latestFirst ? [...excess, valid] : [valid, ...excess.toReversed()], latestFirst);
    assert.equal(window.compactedRows, 1);
    assert.equal(window.rows.length, 3);
    assert.equal(pick(window.rows).snapshot.capturedAt, early);
    assert.ok(window.rows.some(row => row.capturedAt === late));
  }
});

test("official odds use this event only and still wait for the receipt time", () => {
  const odds = {
    sourceMatchId: "917", poolCode: "HAD", kickoffTime: kickoff, stateSignature: "same",
    oddsSource: "sporttery:HAD", oddsSourceMethod: "current",
    oddsSourceUrl: "https://webapi.sporttery.cn/gateway/uniform/football/getMatchListV1.qry",
    odds1: 2, oddsX: 3, odds2: 4, capturedAt: early, oddsReceivedAt: late, sourceCycleId: "cycle",
  };
  const other = { ...odds, kickoffTime: shifted, odds1: 8 };
  assert.notEqual(payloadRowKey(other, "oddsHistory"), payloadRowKey(odds, "oddsHistory"));
  const wrongLegacy = { ...odds, matchId: "sporttery_918", kickoffTime: undefined, odds1: 9 };
  const index = api.buildOddsIndex([wrongLegacy, other, odds, { ...other, oddsReceivedAt: "2026-07-01T11:00:00Z" }]);
  assert.equal(api.findLatestOddsBefore(match, index, Date.parse(late) - 1), null);
  assert.equal(api.findLatestOddsBefore(match, index, Date.parse(late)).row.odds1, 2);
  assert.equal(api.findLatestOddsBefore(match, index, Date.parse(kickoff)).row.odds1, 2);
});
