'use strict';

// All network behavior below is injected. These fixtures neither download real
// data nor assert that synthetic timestamps authenticate a provider.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const cp = require('node:child_process');
const source = require('../scripts/openLigaResearchSource.cjs');
const collector = require('../scripts/collectOpenLigaResearch.cjs');
const START = '2026-12-15T18:40:00.000Z';
const clone = value => structuredClone(value);
function row(id = 100, overrides = {}) {
  return {
    matchID: id, matchDateTime: '2026-12-12T16:00:00', matchDateTimeUTC: '2026-12-12T15:00:00Z',
    timeZoneID: 'GMT Standard Time', leagueId: 5996, leagueShortcut: 'pl', leagueSeason: 2026,
    leagueName: 'Premier League 2026/2027', group: { groupOrderID: 15, groupID: 10015, groupName: '15. Spieltag' },
    team1: { teamId: 370, teamName: 'FC Liverpool', teamIconUrl: 'data:image/png;base64,DO_NOT_PUBLISH' },
    team2: { teamId: 8792, teamName: 'Leeds United', teamIconUrl: 'https://example.invalid/crest.png' },
    lastUpdateDateTime: '2026-12-13T18:00:00.123', matchIsFinished: true,
    matchResults: [
      { resultTypeID: 1, resultTypeKind: 'HalfTime', pointsTeam1: 1, pointsTeam2: 0 },
      { resultTypeID: 2, resultTypeKind: 'After90Minutes', pointsTeam1: 2, pointsTeam2: 1 },
    ],
    goals: [{ goalGetterName: 'UNNECESSARY_PERSON_FIELD' }], location: { locationCity: 'not-an-identity' },
    ...overrides,
  };
}
function bodyRows() {
  return [
    row(100, { matchDateTimeUTC: '2026-12-05T15:00:00Z', group: { groupOrderID: 14 } }),
    row(101),
    row(102, { matchDateTimeUTC: '2026-12-19T15:00:00Z', matchIsFinished: false, matchResults: [], group: { groupOrderID: 16 } }),
    row(103, { matchDateTimeUTC: '2026-12-26T15:00:00Z', matchIsFinished: false, matchResults: [], group: { groupOrderID: 17 } }),
  ];
}
function transport(raw, overrides = {}) {
  return {
    version: source.RECEIPT_VERSION, sourceUrl: source.sourceUrl(2026),
    requestStartedAt: '2026-12-15T18:39:59.000Z', receivedAt: START,
    statusCode: 200, completeBody: true, bytes: raw.length, rawSha256: source.sha256(raw),
    contentType: 'application/json', clockBasis: 'actual-local-https-response-observation', ...overrides,
  };
}
function snapshot(rows = [row()], overrides = {}) {
  const raw = Buffer.from(JSON.stringify(rows));
  return source.parseSource(raw, transport(raw, overrides), { season: 2026 });
}
function withDirectory(action) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openliga-research-test-'));
  const paths = { root, stateDir: path.join(root, 'state'), rawDir: path.join(root, 'private-raw') };
  return Promise.resolve().then(() => action(paths)).finally(() => fs.rmSync(root, { recursive: true }));
}
function runtime({ rows = bodyRows(), token = '2026-12-14T10:00:00.000', failStatus = null,
  retryAfter = null, start = START } = {}) {
  let tick = Date.parse(start);
  const calls = [], sleeps = [];
  const clock = () => new Date(tick++).toISOString();
  const request = async url => {
    calls.push(url);
    const raw = Buffer.from(JSON.stringify(failStatus ? { error: 'private-error-body' }
      : url.includes('/getlastchangedate/') ? token : rows));
    const requestStartedAt = clock(), receivedAt = clock();
    return { raw, receipt: {
      version: source.RECEIPT_VERSION, sourceUrl: url, requestStartedAt, receivedAt,
      statusCode: failStatus || 200, completeBody: true, bytes: raw.length, rawSha256: source.sha256(raw),
      clockBasis: 'actual-local-https-response-observation',
      headers: { 'content-type': 'application/json', ...(retryAfter ? { 'retry-after': retryAfter } : {}) },
    } };
  };
  return { clock, request, sleep: async ms => { sleeps.push(ms); tick += ms; }, calls, sleeps };
}
function publicFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? publicFiles(file) : [file];
  });
}
test('strict projection retains native IDs, explicit UTC and ordinary full-time scores without display payloads', () => {
  const value = snapshot();
  assert.equal(source.verifySnapshot(value), true);
  assert.equal(value.sourceNamespace, 'openligadb:pl:2026');
  assert.equal(value.leagueId, 5996);
  assert.equal(value.matches[0].sourceEventId, '100');
  assert.equal(value.matches[0].homeEntityId, '370');
  assert.equal(value.matches[0].scoreScope, 'regulation-90min');
  assert.equal(value.matches[0].scoreHome, 2);
  assert.equal(value.matches[0].kickoffAt, '2026-12-12T15:00:00Z');
  const text = JSON.stringify(value);
  for (const forbidden of ['teamIconUrl', 'DO_NOT_PUBLISH', 'UNNECESSARY_PERSON_FIELD', 'lastUpdateDateTime', 'timeZoneID']) {
    assert.equal(text.includes(forbidden), false);
  }
  assert.equal(value.originalRawRetainedInState, false);
  assert.equal(value.sourceVerification, 'community-source-unverified');
  assert.equal(value.productionEligible, false);
  assert.equal(value.license.id, 'ODbL-1.0');
  assert.notEqual(value.projectionHash, value.rawSha256);
});
test('foreign league, season, duplicate IDs, invalid ordered IDs and unzoned kickoff fail before projection', () => {
  for (const bad of [
    row(100, { leagueShortcut: 'bl1' }), row(100, { leagueSeason: 2025 }),
    row(100, { matchDateTimeUTC: '2026-12-12T15:00:00' }),
    row(100, { matchDateTimeUTC: '2026-02-30T15:00:00Z' }),
    row(100, { matchID: 1000000000000000 }),
    row(100, { team2: { teamId: 370, teamName: 'different label cannot repair same ID' } }),
  ]) assert.throws(() => snapshot([bad]));
  assert.throws(() => snapshot([row(), row()]), /DUPLICATE_MATCH_ID/);
  assert.throws(() => snapshot([row(), row(101, { leagueId: 5997 })]), /LEAGUE_IDENTITY/);
});
test('result type identity is independent of array order; ambiguous, extra-time and malformed scores are quarantined', () => {
  const reversed = row(); reversed.matchResults.reverse();
  assert.equal(snapshot([reversed]).matches[0].scoreHome, 2);
  for (const change of [
    r => { r.matchResults = []; },
    r => { r.matchResults.push(clone(r.matchResults[1])); },
    r => { r.matchResults[1].resultTypeKind = 'AfterExtraTime'; },
    r => { r.matchResults[1].pointsTeam1 = null; },
    r => { r.matchResults[1].pointsTeam1 = '2'; },
    r => { r.matchResults[1].pointsTeam1 = 21; },
  ]) {
    const r = row(); change(r);
    const value = snapshot([r]);
    assert.equal(value.matches[0].status, 'quarantined');
    assert.equal(value.matches[0].scoreHome, null);
    assert.equal(source.verifySnapshot(value), true);
  }
});
test('unplayed rows never become zero-zero; expired fixtures and one-nanosecond future kickoffs stay distinct', () => {
  const value = snapshot([
    row(1, { matchIsFinished: false, matchResults: [] }),
    row(2, { matchIsFinished: false, matchResults: [], matchDateTimeUTC: '2026-12-15T18:40:00.000000001Z' }),
    row(3, { matchDateTimeUTC: '2026-12-15T18:40:00.000000001Z' }),
  ]);
  assert.deepEqual(value.matches.map(r => r.status), ['awaiting-result', 'scheduled', 'quarantined']);
  assert(value.matches.every(r => r.scoreHome === null && r.scoreAway === null));
  assert.equal(source.verifySnapshot(value), true);
});
test('raw byte commitment, completed 200 and real receipt clock scope cannot be silently replaced', () => {
  const raw = Buffer.from(JSON.stringify([row()]));
  for (const override of [
    { rawSha256: 'a'.repeat(64) }, { bytes: raw.length + 1 }, { completeBody: false }, { statusCode: 302 },
    { receivedAt: '2026-12-15T18:39:58.000Z' }, { clockBasis: 'provider-last-update' }, { contentType: 'text/html' },
  ]) assert.throws(() => source.parseSource(raw, transport(raw, override), { season: 2026 }));
});
test('semantic identity ignores fetch time, names and irrelevant provider changes but binds forecast and result facts', () => {
  const original = snapshot(), changedRow = row();
  changedRow.team1.teamName = 'Liverpool renamed display';
  changedRow.team1.teamIconUrl = 'data:image/png;base64,ANOTHER_PRIVATE_IMAGE';
  changedRow.lastUpdateDateTime = '2030-01-01T00:00:00';
  const changed = snapshot([changedRow], { requestStartedAt: '2026-12-15T18:40:01.000Z', receivedAt: '2026-12-15T18:40:02.000Z' });
  assert.equal(changed.semanticHash, original.semanticHash);
  assert.notEqual(changed.projectionHash, original.projectionHash);
  assert.notEqual(changed.rawSha256, original.rawSha256);
  for (const mutate of [
    r => { r.team2.teamId = 9000; },
    r => { r.matchDateTimeUTC = '2026-12-12T16:00:00Z'; },
    r => { r.matchResults[1].pointsTeam2 = 2; },
    r => { r.matchIsFinished = false; },
  ]) { const r = row(); mutate(r); assert.notEqual(snapshot([r]).semanticHash, original.semanticHash); }
});
test('projection verification rejects extra fields and changed bindings even after an outer rehash', () => {
  const original = snapshot();
  for (const mutate of [
    s => { s.matches[0].teamIconUrl = 'data:image/png;base64,NO'; },
    s => { s.receipt.rawSha256 = 'a'.repeat(64); },
    s => { s.matches[0].scoreHome = 7; },
    s => { s.productionEligible = true; },
    s => { s.counts.finished = 9; },
  ]) {
    const changed = clone(original); mutate(changed);
    const { projectionHash, ...body } = changed; changed.projectionHash = source.stableHash(body);
    assert.equal(source.verifySnapshot(changed), false);
  }
});
test('bootstrap makes one bounded season request and public state contains no raw bodies or image fields', () => withDirectory(async dirs => {
  const mock = runtime(), result = await collector.collect(dirs, mock);
  assert.equal(result.ok, true); assert.equal(result.status, 'bootstrap');
  assert.deepEqual(mock.calls, [source.sourceUrl(2026)]);
  assert.equal(result.requests, 1);
  const state = collector.loadState(dirs.stateDir, 2026);
  assert.equal(source.verifySnapshot(state.snapshot), true);
  assert.equal(collector.verifyCache(state.cache), true);
  assert.deepEqual(state.cache.boundGroupTokens, {}, 'body fetched before any poll cannot bind future tokens');
  const files = publicFiles(dirs.stateDir);
  assert.equal(files.filter(file => file.endsWith('.body')).length, 0);
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(/DO_NOT_PUBLISH|teamIconUrl|UNNECESSARY_PERSON_FIELD/.test(content), false);
  }
  assert(fs.readdirSync(dirs.rawDir).some(file => file.endsWith('.body')));
}));
test('unknown tokens require a new body after polls; a revision between bootstrap and first poll cannot disappear', () => withDirectory(async dirs => {
  await collector.collect(dirs, runtime());
  const revised = bodyRows(); revised[1].matchResults[1].pointsTeam1 = 3;
  const mock = runtime({ rows: revised, start: '2026-12-15T19:00:00.000Z' });
  const out = await collector.collect(dirs, mock);
  assert.equal(out.ok, true); assert.equal(out.status, 'updated');
  assert.equal(out.requests, 5); assert.equal(out.checkedGroups.length, 4);
  assert(mock.calls.slice(0, 4).every(url => url.includes('/getlastchangedate/')));
  assert.equal(mock.calls[4], source.sourceUrl(2026));
  const state = collector.loadState(dirs.stateDir, 2026);
  assert.equal(state.snapshot.matches.find(r => r.sourceEventId === '101').scoreHome, 3);
  assert.equal(Object.keys(state.cache.boundGroupTokens).length, 4);
  assert.equal(fs.readdirSync(path.join(dirs.stateDir, 'receipts')).length, 2);
}));
test('changed token with unchanged semantics preserves the first projection; bound equal tokens avoid full bodies', () => withDirectory(async dirs => {
  const initial = await collector.collect(dirs, runtime());
  const initialSnapshot = JSON.parse(fs.readFileSync(initial.snapshotPath));
  const metadataOnly = bodyRows(); metadataOnly[0].team1.teamIconUrl = 'data:image/jpeg;base64,PRIVATE_NEW_IMAGE';
  const second = await collector.collect(dirs, runtime({ rows: metadataOnly, start: '2026-12-15T19:00:00.000Z' }));
  assert.equal(second.status, 'unchanged'); assert.equal(second.requests, 5);
  assert.equal(second.projectionHash, initial.projectionHash);
  assert.notEqual(second.latestRawSha256, initial.latestRawSha256);
  assert.deepEqual(JSON.parse(fs.readFileSync(second.snapshotPath)), initialSnapshot);
  assert.equal(fs.readdirSync(path.join(dirs.stateDir, 'receipts')).length, 1);
  const thirdMock = runtime({ start: '2026-12-15T20:00:00.000Z' });
  const third = await collector.collect(dirs, thirdMock);
  assert.equal(third.status, 'unchanged'); assert.equal(third.requests, 4);
  assert(thirdMock.calls.every(url => url.includes('/getlastchangedate/')));
}));
test('429 saves valid backoff without replacing the snapshot or immediately retrying', () => withDirectory(async dirs => {
  const initial = await collector.collect(dirs, runtime());
  const before = fs.readFileSync(initial.snapshotPath);
  const failed = runtime({ failStatus: 429, retryAfter: '3600', start: '2026-12-15T19:00:00.000Z' });
  const out = await collector.collect(dirs, failed);
  assert.equal(out.ok, false); assert.equal(out.status, 'failed'); assert.equal(failed.calls.length, 1);
  assert(out.retryAfterAt >= '2026-12-15T20:00:00.000Z');
  assert.deepEqual(fs.readFileSync(initial.snapshotPath), before);
  const state = collector.loadState(dirs.stateDir, 2026);
  assert.equal(collector.verifyCache(state.cache), true);
  assert.equal(state.cache.failureCount, 1); assert.deepEqual(state.cache.boundGroupTokens, {});
  const skipped = runtime({ start: '2026-12-15T19:01:00.000Z' });
  const backoff = await collector.collect(dirs, skipped);
  assert.equal(backoff.status, 'backoff'); assert.equal(backoff.requests, 0); assert.equal(skipped.calls.length, 0);
}));
test('5xx failures increase retry delay and never commit polled tokens or foreign league IDs', () => withDirectory(async dirs => {
  const initial = await collector.collect(dirs, runtime());
  const before = fs.readFileSync(initial.snapshotPath);
  const first = await collector.collect(dirs, runtime({ failStatus: 503, start: '2026-12-15T19:00:00.000Z' }));
  assert.equal(first.ok, false); assert.equal(first.requests, 1);
  const afterFirst = JSON.parse(fs.readFileSync(first.cachePath));
  const second = await collector.collect(dirs, runtime({ failStatus: 503, start: new Date(Date.parse(first.retryAfterAt) + 1).toISOString() }));
  const afterSecond = JSON.parse(fs.readFileSync(second.cachePath));
  assert.equal(afterSecond.failureCount, 2);
  assert(Date.parse(afterSecond.retryAfterAt) - Date.parse(afterSecond.lastCheckAt)
    > Date.parse(afterFirst.retryAfterAt) - Date.parse(afterFirst.lastCheckAt));
  const foreign = bodyRows().map(r => ({ ...r, leagueId: 7000 }));
  const mismatch = await collector.collect(dirs, runtime({ rows: foreign, start: new Date(Date.parse(second.retryAfterAt) + 1).toISOString() }));
  assert.equal(mismatch.ok, false); assert.match(mismatch.errorCode, /LEAGUE_ID_CHANGED/);
  assert.deepEqual(fs.readFileSync(initial.snapshotPath), before);
  assert.deepEqual(JSON.parse(fs.readFileSync(mismatch.cachePath)).boundGroupTokens, {});
}));
test('cache integrity and raw-directory boundaries are checked before collection', () => withDirectory(async dirs => {
  await collector.collect(dirs, runtime());
  const file = path.join(dirs.stateDir, 'cache.json'), cache = JSON.parse(fs.readFileSync(file));
  cache.leagueId = 7000; fs.writeFileSync(file, JSON.stringify(cache));
  const mock = runtime({ start: '2026-12-15T19:00:00.000Z' });
  await assert.rejects(collector.collect(dirs, mock), /CACHE_INVALID/);
  assert.equal(mock.calls.length, 0);
  await assert.rejects(collector.collect({ stateDir: path.join(dirs.root, 'another'), rawDir: path.join(dirs.root, 'another', 'raw') }, mock), /RAW_MUST_BE_OUTSIDE/);
}));
test('offline CLI replays actual supplied bytes and receipt with one summary JSON and no network path', () => withDirectory(async dirs => {
  const raw = Buffer.from(JSON.stringify(bodyRows())), bodyFile = path.join(dirs.root, 'source.body');
  const receiptFile = path.join(dirs.root, 'source.receipt.json');
  fs.writeFileSync(bodyFile, raw); fs.writeFileSync(receiptFile, JSON.stringify(transport(raw)));
  const mock = runtime({ start: '2026-12-15T20:00:00.000Z' });
  const replay = await collector.collect({ stateDir: dirs.stateDir, replayBody: bodyFile, replayReceipt: receiptFile }, mock);
  assert.equal(replay.ok, true); assert.equal(replay.requests, 0); assert.equal(mock.calls.length, 0);
  const cliState = path.join(dirs.root, 'cli-state');
  const run = cp.spawnSync(process.execPath, [path.resolve(__dirname, '../scripts/collectOpenLigaResearch.cjs'),
    '--state-dir', cliState, '--replay-body', bodyFile, '--replay-receipt', receiptFile], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const printed = JSON.parse(run.stdout);
  assert.equal(printed.ok, true); assert.equal(printed.status, 'bootstrap');
  assert.equal(printed.requests, 0);
  assert.equal(run.stdout.includes('DO_NOT_PUBLISH'), false);
}));
test('polling is bounded, records partial historical coverage and respects possible-live spacing', () => {
  const rows = bodyRows();
  rows.push(row(104, { matchIsFinished: false, matchResults: [], matchDateTimeUTC: '2026-12-15T18:00:00Z' }));
  const value = snapshot(rows), cache = collector.sealCache(collector.initialCache(2026));
  const plan = collector.planGroups(value, cache, START);
  assert(plan.groups.length <= collector.MAX_POLL_GROUPS);
  assert.equal(new Set(plan.groups).size, plan.groups.length);
  assert.equal(plan.minimumSpacingMs, 30000);
  assert.match(plan.coverage, /not-an-all-history/);
});
