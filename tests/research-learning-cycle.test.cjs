'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const source = require('../scripts/openLigaResearchSource.cjs');
const research = require('../scripts/researchLearningCycle.cjs');
const runner = require('../scripts/runResearchLearningCycle.cjs');
const DAY = research.DAY;
const T0 = '2026-12-15T12:00:00.000Z';
const plus = (at, ms) => new Date(Date.parse(at) + ms).toISOString();

function row(id, kickoffAt, finished = true, homeGoals = 1, awayGoals = 1, pair = id % 5) {
  return { matchID: id, leagueId: 5996, leagueShortcut: 'pl', leagueSeason: 2026,
    matchDateTimeUTC: kickoffAt, matchIsFinished: finished, group: { groupOrderID: 1 },
    team1: { teamId: pair + 1, teamName: `Home ${pair}` }, team2: { teamId: pair + 11, teamName: `Away ${pair}` },
    matchResults: finished ? [{ resultTypeID: 2, resultTypeKind: 'After90Minutes', pointsTeam1: homeGoals, pointsTeam2: awayGoals }] : [] };
}
function history(at = T0, count = 100, offset = 0, highHome = false) {
  return Array.from({ length: count }, (_, i) => row(offset + i + 1, plus(at, -(offset + i + 1) * DAY), true, highHome ? 4 : 1, highHome ? 0 : 1));
}
function fixtures(at = T0) {
  return Array.from({ length: 30 }, (_, i) => row(1000 + i,
    plus(at, (2 + Math.floor(i / 5)) * DAY - 3 * 3600000 + i % 5 * 1800000), false, 0, 0, i % 5));
}
function snapshot(rows, receivedAt) {
  const bytes = Buffer.from(JSON.stringify(rows));
  return source.parseSource(bytes, { sourceUrl: source.sourceUrl(2026), requestStartedAt: plus(receivedAt, -1000),
    receivedAt, statusCode: 200, completeBody: true, bytes: bytes.length, rawSha256: source.sha256(bytes),
    contentType: 'application/json', clockBasis: 'actual-local-https-response-observation' }, { season: 2026 });
}
function harness() {
  let state = null; const models = {};
  return { models, get state() { return state; },
    step(rows, receivedAt, at = receivedAt, clock = () => at) {
      const out = research.advance({ snapshot: snapshot(rows, receivedAt), state, models, clock });
      for (const artifact of out.artifacts) models[artifact.contentHash] = artifact;
      state = out.state; return out;
    },
  };
}
function bootstrapAndCandidate() {
  const h = harness(), past = history(), future = fixtures(), t1 = plus(T0, DAY);
  const first = h.step([...past, ...future], T0);
  const expanded = [...past, ...history(T0, 10, 100, true), ...future];
  const candidate = h.step(expanded, t1);
  return { h, past, future, expanded, first, candidate, t1 };
}

test('actual parser input trains a source-native cold bootstrap; duplicate/name-only input never trains again', () => {
  const h = harness(), rows = [...history(), ...fixtures()];
  const first = h.step(rows, T0);
  assert.equal(first.summary.status, 'trained'); assert.equal(first.summary.championEvidence, 'cold-bootstrap-unvalidated');
  assert.equal(first.summary.validLabels, 100); assert.equal(first.summary.newForecasts, 30);
  assert.equal(first.state.settlements.length, 0, 'freshly collected historical results do not become prospective scores');
  assert(first.artifacts[0].parameters.poisson.teams.every(t => t.startsWith('openligadb:team:')));
  assert.equal(first.artifacts[0].training.latestResultReceivedAt, T0);
  const repeat = h.step(rows, T0, plus(T0, 1000));
  assert.equal(repeat.summary.status, 'unchanged'); assert.equal(repeat.summary.trained, false);
  assert.equal(repeat.cycle, null); assert.equal(repeat.state.modelHistory.length, 1);
  const renamed = structuredClone(rows); renamed.forEach(r => { r.team1.teamName += ' renamed'; });
  const names = h.step(renamed, plus(T0, 2000));
  assert.equal(names.summary.semanticHash, first.summary.semanticHash);
  assert.equal(names.summary.labelSetHash, first.summary.labelSetHash);
  assert.equal(names.cycle, null); assert.equal(names.summary.championHash, first.summary.championHash);
});

