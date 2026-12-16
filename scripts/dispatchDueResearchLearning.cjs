'use strict';

// A bounded scheduling backstop, not a training or publication receipt.
// Execute only after the serialized main data-sync job has published its data.
const https = require('node:https');
const crypto = require('node:crypto');
const { verifyCache } = require('./collectOpenLigaResearch.cjs');

const VERSION = 'research-learning-dispatch-v1';
const REPOSITORY = 'chen-1119/football-predict';
const WORKFLOW = 'quant-research-learning.yml';
const STATE_BRANCH = 'quant-research-state';
const PREFIX = '/repos/' + REPOSITORY;
const STATE_REF_PATH = PREFIX + '/git/ref/heads/' + STATE_BRANCH;
const DISPATCH_PATH = PREFIX + '/actions/workflows/' + WORKFLOW + '/dispatches';
const ACTIVE_STATUSES = ['queued', 'in_progress', 'requested', 'waiting', 'pending'];
const FAILURE_COOLDOWN_MS = 15 * 60 * 1000;
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_CACHE_BYTES = 64 * 1024;
const HASH = /^[a-f0-9]{64}$/;
const SHA = /^[a-f0-9]{40}$/;
const nowIso = () => new Date().toISOString();
const contentPath = (name, sha) => PREFIX + '/contents/' + name + '?ref=' + sha;
const runsPath = status => PREFIX + '/actions/workflows/' + WORKFLOW + '/runs?branch=main&status=' + status + '&per_page=1';

