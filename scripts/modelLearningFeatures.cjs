"use strict";
// Shared by the formal inference adapter and the strict backtest extractor.
// The historical algorithm is the former runModelBacktest implementation.
const { resultObservationForMatch: strictResultObservationForMatch } = require("./asOfResultTimeline.cjs");
const { stableHash } = require("./residualMarketModel.cjs");
const { probabilityTripletFromFinal } = require("../src/services/probabilityVector.cjs");
const { strictInstant } = require("../src/services/strictInstant.cjs");
const strictTime = value => Date.parse(strictInstant(value) || "");
const FEATURE_INPUT_VERSION = "formal-residual-input-v1";
const PREDICTION_RECEIPT_VERSION = "formal-residual-prediction-v1";
const INPUT_ENVELOPE_VERSION = "formal-residual-input-envelope-v1";
const finiteMetric = value => value === null || value === undefined || (typeof value === "string" && !value.trim())
  ? null : Number.isFinite(Number(value)) ? Number(value) : null;
const round = (value, digits = 4) => finiteMetric(value) === null ? null : Number(Number(value).toFixed(digits));
const strictScorePairFor = match => {
  const home = finiteMetric(match?.scoreHome), away = finiteMetric(match?.scoreAway);
  return home !== null && away !== null && Number.isSafeInteger(home) && Number.isSafeInteger(away)
    && home >= 0 && away >= 0 ? { home, away } : null;
};
const normalizeProbabilityTriplet = probabilities => {
  const values = [probabilities?.["1"], probabilities?.X, probabilities?.["2"]].map(finiteMetric);
  if (values.some(value => value === null || value < 0 || value > 1)) return null;
  const total = values.reduce((sum, value) => sum + value, 0);
  return total > 0 ? { "1": values[0] / total, X: values[1] / total, "2": values[2] / total } : null;
};
const blendProbabilityTriplets = (primary, secondary, weight) => {
  const a = normalizeProbabilityTriplet(primary), b = normalizeProbabilityTriplet(secondary);
  return a && b && Number.isFinite(weight) ? normalizeProbabilityTriplet(Object.fromEntries(
    ["1", "X", "2"].map(code => [code, a[code] * weight + b[code] * (1 - weight)]))) : null;
};
const teamKeyFor = (...values) => {
  const value = values.find((item) => String(item || "").trim());
  return String(value || "").normalize("NFKC").trim().toLowerCase();
};

const clampNumber = (value, min, max) => {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.max(min, Math.min(max, number));
};

const scorePairFor = (match) => {
  return strictScorePairFor(match);
};

const emptyTeamStats = () => ({
  matches: 0,
  homeMatches: 0,
  awayMatches: 0,
  goalsFor: 0,
  goalsAgainst: 0,
  homeFor: 0,
  homeAgainst: 0,
  awayFor: 0,
  awayAgainst: 0
});

const createHistoricalModelState = () => ({
  matches: 0,
  homeGoals: 0,
  awayGoals: 0,
  teams: new Map(),
  ratings: new Map(),
  latestResultObservedMs: null,
  explicitResultTimeMatches: 0,
  fallbackResultTimeMatches: 0
});

const ensureHistoricalTeam = (state, key) => {
  if (!state.teams.has(key)) state.teams.set(key, emptyTeamStats());
  return state.teams.get(key);
};

const historicalRatingFor = (state, key) => {
  const rating = Number(state.ratings.get(key));
  return Number.isFinite(rating) ? rating : 1500;
};

const eloWinExpectation = (homeRating, awayRating, homeAdvantage = 65) => {
  return 1 / (1 + (10 ** ((awayRating - homeRating - homeAdvantage) / 400)));
};

