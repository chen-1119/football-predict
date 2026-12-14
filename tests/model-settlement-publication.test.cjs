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
const shared = {
  isOfficialRecommendationEligible, resolvePublishedRecommendation: ledger.resolvePublishedRecommendation,
  require: file => {
    assert.equal(file, './verifiedSettlementIndex.cjs');
    return require('../scripts/verifiedSettlementIndex.cjs');
  },
};
const { predictionRowsFromMatches, createCalibrationCollector } = declarations('syncData.cjs', [
  'normText', 'analysisMatchIdentity', 'analysisMatchQuality', 'dedupeAnalysisMatches',
  'isTrustedFinishedForSettlement', 'isReferencePrediction', 'formalPublicationForMetrics', 'isFormalMainPredictionForMetrics',
  'predictionGameplayMarket', 'predictionOddsBucket', 'createCalibrationCollector', 'predictionRowsFromMatches',
], { ...shared, isTrustedOfficialFinal, predictionProfileKey: () => 'other', matchReviewDate: () => '2026-07-12' });
const { predictionRows } = declarations('optimizePredictionStrategy.cjs', [
  'normText', 'matchDayKey', 'profileKey', 'finiteDecimalOdds', 'normalizeTipCodeForOdds', 'oddsBucket',
  'marketType', 'matchKey', 'matchIdentity', 'probabilityForTip', 'oddsFromBoard', 'oddsForPrediction', 'completeOfficialBoard', 'predictionRows',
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

// Drive the real input wiring in memory, stopping before any optimization or writes.
function strategyFromRaw(matches, publicationIndex) {
  const stop = new Error('settlement collection complete');
  let rows;
  const { main } = declarations('optimizePredictionStrategy.cjs', [
    'normText', 'matchKey', 'matchIdentity', 'matchQuality', 'dedupeMatches', 'main', 'buildStrategy',
  ], {
    path: require('node:path'), process: { env: {} }, fs: { existsSync: () => true },
    publicDataDir: 'public', serverDataDir: 'private', evaluationFile: 'eval', publicationLedgerFile: 'ledger',
    readJson: (file, fallback) => file.endsWith('matches-current.json') ? matches.slice(0, 1)
      : file.endsWith('matches-history.json') ? matches.slice(1) : fallback,
    loadModelLearningActivationAuthority: () => null,
    loadPublicationLedger: () => publicationIndex, buildPublicationLedgerIndex: index => index,
    predictionRows: (...args) => { rows = predictionRows(...args); throw stop; },
  });
  assert.throws(() => main(), err => err === stop);
  return rows;
}

test('strategy current/history entry rejects conflicts before match quality can choose a copy', () => {
  const { matches: [a], publicationIndex } = publishFormalPredictions([
    finishedMatch('105', 2, 1, [formalBest()]),
  ]);
  const other = finishedMatch('105', 0, 1, [{ ...a.predictions[0], resultStatus: 'LOST' }]);
  const unverified = { ...other, predictions: [{ ...other.predictions[0], publicationEvidence: {} }] };
  const initial = JSON.stringify([a, other, unverified]);
  for (const pair of [[a, other], [other, a], [a, other, a]]) {
    assert.equal(strategyFromRaw(pair, publicationIndex).length, 0);
  }
  for (const pair of [[a, unverified], [unverified, a], [a, a]]) {
    assert.deepEqual(Array.from(strategyFromRaw(pair, publicationIndex), row => row.resultStatus), ['WON']);
  }
  assert.equal(JSON.stringify([a, other, unverified]), initial);
});

test('strategy current/history accepts only verified official corrections, independently of file order', () => {
  const { matches: [a], publicationIndex } = publishFormalPredictions([
    finishedMatch('106', 2, 1, [formalBest()]),
  ]);
  const pick = a.predictions[0];
  const settled = (match, revision, at, source) => ({
    ...match,
    sourceCycleId: 'cycle-' + revision,
    resultAuthorityObservedAt: at,
    resultSource: source,
    postMatchReview: {
      finalScore: match.scoreHome + '-' + match.scoreAway,
      settlement: {
        version: 'recommendation-settlement-v1', publicationId: pick.publicationId,
        publicationVerified: true, resultRevision: revision,
      },
    },
  });
  const first = settled(a, 1, '2026-07-12T04:12:00.000Z', 'sporttery:official-api');
  const other = finishedMatch('106', 0, 1, [{ ...pick, resultStatus: 'LOST' }]);
  const corrected = settled(other, 2, '2026-07-12T04:14:00.000Z', 'sporttery:official-correction');
  for (const pair of [[first, corrected], [corrected, first], [first, corrected, first]]) {
    assert.deepEqual(Array.from(strategyFromRaw(pair, publicationIndex), row => row.resultStatus), ['LOST']);
  }
  for (const invalid of [
    { ...corrected, resultSource: 'sporttery:official-api' },
    { ...corrected, resultAuthorityObservedAt: first.resultAuthorityObservedAt },
    settled(other, 1, corrected.resultAuthorityObservedAt, corrected.resultSource),
  ]) {
    for (const pair of [[first, invalid], [invalid, first]]) {
      assert.equal(strategyFromRaw(pair, publicationIndex).length, 0);
    }
  }
});

test('strategy cannot promote review copies or unbound fixtures into the formal pool', () => {
  const { matches: [match], publicationIndex } = publishFormalPredictions([
    finishedMatch('107', 2, 1, [formalBest()]),
  ]);
  const reviewOnly = {
    ...match, predictions: [formalBest()],
    postMatchReview: { predictionReview: { rows: match.predictions } },
  };
  assert.equal(strategyFromRaw([reviewOnly], publicationIndex).length, 0);
  assert.equal(predictionRows([reviewOnly], [match], { publicationIndex }).length, 0);
  const synthetic = predictionRows([reviewOnly], [], { requireVerifiedPublication: false });
  assert.equal(synthetic.length, 1);
  assert.equal(synthetic[0].publicationId, null);
});

test('an unverifiable score cannot replace or enrich a verified settlement', () => {
  const { matches: [match], publicationIndex } = publishFormalPredictions([
    finishedMatch('108', 2, 1, [formalBest()]),
  ]);
  const [pick] = match.predictions;
  const untrusted = { ...match, resultProvenance: null, predictions: [{ ...pick, trustScore: 99 }] };
  const contradicted = { ...match, scoreHome: 0, predictions: [{ ...pick, resultStatus: 'LOST' }] };
  for (const invalid of [untrusted, contradicted]) {
    assert.equal(strategyFromRaw([invalid], publicationIndex).length, 0);
    for (const pair of [[match, invalid], [invalid, match]]) {
      const rows = strategyFromRaw(pair, publicationIndex);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].resultStatus, 'WON');
      assert.equal(rows[0].trustScore, pick.trustScore);
    }
  }
});

