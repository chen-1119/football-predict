'use strict';

// A source-native, research-only projection. Raw response hashes commit to
// private transport bytes; projection hashes commit to the selected JSON below.
// Neither one authenticates a community result as an official settlement.
const crypto = require('node:crypto');
const { strictInstant } = require('../src/services/strictInstant.cjs');
const { epochNanoseconds } = require('../src/services/prematchV3Clock.cjs');

const VERSION = 'openliga-research-snapshot-v1';
const RECEIPT_VERSION = 'openliga-research-receipt-v1';
const SOURCE = 'openligadb';
const ORIGIN = 'https://api.openligadb.de';
const MAX_RAW_BYTES = 4 * 1024 * 1024;
const MAX_MATCHES = 1000;
const HASH = /^[a-f0-9]{64}$/;
const DIGITS = /^[1-9]\d{0,14}$/;
const LICENSE = Object.freeze({
  id: 'ODbL-1.0',
  url: 'https://www.openligadb.de/lizenz',
  termsUrl: 'https://www.openligadb.de/nutzungsbedingungen',
  attribution: 'Data from OpenLigaDB (www.openligadb.de), licensed under ODbL 1.0',
});
const check = (value, code) => {
  if (!value) { const error = new Error('OPENLIGA_' + code); error.code = error.message; throw error; }
};
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const sha256 = value => crypto.createHash('sha256').update(value).digest('hex');
function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (object(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
  check(value !== undefined && (typeof value !== 'number' || Number.isFinite(value)), 'NON_JSON_HASH_VALUE');
  return value;
}
const stableHash = value => sha256(JSON.stringify(stableValue(value)));
const exactKeys = (value, keys) => object(value) && Object.keys(value).sort().join('|') === [...keys].sort().join('|');
const validId = value => Number.isSafeInteger(value) && value > 0 && value <= 999999999999999;
const validIdString = value => typeof value === 'string' && DIGITS.test(value) && validId(Number(value));
const validName = value => typeof value === 'string' && value.trim() === value && value.length > 0
  && value.length <= 160 && !/[\u0000-\u001f\u007f]/u.test(value);
function seasonValue(season) {
  check(Number.isSafeInteger(season) && season >= 2000 && season <= 2099, 'SEASON');
  return season;
}
function canonicalUTC(value) {
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)
    && strictInstant(value), 'EXPLICIT_UTC_REQUIRED');
  return value.replace(/\.(\d+)Z$/, (_, fraction) => {
    const significant = fraction.replace(/0+$/, '');
    return significant ? '.' + significant + 'Z' : 'Z';
  });
}
function receiptClock(value) {
  check(typeof value === 'string' && strictInstant(value)
    && new Date(value).toISOString() === value, 'RECEIPT_CLOCK');
  return value;
}
const namespace = season => 'openligadb:pl:' + seasonValue(season);
function sourceUrl(season, groupOrderId = null) {
  seasonValue(season);
  check(groupOrderId === null || (Number.isSafeInteger(groupOrderId) && groupOrderId >= 1 && groupOrderId <= 100), 'GROUP');
  return ORIGIN + '/getmatchdata/pl/' + season + (groupOrderId === null ? '' : '/' + groupOrderId);
}
function changeUrl(season, groupOrderId) {
  check(groupOrderId !== null && groupOrderId !== undefined, 'GROUP');
  return sourceUrl(season, groupOrderId).replace('/getmatchdata/', '/getlastchangedate/');
}
function normalizedReceipt(receipt, raw, season, groupOrderId) {
  check(object(receipt), 'RECEIPT_REQUIRED');
  const url = receipt.sourceUrl;
  check(url === sourceUrl(season, groupOrderId), 'SOURCE_URL');
  const requestStartedAt = receiptClock(receipt.requestStartedAt || receipt.requestedAt);
  const receivedAt = receiptClock(receipt.receivedAt);
  check(requestStartedAt <= receivedAt, 'RECEIPT_CLOCK_ORDER');
  check(receipt.statusCode === 200 && receipt.completeBody === true, 'COMPLETE_200_REQUIRED');
  check(receipt.clockBasis === 'actual-local-https-response-observation', 'RECEIPT_CLOCK_BASIS');
  const rawSha256 = receipt.rawSha256 || receipt.sha256;
  check(Number.isSafeInteger(receipt.bytes) && receipt.bytes === raw.length
    && HASH.test(rawSha256 || '') && sha256(raw) === rawSha256, 'RAW_BYTES_MISMATCH');
  const contentType = receipt.contentType || receipt.headers?.['content-type'] || null;
  check(typeof contentType === 'string' && /^application\/json(?:\s*;|$)/i.test(contentType)
    && contentType.length <= 160, 'JSON_CONTENT_TYPE');
  return {
    version: RECEIPT_VERSION, method: 'GET', sourceUrl: url, requestStartedAt, receivedAt,
    statusCode: 200, completeBody: true, bytes: raw.length, rawSha256, contentType,
    clockBasis: 'actual-local-https-response-observation',
  };
}
function eventVersion(sourceNamespace, row) {
  return stableHash([sourceNamespace, row.sourceEventId, row.kickoffAt, row.homeEntityId, row.awayEntityId]);
}
function semanticBody(snapshot) {
  return {
    version: 'openliga-research-semantic-input-v1', sourceNamespace: snapshot.sourceNamespace,
    leagueId: snapshot.leagueId, league: snapshot.league, season: snapshot.season,
    matches: snapshot.matches.map(row => ({
      sourceEventId: row.sourceEventId, eventVersion: row.eventVersion,
      homeEntityId: row.homeEntityId, awayEntityId: row.awayEntityId, kickoffAt: row.kickoffAt,
      status: row.status, scoreHome: row.scoreHome, scoreAway: row.scoreAway, scoreScope: row.scoreScope,
    })),
  };
}
function summarize(matches) {
  const counts = { matches: matches.length, scheduled: 0, finished: 0, awaitingResult: 0, quarantined: 0 };
  for (const row of matches) counts[row.status === 'awaiting-result' ? 'awaitingResult' : row.status]++;
  return counts;
}
function projectRow(row, { season, leagueId, receivedAt, sourceNamespace, groupOrderId }) {
  check(object(row) && validId(row.matchID), 'MATCH_ID');
  check(row.leagueShortcut === 'pl' && row.leagueSeason === season && row.leagueId === leagueId, 'LEAGUE_IDENTITY');
  check(validId(row.team1?.teamId) && validId(row.team2?.teamId)
    && row.team1.teamId !== row.team2.teamId, 'ORDERED_TEAM_IDS');
  check(validName(row.team1.teamName) && validName(row.team2.teamName), 'TEAM_NAME');
  check(Number.isSafeInteger(row.group?.groupOrderID) && row.group.groupOrderID >= 1
    && row.group.groupOrderID <= 100 && (groupOrderId === null || row.group.groupOrderID === groupOrderId), 'GROUP_IDENTITY');
  check(typeof row.matchIsFinished === 'boolean' && Array.isArray(row.matchResults), 'RESULT_SHAPE');
  const kickoffAt = canonicalUTC(row.matchDateTimeUTC);
  check([season, season + 1].includes(Number(kickoffAt.slice(0, 4))), 'KICKOFF_SEASON');
  const afterKickoff = epochNanoseconds(kickoffAt) < epochNanoseconds(receivedAt);
  const issues = [];
  let scoreHome = null, scoreAway = null, scoreScope = null;
  let status = afterKickoff || epochNanoseconds(kickoffAt) === epochNanoseconds(receivedAt)
    ? 'awaiting-result' : 'scheduled';
  if (row.matchIsFinished) {
    const finals = row.matchResults.filter(result => object(result) && result.resultTypeID === 2);
    if (!afterKickoff) issues.push('finished-at-or-before-kickoff');
    if (finals.length !== 1) issues.push('missing-or-ambiguous-regulation-result');
    const final = finals[0];
    if (finals.length === 1 && final.resultTypeKind !== 'After90Minutes') issues.push('regulation-90min-not-explicit');
    if (finals.length === 1 && ![final.pointsTeam1, final.pointsTeam2]
      .every(value => Number.isSafeInteger(value) && value >= 0 && value <= 20)) issues.push('invalid-regulation-score');
    if (row.matchResults.some(result => /extra|penalt/i.test(String(result?.resultTypeKind || '')))) {
      issues.push('non-regulation-result-present');
    }
    status = issues.length ? 'quarantined' : 'finished';
    if (!issues.length) { scoreHome = final.pointsTeam1; scoreAway = final.pointsTeam2; scoreScope = 'regulation-90min'; }
  }
  const result = {
    sourceEventId: String(row.matchID), homeEntityId: String(row.team1.teamId), awayEntityId: String(row.team2.teamId),
    homeName: row.team1.teamName, awayName: row.team2.teamName, kickoffAt,
    groupOrderId: row.group.groupOrderID, status, scoreHome, scoreAway, scoreScope,
    // This is the canonical source object, not a substring of the raw bytes.
    rawRowHash: stableHash(row), issues: issues.sort(),
  };
  return { ...result, eventVersion: eventVersion(sourceNamespace, result) };
}
function parseSource(raw, receipt, { season = 2026, groupOrderId = null } = {}) {
  seasonValue(season);
  check(Buffer.isBuffer(raw) && raw.length > 0 && raw.length <= MAX_RAW_BYTES, 'RAW_BOUND');
  const observed = normalizedReceipt(receipt, raw, season, groupOrderId);
  const parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
  check(Array.isArray(parsed) && parsed.length > 0 && parsed.length <= MAX_MATCHES, 'MATCH_BOUND');
  const leagueId = parsed[0]?.leagueId;
  check(validId(leagueId), 'LEAGUE_ID');
  const sourceNamespace = namespace(season);
  const matches = parsed.map(row => projectRow(row, { season, leagueId, receivedAt: observed.receivedAt, sourceNamespace, groupOrderId }))
    .sort((a, b) => Number(a.sourceEventId) - Number(b.sourceEventId));
  check(new Set(matches.map(row => row.sourceEventId)).size === matches.length, 'DUPLICATE_MATCH_ID');
  const body = {
    version: VERSION, source: SOURCE, sourceNamespace, league: 'en.1', leagueShortcut: 'pl', leagueId, season,
    responseScope: { kind: groupOrderId === null ? 'season' : 'group', groupOrderId },
    sourceUrl: observed.sourceUrl, requestStartedAt: observed.requestStartedAt, receivedAt: observed.receivedAt,
    rawSha256: observed.rawSha256, rawBytes: observed.bytes, receiptHash: stableHash(observed), receipt: observed,
    sourceVerification: 'community-source-unverified', sourceCompletenessVerified: false,
    originalRawRetainedInState: false, rawRowHashBasis: 'sha256-canonical-json-source-object',
    license: { ...LICENSE }, formalEligible: false, productionEligible: false,
    matches, counts: summarize(matches),
  };
  body.semanticHash = stableHash(semanticBody(body));
  return { ...body, projectionHash: stableHash(body) };
}
const ROW_KEYS = ['sourceEventId', 'homeEntityId', 'awayEntityId', 'homeName', 'awayName', 'kickoffAt',
  'groupOrderId', 'status', 'scoreHome', 'scoreAway', 'scoreScope', 'rawRowHash', 'issues', 'eventVersion'];
