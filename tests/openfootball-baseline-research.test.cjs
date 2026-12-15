'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const research = require('../scripts/runOpenFootballBaselineResearch.cjs');
const { parse } = require('../scripts/expandedLeagueHistoryParser.cjs');
const at = '2026-12-15T18:10:00.000Z', receivedAt = '2026-12-15T18:00:00.000Z';
function receipts() {
  return { version: research.RECEIPT_VERSION, repository: research.REPOSITORY, commit: research.COMMIT,
    files: Object.entries(research.SOURCE_BLOBS).map(([file, blob]) => ({ path: file,
      sourceUrl: research.sourceUrl(file), gitBlobSha1: blob, bytes: 1, sha256: 'a'.repeat(64),
      requestedAt: '2026-12-15T17:59:00.000Z', receivedAt, clockBasis: 'actual-connector-response-observation' })) };
}
test('receipt metadata requires the exact pinned source inventory and actual acquisition clock scope', () => {
  assert.doesNotThrow(() => research.validateReceipts(receipts(), at));
  for (const [change, expected] of [
    [m => { m.commit = 'a'.repeat(40); }, /fixed source/],
    [m => { m.files.pop(); }, /exact nine/],
    [m => { m.files[1] = m.files[0]; }, /exact nine/],
    [m => { m.files[0].path = '../LICENSE.md'; }, /exact nine/],
    [m => { m.files[0].sourceUrl = 'https://example.test/LICENSE.md'; }, /source URL/],
    [m => { m.files[0].gitBlobSha1 = 'a'.repeat(40); }, /Git blob/],
    [m => { m.files[0].clockBasis = 'git-commit-time'; }, /acquisition clock/],
  ]) { const m = receipts(); change(m); assert.throws(() => research.validateReceipts(m, at), expected); }
});
test('future, reversed and unzoned receipts cannot become known-at clocks', () => {
  for (const change of [
    m => { m.files[0].receivedAt = '2099-01-01T00:00:00.000Z'; },
    m => { m.files[0].requestedAt = at; },
    m => { m.files[0].receivedAt = '2026-12-15 18:00:00'; },
  ]) { const m = receipts(); change(m); assert.throws(() => research.validateReceipts(m, at), /receipt clock/); }
});
test('recomputing self-reported hashes cannot substitute arbitrary bytes for a pinned upstream blob', () => {
  const bytes = Buffer.from('synthetic bytes, not the source license');
  const entry = { ...receipts().files[0], bytes: bytes.length, sha256: research.sha256(bytes),
    gitBlobSha1: research.gitBlobSha1(bytes) };
  assert.throws(() => research.verifySourceBytes(entry, bytes), /fixed Git blob/);
  assert.throws(() => research.verifySourceBytes({ ...entry, bytes: bytes.length + 1 }, bytes), /source bytes/);
});
test('parser exclusions remain visible and receipt time is not backdated to match day', () => {
  const matches = [
    { date: '2026-09-20', team1: 'Alpha', team2: 'Beta', score: { ft: [2, 1] } },
    { date: '2026-09-21', team1: 'Alpha', team2: 'Beta', score: [1, 0] },
    { date: '2026-09-22', team1: 'Alpha', team2: 'Beta' },
    { date: '2026-12-15', team1: 'Alpha', team2: 'Beta', score: { ft: [0, 0] } },
  ];
  const parsed = parse(Buffer.from(JSON.stringify({ name: 'English Premier League 2026/27', matches })),
    { league: 'en.1', season: '2026-27', knownAt: receivedAt });
  assert.equal(parsed.rows.length, 1);
  assert.deepEqual(parsed.excluded.map(r => r.reason), ['ambiguous-score-array', 'missing-explicit-ft', 'same-day-or-future']);
  assert.equal(parsed.rows[0].knownAt, receivedAt);
  assert.equal(parsed.rows[0].historicalKnownAt, null);
  assert.equal(parsed.rows[0].actualEndedAt, null);
  assert.equal(parsed.rows[0].neutral, null);
});
test('calendar 2026 rows are distinct from the 2026-27 season and stale coverage stays explicit', () => {
  const rows = [
    { league: 'en.1', season: '2025-26', date: '2026-01-02', home: 'Alpha', away: 'Beta' },
    { league: 'en.1', season: '2026-27', date: '2026-09-20', home: 'Alpha', away: 'Beta' },
  ];
  const [coverage] = research.describeCoverage(rows, [], at);
  assert.equal(coverage.calendar2026Rows, 2);
  assert.equal(coverage.bySeason['2026-27'].rows, 1);
  assert.equal(coverage.teams[0].currentSourceSeasonRows, 1);
  assert.equal(coverage.staleness.ageDays, 86);
  assert.equal(coverage.staleness.rowsWithinRecentWindow, 0);
});
function syntheticInput() {
  const rows = [2023, 2024, 2025].flatMap(year => Array.from({ length: 100 }, (_, i) => ({
    id: `${year}-${i}`, league: 'en.1', season: `${year}-${String(year + 1).slice(-2)}`,
    date: new Date(Date.UTC(year, 7, 1 + i)).toISOString().slice(0, 10),
    home: i % 2 ? 'Alpha' : 'Beta', away: i % 2 ? 'Beta' : 'Alpha',
    homeGoals: i % 3 ? 2 : 0, awayGoals: i % 5 ? 1 : 0,
    knownAt: receivedAt, historicalKnownAt: null, actualEndedAt: null, neutral: null,
  })));
  return { rows, files: [], lastSourceReceivedAt: receivedAt, manifestSha256: 'a'.repeat(64) };
}
test('actual report entry preserves holdout isolation, research limits and a reproducible content hash', () => {
  const input = syntheticInput(), first = research.buildReport(input, { clock: () => at });
  const changed = structuredClone(input);
  for (const row of changed.rows.filter(row => row.date.startsWith('2025'))) { row.homeGoals = 6; row.awayGoals = 0; }
  const second = research.buildReport(changed, { clock: () => at });
  assert.deepEqual(first.reports[0].selection, second.reports[0].selection);
  assert.deepEqual(first.reports[0].holdoutModel, second.reports[0].holdoutModel);
  assert.notDeepEqual(first.reports[0].evaluation, second.reports[0].evaluation);
  assert.equal(first.reports[0].periods.holdout.rows, 100);
  assert.equal(first.reports[0].periods.holdout.firstDate, '2025-08-01');
  assert.equal(Object.hasOwn(first.reports[0], 'statisticalGatePassed'), false);
  assert.equal(first.source.originalGitBlobsVerified, false, 'synthetic math inputs must not claim source verification');
  assert.equal(first.historicalAsOfVerified, false); assert.equal(first.calibrationMeasured, false);
  assert.equal(first.productionEligible, false); assert.equal(first.registryWrites, 0);
  assert.equal(first.reports[0].evaluation.market, null);
  const { contentHash, ...body } = first;
  assert.equal(contentHash, research.sha256(JSON.stringify(body)));
});
test('insufficient chronological samples remain blocked with actual periods', () => {
  const input = syntheticInput(); input.rows = input.rows.filter(row => row.date.startsWith('2025'));
  const report = research.buildReport(input, { clock: () => at });
  assert.equal(report.reports[0].status, 'blocked');
  assert.equal(report.reports[0].periods.training.rows, 0);
  assert.equal(report.reports[0].pointEstimateComparisonPassed, false);
});
test('CLI requires a new explicit report outside the repository and cannot overwrite existing data', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'football-baseline-research-'));
  try {
    const output = path.join(directory, 'report.json');
    research.validateOutput(output);
    fs.writeFileSync(output, 'retained');
    assert.throws(() => research.validateOutput(output), /new/);
    assert.equal(fs.readFileSync(output, 'utf8'), 'retained');
    assert.throws(() => research.validateOutput(path.join(__dirname, 'report.json')), /outside/);
    assert.throws(() => research.main([]), /Usage/);
  } finally { fs.rmSync(directory, { recursive: true }); }
});