test('a fixture absent from the current source snapshot cannot acquire a new frozen forecast or receipt claim', () => {
  const h = harness(), past = history(), future = row(5000, plus(T0, 8 * DAY), false);
  const first = h.step([...past, future], T0);
  assert.equal(first.summary.newForecasts, 0, 'fixture starts outside the seven-day horizon');
  const nextAt = plus(T0, DAY + 1000);
  const missing = h.step(past.slice(1), nextAt);
  assert.equal(missing.summary.newForecasts, 0, 'an old observed fixture is not evidence that the latest response still contains it');
  assert.equal(missing.summary.freezeExclusions['event-not-in-current-source-snapshot'], 1);
  assert.equal(missing.summary.validLabels, 100, 'an incomplete current response does not erase historical result labels');
  assert.equal(missing.summary.trained, false);
  assert.equal(missing.state.observations['openligadb:pl:2026:5000'].firstReceivedAt, T0);
  const returnedAt = plus(nextAt, 1000), returnedRows = [...past, future];
  const returned = h.step(returnedRows, returnedAt);
  assert.equal(returned.summary.newForecasts, 1);
  assert.equal(returned.state.forecasts[0].sourceReceiptHash, snapshot(returnedRows, returnedAt).receiptHash);
  assert.equal(returned.state.forecasts[0].sourceInputHash, snapshot(returnedRows, returnedAt).projectionHash);
});

test('bootstrap threshold, new-label threshold, and one pending challenger are enforced without repeated fitting', () => {
  const h = harness();
  assert.equal(h.step(history(T0, 99), T0).summary.reason, 'insufficient-bootstrap-labels');
  assert.equal(h.step(history(), plus(T0, 1000)).summary.trained, true);
  const nine = h.step([...history(), ...history(T0, 9, 100)], plus(T0, 2000));
  assert.equal(nine.summary.trained, false); assert.equal(nine.summary.queuedLabels, 9);
  const ten = h.step([...history(), ...history(T0, 10, 100)], plus(T0, 3000));
  assert.equal(ten.summary.trained, true); assert(ten.state.challenger);
  const queued = h.step([...history(), ...history(T0, 20, 100)], plus(T0, 4000));
  assert.equal(queued.summary.trained, false); assert.equal(queued.summary.queuedLabels, 10);
  assert.equal(queued.state.challenger.modelHash, ten.state.challenger.modelHash);
});

test('fixed prospective comparison settles original predictions, waits for the full window, adopts research only, and can roll back', () => {
  const { h, past, future, expanded, first, candidate } = bootstrapAndCandidate();
  const frozen = candidate.state.forecasts.filter(f => f.challenger);
  assert.equal(frozen.length, 30); assert.equal(candidate.state.challenger.windowStartsAt, plus(T0, DAY));
  assert.equal(candidate.state.challenger.windowEndsAt, plus(T0, 29 * DAY));
  assert.equal(candidate.state.challenger.receiptCutoffAt, plus(T0, 31 * DAY));
  const finished = [...past, ...history(T0, 10, 100, true), ...future.map(r => row(r.matchID, r.matchDateTimeUTC, true, 4, 0, (r.matchID - 1000) % 5))];
  const scored = h.step(finished, plus(T0, 8 * DAY));
  assert.equal(scored.summary.trained, false); assert.equal(scored.state.comparisons.length, 0);
  assert.equal(scored.summary.queuedLabels, 30); assert.equal(scored.state.settlements.length, 60);
  assert.deepEqual(scored.state.forecasts.filter(f => f.challenger), frozen, 'new labels never overwrite existing probabilities');
  const closed = h.step(finished, plus(T0, 8 * DAY), plus(T0, 31 * DAY));
  const comparison = closed.summary.comparison;
  assert.equal(comparison.pairedRows, 30); assert.equal(comparison.matchDays, 6);
  assert.equal(comparison.decision, 'adopt-research-candidate');
  assert.equal(comparison.confidence.approximate, true);
  assert.equal(closed.state.championHash, candidate.state.challenger.modelHash);
  assert.equal(closed.state.previousChampionHash, first.state.championHash);
  assert.equal(closed.state.modelHistory.length, 3, 'queued labels train the next candidate only after closing the old window');
  assert.equal(closed.state.registryWrites, 0); assert.equal(closed.state.productionEligible, false);
  const repeated = h.step(finished, plus(T0, 8 * DAY), plus(T0, 31 * DAY + 1000));
  assert.equal(repeated.state.comparisons.length, 1); assert.equal(repeated.summary.trained, false);
  const back = research.rollback({ state: repeated.state, models: h.models, targetHash: first.state.championHash,
    reason: 'Synthetic regression rollback', clock: () => plus(T0, 31 * DAY + 2000) });
  assert.equal(back.state.championHash, first.state.championHash); assert.equal(back.artifacts.length, 0);
  assert.equal(back.state.forecasts.length, repeated.state.forecasts.length);
  assert.equal(back.state.challenger, null); assert.equal(back.state.modelHistory.length, 3);
  assert.throws(() => research.rollback({ state: repeated.state, models: h.models, targetHash: 'f'.repeat(64), reason: 'unregistered target' }), /previous/);
  assert.equal(expanded.length, 140);
});

