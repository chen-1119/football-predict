'use strict';

// Standalone research collection. Public state contains selected projections
// only. Full transport bodies are written exclusively to an explicit private
// raw directory and never copied into the state directory.
const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const source = require('./openLigaResearchSource.cjs');

const CACHE_VERSION = 'openliga-research-cache-v1';
const USER_AGENT = 'football-predict-research/1.0 (+https://github.com/chen-1119/football-predict/issues)';
const MAX_STATE_BYTES = 2 * 1024 * 1024;
const MAX_POLL_GROUPS = 4;
const HASH = /^[a-f0-9]{64}$/;
const nowIso = () => new Date().toISOString();
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (condition, code) => {
  if (!condition) { const error = new Error('OPENLIGA_COLLECT_' + code); error.code = error.message; throw error; }
};
const inside = (file, directory) => file === directory || file.startsWith(directory + path.sep);
const keys = (value, expected) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).sort().join('|') === [...expected].sort().join('|');
const validGroup = value => Number.isSafeInteger(value) && value > 0 && value <= 100;
const canonicalClock = value => {
  try { return source.receiptClock(value) === value; } catch { return false; }
};
const optionalClock = value => value === null || canonicalClock(value);
const safeCode = error => typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,100}$/.test(error.code)
  ? error.code : 'OPENLIGA_COLLECT_FAILED';