const eloProbabilityTriplet = (homeRating, awayRating, homeAdvantage = 65) => {
  const expectedHome = eloWinExpectation(homeRating, awayRating, homeAdvantage);
  const diff = Math.abs((homeRating + homeAdvantage) - awayRating) / 400;
  const draw = clampNumber(0.28 - Math.min(0.12, diff * 0.08), 0.16, 0.3);
  return normalizeProbabilityTriplet({
    "1": expectedHome * (1 - draw),
    X: draw,
    "2": (1 - expectedHome) * (1 - draw)
  });
};

const poissonPmf = (lambda, maxGoals) => {
  const safeLambda = clampNumber(lambda, 0.05, 6);
  const values = [];
  let probability = Math.exp(-safeLambda);
  values.push(probability);
  for (let goals = 1; goals <= maxGoals; goals += 1) {
    probability = (probability * safeLambda) / goals;
    values.push(probability);
  }
  return values;
};

const poissonOutcomeProbabilityTriplet = (homeLambda, awayLambda, maxGoals = 8) => {
  const home = poissonPmf(homeLambda, maxGoals);
  const away = poissonPmf(awayLambda, maxGoals);
  const outcomes = { "1": 0, X: 0, "2": 0 };
  for (let homeGoals = 0; homeGoals <= maxGoals; homeGoals += 1) {
    for (let awayGoals = 0; awayGoals <= maxGoals; awayGoals += 1) {
      const probability = home[homeGoals] * away[awayGoals];
      if (homeGoals > awayGoals) outcomes["1"] += probability;
      else if (homeGoals < awayGoals) outcomes["2"] += probability;
      else outcomes.X += probability;
    }
  }
  return normalizeProbabilityTriplet(outcomes);
};

const smoothedRate = (sum, count, prior, pseudoCount = 6) => {
  const safePrior = Number.isFinite(Number(prior)) && Number(prior) > 0 ? Number(prior) : 1.25;
  return (Number(sum || 0) + safePrior * pseudoCount) / (Number(count || 0) + pseudoCount);
};

const HISTORICAL_RESULT_CUTOFF_POLICY = "Only attributed, non-fallback results with trusted resultObservedAt no later than forecastTime are used; missing observation clocks are excluded.";

const predictHistoricalModels = (state, row) => {
  const homeKey = teamKeyFor(row?.homeTeamName, row?.homeTeamNameEn, row?.homeTeam);
  const awayKey = teamKeyFor(row?.awayTeamName, row?.awayTeamNameEn, row?.awayTeam);
  if (!homeKey || !awayKey || homeKey === awayKey || state.matches < 20) return null;

  const homeStats = state.teams.get(homeKey) || emptyTeamStats();
  const awayStats = state.teams.get(awayKey) || emptyTeamStats();
  const globalHomeGoals = state.matches ? state.homeGoals / state.matches : 1.35;
  const globalAwayGoals = state.matches ? state.awayGoals / state.matches : 1.1;
  const homeAttack = smoothedRate(homeStats.homeFor, homeStats.homeMatches, globalHomeGoals) / globalHomeGoals;
  const awayDefense = smoothedRate(awayStats.awayAgainst, awayStats.awayMatches, globalHomeGoals) / globalHomeGoals;
  const awayAttack = smoothedRate(awayStats.awayFor, awayStats.awayMatches, globalAwayGoals) / globalAwayGoals;
  const homeDefense = smoothedRate(homeStats.homeAgainst, homeStats.homeMatches, globalAwayGoals) / globalAwayGoals;
  const homeLambda = clampNumber(globalHomeGoals * homeAttack * awayDefense, 0.2, 3.8);
  const awayLambda = clampNumber(globalAwayGoals * awayAttack * homeDefense, 0.15, 3.4);
  const homeRating = historicalRatingFor(state, homeKey);
  const awayRating = historicalRatingFor(state, awayKey);
  const eloProbabilities = eloProbabilityTriplet(homeRating, awayRating);
  const poissonProbabilities = poissonOutcomeProbabilityTriplet(homeLambda, awayLambda);
  const historicalBlendProbabilities = blendProbabilityTriplets(eloProbabilities, poissonProbabilities, 0.5);

  return {
    eloProbabilities,
    poissonProbabilities,
    historicalBlendProbabilities,
    featureSnapshot: {
      version: "historical-elo-poisson-v2",
      trainingMatches: state.matches,
      cutoffPolicy: HISTORICAL_RESULT_CUTOFF_POLICY,
      latestResultObservedAt: Number.isFinite(state.latestResultObservedMs)
        ? new Date(state.latestResultObservedMs).toISOString()
        : null,
      resultTimeSources: {
        explicit: state.explicitResultTimeMatches,
        kickoffPlusThreeHours: state.fallbackResultTimeMatches
      },
      home: {
        key: homeKey,
        matches: homeStats.matches,
        homeMatches: homeStats.homeMatches,
        rating: round(homeRating, 1)
      },
      away: {
        key: awayKey,
        matches: awayStats.matches,
        awayMatches: awayStats.awayMatches,
        rating: round(awayRating, 1)
      },
      global: {
        homeGoalsPerMatch: round(globalHomeGoals),
        awayGoalsPerMatch: round(globalAwayGoals)
      },
      poisson: {
        homeLambda: round(homeLambda),
        awayLambda: round(awayLambda)
      }
    }
  };
};