function storeFromRaw(matches, publicationIndex) {
  const { loadExistingMatchStore } = declarations('syncData.cjs', ['loadExistingMatchStore'], {
    path: require('node:path'), __dirname, createCalibrationCollector,
    readJsonArray(file) {
      if (file.endsWith('matches-current.json')) return matches.slice(0, 1);
      if (file.endsWith('matches-history.json')) return matches.slice(1, 2);
      return matches.slice(2, 3);
    },
    loadUnresolvedMatchArchive: () => matches.slice(3),
    matchStoreKey: item => item.sourceMatchId, bindCanonicalMatchIdentity: value => value,
    // Deliberately discard one copy. The production store must already have
    // captured the original evidence, with no dependency on the merge winner.
    mergeStoredPublishedMatch: (_previous, next) => next,
  });
  return loadExistingMatchStore(publicationIndex);
}

test('calibration and health use the same verified rows from before store merging', () => {
  const source = fs.readFileSync(require.resolve('../scripts/syncData.cjs'), 'utf8');
  assert.match(source, /const existingStore = loadExistingMatchStore\(publicationIndex\)/);
  for (const fn of ['buildPredictionHealth', 'buildModelCalibration']) {
    assert.ok(source.includes(fn + '(existingMatches, publicationIndex, existingStore.verifiedRows)'));
  }
  const { matches: [a], publicationIndex } = publishFormalPredictions([
    finishedMatch('204', 2, 1, [formalBest()]),
  ]);
  const other = finishedMatch('204', 0, 2, [{ ...a.predictions[0], resultStatus: 'LOST' }]);
  const invalid = { ...other, predictions: [{ ...other.predictions[0], publicationEvidence: {} }] };
  for (const rows of [[a, other], [other, a], [a, a, other], [a, a, a, other], [other, other, other, a]]) {
    const store = storeFromRaw(rows, publicationIndex);
    assert.equal(store.matches.length, 1);
    assert.equal(store.verifiedRows.length, 0);
  }
  for (const rows of [[a, invalid], [invalid, a], [a, a], [invalid, invalid, a], [invalid, invalid, invalid, a]]) {
    assert.deepEqual(Array.from(storeFromRaw(rows, publicationIndex).verifiedRows, r => r.resultStatus), ['WON']);
  }
  assert.equal(storeFromRaw([invalid, { ...a, predictions: [] }], publicationIndex).verifiedRows.length, 0);
});