class DispatchError extends Error {
  constructor(code, httpStatus = null) { super(code); this.code = code; this.httpStatus = httpStatus; }
}
function check(value, code, status = null) { if (!value) throw new DispatchError(code, status); }
function canonicalClock(value) {
  try { return typeof value === 'string' && new Date(value).toISOString() === value; } catch { return false; }
}
function readClock(clock) { const at = clock(); check(canonicalClock(at), 'CLOCK_INVALID'); return at; }
function latestScheduledSlot(at) {
  check(canonicalClock(at), 'CLOCK_INVALID');
  const now = new Date(at), year = now.getUTCFullYear(), month = now.getUTCMonth(), day = now.getUTCDate();
  let latest = Date.UTC(year, month, day - 1, 19, 17);
  for (const hour of [1, 7, 13, 19]) {
    const candidate = Date.UTC(year, month, day, hour, 17);
    if (candidate <= now.getTime()) latest = candidate;
  }
  return new Date(latest).toISOString();
}
function configuration(env) {
  check(env.GITHUB_REPOSITORY === REPOSITORY, 'REPOSITORY_NOT_ALLOWED');
  check(env.GITHUB_REF === 'refs/heads/main', 'MAIN_REF_REQUIRED');
  check(['push', 'schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME), 'EVENT_NOT_ALLOWED');
  check(typeof env.GITHUB_TOKEN === 'string' && /^[\x21-\x7e]{1,4096}$/.test(env.GITHUB_TOKEN), 'GITHUB_TOKEN_REQUIRED');
  return { token: env.GITHUB_TOKEN };
}
function allowedRequest(method, requestPath) {
  if (method === 'POST') return requestPath === DISPATCH_PATH;
  if (method !== 'GET') return false;
  return requestPath === STATE_REF_PATH
    || [...ACTIVE_STATUSES, 'completed'].some(status => requestPath === runsPath(status))
    || /^\/repos\/chen-1119\/football-predict\/contents\/(?:source\/cache\.json|run-status\.json)\?ref=[a-f0-9]{40}$/.test(requestPath);
}
async function githubRequest({ method, path: requestPath, token, body }) {
  check(allowedRequest(method, requestPath), 'API_PATH_NOT_ALLOWED');
  check(method === 'POST' ? body?.ref === 'main' && Object.keys(body).length === 1 : body === undefined, 'API_BODY_NOT_ALLOWED');
  return new Promise((resolve, reject) => {
    let request, done = false;
    const finish = (error, value) => {
      if (done) return;
      done = true; clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const timer = setTimeout(() => {
      finish(new DispatchError('GITHUB_REQUEST_TIMEOUT'));
      request?.destroy();
    }, 20000);
    try {
      request = https.request({ protocol: 'https:', hostname: 'api.github.com', port: 443,
        method, path: requestPath, headers: {
          Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token,
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'football-predict-research-dispatch/1.0',
          ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {}),
        } }, response => {
        let bytes = 0; const chunks = [];
        response.on('data', chunk => {
          bytes += chunk.length;
          if (bytes > MAX_RESPONSE_BYTES) {
            finish(new DispatchError('GITHUB_RESPONSE_TOO_LARGE', response.statusCode));
            response.destroy(); request.destroy();
          } else chunks.push(chunk);
        });
        response.on('aborted', () => finish(new DispatchError('GITHUB_RESPONSE_INCOMPLETE', response.statusCode)));
        response.on('error', () => finish(new DispatchError('GITHUB_RESPONSE_ERROR', response.statusCode)));
        response.on('end', () => {
          if (done) return;
          const status = response.statusCode;
          if (status !== 200) return finish(null, { status, body: null });
          try {
            const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
            finish(null, { status, body: JSON.parse(text) });
          } catch { finish(new DispatchError('GITHUB_RESPONSE_JSON_INVALID', status)); }
        });
      });
      request.on('error', () => finish(new DispatchError('GITHUB_NETWORK_ERROR')));
      request.end(payload || undefined);
    } catch { finish(new DispatchError('GITHUB_REQUEST_FAILED')); }
  });
}
function expectStatus(response, status, code) {
  check(response && response.status === status, code, Number.isInteger(response?.status) ? response.status : null);
}
async function readStateRef(request, token) {
  const response = await request({ method: 'GET', path: STATE_REF_PATH, token });
  if (response?.status === 404) return null;
  expectStatus(response, 200, 'STATE_REF_READ_FAILED');
  const ref = response.body;
  check(ref?.ref === 'refs/heads/' + STATE_BRANCH && ref.object?.type === 'commit' && SHA.test(ref.object.sha), 'STATE_REF_INVALID');
  return ref.object.sha;
}
function parseContent(response, expectedPath, code, maximum) {
  expectStatus(response, 200, code + '_READ_FAILED');
  const file = response.body;
  check(file?.type === 'file' && file.path === expectedPath && file.encoding === 'base64'
    && Number.isInteger(file.size) && file.size > 0 && file.size <= maximum && SHA.test(file.sha)
    && typeof file.content === 'string', code + '_FILE_INVALID');
  const encoded = file.content.replace(/[\r\n]/g, '');
  check(encoded.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(encoded), code + '_BASE64_INVALID');
  const raw = Buffer.from(encoded, 'base64');
  check(raw.length === file.size && raw.toString('base64') === encoded
    && crypto.createHash('sha1').update(Buffer.from('blob ' + raw.length + '\0')).update(raw).digest('hex') === file.sha,
  code + '_BLOB_MISMATCH');
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
  catch { throw new DispatchError(code + '_JSON_INVALID'); }
}
function verifyRunStatus(report, cache) {
  check(report?.version === 'quant-research-run-status-v1' && canonicalClock(report.recordedAt)
    && SHA.test(report.sourceCodeCommit) && report.researchOnly === true && report.productionEligible === false
    && report.persistence === 'prepared-for-branch-commit'
    && /^https:\/\/github\.com\/chen-1119\/football-predict\/actions\/runs\/[1-9]\d*$/.test(report.workflowRunUrl || '')
    && ['success', 'failure', 'skipped', 'cancelled'].includes(report.collectionOutcome)
    && ['success', 'failure', 'skipped', 'cancelled'].includes(report.learningOutcome), 'RUN_STATUS_INVALID');
  check(cache.lastCheckAt === null || report.recordedAt >= cache.lastCheckAt, 'RUN_STATUS_CLOCK_BINDING');
  if (report.collectionOutcome === 'success') {
    check(report.source?.ok === true && cache.lastAttempt && cache.lastAttempt.status !== 'failed'
      && report.source.projectionHash === cache.snapshotProjectionHash && report.source.semanticHash === cache.semanticHash,
    'RUN_STATUS_SOURCE_BINDING');
  }
  if (report.learningOutcome === 'success') {
    check(report.collectionOutcome === 'success' && report.learning?.inputHash === cache.snapshotProjectionHash
      && report.learning.storeVerified === true && report.learning.researchOnly === true
      && report.learning.productionEligible === false && HASH.test(report.learning.stateHash || ''), 'RUN_STATUS_LEARNING_BINDING');
  }
}
async function readState(request, token) {
  const commit = await readStateRef(request, token);
  if (commit === null) return { commit, cache: null, report: null };
  const [cacheResponse, reportResponse] = await Promise.all([
    request({ method: 'GET', path: contentPath('source/cache.json', commit), token }),
    request({ method: 'GET', path: contentPath('run-status.json', commit), token }),
  ]);
  const cache = parseContent(cacheResponse, 'source/cache.json', 'STATE_CACHE', MAX_CACHE_BYTES);
  check(verifyCache(cache) && cache.season === 2026 && cache.sourceNamespace === 'openligadb:pl:2026', 'STATE_CACHE_INVALID');
  check(cache.lastAttempt && cache.lastAttempt.at === cache.lastCheckAt, 'STATE_CACHE_ATTEMPT_INVALID');
  check(cache.lastAttempt.status === 'failed'
    ? cache.failureCount > 0 && cache.retryAfterAt !== null && cache.retryAfterAt > cache.lastCheckAt
    : cache.failureCount === 0 && cache.retryAfterAt === null, 'STATE_CACHE_RETRY_INVALID');
  const report = parseContent(reportResponse, 'run-status.json', 'RUN_STATUS', 256 * 1024);
  verifyRunStatus(report, cache);
  return { commit, cache, report };
}
function slotDecision(state, at) {
  const slot = latestScheduledSlot(at), { cache, report } = state;
  if (cache === null) return { due: true, reason: 'state-branch-not-found', slot };
  check(cache.lastCheckAt <= at && report.recordedAt <= at, 'STATE_CLOCK_IN_FUTURE');
  if (cache.retryAfterAt && cache.retryAfterAt > at) return { due: false, reason: 'source-backoff', slot, retryAfterAt: cache.retryAfterAt };
  if (cache.lastCheckAt >= slot && cache.lastAttempt.status !== 'failed'
    && report.collectionOutcome === 'success' && report.learningOutcome === 'success') {
    return { due: false, reason: 'slot-already-completed-and-stored', slot };
  }
  return { due: true, reason: cache.lastAttempt.status === 'failed' ? 'source-retry-due'
    : cache.lastCheckAt >= slot ? 'learning-cycle-incomplete' : 'scheduled-slot-due', slot };
}
function parseRunList(response, status) {
  expectStatus(response, 200, 'WORKFLOW_RUNS_READ_FAILED');
  const payload = response.body;
  check(Number.isSafeInteger(payload?.total_count) && payload.total_count >= 0
    && Array.isArray(payload.workflow_runs) && payload.workflow_runs.length <= 1
    && payload.total_count >= payload.workflow_runs.length, 'WORKFLOW_RUNS_INVALID');
  for (const run of payload.workflow_runs) {
    check(Number.isSafeInteger(run.id) && run.id > 0 && run.status === status && run.head_branch === 'main'
      && run.path === '.github/workflows/' + WORKFLOW
      && ['push', 'schedule', 'workflow_dispatch'].includes(run.event), 'WORKFLOW_RUN_IDENTITY_INVALID');
    if (status === 'completed') {
      check(typeof run.conclusion === 'string' && /^[a-z_]{1,40}$/.test(run.conclusion)
        && typeof run.updated_at === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(run.updated_at)
        && Number.isFinite(Date.parse(run.updated_at)), 'WORKFLOW_RUN_COMPLETION_INVALID');
    }
  }
  return payload.workflow_runs;
}
async function run({ env = process.env, clock = nowIso, request = githubRequest } = {}) {
  let stage = 'configuration', checkedAt = null, stateCommit = null, slot = null, dispatchAttempted = false;
  const base = () => ({ version: VERSION, repository: REPOSITORY, workflow: WORKFLOW, ref: 'main', checkedAt,
    scheduledSlotAt: slot, stateCommit, dispatchAttempted, acceptanceConfirmed: false,
    executionConfirmed: false, persistenceConfirmed: false });
  try {
    const { token } = configuration(env);
    checkedAt = readClock(clock);
    stage = 'read-state';
    const state = await readState(request, token); stateCommit = state.commit;
    const observedAt = readClock(clock); check(observedAt >= checkedAt, 'CLOCK_MOVED_BACKWARD'); checkedAt = observedAt;
    const decision = slotDecision(state, checkedAt); slot = decision.slot;
    if (!decision.due) return { ...base(), ok: true, status: 'skipped', reason: decision.reason,
      sourceLastCheckAt: state.cache?.lastCheckAt || null, retryAfterAt: decision.retryAfterAt || null };
    stage = 'read-workflow-runs';
    const statuses = [...ACTIVE_STATUSES, 'completed'];
    const lists = await Promise.all(statuses.map(async status => parseRunList(
      await request({ method: 'GET', path: runsPath(status), token }), status)));
    const active = lists.slice(0, ACTIVE_STATUSES.length).flat();
    const laterAt = readClock(clock); check(laterAt >= checkedAt, 'CLOCK_MOVED_BACKWARD'); checkedAt = laterAt;
    if (active.length) return { ...base(), ok: true, status: 'skipped', reason: 'research-run-active',
      activeRuns: active.map(row => ({ id: row.id, status: row.status })) };
    const latest = lists.at(-1)[0];
    const failureTimes = [];
    if (latest && latest.conclusion !== 'success') failureTimes.push(Date.parse(latest.updated_at));
    if (state.report && (state.report.collectionOutcome !== 'success' || state.report.learningOutcome !== 'success')) {
      failureTimes.push(Date.parse(state.report.recordedAt));
    }
    if (failureTimes.length) {
      const retryAfterAt = new Date(Math.max(...failureTimes) + FAILURE_COOLDOWN_MS).toISOString();
      if (retryAfterAt > checkedAt) return { ...base(), ok: true, status: 'skipped', reason: 'research-failure-cooldown',
        retryAfterAt, latestCompletedRunId: latest?.id || null };
    }
    // A completed concurrent run may have advanced state while run lists were
    // fetched. Defer to the next serialized sync instead of dispatching on it.
    stage = 'recheck-state-ref';
    const currentCommit = await readStateRef(request, token);
    if (currentCommit !== stateCommit) return { ...base(), ok: true, status: 'skipped', reason: 'state-advanced-during-check',
      currentStateCommit: currentCommit };
    stage = 'dispatch'; dispatchAttempted = true;
    const response = await request({ method: 'POST', path: DISPATCH_PATH, token, body: { ref: 'main' } });
    expectStatus(response, 204, 'WORKFLOW_DISPATCH_NOT_ACCEPTED');
    return { ...base(), ok: true, status: 'dispatch-accepted', reason: decision.reason, acceptanceConfirmed: true,
      acceptedAt: readClock(clock), acknowledgement: 'HTTP 204; execution and durable learning state still require separate verification' };
  } catch (error) {
    return { ...base(), ok: false, status: 'failed', stage,
      errorCode: error instanceof DispatchError ? error.code : 'DISPATCH_CHECK_FAILED',
      httpStatus: error instanceof DispatchError ? error.httpStatus : null };
  }
}
async function main(args) {
  const result = args.length ? { version: VERSION, ok: false, status: 'failed', stage: 'configuration', errorCode: 'NO_ARGUMENTS_ALLOWED' }
    : await run();
  process.stdout.write(JSON.stringify(result) + '\n');
  if (!result.ok) process.exitCode = 1;
}
if (require.main === module) main(process.argv.slice(2));
module.exports = { VERSION, REPOSITORY, WORKFLOW, STATE_BRANCH, STATE_REF_PATH, DISPATCH_PATH, ACTIVE_STATUSES,
  FAILURE_COOLDOWN_MS, contentPath, runsPath, allowedRequest, latestScheduledSlot, githubRequest, run, main };