test('results first received after the fixed cutoff cannot enter the comparison; unchanged input still closes expired windows', () => {
  const { h, past, future, candidate } = bootstrapAndCandidate();
  const cutoff = candidate.state.challenger.receiptCutoffAt;
  const finished = [...past, ...history(T0, 10, 100, true), ...future.map(r => row(r.matchID, r.matchDateTimeUTC, true, 4, 0, (r.matchID - 1000) % 5))];
  const late = h.step(finished, plus(cutoff, 1));
  assert.equal(late.summary.comparison.pairedRows, 0);
  assert.equal(late.summary.comparison.decision, 'retain-research-champion');
  assert.equal(late.state.championHash, candidate.state.championHash);
  const empty = bootstrapAndCandidate();
  const overdue = empty.h.step(empty.expanded, empty.t1, empty.candidate.state.challenger.receiptCutoffAt);
  assert.equal(overdue.summary.trained, false); assert.equal(overdue.summary.comparison.pairedRows, 0);
  assert.equal(overdue.state.challenger, null);
  assert.equal(empty.h.step(empty.expanded, empty.t1, plus(overdue.summary.completedAt, 1000)).cycle, null);
});

test('score corrections, withdrawn finals, and identity changes quarantine evidence without changing frozen predictions', () => {
  for (const mutate of [
    rows => { rows.find(r => r.matchID === 1000).matchResults[0].pointsTeam1 = 0; },
    rows => { const r = rows.find(r => r.matchID === 1000); r.matchIsFinished = false; r.matchResults = []; },
    rows => { const r = rows.find(r => r.matchID === 1000); r.matchDateTimeUTC = plus(r.matchDateTimeUTC, 3600000); },
  ]) {
    const { h, past, future, candidate } = bootstrapAndCandidate();
    const finished = [...past, ...history(T0, 10, 100, true), ...future.map(r => row(r.matchID, r.matchDateTimeUTC, true, 4, 0, (r.matchID - 1000) % 5))];
    const scored = h.step(finished, plus(T0, 8 * DAY));
    const edited = structuredClone(finished); mutate(edited);
    const corrected = h.step(edited, plus(T0, 9 * DAY));
    assert.equal(corrected.summary.quarantinedEvents, 1); assert.equal(corrected.state.invalidations.length, 2);
    assert.deepEqual(corrected.state.forecasts, scored.state.forecasts); assert.deepEqual(corrected.state.settlements, scored.state.settlements);
    const closed = h.step(edited, plus(T0, 9 * DAY), candidate.state.challenger.receiptCutoffAt);
    assert.equal(closed.summary.comparison.decision, 'retain-research-champion');
    assert.equal(closed.summary.comparison.pairedRows, 29);
  }
});