function directory(name) {
  check(typeof name === 'string' && path.isAbsolute(name), 'ABSOLUTE_DIRECTORY');
  const resolved = path.resolve(name);
  fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  check(fs.lstatSync(resolved).isDirectory() && !fs.lstatSync(resolved).isSymbolicLink()
    && fs.realpathSync(resolved) === resolved, 'DIRECTORY_BOUNDARY');
  return resolved;
}
function readBytes(file, maximum = MAX_STATE_BYTES) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const before = fs.fstatSync(fd);
    check(before.isFile() && before.nlink === 1 && before.size > 0 && before.size <= maximum, 'FILE_BOUND');
    const bytes = fs.readFileSync(fd), after = fs.fstatSync(fd);
    check(before.size === after.size && before.mtimeMs === after.mtimeMs, 'FILE_CHANGED');
    return bytes;
  } finally { fs.closeSync(fd); }
}
function readJSON(file, maximum) { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readBytes(file, maximum))); }
function writeNew(file, bytes) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}
function atomicJSON(file, value) {
  try { check(!fs.lstatSync(file).isSymbolicLink(), 'STATE_SYMLINK'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const temporary = file + '.' + crypto.randomBytes(12).toString('hex') + '.tmp';
  try { writeNew(temporary, JSON.stringify(value, null, 2) + '\n'); fs.renameSync(temporary, file); }
  finally { try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; } }
}
function initialCache(season) {
  return {
    version: CACHE_VERSION, sourceNamespace: source.namespace(season), season, leagueId: null,
    snapshotProjectionHash: null, semanticHash: null, boundGroupTokens: {}, pollCursor: 0,
    checkedGroups: [], lastCheckAt: null, lastSuccessfulBodyReceivedAt: null, lastBodyObservation: null,
    lastAttempt: null, failureCount: 0, retryAfterAt: null,
  };
}
function sealCache(value) {
  const { cacheHash, ...body } = value;
  return { ...body, cacheHash: source.stableHash(body) };
}
function changeToken(raw) {
  check(Buffer.isBuffer(raw) && raw.length > 0 && raw.length <= 4096, 'CHANGE_TOKEN_BOUND');
  const token = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  check(typeof token === 'string' && token.length <= 100
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})?$/.test(token), 'CHANGE_TOKEN_SHAPE');
  // This is an opaque provider cache token, never a knowledge/UTC clock.
  return token;
}
function verifyCache(cache) {
  try {
    check(keys(cache, ['version', 'sourceNamespace', 'season', 'leagueId', 'snapshotProjectionHash', 'semanticHash',
      'boundGroupTokens', 'pollCursor', 'checkedGroups', 'lastCheckAt', 'lastSuccessfulBodyReceivedAt',
      'lastBodyObservation', 'lastAttempt', 'failureCount', 'retryAfterAt', 'cacheHash']), 'CACHE_SHAPE');
    check(cache.version === CACHE_VERSION && cache.sourceNamespace === source.namespace(cache.season), 'CACHE_IDENTITY');
    check(cache.leagueId === null || (Number.isSafeInteger(cache.leagueId) && cache.leagueId > 0 && cache.leagueId <= 999999999999999), 'CACHE_LEAGUE');
    check((cache.snapshotProjectionHash === null && cache.semanticHash === null && cache.leagueId === null)
      || (HASH.test(cache.snapshotProjectionHash) && HASH.test(cache.semanticHash) && cache.leagueId !== null), 'CACHE_SNAPSHOT');
    check(optionalClock(cache.lastCheckAt) && optionalClock(cache.lastSuccessfulBodyReceivedAt)
      && optionalClock(cache.retryAfterAt) && Number.isSafeInteger(cache.failureCount)
      && cache.failureCount >= 0 && cache.failureCount <= 30, 'CACHE_CLOCK');
    check(Number.isSafeInteger(cache.pollCursor) && cache.pollCursor >= 0 && cache.pollCursor < 100
      && Array.isArray(cache.checkedGroups) && cache.checkedGroups.length <= MAX_POLL_GROUPS
      && cache.checkedGroups.every(validGroup) && new Set(cache.checkedGroups).size === cache.checkedGroups.length, 'CACHE_GROUPS');
    check(cache.boundGroupTokens && typeof cache.boundGroupTokens === 'object' && !Array.isArray(cache.boundGroupTokens)
      && Object.keys(cache.boundGroupTokens).length <= 100, 'CACHE_TOKENS');
    for (const [group, token] of Object.entries(cache.boundGroupTokens)) {
      check(String(Number(group)) === group && validGroup(Number(group))
        && keys(token, ['token', 'checkedAt', 'bodyReceivedAt', 'bodyRawSha256'])
        && changeToken(Buffer.from(JSON.stringify(token.token))) === token.token
        && canonicalClock(token.checkedAt) && canonicalClock(token.bodyReceivedAt)
        && token.checkedAt <= token.bodyReceivedAt && HASH.test(token.bodyRawSha256), 'CACHE_TOKEN_BINDING');
    }
    if (cache.lastBodyObservation !== null) {
      const body = cache.lastBodyObservation;
      check(keys(body, ['requestStartedAt', 'receivedAt', 'rawSha256', 'rawBytes', 'projectionHash', 'semanticHash'])
        && canonicalClock(body.requestStartedAt) && canonicalClock(body.receivedAt) && body.requestStartedAt <= body.receivedAt
        && HASH.test(body.rawSha256) && HASH.test(body.projectionHash) && HASH.test(body.semanticHash)
        && Number.isSafeInteger(body.rawBytes) && body.rawBytes > 0 && body.rawBytes <= source.MAX_RAW_BYTES
        && body.receivedAt === cache.lastSuccessfulBodyReceivedAt, 'CACHE_BODY');
    }
    if (cache.lastAttempt !== null) {
      const attempt = cache.lastAttempt;
      check(keys(attempt, ['status', 'at', 'requests', 'checkedGroups', 'errorCode', 'httpStatus'])
        && ['bootstrap', 'updated', 'unchanged', 'failed'].includes(attempt.status)
        && canonicalClock(attempt.at) && Number.isSafeInteger(attempt.requests) && attempt.requests >= 0 && attempt.requests <= 5
        && Array.isArray(attempt.checkedGroups) && attempt.checkedGroups.length <= MAX_POLL_GROUPS
        && attempt.checkedGroups.every(validGroup)
        && (attempt.errorCode === null || /^[A-Z][A-Z0-9_]{0,100}$/.test(attempt.errorCode))
        && (attempt.httpStatus === null || (Number.isSafeInteger(attempt.httpStatus) && attempt.httpStatus >= 100 && attempt.httpStatus <= 599)), 'CACHE_ATTEMPT');
    }
    const { cacheHash, ...body } = cache;
    return HASH.test(cacheHash) && source.stableHash(body) === cacheHash;
  } catch { return false; }
}
function loadState(stateDir, season) {
  let cache;
  try { cache = readJSON(path.join(stateDir, 'cache.json')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return { cache: sealCache(initialCache(season)), snapshot: null }; }
  check(verifyCache(cache) && cache.season === season, 'CACHE_INVALID_OR_OTHER_SEASON');
  if (cache.snapshotProjectionHash === null) return { cache, snapshot: null };
  // The committed cache pointer is authoritative after a local interrupted
  // write. snapshot.json is only the convenient current projection.
  const snapshot = readJSON(path.join(stateDir, 'receipts', cache.snapshotProjectionHash + '.json'));
  check(source.verifySnapshot(snapshot) && snapshot.projectionHash === cache.snapshotProjectionHash
    && snapshot.semanticHash === cache.semanticHash && snapshot.leagueId === cache.leagueId
    && snapshot.sourceNamespace === cache.sourceNamespace, 'CACHE_SNAPSHOT_BINDING');
  return { cache, snapshot };
}
function planGroups(snapshot, cache, now) {
  check(source.verifySnapshot(snapshot) && canonicalClock(now), 'POLL_PLAN_INPUT');
  const groups = [...new Set(snapshot.matches.map(row => row.groupOrderId))].sort((a, b) => a - b);
  const at = Date.parse(now), ordered = [...snapshot.matches].sort((a, b) => Date.parse(a.kickoffAt) - Date.parse(b.kickoffAt));
  const recent = [...ordered].reverse().filter(row => Date.parse(row.kickoffAt) <= at);
  const upcoming = ordered.find(row => Date.parse(row.kickoffAt) > at);
  const selected = [];
  const add = group => { if (validGroup(group) && !selected.includes(group) && selected.length < MAX_POLL_GROUPS) selected.push(group); };
  if (upcoming) add(upcoming.groupOrderId);
  for (const row of recent) { if (selected.length >= 3) break; add(row.groupOrderId); }
  if (!selected.length) add(groups[0]);
  let cursor = cache.pollCursor % groups.length;
  for (let i = 0; i < groups.length; i++) {
    const candidate = groups[cursor]; cursor = (cursor + 1) % groups.length;
    if (!selected.includes(candidate)) { add(candidate); break; }
  }
  const possibleLive = snapshot.matches.some(row => row.status !== 'finished'
    && Date.parse(row.kickoffAt) <= at && Date.parse(row.kickoffAt) + 3 * 3600000 >= at);
  return { groups: selected, nextCursor: cursor, allKnownGroups: groups.length,
    coverage: 'nearby-groups-plus-one-rotating-group;not-an-all-history-change-check', minimumSpacingMs: possibleLive ? 30000 : 1100 };
}
function validateURL(url) {
  const parsed = new URL(url);
  check(parsed.origin === source.ORIGIN && !parsed.search && !parsed.hash
    && /^\/(?:getmatchdata\/pl\/20\d{2}|getlastchangedate\/pl\/20\d{2}\/(?:[1-9]\d?|100))$/.test(parsed.pathname), 'URL_ALLOWLIST');
}
function requestRaw(url, { clock = nowIso, maxBytes = source.MAX_RAW_BYTES, timeoutMs = 30000 } = {}) {
  validateURL(url);
  return new Promise(resolve => {
    const requestStartedAt = clock();
    source.receiptClock(requestStartedAt);
    let request, chunks = [], size = 0, statusCode = null, headers = {}, done = false;
    const finish = (errorCode, completeBody) => {
      if (done) return; done = true; clearTimeout(timer);
      const receivedAt = clock(), raw = Buffer.concat(chunks);
      resolve({ raw, receipt: { version: source.RECEIPT_VERSION, sourceUrl: url, requestStartedAt, receivedAt,
        statusCode, completeBody, bytes: raw.length, rawSha256: source.sha256(raw), headers,
        clockBasis: 'actual-local-https-response-observation', errorCode } });
    };
    const timer = setTimeout(() => {
      if (request) request.destroy();
      finish('REQUEST_TIMEOUT', false);
    }, timeoutMs);
    try {
      request = https.get(url, { headers: { Accept: 'application/json', 'Accept-Encoding': 'identity', 'User-Agent': USER_AGENT },
        timeout: timeoutMs }, response => {
        statusCode = response.statusCode;
        headers = Object.fromEntries(['content-type', 'date', 'etag', 'last-modified', 'retry-after']
          .filter(key => typeof response.headers[key] === 'string').map(key => [key, response.headers[key]]));
        response.on('data', chunk => {
          size += chunk.length;
          if (size > maxBytes) { response.destroy(); request.destroy(); finish('RESPONSE_TOO_LARGE', false); }
          else chunks.push(chunk);
        });
        response.on('end', () => finish(null, true));
        response.on('error', () => finish('RESPONSE_FAILED', false));
      });
      request.on('timeout', () => { request.destroy(); finish('REQUEST_TIMEOUT', false); });
      request.on('error', () => finish('REQUEST_FAILED', false));
    } catch { finish('REQUEST_FAILED', false); }
  });
}
function archiveRaw(rawDir, result) {
  const id = result.receipt.receivedAt.replace(/\D/g, '') + '-' + crypto.randomBytes(8).toString('hex');
  writeNew(path.join(rawDir, id + '.body'), result.raw);
  writeNew(path.join(rawDir, id + '.receipt.json'), JSON.stringify(result.receipt, null, 2) + '\n');
}
function validateTransport(result, url, started, finished) {
  const receipt = result?.receipt, raw = result?.raw;
  check(Buffer.isBuffer(raw) && raw.length <= source.MAX_RAW_BYTES && receipt?.sourceUrl === url
    && canonicalClock(receipt.requestStartedAt) && canonicalClock(receipt.receivedAt)
    && started <= receipt.requestStartedAt && receipt.requestStartedAt <= receipt.receivedAt && receipt.receivedAt <= finished
    && receipt.bytes === raw.length && source.sha256(raw) === receipt.rawSha256
    && receipt.clockBasis === 'actual-local-https-response-observation', 'TRANSPORT_BINDING');
  if (receipt.statusCode !== 200 || receipt.completeBody !== true) {
    const code = receipt.statusCode === 429 ? 'HTTP_429'
      : receipt.statusCode >= 500 ? 'HTTP_5XX' : receipt.statusCode ? 'HTTP_NOT_OK' : 'NETWORK_FAILED';
    const error = new Error('OPENLIGA_COLLECT_' + code); error.code = error.message;
    error.receipt = receipt; throw error;
  }
  check(/^application\/json(?:\s*;|$)/i.test(receipt.headers?.['content-type'] || receipt.contentType || ''), 'JSON_RESPONSE_REQUIRED');
}
function retryDelayMs(receipt, failureCount, now) {
  const exponential = Math.min(24 * 3600000, 5 * 60000 * Math.pow(2, Math.min(failureCount - 1, 12)));
  const header = receipt?.headers?.['retry-after'];
  let providerDelay = 0;
  if (typeof header === 'string' && /^\d{1,8}$/.test(header)) providerDelay = Number(header) * 1000;
  else if (typeof header === 'string' && Number.isFinite(Date.parse(header))) providerDelay = Math.max(0, Date.parse(header) - Date.parse(now));
  return Math.max(exponential, providerDelay);
}
function bodyObservation(snapshot) {
  return { requestStartedAt: snapshot.requestStartedAt, receivedAt: snapshot.receivedAt, rawSha256: snapshot.rawSha256,
    rawBytes: snapshot.rawBytes, projectionHash: snapshot.projectionHash, semanticHash: snapshot.semanticHash };
}
function persistSnapshot(stateDir, snapshot) {
  check(source.verifySnapshot(snapshot), 'SNAPSHOT_INVALID');
  const folder = directory(path.join(stateDir, 'receipts')), file = path.join(folder, snapshot.projectionHash + '.json');
  try { writeNew(file, JSON.stringify(snapshot, null, 2) + '\n'); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    check(source.stableHash(readJSON(file)) === source.stableHash(snapshot), 'IMMUTABLE_PROJECTION_CHANGED');
  }
  atomicJSON(path.join(stateDir, 'snapshot.json'), snapshot);
}
function summary(stateDir, cache, snapshot, fields) {
  return { ...fields, snapshotPath: snapshot ? path.join(stateDir, 'snapshot.json') : null,
    cachePath: path.join(stateDir, 'cache.json'), sourceNamespace: cache.sourceNamespace,
    projectionHash: snapshot?.projectionHash || null, semanticHash: snapshot?.semanticHash || null,
    latestRawSha256: cache.lastBodyObservation?.rawSha256 || null, snapshotRawSha256: snapshot?.rawSha256 || null,
    counts: snapshot?.counts || null, retryAfterAt: cache.retryAfterAt,
    researchOnly: true, formalEligible: false, productionWrites: 0,
    rawRetention: 'private-raw-dir-only;public-state-holds-normalized-projections-and-transport-hashes' };
}
async function collect(options, dependencies = {}) {
  const clock = dependencies.clock || nowIso, pause = dependencies.sleep || sleep;
  const season = options.season ?? 2026;
  source.namespace(season);
  const stateDir = directory(options.stateDir);
  const replay = options.replayBody !== undefined || options.replayReceipt !== undefined;
  check(!replay || (typeof options.replayBody === 'string' && typeof options.replayReceipt === 'string'
    && path.isAbsolute(options.replayBody) && path.isAbsolute(options.replayReceipt)), 'REPLAY_PAIR');
  check(!replay || (!inside(path.resolve(options.replayBody), stateDir)
    && !inside(path.resolve(options.replayReceipt), stateDir)), 'REPLAY_RAW_MUST_BE_OUTSIDE_STATE');
  const rawDir = replay ? null : directory(options.rawDir);
  check(replay || (!inside(rawDir, stateDir) && !inside(stateDir, rawDir)), 'RAW_MUST_BE_OUTSIDE_STATE');
  const lock = path.join(stateDir, '.collector.lock');
  let descriptor;
  try { descriptor = fs.openSync(lock, 'wx', 0o600); }
  catch (error) {
    if (error.code === 'EEXIST') return { ok: false, status: 'locked', errorCode: 'OPENLIGA_COLLECT_LOCKED', requests: 0, productionWrites: 0 };
    throw error;
  }
  let cache, snapshot, requests = 0, checkedGroups = [], pollPlan = null;
  try {
    ({ cache, snapshot } = loadState(stateDir, season));
    const startedAt = clock(); source.receiptClock(startedAt);
    if (cache.lastCheckAt) check(startedAt >= cache.lastCheckAt, 'CLOCK_MOVED_BACKWARD');
    if (!replay && cache.retryAfterAt && startedAt < cache.retryAfterAt) {
      return summary(stateDir, cache, snapshot, { ok: false, status: 'backoff', requests: 0, checkedGroups: [] });
    }
    try {
      let result = null, pendingTokens = {};
      const transport = dependencies.request || (url => requestRaw(url, { clock }));
      const call = async url => {
        if (requests > 0) await pause(pollPlan?.minimumSpacingMs || 1100);
        const begin = clock(); source.receiptClock(begin);
        requests++;
        const response = await transport(url);
        const end = clock(); source.receiptClock(end);
        try { validateTransport(response, url, begin, end); }
        catch (error) {
          if (error.receipt) archiveRaw(rawDir, response);
          throw error;
        }
        archiveRaw(rawDir, response);
        return response;
      };
      if (replay) {
        result = { raw: readBytes(options.replayBody, source.MAX_RAW_BYTES), receipt: readJSON(options.replayReceipt, 65536) };
        check(canonicalClock(result.receipt.receivedAt) && result.receipt.receivedAt <= clock(), 'REPLAY_FUTURE_RECEIPT');
      } else if (!snapshot) {
        result = await call(source.sourceUrl(season));
      } else {
        pollPlan = planGroups(snapshot, cache, startedAt);
        for (const group of pollPlan.groups) {
          const observed = await call(source.changeUrl(season, group));
          checkedGroups.push(group);
          pendingTokens[group] = { token: changeToken(observed.raw), checkedAt: observed.receipt.receivedAt };
        }
        const changed = checkedGroups.some(group => !cache.boundGroupTokens[group]
          || cache.boundGroupTokens[group].token !== pendingTokens[group].token);
        // Unknown tokens also require a body AFTER polling. A first token read
        // cannot certify a body obtained earlier and hide a concurrent revision.
        if (changed) result = await call(source.sourceUrl(season));
      }
      let observedSnapshot = null;
      if (result) {
        observedSnapshot = source.parseSource(result.raw, result.receipt, { season });
        check(cache.leagueId === null || cache.leagueId === observedSnapshot.leagueId, 'LEAGUE_ID_CHANGED');
        check(!cache.lastSuccessfulBodyReceivedAt || observedSnapshot.receivedAt >= cache.lastSuccessfulBodyReceivedAt, 'BODY_CLOCK_MOVED_BACKWARD');
        for (const token of Object.values(pendingTokens)) check(token.checkedAt <= observedSnapshot.requestStartedAt, 'POLL_MUST_PRECEDE_BODY');
      }
      const wasEmpty = snapshot === null;
      const semanticChanged = observedSnapshot !== null && (!snapshot || snapshot.semanticHash !== observedSnapshot.semanticHash);
      // A new observation of unchanged facts is kept in cache metadata, without
      // duplicating training input or rewriting the first selected projection.
      const selectedSnapshot = semanticChanged ? observedSnapshot : snapshot;
      check(selectedSnapshot !== null, 'SNAPSHOT_MISSING');
      const status = wasEmpty ? 'bootstrap' : semanticChanged ? 'updated' : 'unchanged';
      const completedAt = clock(); source.receiptClock(completedAt);
      const tokens = { ...cache.boundGroupTokens };
      if (observedSnapshot) for (const [group, token] of Object.entries(pendingTokens)) {
        tokens[group] = { ...token, bodyReceivedAt: observedSnapshot.receivedAt, bodyRawSha256: observedSnapshot.rawSha256 };
      }
      // Unchanged tokens remain bound to the earlier successful body. Their
      // checkedAt is not refreshed into a fictional result-availability clock.
      const nextCache = sealCache({ ...cache, leagueId: selectedSnapshot.leagueId, snapshotProjectionHash: selectedSnapshot.projectionHash,
        semanticHash: selectedSnapshot.semanticHash, boundGroupTokens: tokens,
        pollCursor: pollPlan ? pollPlan.nextCursor : cache.pollCursor,
        checkedGroups, lastCheckAt: completedAt,
        lastSuccessfulBodyReceivedAt: observedSnapshot?.receivedAt || cache.lastSuccessfulBodyReceivedAt,
        lastBodyObservation: observedSnapshot ? bodyObservation(observedSnapshot) : cache.lastBodyObservation,
        failureCount: 0, retryAfterAt: null,
        lastAttempt: { status, at: completedAt, requests, checkedGroups, errorCode: null, httpStatus: 200 } });
      check(verifyCache(nextCache), 'CACHE_POSTCONDITION');
      persistSnapshot(stateDir, selectedSnapshot);
      atomicJSON(path.join(stateDir, 'cache.json'), nextCache);
      snapshot = selectedSnapshot;
      cache = nextCache;
      return summary(stateDir, cache, snapshot, { ok: true, status, requests, checkedGroups,
        pollCoverage: pollPlan?.coverage || 'initial-full-season-response;group-change-tokens-not-yet-bound',
        knownGroupCount: new Set(snapshot.matches.map(row => row.groupOrderId)).size,
        changedSemanticInput: semanticChanged, normalizedRowsRetained: snapshot.matches.length });
    } catch (error) {
      const failedAt = clock(); source.receiptClock(failedAt);
      const failureCount = Math.min(30, cache.failureCount + 1);
      const retryAfterAt = new Date(Date.parse(failedAt) + retryDelayMs(error.receipt, failureCount, failedAt)).toISOString();
      const next = sealCache({ ...cache, checkedGroups, lastCheckAt: failedAt, failureCount, retryAfterAt,
        lastAttempt: { status: 'failed', at: failedAt, requests, checkedGroups,
          errorCode: safeCode(error), httpStatus: error.receipt?.statusCode || null } });
      check(verifyCache(next), 'FAILURE_CACHE_POSTCONDITION');
      atomicJSON(path.join(stateDir, 'cache.json'), next);
      return summary(stateDir, next, snapshot, { ok: false, status: 'failed', requests, checkedGroups, errorCode: safeCode(error) });
    }
  } finally { fs.closeSync(descriptor); fs.unlinkSync(lock); }
}
function parseArgs(args) {
  check(args.length > 0 && args.length % 2 === 0, 'ARGS');
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    check(['--state-dir', '--raw-dir', '--season', '--replay-body', '--replay-receipt'].includes(args[i])
      && !Object.hasOwn(values, args[i]) && typeof args[i + 1] === 'string' && args[i + 1].length > 0
      && !args[i + 1].startsWith('--'), 'ARGS');
    values[args[i]] = args[i + 1];
  }
  check(values['--state-dir'] && (values['--raw-dir'] || (values['--replay-body'] && values['--replay-receipt'])), 'ARGS');
  const season = values['--season'] === undefined ? 2026 : Number(values['--season']);
  source.namespace(season);
  return { stateDir: values['--state-dir'], rawDir: values['--raw-dir'], season,
    ...(values['--replay-body'] ? { replayBody: values['--replay-body'] } : {}),
    ...(values['--replay-receipt'] ? { replayReceipt: values['--replay-receipt'] } : {}) };
}
async function main(args) {
  try {
    const result = await collect(parseArgs(args));
    process.stdout.write(JSON.stringify(result) + '\n');
    if (!result.ok) process.exitCode = 1;
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, status: 'failed', errorCode: safeCode(error), productionWrites: 0 }) + '\n');
    process.exitCode = 1;
  }
}
if (require.main === module) main(process.argv.slice(2));
module.exports = {
  CACHE_VERSION, USER_AGENT, MAX_POLL_GROUPS, initialCache, sealCache, verifyCache, loadState,
  planGroups, changeToken, requestRaw, retryDelayMs, collect, parseArgs, main,
};
