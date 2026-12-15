'use strict';

// Offline research only. This entry point has no network, registry, sync or
// publisher dependency. Source receipt clocks never become old result clocks.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { parse } = require('./expandedLeagueHistoryParser.cjs');
const { experiment } = require('./runLeagueBaselineExperiment.cjs');

const VERSION = 'openfootball-baseline-research-v1';
const RECEIPT_VERSION = 'openfootball-baseline-source-receipts-v1';
const REPOSITORY = 'https://github.com/openfootball/football.json';
const COMMIT = '254520874b77d916d77ce64888e7889963b4efc6';
// Original Git blob identities inspected at this exact upstream commit.
const SOURCE_BLOBS = Object.freeze({
  'LICENSE.md': '670154e3538863b2d9891fd5483160fbdfc89164',
  '2023-24/en.1.json': 'f62b11dfaf06cffd1236c2777caebb880a0cfea1',
  '2023-24/it.1.json': '674079696d1298ce45abab6a1f8953d0675b995f',
  '2024-25/en.1.json': '504f2e732fbc3c9caeb98e4382b13b094453b840',
  '2024-25/it.1.json': '5c1cb89a7b676eee1db06d79b65773220b599e96',
  '2025-26/en.1.json': '41e223ee5954e6b634beb4bc70d7188b3183c665',
  '2025-26/it.1.json': '00c57db6aa94737d6f965a67d1b89de58fcf3746',
  '2026-27/en.1.json': '60e281f0fcc51cfca1a901353666a688cf62a8ba',
  '2026-27/it.1.json': '6b8e10596db7df51f98cd81bb4ea03304e784a1f',
});
const ROOT = path.resolve(__dirname, '..');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const gitBlobSha1 = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;
const sourceUrl = file => `https://raw.githubusercontent.com/openfootball/football.json/${COMMIT}/${file}`;
const inside = (file, directory) => file === directory || file.startsWith(directory + path.sep);
const tally = values => values.reduce((counts, value) => {
  counts[value] = (counts[value] || 0) + 1; return counts;
}, {});
function range(rows) {
  const dates = rows.map(row => row.date).sort();
  return { rows: rows.length, firstDate: dates[0] || null, lastDate: dates.at(-1) || null };
}
function readBounded(directory, relative, maximum) {
  const file = path.join(directory, relative);
  assert(inside(fs.realpathSync(file), directory) && !fs.lstatSync(file).isSymbolicLink(), 'source path escape or symlink');
  const stat = fs.statSync(file);
  assert(stat.isFile() && stat.size > 0 && stat.size <= maximum, 'source byte bound');
  return fs.readFileSync(file);
}
function validateReceipts(manifest, asOf) {
  assert(instant(asOf), 'canonical inspection clock required');
  assert(manifest?.version === RECEIPT_VERSION && manifest.repository === REPOSITORY
    && manifest.commit === COMMIT, 'fixed source identity required');
  assert(Array.isArray(manifest.files), 'source receipt list required');
  assert.deepEqual(manifest.files.map(entry => entry.path).sort(), Object.keys(SOURCE_BLOBS).sort(), 'exact nine source files required');
  for (const entry of manifest.files) {
    assert(entry.sourceUrl === sourceUrl(entry.path) && entry.gitBlobSha1 === SOURCE_BLOBS[entry.path], 'source URL or Git blob identity');
    assert(instant(entry.requestedAt) && instant(entry.receivedAt)
      && entry.requestedAt <= entry.receivedAt && entry.receivedAt <= asOf, 'receipt clock order or future receipt');
    assert(['actual-connector-response-observation', 'actual-http-response-observation'].includes(entry.clockBasis), 'actual acquisition clock basis required');
    assert(Number.isSafeInteger(entry.bytes) && entry.bytes > 0 && entry.bytes <= 2 * 1024 * 1024
      && /^[a-f0-9]{64}$/.test(entry.sha256 || ''), 'receipt byte metadata required');
  }
}
function verifySourceBytes(entry, bytes) {
  assert(bytes.length === entry.bytes && sha256(bytes) === entry.sha256, 'original source bytes differ from receipt');
  assert(gitBlobSha1(bytes) === SOURCE_BLOBS[entry.path] && entry.gitBlobSha1 === SOURCE_BLOBS[entry.path], 'original bytes differ from fixed Git blob');
}
function readSources(inputDir, asOf = new Date().toISOString()) {
  assert(path.isAbsolute(inputDir), 'absolute input directory required');
  const directory = fs.realpathSync(inputDir);
  const manifestBytes = readBounded(directory, 'source-receipts.json', 64 * 1024);
  const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes));
  validateReceipts(manifest, asOf);
  const rows = [], files = [];
  for (const entry of [...manifest.files].sort((a, b) => a.path.localeCompare(b.path))) {
    const bytes = readBounded(directory, entry.path, 2 * 1024 * 1024);
    verifySourceBytes(entry, bytes);
    if (entry.path === 'LICENSE.md') {
      assert(bytes.toString('utf8').startsWith('CC0 1.0 Universal'), 'CC0 license required');
      files.push({ ...entry, kind: 'license' }); continue;
    }
    const [season, name] = entry.path.split('/'), league = name.replace('.json', '');
    const parsed = parse(bytes, { league, season, knownAt: entry.receivedAt });
    rows.push(...parsed.rows.map(row => ({ ...row, sourceSha256: entry.sha256, sourceUrl: entry.sourceUrl })));
    files.push({ ...entry, kind: 'results', league, season, title: parsed.title,
      totalRows: parsed.rows.length + parsed.excluded.length, acceptedRows: parsed.rows.length,
      rejectedRows: parsed.excluded.length, rejectedByReason: tally(parsed.excluded.map(row => row.reason)),
      acceptedDateRange: range(parsed.rows) });
  }
  return { rows, files, manifestSha256: sha256(manifestBytes), originalGitBlobsVerified: true,
    lastSourceReceivedAt: manifest.files.map(entry => entry.receivedAt).sort().at(-1) };
}
function describeCoverage(rows, files, asOf) {
  const day = asOf.slice(0, 10), today = Date.parse(day + 'T00:00:00.000Z');
  return [...new Set(rows.map(row => row.league))].sort().map(league => {
    const selected = rows.filter(row => row.league === league), dates = range(selected);
    const sourceFiles = files.filter(file => file.league === league);
    return { league, ...dates,
      sourceRows: sourceFiles.reduce((sum, file) => sum + file.totalRows, 0),
      rejectedRows: sourceFiles.reduce((sum, file) => sum + file.rejectedRows, 0),
      bySeason: Object.fromEntries([...new Set(selected.map(row => row.season))].sort()
        .map(season => [season, range(selected.filter(row => row.season === season))])),
      calendar2026Rows: selected.filter(row => row.date >= '2026-01-01').length,
      staleness: { asOf, dateBasis: 'UTC-calendar-days-from-last-accepted-result-date',
        ageDays: dates.lastDate ? (today - Date.parse(dates.lastDate + 'T00:00:00.000Z')) / 86400000 : null,
        recentWindowDays: 60,
        rowsWithinRecentWindow: selected.filter(row => Date.parse(row.date + 'T00:00:00.000Z') >= today - 60 * 86400000).length },
      teams: [...new Set(selected.flatMap(row => [row.home, row.away]))].sort().map(team => {
        const history = selected.filter(row => row.home === team || row.away === team);
        return { literalName: team, ...range(history),
          currentSourceSeasonRows: history.filter(row => row.season === '2026-27').length };
      }) };
  });
}
function buildReport(input, { clock = () => new Date().toISOString() } = {}) {
  const startedAt = clock();
  assert(instant(startedAt) && instant(input.lastSourceReceivedAt)
    && input.lastSourceReceivedAt <= startedAt, 'training cannot precede receipt');
  const result = experiment(input.rows);
  const completedAt = clock();
  assert(instant(completedAt) && startedAt <= completedAt, 'fit completion clock');
  const reports = result.reports.map(report => {
    const { split, coverage, statisticalGatePassed, nextSeasonEvaluation, ...rest } = report;
    const rows = input.rows.filter(row => row.league === report.league);
    return { ...rest,
      periods: {
        training: { rule: 'date < 2024-01-01', ...range(rows.filter(row => row.date < '2024-01-01')) },
        selection: { rule: '2024-01-01 <= date < 2025-01-01', ...range(rows.filter(row => row.date >= '2024-01-01' && row.date < '2025-01-01')) },
        holdout: { rule: '2025-01-01 <= date < 2026-01-01', ...range(rows.filter(row => row.date >= '2025-01-01' && row.date < '2026-01-01')) },
        calendar2026Diagnostic: { rule: 'date >= 2026-01-01', ...range(rows.filter(row => row.date >= '2026-01-01')) },
      },
      pointEstimateComparisonPassed: statisticalGatePassed === true,
      calendar2026Diagnostic: nextSeasonEvaluation || null,
    };
  });
  const implementation = Object.fromEntries([
    'runOpenFootballBaselineResearch.cjs', 'expandedLeagueHistoryParser.cjs', 'runLeagueBaselineExperiment.cjs',
    'collectLeagueTextHistory.cjs', '../src/services/leagueBaselineScope.cjs',
  ].map(file => [file, sha256(fs.readFileSync(path.resolve(__dirname, file)))]));
  const body = { version: VERSION, startedAt, completedAt,
    researchOnly: true, formalEligible: false, productionEligible: false,
    historicalAsOfVerified: false, prospectiveValidated: false, calibrationMeasured: false,
    marketComparisonAvailable: false, productionWrites: 0, registryWrites: 0, publisherWrites: 0,
    scope: 'retrospective-chronological-statistical-experiment-not-historical-decision-backtest',
    source: { repository: REPOSITORY, commit: COMMIT, license: 'CC0-1.0',
      manifestSha256: input.manifestSha256, lastSourceReceivedAt: input.lastSourceReceivedAt,
      receiptScope: 'actual-acquisition-only-not-historical-publication-or-official-result-observation',
      originalGitBlobsVerified: input.originalGitBlobsVerified === true, officialResultVerification: false, files: input.files },
    acceptedRows: input.rows.length,
    rejectedRows: input.files.reduce((sum, file) => sum + (file.rejectedRows || 0), 0),
    coverage: describeCoverage(input.rows, input.files, startedAt),
    method: { implementation, experimentVersion: result.version,
      selection: 'two regularization values x five mixture weights; selection sees only 2024 labels',
      holdout: 'single fit through 2024; fixed parameters score all 2025 matches; no within-period updates',
      calendar2026Diagnostic: 'single fit through 2025; fixed parameters score available 2026 labels',
      forwardCandidate: 'refitted on all accepted labels after evaluation; never used for reported holdout metrics',
      brier: 'mean sum of squared errors across three outcomes; range 0 to 2; lower is better',
      logLoss: 'mean negative natural log probability of observed outcome; lower is better',
      comparator: 'smoothed outcome frequencies from the same training rows; no market comparator',
      pointEstimateComparison: 'both holdout scores below training-frequency baseline and Poisson fits converge; not statistical significance or calibration certification' },
    reports,
    limitations: ['community-results-not-official-settlement', 'historical-knowledge-clock-unavailable',
      'fixed-source-season-coverage-may-be-incomplete-or-stale', 'ambiguous-score-arrays-excluded',
      'source-literal-team-names-only-no-canonical-match-binding', 'nominal-home-away-not-verified-venue',
      'no-odds-lineups-injuries-xg-or-profit-estimate', 'no-calibration-fit-or-prospective-performance-validation'],
  };
  return { ...body, contentHash: sha256(JSON.stringify(body)) };
}
function validateOutput(output) {
  assert(path.isAbsolute(output), 'absolute output path required');
  const parent = fs.realpathSync(path.dirname(output));
  assert(!inside(parent, ROOT), 'research output must be outside the repository');
  assert(!fs.existsSync(output), 'output must be new');
}
function run(inputDir, output) {
  validateOutput(output);
  const report = buildReport(readSources(inputDir));
  const descriptor = fs.openSync(output, 'wx', 0o600);
  try { fs.writeFileSync(descriptor, JSON.stringify(report, null, 2) + '\n'); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
  return { output, contentHash: report.contentHash, acceptedRows: report.acceptedRows, rejectedRows: report.rejectedRows,
    reports: report.reports.map(({ league, status, periods, pointEstimateComparisonPassed, evaluation }) =>
      ({ league, status, periods, pointEstimateComparisonPassed, evaluation })),
    researchOnly: true, formalEligible: false, productionWrites: 0 };
}
function main(args) {
  assert(args.length === 4 && args[0] === '--input-dir' && args[2] === '--output',
    'Usage: node scripts/runOpenFootballBaselineResearch.cjs --input-dir <absolute-source-directory> --output <new-absolute-report-outside-repository>');
  console.log(JSON.stringify(run(args[1], args[3]), null, 2));
}
if (require.main === module) {
  try { main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { VERSION, RECEIPT_VERSION, REPOSITORY, COMMIT, SOURCE_BLOBS,
  sourceUrl, sha256, gitBlobSha1, validateReceipts, verifySourceBytes, readSources,
  describeCoverage, buildReport, validateOutput, run, main };
