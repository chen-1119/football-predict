'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const dispatcher = require('../scripts/dispatchDueResearchLearning.cjs');
const collector = require('../scripts/collectOpenLigaResearch.cjs');

const COMMIT = 'a'.repeat(40), NEXT_COMMIT = 'b'.repeat(40);
const TOKEN = 'test-token-that-must-never-appear-in-output';
const ENV = { GITHUB_REPOSITORY: 'chen-1119/football-predict', GITHUB_REF: 'refs/heads/main',
  GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_TOKEN: TOKEN };
function cacheAt(at, changes = {}) {
  return collector.sealCache({ ...collector.initialCache(2026), leagueId: 5996,
    snapshotProjectionHash: 'a'.repeat(64), semanticHash: 'b'.repeat(64), lastCheckAt: at,
    lastSuccessfulBodyReceivedAt: at,
    lastBodyObservation: { requestStartedAt: at, receivedAt: at, rawSha256: 'c'.repeat(64), rawBytes: 1060081,
      projectionHash: 'a'.repeat(64), semanticHash: 'b'.repeat(64) },
    lastAttempt: { status: 'unchanged', at, requests: 4, checkedGroups: [], errorCode: null, httpStatus: 200 },
    ...changes });
}
function reportFor(cache, changes = {}) {
  return { version: 'quant-research-run-status-v1', recordedAt: cache.lastCheckAt, sourceCodeCommit: 'c'.repeat(40),
    workflowRunUrl: 'https://github.com/chen-1119/football-predict/actions/runs/100',
    collectionOutcome: 'success', learningOutcome: 'success',
    source: { ok: true, projectionHash: cache.snapshotProjectionHash, semanticHash: cache.semanticHash },
    learning: { inputHash: cache.snapshotProjectionHash, storeVerified: true, stateHash: 'd'.repeat(64), researchOnly: true, productionEligible: false },
    persistence: 'prepared-for-branch-commit', researchOnly: true, productionEligible: false, ...changes };
}
function fileResponse(filePath, value) {
  const raw = Buffer.from(JSON.stringify(value));
  return { status: 200, body: { type: 'file', path: filePath, encoding: 'base64', size: raw.length,
    sha: crypto.createHash('sha1').update(Buffer.from('blob ' + raw.length + '\0')).update(raw).digest('hex'),
    content: raw.toString('base64') + '\n' } };
}
function workflowRun(status, changes = {}) {
  return { id: 100, status, head_branch: 'main', path: '.github/workflows/quant-research-learning.yml',
    event: 'workflow_dispatch', conclusion: status === 'completed' ? 'success' : null,
    updated_at: '2026-12-16T00:20:00Z', ...changes };
}
function scenario({ at = '2026-12-16T01:30:00.000Z', cache = cacheAt('2026-12-15T19:20:00.000Z'),
  report, missing = false, active = [], latest = null, postStatus = 204, custom, env = ENV } = {}) {
  const calls = []; let refReads = 0;
  const request = async input => {
    calls.push(input); assert.equal(input.token, TOKEN);
    if (custom) { const response = await custom(input, calls); if (response !== undefined) return response; }
    if (input.path === dispatcher.STATE_REF_PATH) {
      refReads++;
      return missing ? { status: 404 } : { status: 200, body: { ref: 'refs/heads/quant-research-state', object: { type: 'commit', sha: COMMIT } } };
    }
    if (input.path === dispatcher.contentPath('source/cache.json', COMMIT)) return fileResponse('source/cache.json', cache);
    if (input.path === dispatcher.contentPath('run-status.json', COMMIT)) return fileResponse('run-status.json', report || reportFor(cache));
    for (const status of [...dispatcher.ACTIVE_STATUSES, 'completed']) {
      if (input.path === dispatcher.runsPath(status)) {
        const runs = status === 'completed' ? (latest ? [latest] : []) : active.filter(r => r.status === status);
        return { status: 200, body: { total_count: runs.length, workflow_runs: runs } };
      }
    }
    if (input.path === dispatcher.DISPATCH_PATH) { assert.equal(input.method, 'POST'); assert.deepEqual(input.body, { ref: 'main' }); return { status: postStatus }; }
    throw new Error('Unexpected request');
  };
  return { calls, run: () => dispatcher.run({ env, clock: () => at, request }), refReads: () => refReads,
    posts: () => calls.filter(x => x.method === 'POST') };
}

