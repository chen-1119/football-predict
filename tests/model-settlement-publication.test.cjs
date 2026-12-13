'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ledger = require('../src/services/recommendationPublicationLedger.cjs');
const { isOfficialRecommendationEligible } = require('../src/services/officialRecommendationEligibility.cjs');
const { isTrustedOfficialFinal } = require('../src/services/matchLifecycle.cjs');

// Evaluate only pure function declarations and fixture builders. Do not load
// the sync, optimizer or verification entry points.
function declarations(file, names, scope) {
  const source = fs.readFileSync(require.resolve('../scripts/' + file), 'utf8');
  const fragments = names.map(name => {
    const start = source.indexOf('function ' + name + '(');
    const end = source.indexOf('\n}', start);
    assert.ok(start >= 0 && end > start, name);
    return source.slice(start, end + 2);
  });
  return vm.runInNewContext(fragments.join('\n') + '\n({' + names.join(',') + '})', scope);
}

const { formalBest, finishedMatch, publishFormalPredictions } = declarations('verifyPredictionMetricSemantics.cjs', [
  'officialBoard', 'formalBest', 'finishedMatch', 'publishFormalPredictions',
], { ...ledger });
const shared = { isOfficialRecommendationEligible, resolvePublishedRecommendation: ledger.resolvePublishedRecommendation };
const { predictionRowsFromMatches } = declarations('syncData.cjs', [
  'normText', 'analysisMatchIdentity', 'analysisMatchQuality', 'dedupeAnalysisMatches',
  'isTrustedFinishedForSettlement', 'isReferencePrediction', 'isFormalMainPredictionForMetrics',
  'predictionGameplayMarket', 'predictionOddsBucket', 'predictionRowsFromMatches',
], { ...shared, isTrustedOfficialFinal, predictionProfileKey: () => 'other', matchReviewDate: () => '2026-07-12' });
const { predictionRows } = declarations('optimizePredictionStrategy.cjs', [
  'normText', 'matchDayKey', 'profileKey', 'finiteDecimalOdds', 'normalizeTipCodeForOdds', 'oddsBucket',
  'marketType', 'matchKey', 'matchIdentity', 'oddsFromBoard', 'oddsForPrediction', 'completeOfficialBoard', 'predictionRows',
], { ...shared, ENABLED_MARKETS: new Set(['1X2', 'HHAD']) });

for (const [name, collect] of [
  ['calibration', predictionRowsFromMatches],
  ['strategy', (matches, publicationIndex) => predictionRows(matches, [], { publicationIndex })],
]) {
  test(name + ' counts each verified publication once and excludes unverifiable copies', () => {
    const { matches: [a, b], publicationIndex } = publishFormalPredictions([
      finishedMatch('101', 2, 1, [formalBest()]),
      finishedMatch('102', 2, 0, [formalBest({ pool: 'HHAD', line: -1 })], { handicapLine: -1 }),
    ]);
    const [pick] = a.predictions;
    a.predictions.push({ ...pick, publicationId: ' ' + pick.publicationId + ' ' },
      { ...pick, publicationEvidence: {}, resultStatus: 'LOST' },
      { ...pick, recommendationAction: 'reference', resultStatus: 'LOST' },
      { ...pick, resultStatus: 'PENDING' });
    assert.deepEqual(Array.from(collect([a, a, b], publicationIndex), r => r.sourceMatchId), ['101', '102']);
    assert.equal(collect([a, b], null).length, 0);
  });

  test(name + ' drops contradictory verified settlements permanently in either order', () => {
    const { matches: [a, b], publicationIndex } = publishFormalPredictions([
      finishedMatch('103', 2, 1, [formalBest()]),
      finishedMatch('104', 1, 0, [formalBest()]),
    ]);
    const [won] = a.predictions;
    const lost = { ...won, resultStatus: 'LOST' };
    for (const predictions of [[won, lost, won], [lost, won, lost], [won, won, lost]]) {
      const result = collect([{ ...a, predictions }, b], publicationIndex);
      assert.deepEqual(Array.from(result, r => r.sourceMatchId), ['104']);
    }
    const conflict = { ...a, predictions: [lost] };
    const changedScore = finishedMatch('103', 3, 1, [won]);
    for (const rows of [[a, conflict], [conflict, a], [a, changedScore]]) {
      assert.equal(collect(rows, publicationIndex).length, 0);
    }
  });
}