test('a later correction invalidates an already accepted comparison without silently rewriting its decision', () => {
  const { h, past, future, candidate } = bootstrapAndCandidate();
  const finished = [...past, ...history(T0, 10, 100, true), ...future.map(r => row(r.matchID, r.matchDateTimeUTC, true, 4, 0, (r.matchID - 1000) % 5))];
  h.step(finished, plus(T0, 8 * DAY));
  const accepted = h.step(finished, plus(T0, 8 * DAY), candidate.state.challenger.receiptCutoffAt);
  const revised = structuredClone(finished); revised.find(r => r.matchID === 1000).matchResults[0].pointsTeam1 = 0;
  const changed = h.step(revised, plus(candidate.state.challenger.receiptCutoffAt, 1000));
  assert.deepEqual(changed.state.comparisons, accepted.state.comparisons);
  assert.equal(changed.state.comparisonInvalidations.length, 1);
  assert.equal(changed.summary.championEvidence, 'adoption-evidence-invalidated');
  assert.equal(changed.summary.trained, false);
});

test('exact, fractional, and crossed kickoffs are compared as instants; a long fit cannot backfill a prediction', () => {
  for (const suffix of ['.000Z', '.500Z']) {
    const at = `2026-12-15T12:00:00${suffix}`, receipt = plus(T0, -1000);
    const h = harness(), rows = [...history(), row(2000, '2026-12-15T12:00:00Z', false)];
    const result = h.step(rows, receipt, at);
    assert.equal(result.summary.newForecasts, 0, 'same-second ISO precision must not create a pre-kickoff forecast');
  }
  const nano = harness().step([...history(), row(2001, '2026-12-15T12:00:00.000000001Z', false)], plus(T0, -1000), T0);
  assert.equal(nano.summary.newForecasts, 1, 'explicit nanosecond precision is preserved in pure clock comparisons');
  const times = [plus(T0, -1000), plus(T0, -900), plus(T0, 500), plus(T0, 600), plus(T0, 700)];
  const crossed = harness().step([...history(), row(2002, T0, false)], plus(T0, -2000), T0, () => times.shift());
  assert.equal(crossed.artifacts[0].availableAt, plus(T0, 500));
  assert.equal(crossed.summary.newForecasts, 0);
});

test('freshness and seven-day horizon block forecasts while source IDs and future receipt claims fail closed', () => {
  const staleAt = plus(T0, 50 * DAY), h = harness();
  const stale = h.step([...history(), row(3000, plus(staleAt, DAY), false)], staleAt);
  assert.equal(stale.summary.newForecasts, 0); assert.equal(stale.summary.freezeExclusions['source-results-older-than-30-days'], 1);
  const far = harness().step([...history(), row(3001, plus(T0, 8 * DAY), false)], T0);
  assert.equal(far.summary.freezeExclusions['outside-seven-day-horizon'], 1);
  assert.throws(() => research.advance({ snapshot: snapshot(history(), plus(T0, 1000)), clock: () => T0 }), /receipt/);
  const initial = harness(); initial.step(history(), T0);
  const changedLeague = history().map(r => ({ ...r, leagueId: 5997 }));
  assert.throws(() => initial.step(changedLeague, plus(T0, 1000)), /league ID/);
});

test('the paired gate retains a champion for incomplete cohorts or unresolvable alpha tails', () => {
  const forecasts = Array.from({ length: 30 }, (_, i) => ({ contentHash: String(i), kickoffAt: plus(T0, Math.floor(i / 5) * DAY) }));
  const settlements = forecasts.map(f => ({ forecastHash: f.contentHash, champion: { brier: 1, logLoss: 1.2 }, challenger: { brier: 0.2, logLoss: 0.3 } }));
  const pass = research.pairedComparison(forecasts, settlements, { id: 'fixed', sequence: 1 });
  assert.equal(pass.decision, 'adopt-research-candidate'); assert(pass.confidence.upperBounds.brier < 0);
  const missing = research.pairedComparison([...forecasts, { contentHash: 'missing', kickoffAt: T0 }], settlements, { id: 'fixed', sequence: 1 });
  assert.equal(missing.reason, 'incomplete-paired-cohort');
  const tail = research.pairedComparison(forecasts, settlements, { id: 'fixed', sequence: 20 });
  assert.equal(tail.reason, 'bootstrap-tail-resolution-insufficient'); assert.equal(tail.confidence.upperBounds, null);
});