const SNAPSHOT_KEYS = ['version', 'source', 'sourceNamespace', 'league', 'leagueShortcut', 'leagueId', 'season',
  'responseScope', 'sourceUrl', 'requestStartedAt', 'receivedAt', 'rawSha256', 'rawBytes', 'receiptHash', 'receipt',
  'sourceVerification', 'sourceCompletenessVerified', 'originalRawRetainedInState', 'rawRowHashBasis',
  'license', 'formalEligible', 'productionEligible', 'matches', 'counts', 'semanticHash', 'projectionHash'];
const RECEIPT_KEYS = ['version', 'method', 'sourceUrl', 'requestStartedAt', 'receivedAt', 'statusCode',
  'completeBody', 'bytes', 'rawSha256', 'contentType', 'clockBasis'];
const ISSUES = new Set(['finished-at-or-before-kickoff', 'missing-or-ambiguous-regulation-result',
  'regulation-90min-not-explicit', 'invalid-regulation-score', 'non-regulation-result-present']);
function verifySnapshot(snapshot) {
  try {
    check(exactKeys(snapshot, SNAPSHOT_KEYS), 'SNAPSHOT_SHAPE');
    seasonValue(snapshot.season);
    check(snapshot.version === VERSION && snapshot.source === SOURCE && snapshot.sourceNamespace === namespace(snapshot.season)
      && snapshot.league === 'en.1' && snapshot.leagueShortcut === 'pl' && validId(snapshot.leagueId), 'SNAPSHOT_IDENTITY');
    const scope = snapshot.responseScope;
    check(exactKeys(scope, ['kind', 'groupOrderId']) && ['season', 'group'].includes(scope.kind)
      && ((scope.kind === 'season' && scope.groupOrderId === null) || (scope.kind === 'group' && validId(scope.groupOrderId))), 'SCOPE');
    check(snapshot.sourceUrl === sourceUrl(snapshot.season, scope.groupOrderId), 'SOURCE_URL');
    receiptClock(snapshot.requestStartedAt); receiptClock(snapshot.receivedAt);
    check(snapshot.requestStartedAt <= snapshot.receivedAt && HASH.test(snapshot.rawSha256)
      && Number.isSafeInteger(snapshot.rawBytes) && snapshot.rawBytes > 0 && snapshot.rawBytes <= MAX_RAW_BYTES, 'SNAPSHOT_TRANSPORT');
    const r = snapshot.receipt;
    check(exactKeys(r, RECEIPT_KEYS) && r.version === RECEIPT_VERSION && r.method === 'GET'
      && r.sourceUrl === snapshot.sourceUrl && r.requestStartedAt === snapshot.requestStartedAt
      && r.receivedAt === snapshot.receivedAt && r.statusCode === 200 && r.completeBody === true
      && r.bytes === snapshot.rawBytes && r.rawSha256 === snapshot.rawSha256
      && r.clockBasis === 'actual-local-https-response-observation' && typeof r.contentType === 'string'
      && /^application\/json(?:\s*;|$)/i.test(r.contentType) && r.contentType.length <= 160
      && stableHash(r) === snapshot.receiptHash, 'RECEIPT_BINDING');
    check(snapshot.sourceVerification === 'community-source-unverified' && snapshot.sourceCompletenessVerified === false
      && snapshot.originalRawRetainedInState === false && snapshot.rawRowHashBasis === 'sha256-canonical-json-source-object'
      && snapshot.formalEligible === false && snapshot.productionEligible === false
      && stableHash(snapshot.license) === stableHash(LICENSE), 'RESEARCH_BOUNDARY');
    check(Array.isArray(snapshot.matches) && snapshot.matches.length > 0 && snapshot.matches.length <= MAX_MATCHES, 'MATCH_BOUND');
    let previousId = 0;
    for (const row of snapshot.matches) {
      check(exactKeys(row, ROW_KEYS) && validIdString(row.sourceEventId) && Number(row.sourceEventId) > previousId, 'MATCH_ORDER');
      previousId = Number(row.sourceEventId);
      check(validIdString(row.homeEntityId) && validIdString(row.awayEntityId) && row.homeEntityId !== row.awayEntityId
        && validName(row.homeName) && validName(row.awayName), 'TEAM_IDENTITY');
      check(canonicalUTC(row.kickoffAt) === row.kickoffAt && [snapshot.season, snapshot.season + 1].includes(Number(row.kickoffAt.slice(0, 4)))
        && eventVersion(snapshot.sourceNamespace, row) === row.eventVersion, 'EVENT_VERSION');
      check(Number.isSafeInteger(row.groupOrderId) && row.groupOrderId >= 1 && row.groupOrderId <= 100
        && (scope.groupOrderId === null || scope.groupOrderId === row.groupOrderId), 'GROUP_IDENTITY');
      check(HASH.test(row.rawRowHash) && Array.isArray(row.issues)
        && row.issues.every(issue => ISSUES.has(issue))
        && [...new Set(row.issues)].sort().join('|') === row.issues.join('|'), 'ROW_COMMITMENT');
      const beforeReceipt = epochNanoseconds(row.kickoffAt) < epochNanoseconds(snapshot.receivedAt);
      if (row.status === 'finished') {
        check(beforeReceipt && row.issues.length === 0 && row.scoreScope === 'regulation-90min'
          && [row.scoreHome, row.scoreAway].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 20), 'FINISHED_LABEL');
      } else {
        check(['scheduled', 'awaiting-result', 'quarantined'].includes(row.status)
          && row.scoreHome === null && row.scoreAway === null && row.scoreScope === null, 'UNFINISHED_LABEL');
        if (row.status === 'quarantined') check(row.issues.length > 0, 'QUARANTINE_REASON');
        else check(row.issues.length === 0 && (row.status === 'scheduled'
          ? epochNanoseconds(row.kickoffAt) > epochNanoseconds(snapshot.receivedAt)
          : epochNanoseconds(row.kickoffAt) <= epochNanoseconds(snapshot.receivedAt)), 'EVENT_STATUS_CLOCK');
      }
    }
    check(stableHash(snapshot.counts) === stableHash(summarize(snapshot.matches)), 'COUNTS');
    check(stableHash(semanticBody(snapshot)) === snapshot.semanticHash, 'SEMANTIC_HASH');
    const { projectionHash, ...body } = snapshot;
    return HASH.test(projectionHash) && stableHash(body) === projectionHash;
  } catch { return false; }
}

module.exports = {
  VERSION, RECEIPT_VERSION, SOURCE, ORIGIN, LICENSE, MAX_RAW_BYTES, MAX_MATCHES,
  sha256, stableHash, canonicalUTC, receiptClock, namespace, sourceUrl, changeUrl,
  parseSource, verifySnapshot, semanticBody,
};