const applyMatchToHistoricalState = (state, match) => {
  const score = scorePairFor(match);
  const homeKey = teamKeyFor(match?.homeTeamName, match?.homeTeamNameEn, match?.homeTeam);
  const awayKey = teamKeyFor(match?.awayTeamName, match?.awayTeamNameEn, match?.awayTeam);
  if (!score || !homeKey || !awayKey || homeKey === awayKey) return;

  const homeStats = ensureHistoricalTeam(state, homeKey);
  const awayStats = ensureHistoricalTeam(state, awayKey);
  const homeRating = historicalRatingFor(state, homeKey);
  const awayRating = historicalRatingFor(state, awayKey);
  const expectedHome = eloWinExpectation(homeRating, awayRating);
  const actualHome = score.home > score.away ? 1 : score.home < score.away ? 0 : 0.5;
  const margin = Math.max(1, Math.abs(score.home - score.away));
  const kFactor = 20 * (margin > 1 ? Math.log(margin + 1) : 1);
  const delta = kFactor * (actualHome - expectedHome);
  state.ratings.set(homeKey, homeRating + delta);
  state.ratings.set(awayKey, awayRating - delta);

  state.matches += 1;
  state.homeGoals += score.home;
  state.awayGoals += score.away;

  homeStats.matches += 1;
  homeStats.homeMatches += 1;
  homeStats.goalsFor += score.home;
  homeStats.goalsAgainst += score.away;
  homeStats.homeFor += score.home;
  homeStats.homeAgainst += score.away;

  awayStats.matches += 1;
  awayStats.awayMatches += 1;
  awayStats.goalsFor += score.away;
  awayStats.goalsAgainst += score.home;
  awayStats.awayFor += score.away;
  awayStats.awayAgainst += score.home;
};

const resultObservedEntryFor = (match) => {
  const observation = strictResultObservationForMatch(match);
  return Number.isFinite(observation?.observedMs) && observation?.fallback !== true
    ? observation
    : null;
};

const createHistoricalFeatureBuilder = (allMatches) => {
  const trainingMatches = allMatches
    .filter((match) => match?.status === "FINISHED" && scorePairFor(match))
    .map((match) => ({ match, resultObserved: resultObservedEntryFor(match) }))
    .filter((entry) => Number.isFinite(entry.resultObserved?.observedMs))
    .sort((a, b) => a.resultObserved.observedMs - b.resultObserved.observedMs);

  const predictionAt = (row, forecastMs) => {
    if (!Number.isFinite(forecastMs)) return null;
    const state = createHistoricalModelState();
    for (const entry of trainingMatches) {
      if (entry.resultObserved.observedMs > forecastMs) break;
      if (entry.match?.id && row?.matchId && entry.match.id === row.matchId) continue;
      if (entry.match?.sourceMatchId && row?.sourceMatchId
          && String(entry.match.sourceMatchId) === String(row.sourceMatchId)) continue;
      applyMatchToHistoricalState(state, entry.match);
      state.latestResultObservedMs = Math.max(
        Number(state.latestResultObservedMs || 0),
        entry.resultObserved.observedMs
      );
      if (entry.resultObserved.fallback) state.fallbackResultTimeMatches += 1;
      else state.explicitResultTimeMatches += 1;
    }
    return predictHistoricalModels(state, row);
  };

  return predictionAt;
};