test('UTC slots include exact boundaries and previous-day coverage', () => {
  assert.equal(dispatcher.latestScheduledSlot('2026-12-16T01:16:59.999Z'), '2026-12-15T19:17:00.000Z');
  for (const hour of [1, 7, 13, 19]) {
    const at = '2026-12-16T' + String(hour).padStart(2, '0') + ':17:00.000Z';
    assert.equal(dispatcher.latestScheduledSlot(at), at);
  }
});
test('missing state bootstraps once; HTTP 204 is acceptance rather than execution or persistence', async () => {
  const s = scenario({ missing: true }), r = await s.run();
  assert.equal(r.status, 'dispatch-accepted'); assert.equal(r.reason, 'state-branch-not-found');
  assert.equal(r.acceptanceConfirmed, true); assert.equal(r.executionConfirmed, false); assert.equal(r.persistenceConfirmed, false);
  assert.equal(s.posts().length, 1); assert.equal(s.refReads(), 2);
  assert(!JSON.stringify(r).includes(TOKEN));
});
test('a completed same-slot source and learning cycle is read from one fixed commit and skipped', async () => {
  const s = scenario({ cache: cacheAt('2026-12-16T01:20:00.000Z') }), r = await s.run();
  assert.equal(r.reason, 'slot-already-completed-and-stored'); assert.equal(s.posts().length, 0);
  assert.equal(s.calls.length, 3); assert.equal(r.stateCommit, COMMIT);
  assert(s.calls.slice(1).every(x => x.path.endsWith('?ref=' + COMMIT)));
});
test('the next scheduled slot dispatches even if the previous slot completed', async () => {
  const s = scenario({ at: '2026-12-16T07:17:00.000Z', cache: cacheAt('2026-12-16T01:20:00.000Z') }), r = await s.run();
  assert.equal(r.scheduledSlotAt, '2026-12-16T07:17:00.000Z'); assert.equal(r.reason, 'scheduled-slot-due');
  assert.equal(s.posts().length, 1);
});
test('queued, running and other pending GitHub states suppress duplicate dispatches', async () => {
  for (const status of dispatcher.ACTIVE_STATUSES) {
    const s = scenario({ active: [workflowRun(status)] }), r = await s.run();
    assert.equal(r.reason, 'research-run-active', status); assert.equal(s.posts().length, 0, status);
    assert.deepEqual(r.activeRuns, [{ id: 100, status }]);
  }
});
test('failed source checks honor provider backoff and do not consume the current slot', async () => {
  const at = '2026-12-16T01:20:00.000Z';
  const cache = cacheAt('2026-12-16T01:10:00.000Z', { lastCheckAt: at, failureCount: 1, retryAfterAt: '2026-12-16T01:40:00.000Z',
    lastAttempt: { status: 'failed', at, requests: 1, checkedGroups: [], errorCode: 'OPENLIGA_HTTP_429', httpStatus: 429 } });
  const report = reportFor(cache, { collectionOutcome: 'failure', learningOutcome: 'skipped', source: { ok: false }, learning: null });
  const waiting = scenario({ cache, report });
  assert.equal((await waiting.run()).reason, 'source-backoff'); assert.equal(waiting.posts().length, 0); assert.equal(waiting.calls.length, 3);
  const retry = scenario({ at: '2026-12-16T01:41:00.000Z', cache, report,
    latest: workflowRun('completed', { conclusion: 'failure', updated_at: '2026-12-16T01:22:00Z' }) });
  assert.equal((await retry.run()).reason, 'source-retry-due'); assert.equal(retry.posts().length, 1);
});
test('source success cannot hide learning failure; retry waits at least fifteen minutes after job failure', async () => {
  const cache = cacheAt('2026-12-16T01:20:00.000Z');
  const report = reportFor(cache, { learningOutcome: 'failure', learning: null });
  const latest = workflowRun('completed', { conclusion: 'failure', updated_at: '2026-12-16T01:23:00Z' });
  const waiting = scenario({ cache, report, latest }), r = await waiting.run();
  assert.equal(r.reason, 'research-failure-cooldown'); assert.equal(r.retryAfterAt, '2026-12-16T01:38:00.000Z');
  assert.equal(waiting.posts().length, 0);
  const due = scenario({ at: '2026-12-16T01:38:00.000Z', cache, report, latest });
  assert.equal((await due.run()).reason, 'learning-cycle-incomplete'); assert.equal(due.posts().length, 1);
});
test('a failure before state publication still causes a fifteen-minute workflow cooldown', async () => {
  const s = scenario({ latest: workflowRun('completed', { conclusion: 'failure', updated_at: '2026-12-16T01:29:00Z' }) });
  const r = await s.run(); assert.equal(r.reason, 'research-failure-cooldown');
  assert.equal(r.retryAfterAt, '2026-12-16T01:44:00.000Z'); assert.equal(s.posts().length, 0);
});
test('state advancement during active-run inspection defers rather than dispatching stale work', async () => {
  let refs = 0;
  const s = scenario({ custom(input) {
    if (input.path === dispatcher.STATE_REF_PATH && ++refs === 2) return { status: 200,
      body: { ref: 'refs/heads/quant-research-state', object: { type: 'commit', sha: NEXT_COMMIT } } };
  } });
  const r = await s.run(); assert.equal(r.reason, 'state-advanced-during-check');
  assert.equal(r.currentStateCommit, NEXT_COMMIT); assert.equal(s.posts().length, 0);
});
test('corrupt cache, missing run status and mismatched learning bindings fail without pretending to be bootstrap', async () => {
  const cache = cacheAt('2026-12-16T01:20:00.000Z');
  const cases = [
    scenario({ cache: { ...cache, lastCheckAt: '2026-12-16T01:21:00.000Z' } }),
    scenario({ custom: input => input.path === dispatcher.contentPath('run-status.json', COMMIT) ? { status: 404 } : undefined }),
    scenario({ cache, report: reportFor(cache, { version: 'invented' }) }),
    scenario({ cache, report: reportFor(cache, { learning: { ...reportFor(cache).learning, inputHash: 'f'.repeat(64) } }) }),
  ];
  for (const s of cases) { const r = await s.run(); assert.equal(r.ok, false); assert.equal(s.posts().length, 0); }
});
test('authorization and malformed run-list failures never turn into a dispatch', async () => {
  for (const status of [401, 403, 429, 500]) {
    const s = scenario({ custom: input => input.path === dispatcher.STATE_REF_PATH ? { status } : undefined });
    const r = await s.run(); assert.equal(r.ok, false); assert.equal(r.httpStatus, status); assert.equal(s.posts().length, 0);
  }
  const malformed = scenario({ custom: input => input.path === dispatcher.runsPath('queued')
    ? { status: 200, body: { total_count: 1, workflow_runs: [workflowRun('queued', { head_branch: 'unreviewed' })] } } : undefined });
  assert.equal((await malformed.run()).errorCode, 'WORKFLOW_RUN_IDENTITY_INVALID'); assert.equal(malformed.posts().length, 0);
});
test('dispatch failure is non-success, never retried in the invocation and never leaks request credentials', async () => {
  const denied = scenario({ postStatus: 403 }), r = await denied.run();
  assert.equal(r.ok, false); assert.equal(r.stage, 'dispatch'); assert.equal(r.httpStatus, 403);
  assert.equal(r.acceptanceConfirmed, false); assert.equal(denied.posts().length, 1);
  const transportError = scenario({ custom: input => {
    if (input.method === 'POST') throw new Error('Network diagnostic containing ' + TOKEN);
  } });
  const unknown = await transportError.run(); assert.equal(unknown.ok, false);
  assert.equal(unknown.errorCode, 'DISPATCH_CHECK_FAILED'); assert(!JSON.stringify(unknown).includes(TOKEN));
  assert.equal(transportError.posts().length, 1);
});
test('non-main, foreign repository, PR event and missing token are rejected before any API request', async () => {
  for (const change of [{ GITHUB_REF: 'refs/heads/feature' }, { GITHUB_REPOSITORY: 'other/repo' },
    { GITHUB_EVENT_NAME: 'pull_request_target' }, { GITHUB_TOKEN: '' }]) {
    const s = scenario({ env: { ...ENV, ...change } }), r = await s.run();
    assert.equal(r.ok, false); assert.equal(r.stage, 'configuration'); assert.equal(s.calls.length, 0);
  }
  await assert.rejects(dispatcher.githubRequest({ method: 'GET', path: 'https://untrusted.invalid/', token: TOKEN }), /API_PATH_NOT_ALLOWED/);
});
test('real CLI fails non-main with one redacted JSON result and the workflow checks SQLite before running sync', () => {
  const cli = spawnSync(process.execPath, [path.resolve(__dirname, '../scripts/dispatchDueResearchLearning.cjs')],
    { env: { ...process.env, ...ENV, GITHUB_REF: 'refs/heads/feature' }, encoding: 'utf8' });
  assert.equal(cli.status, 1); assert.equal(JSON.parse(cli.stdout).errorCode, 'MAIN_REF_REQUIRED');
  assert.equal(cli.stdout.trim().split('\n').length, 1); assert(!cli.stdout.includes(TOKEN));
  const workflow = fs.readFileSync(path.resolve(__dirname, '../.github/workflows/sync.yml'), 'utf8');
  assert(workflow.includes("node-version: '22.22.1'")); assert(workflow.includes("require('node:sqlite')"));
  assert(workflow.indexOf("require('node:sqlite')") < workflow.indexOf('run: npm ci'));
  assert(workflow.indexOf('run: node scripts/dispatchDueResearchLearning.cjs') > workflow.indexOf('run: node scripts/syncDataBranch.cjs publish'));
  assert(workflow.includes('actions: write')); assert(workflow.includes('GITHUB_TOKEN: ${{ github.token }}'));
});
