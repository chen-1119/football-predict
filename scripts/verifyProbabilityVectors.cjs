const assert = require("node:assert/strict");
const {
  probabilityTripletFromFinal: read,
  probabilityTripletFromSignature: signature,
  probabilityPair,
} = require("../src/services/probabilityVector.cjs");
const { buildCandidateDecisionSnapshot, normalizeTriplet } = require("../src/services/decisionSnapshot.cjs");

const expected = { "1": 0.75, X: 0.24, "2": 0.01 };
const fractions = { "1": 0.75, X: 0.245, "2": 0.005 };
for (const value of [
  { home: 75, draw: 24, away: 1 },
  { "1": "75", X: "24", "2": "1" },
  { home: "75", "1": 75, X: 24, away: 1 },
  { home: 0.75, draw: 0.24, away: 0.01 },
  expected,
]) {
  assert.deepEqual(read(Object.freeze(value)), expected);
  assert.deepEqual(normalizeTriplet(value), expected);
}
assert.deepEqual(read({ "1": 75, X: 24.5, "2": 0.5 }), fractions);
assert.deepEqual(signature("legacy|75/24/1"), expected);
assert.deepEqual(signature("legacy|75/24.5/0.5"), fractions);
assert.deepEqual(signature("0/1/0"), { "1": 0, X: 1, "2": 0 });
assert.deepEqual(signature("0/100/0"), { "1": 0, X: 1, "2": 0 });
for (const tail of ["33/33/33", "33/34/34"]) {
  const parsed = signature(tail);
  assert.ok(Math.abs(parsed["1"] - 33 / (tail === "33/33/33" ? 99 : 101)) < 1e-12);
}
for (const tail of ["", "0/0/0", "3/3/4", "75/24/", "75/24/1|bad"]) assert.equal(signature(tail), null);
for (const invalid of [null, undefined, false, true, "", " ", [], {}, "0x1", "NaN", NaN, Infinity, -1, 101]) {
  assert.equal(read({ home: invalid, draw: 25, away: 75 }), null);
  assert.equal(probabilityPair({ a: 100, b: invalid }, "a", "b"), null);
}
for (const invalid of [
  null, {}, { home: 75, draw: 25 }, { home: 75, draw: 24, away: 1, "2": 0.01 },
  { "1": 0.75, X: 0.24, "2": 1 }, { home: 75, draw: 0.24, away: 1 },
  { home: 1.5, draw: 3.2, away: 4.5 }, { odds1: 55, oddsX: 30, odds2: 15 },
]) assert.equal(read(invalid), null);

// Preserve the snapshot's original six-place rounding before and after normalization.
assert.deepEqual(normalizeTriplet({ "1": 0.3333336, X: 0.3333336, "2": 0.3333328 }),
  { "1": 0.333334, X: 0.333334, "2": 0.333333 });
const snapshot = buildCandidateDecisionSnapshot({
  sourceMatchId: "test-probabilities",
  kickoffTime: "2026-07-12T12:00:00.000Z",
  handicapLine: "-1",
  probabilityModel: {
    oneXTwo: { final: { home: 75, draw: 24, away: 1 } },
    handicap: { line: "-1", unifiedPosterior: { home: 75, draw: 24.5, away: 0.5 } },
    goalLines: { over25: 1, under25: 99 },
    bothTeamsToScore: { yes: 99.5, no: 0.5 },
  },
}, "2026-07-12T10:00:00.000Z");
assert.deepEqual(snapshot.probabilities.HAD, expected);
assert.deepEqual(snapshot.probabilities.HHAD.outcomes, fractions);
assert.deepEqual(snapshot.probabilities.GOALS, { over25: 0.01, under25: 0.99 });
assert.deepEqual(snapshot.probabilities.BTTS, { yes: 0.995, no: 0.005 });
console.log("Probability vectors verified: final, signature, HAD, HHAD, GOALS, BTTS");