const attachHistoricalModelFeatures = (rows, allMatches) => {
  const predictionAt = createHistoricalFeatureBuilder(allMatches);
  for (const row of rows) {
    const forecastMs = Date.parse(row?.forecastTime || row?.kickoffTime || "");
    const prediction = predictionAt(row, forecastMs);
    if (prediction) {
      row.eloProbabilities = prediction.eloProbabilities;
      row.poissonProbabilities = prediction.poissonProbabilities;
      row.historicalBlendProbabilities = prediction.historicalBlendProbabilities;
      row.historicalFeatureSnapshot = prediction.featureSnapshot;
    }

    // Promotion has its own immutable boundary. Never reuse a historical
    // snapshot constructed at a mutable outer/legacy forecast timestamp.
    const strictForecastMs = Date.parse(row?.strictDecisionAt || "");
    const strictPrediction = strictForecastMs === forecastMs
      ? prediction
      : predictionAt(row, strictForecastMs);
    if (strictPrediction) {
      row.strictHistoricalBlendProbabilities = strictPrediction.historicalBlendProbabilities;
      row.strictHistoricalFeatureSnapshot = strictPrediction.featureSnapshot;
    }
  }
};

const frozenTriplet = value => probabilityTripletFromFinal(value, value => round(value, 6));
const sameTriplet = (left, right) => ["1", "X", "2"].every(code =>
  finiteMetric(left?.[code]) !== null && finiteMetric(right?.[code]) !== null
  && Math.abs(left[code] - right[code]) < 0.0000011);