test('real CLI persists and verifies immutable artifacts, skips no-op cycles, rejects rewritten/deleted records, and honors locks', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'football-research-cycle-'));
  try {
    const at = plus(new Date().toISOString(), -60000), rows = [...history(at), row(4000, plus(at, DAY), false)];
    // This entry-level test uses actual wall time and the source's actual-season guard.
    if (Number(at.slice(0, 4)) !== 2026 && Number(at.slice(0, 4)) !== 2027) return t.skip('actual wall clock is outside this explicitly supported source season');
    const input = path.join(directory, 'snapshot.json'); fs.writeFileSync(input, JSON.stringify(snapshot(rows, at)));
    const first = runner.main(['--state-dir', directory, '--snapshot', input]);
    assert.equal(first.trained, true); assert.equal(runner.verifyResearchStore(directory).modelVersions, 1);
    const files = fs.readdirSync(path.join(directory, 'cycles'));
    const repeat = runner.main(['--state-dir', directory, '--snapshot', input]);
    assert.equal(repeat.trained, false); assert.deepEqual(fs.readdirSync(path.join(directory, 'cycles')), files);
    const stateFile = path.join(directory, 'state.json'), original = fs.readFileSync(stateFile, 'utf8');
    const edited = JSON.parse(original); delete edited.contentHash;
    const forecast = edited.forecasts[0]; delete forecast.contentHash; forecast.homeName += ' rewritten';
    edited.forecasts[0] = research.seal(forecast); fs.writeFileSync(stateFile, JSON.stringify(research.seal(edited)));
    assert.throws(() => runner.verifyResearchStore(directory), /immutable cycle ledger/);
    fs.writeFileSync(stateFile, original);
    const removed = JSON.parse(original); delete removed.contentHash; removed.forecasts = [];
    fs.writeFileSync(stateFile, JSON.stringify(research.seal(removed)));
    assert.throws(() => runner.verifyResearchStore(directory), /immutable cycle ledger/);
    fs.writeFileSync(stateFile, original);
    const badPointer = JSON.parse(original); delete badPointer.contentHash; badPointer.championHash = null;
    fs.writeFileSync(stateFile, JSON.stringify(research.seal(badPointer)));
    assert.throws(() => runner.verifyResearchStore(directory), /pointers differ/);
    fs.writeFileSync(stateFile, original);
    const unlock = runner.acquireLock(directory);
    try { assert.throws(() => runner.main(['--state-dir', directory, '--snapshot', input]), /locked/); }
    finally { unlock(); }
    const cycleFile = path.join(directory, 'cycles', files[0]), savedCycle = fs.readFileSync(cycleFile);
    fs.unlinkSync(cycleFile); assert.throws(() => runner.verifyResearchStore(directory), /ENOENT/); fs.writeFileSync(cycleFile, savedCycle);
    assert.equal(runner.verifyResearchStore(directory).exists, true);
    assert.throws(() => runner.main(['--state-dir', directory, '--snapshot', input, '--as-of', T0]), /unknown/);
    assert.throws(() => runner.main(['--state-dir', directory, '--snapshot', input, '--output', path.join(path.dirname(directory), 'external-report.json')]), /inside state-dir/);
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});

test('store writes reject symlink roots and repository paths', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'football-research-links-'));
  try {
    const target = path.join(directory, 'target'), link = path.join(directory, 'link'); fs.mkdirSync(target); fs.symlinkSync(target, link, 'dir');
    assert.throws(() => runner.stateDirectory(link, true), /symlink/);
    assert.throws(() => runner.stateDirectory(path.resolve(__dirname, '..', 'research-state'), true), /outside/);
    assert.deepEqual(runner.verifyResearchStore(path.join(directory, 'absent')), { exists: false, stateHash: null, modelVersions: 0, cycles: 0 });
  } finally { fs.rmSync(directory, { recursive: true, force: true }); }
});