test('only an audited later official correction supersedes an original settlement in the store', () => {
  const { matches: [a], publicationIndex } = publishFormalPredictions([
    finishedMatch('205', 2, 1, [formalBest()]),
  ]);
  const [pick] = a.predictions;
  function revision(match, n) {
    return { ...match, sourceCycleId: 'cycle-' + n, resultAuthorityObservedAt: '2026-07-12T05:0' + n + ':00.000Z',
      resultSource: n === 1 ? 'sporttery:official-api' : 'sporttery:official-correction',
      postMatchReview: { finalScore: match.scoreHome + '-' + match.scoreAway, settlement: {
        version: 'recommendation-settlement-v1', publicationId: pick.publicationId,
        publicationVerified: true, resultRevision: n
      } } };
  }
  const first = revision(a, 1);
  const newer = revision(finishedMatch('205', 0, 1, [{ ...pick, resultStatus: 'LOST' }]), 2);
  for (const rows of [[first, newer], [newer, first], [first, newer, first, first], [newer, newer, first, first]]) {
    assert.deepEqual(Array.from(storeFromRaw(rows, publicationIndex).verifiedRows, r => r.resultStatus), ['LOST']);
  }
  for (const bad of [
    { ...newer, sourceCycleId: first.sourceCycleId },
    { ...newer, resultAuthorityObservedAt: first.resultAuthorityObservedAt },
    { ...newer, resultSource: 'sporttery:official-api' },
    { ...newer, homeTeamName: 'unrelated team' },
    { ...newer, postMatchReview: { ...newer.postMatchReview, finalScore: '2-1' } },
    { ...newer, postMatchReview: { ...newer.postMatchReview,
      settlement: { ...newer.postMatchReview.settlement, publicationVerified: false } } }
  ]) {
    for (const rows of [[first, bad], [bad, first]]) {
      assert.equal(storeFromRaw(rows, publicationIndex).verifiedRows.length, 0);
    }
  }
});

for (const [entry, read] of [
  ['calibration store', (items, index) => storeFromRaw(items, index).verifiedRows],
  ['strategy current/history', strategyFromRaw],
]) {
  // Explicit outcomes protect the locked HAD direction and the sign of the
  // home handicap. The settlement code under test cannot supply the answers.
  for (const [id, pool, tipCode, line, before, oldStatus, after, newStatus] of [
    ['300', 'HAD', '1', 0, [2, 1], 'WON', [0, 1], 'LOST'],
    ['301', 'HAD', '1', 0, [2, 1], 'WON', [1, 1], 'LOST'],
    ['302', 'HAD', 'X', 0, [0, 1], 'LOST', [0, 0], 'WON'],
    ['303', 'HAD', '2', 0, [0, 1], 'WON', [2, 1], 'LOST'],
    ['304', 'HHAD', 'X', 1, [0, 1], 'WON', [0, 0], 'LOST'],
    ['305', 'HHAD', '1', 1, [0, 1], 'LOST', [1, 1], 'WON'],
    ['306', 'HHAD', 'X', -1, [1, 1], 'LOST', [2, 1], 'WON'],
    ['307', 'HHAD', '2', -1, [2, 1], 'LOST', [1, 1], 'WON'],
    ['308', 'HHAD', '1', -1, [3, 1], 'WON', [2, 1], 'LOST'],
  ]) {
    test(entry + ' checks corrected ' + pool + ' ' + tipCode + ' line ' + line + ' against the locked pick', () => {
      const odds = { '1': 1.4, X: 3.2, '2': 5.2 }[tipCode];
      const selection = formalBest({ pool, tipCode, line, odds, resultStatus: oldStatus });
      const { matches: [original], publicationIndex } = publishFormalPredictions([
        finishedMatch(id, ...before, [selection], { handicapLine: line }),
      ]);
      const [pick] = original.predictions;
      const revision = (match, n) => ({
        ...match, sourceCycleId: 'cycle-' + n, resultAuthorityObservedAt: '2026-07-12T05:0' + n + ':00.000Z',
        resultSource: n === 1 ? 'sporttery:official-api' : 'sporttery:official-correction',
        postMatchReview: {
          finalScore: match.scoreHome + '-' + match.scoreAway,
          settlement: {
            version: 'recommendation-settlement-v1', publicationId: pick.publicationId,
            publicationVerified: true, resultRevision: n,
          },
        },
      });
      const first = revision(original, 1);
      const stale = revision(finishedMatch(id, ...after, [pick], { handicapLine: line }), 2);
      const corrected = { ...stale, predictions: [{ ...pick, resultStatus: newStatus }] };
      const unbound = { ...stale, predictions: [{ ...pick, publicationEvidence: {} }] };
      const statuses = rows => Array.from(read(rows, publicationIndex), row => row.resultStatus);
      assert.deepEqual(statuses([first]), [oldStatus]);
      const noBoard = { ...stale, odds: null, handicapOdds: null };
      for (const rows of [[stale], [first, stale], [stale, first], [first, stale, first],
        [first, noBoard], [noBoard, first], [corrected, stale], [stale, corrected]]) {
        assert.deepEqual(statuses(rows), [], 'a corrected score cannot keep the previous ' + oldStatus);
      }
      for (const rows of [[unbound, first], [first, unbound]]) {
        assert.deepEqual(statuses(rows), [oldStatus], 'an unverified copy cannot veto the original');
      }
      for (const rows of [[corrected], [corrected, first], [first, corrected], [unbound, corrected], [corrected, unbound]]) {
        assert.deepEqual(statuses(rows), [newStatus], 'the official revision must settle exactly once');
      }
    });
  }
}