const marketTriplet = odds => {
  const values = [odds?.odds1 ?? odds?.["1"], odds?.oddsX ?? odds?.X, odds?.odds2 ?? odds?.["2"]].map(finiteMetric);
  if (values.some(value => value === null || value <= 1)) return null;
  const inverse = values.map(value => 1 / value), total = inverse.reduce((a, b) => a + b, 0);
  return { "1": inverse[0] / total, X: inverse[1] / total, "2": inverse[2] / total };
};
const sealPredictionReceipt = body => ({ ...body, contentHash: stableHash(body) });
const verifyPredictionReceipt = receipt => {
  if (!receipt || receipt.version !== PREDICTION_RECEIPT_VERSION || receipt.status !== "applied") return false;
  const { contentHash, ...body } = receipt;
  const input = receipt.input;
  return stableHash(body) === contentHash
    && input?.version === FEATURE_INPUT_VERSION && stableHash(input) === receipt.featureInputHash
    && [receipt.artifactHash, receipt.modelHash, receipt.registryHash, receipt.contractHash,
      receipt.inferenceImplementationHash].every(value => /^[a-f0-9]{64}$/.test(value || ""))
    && Boolean(frozenTriplet(input.currentModelProbabilities) && frozenTriplet(input.marketProbabilities)
      && frozenTriplet(input.historicalModelProbabilities) && frozenTriplet(receipt.outputProbabilities))
    && strictTime(receipt.availableAt) <= strictTime(receipt.loadedAt)
    && strictTime(receipt.availableAt) < strictTime(receipt.appliedAt)
    && strictTime(receipt.loadedAt) <= strictTime(receipt.appliedAt)
    && strictTime(input.baseModelGeneratedAt) <= strictTime(receipt.appliedAt)
    && strictTime(input.historicalModelObservedAt) <= strictTime(receipt.appliedAt)
    && strictTime(input.marketObservedAt) <= strictTime(input.marketReceivedAt)
    && strictTime(input.marketReceivedAt) <= strictTime(receipt.appliedAt)
    && strictTime(receipt.appliedAt) < strictTime(input.kickoffTime);
};
// Only read the base feature from the immutable inner decision. A mutable match
// or wrapper cannot manufacture a base for an already learned prediction.
const residualInputFromDecision = decision => {
  if (!decision?.modelLearning) return null;
  const receipt = decision.modelLearning, input = receipt.input;
  if (!verifyPredictionReceipt(receipt)
    || String(input.sourceMatchId) !== String(decision.sourceMatchId)
    || input.kickoffTime !== decision.kickoffTime
    || !(strictTime(receipt.appliedAt) <= strictTime(decision.decisionAt))
    || input.marketProvenanceHash !== decision.markets?.HAD?.provenanceHash
    || !sameTriplet(receipt.outputProbabilities, frozenTriplet(decision.probabilities?.HAD))
    || !sameTriplet(input.marketProbabilities, marketTriplet(decision.markets?.HAD?.odds))) return null;
  return input;
};
const frozenResidualInputFromDecision = decision => {
  const envelope = decision?.residualLearningInput;
  if (!envelope || envelope.version !== INPUT_ENVELOPE_VERSION) return null;
  const { contentHash, ...body } = envelope, input = envelope.input;
  if (stableHash(body) !== contentHash || stableHash(input) !== envelope.inputHash
    || input?.version !== FEATURE_INPUT_VERSION || input.forecastTime !== envelope.capturedAt
    || ![envelope.contractHash, envelope.inferenceImplementationHash].every(value => /^[a-f0-9]{64}$/.test(value || ""))
    || String(input.sourceMatchId) !== String(decision.sourceMatchId)
    || input.kickoffTime !== decision.kickoffTime
    || !(strictTime(input.baseModelGeneratedAt) <= strictTime(envelope.capturedAt))
    || !(strictTime(input.historicalModelObservedAt) <= strictTime(envelope.capturedAt))
    || !(strictTime(input.marketObservedAt) <= strictTime(input.marketReceivedAt))
    || !(strictTime(input.marketReceivedAt) <= strictTime(envelope.capturedAt))
    || !(strictTime(envelope.capturedAt) <= strictTime(decision.decisionAt))
    || !(strictTime(envelope.capturedAt) < strictTime(input.kickoffTime))
    || input.marketProvenanceHash !== decision.markets?.HAD?.provenanceHash
    || !sameTriplet(input.marketProbabilities, marketTriplet(decision.markets?.HAD?.odds))
    || !frozenTriplet(input.currentModelProbabilities) || !frozenTriplet(input.historicalModelProbabilities)
    || input.historicalFeatureSnapshot?.trainingMatches < 20
    || input.historicalFeatureSnapshot?.resultTimeSources?.kickoffPlusThreeHours !== 0) return null;
  if (decision.modelLearning) {
    const adopted = residualInputFromDecision(decision);
    if (!adopted || stableHash(adopted) !== envelope.inputHash) return null;
  } else if (!sameTriplet(input.currentModelProbabilities, frozenTriplet(decision.probabilities?.HAD))) return null;
  return input;
};
module.exports = {
  HISTORICAL_RESULT_CUTOFF_POLICY,
  FEATURE_INPUT_VERSION, PREDICTION_RECEIPT_VERSION, INPUT_ENVELOPE_VERSION, createHistoricalFeatureBuilder,
  attachHistoricalModelFeatures, createHistoricalModelState, applyMatchToHistoricalState,
  predictHistoricalModels, resultObservedEntryFor, scorePairFor,
  frozenTriplet, sameTriplet, marketTriplet, sealPredictionReceipt, verifyPredictionReceipt,
  residualInputFromDecision, frozenResidualInputFromDecision,
};
