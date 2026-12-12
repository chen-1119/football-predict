'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const policy = require('../server/publicationRefreshPolicy.cjs');
const { sqlitePublicationMatches } = require('../server/dataGenerationBundle.cjs');
const { readPostgresFastResultReceiptState, readPostgresTransitionStatus } = require('../server/postgresProjectionStore.cjs');
const source = name => fs.readFileSync(path.join(__dirname, '../server', name + '.cjs'), 'utf8');
const server = source('index');
function between(start, end) {
  const a = server.indexOf(start), b = server.indexOf(end, a + 1);
  assert(a >= 0 && b > a);
  return server.slice(a, b);
}
function identity(letter) {
  const manifestHash = letter.repeat(64);
  return { mode: 'active-generation', manifestHash, generationId: 'g-' + manifestHash,
    sourceCycleId: 'full:' + letter, committedAt: '2026-12-13T00:00:00.000Z' };
}
const base = { identity: identity('a') }, next = identity('b');
const status = { available: true, baseReady: false, baseBlockedReason: 'postgres-generation-mismatch',
  publication: next, counts: { currentMatches: 42, historyMatches: 2127 }, database: 'private' };

async function receiptFailure({ queryError = false, published = next } = {}) {
  const original = process.env.FOOTBALL_STORAGE_MODE;
  process.env.FOOTBALL_STORAGE_MODE = 'postgres-only';
  const commands = [];
  const rows = Object.entries({ data_generation_id: published.generationId, manifest_hash: published.manifestHash,
    data_publication_mode: published.mode, data_generation_source_cycle_id: published.sourceCycleId,
    committed_at: published.committedAt }).map(([key, value]) => ({ key, value }));
  const client = { query: async sql => {
    commands.push(sql.trim().split(/\s/)[0]);
    if (sql.includes('projection_meta') && queryError) throw new Error('postgres-generation-mismatch');
    return { rows };
  }, release() { commands.push('release'); } };
  try {
    let error;
    try {
      await readPostgresFastResultReceiptState({ connect: async () => client }, { publicationIdentity: base.identity });
    } catch (caught) { error = caught; }
    assert.equal(error?.code, 'POSTGRES_REQUIRED_READ_UNAVAILABLE');
    assert.equal(error.statusCode, 503);
    assert.deepEqual(commands, ['BEGIN', 'SELECT', 'ROLLBACK', 'release']);
    assert(!JSON.stringify(error).includes('mismatchedPublication'));
    return error;
  } finally {
    if (original === undefined) delete process.env.FOOTBALL_STORAGE_MODE;
    else process.env.FOOTBALL_STORAGE_MODE = original;
  }
}

test('transition counts use the exact committed identity and do not scan unrelated archives', async () => {
  let pg = next;
  const commands = [];
  const client = { query: async sql => {
    commands.push(sql.trim().split(/\s/)[0]);
    assert.doesNotMatch(sql, /odds_snapshots|prediction_snapshots|source_snapshots|private_model_artifacts/);
    if (sql.includes('match_snapshots')) {
      return { rows: [{ current_matches: '42', history_matches: '2127', sync_time: next.committedAt }] };
    }
    const meta = { data_publication_mode: pg.mode, data_generation_id: pg.generationId,
      manifest_hash: pg.manifestHash, data_generation_source_cycle_id: pg.sourceCycleId, committed_at: pg.committedAt };
    return { rows: Object.entries(meta).map(([key, value]) => ({ key, value })) };
  }, release() { commands.push('release'); } };
  const read = () => readPostgresTransitionStatus({ connect: async () => client }, base.identity, next);
  const verified = policy.verifiedTransitionStatus(next, await read());
  assert.deepEqual(verified.counts, status.counts);
  assert.equal(verified.syncMetaUpdatedAt, next.committedAt);
  assert.deepEqual(commands, ['BEGIN', 'SELECT', 'SELECT', 'COMMIT', 'release']);
  pg = identity('c');
  commands.length = 0;
  assert.equal(await read().catch(() => null), null);
  assert.deepEqual(commands, ['BEGIN', 'SELECT', 'ROLLBACK', 'release']);
});

function classifier(extra = {}) {
  const runtime = {
    ...policy, postgresPool: {}, sqlitePublicationMatches, storageMode: { postgresOnly: true },
    basePublicationCache: { publication: base }, basePublicationRefreshState: {},
    generationPointerToken: () => 'file-token', shuttingDown: false,
    activeProjectionIdentityComplete: x => Boolean(x?.generationId),
    publicationPairTransitionActive: () => true, readPostgresTransitionStatus: async () => status,
    ...extra,
  };
  const reject = vm.runInNewContext(between('let transitionStatusInflight', 'const postgresFreshEnough')
    + '\nrejectPublicationRead', runtime);
  return async error => reject(error, base);
}

test('only an exact mismatch is retryable; fresh counts survive without admitting a recommendation', async () => {
  const original = await receiptFailure();
  let reads = 0, started = false;
  const reject = classifier({ readPostgresTransitionStatus: async () => { reads++; return status; },
    publicationPairTransitionActive: () => started, scheduleBasePublicationRefresh: () => { started = true; } });
  const failures = await Promise.allSettled([reject(original), reject(original)]);
  assert.equal(reads, 1);
  for (const { reason } of failures) {
    assert.equal(reason.code, 'POSTGRES_PUBLICATION_TRANSITION');
    assert.equal(reason.statusCode, 503);
    const health = policy.publicationTransitionHealth({ ok: false,
      status: { dataFresh: false, recommendationReliable: false }, sync: {}, storage: {}, data: {} }, reason);
    assert.equal(health.data.currentCount, 42);
    assert.equal(health.data.historyCount, 2127);
    assert.equal(health.data.currentRead.stale, true);
    assert.equal(health.ok, false);
    assert.equal(health.status.recommendationReliable, false);
    assert.equal(health.status.dataFresh, false);
    assert.equal(health.storage.postgres.database, undefined);
  }
  assert.match(server, /readPublicationFastResultReceiptState\(basePublication\)\s*\.catch\(error => rejectPublicationRead/);
  assert.match(server, /readPostgresCurrentTransitionSnapshot\(postgresPool,[\s\S]{0,450}return rejectPublicationRead\(error, basePublication\)/);
});

test('SQL errors, stale status, failed validations, incomplete metadata and changing snapshots stay unavailable', async () => {
  const sql = await receiptFailure({ queryError: true });
  assert.equal(sql.mismatchedPublication, undefined);
  await assert.rejects(classifier()(sql), e => e === sql);
  const error = await receiptFailure();
  for (const change of [
    { available: false }, { baseReady: true }, { baseBlockedReason: 'invalid-manifest' },
    { publication: base.identity }, { publication: identity('c') }, { counts: {} },
    { counts: { currentMatches: -1, historyMatches: 0 } },
    ...Object.keys(next).map(k => ({ publication: { ...next, [k]: null } })),
  ]) {
    await assert.rejects(classifier({ readPostgresTransitionStatus: async () => ({ ...status, ...change }) })(error), e => e === error);
  }
  for (const branch of [{ shuttingDown: true }, { storageMode: { postgresOnly: false } },
    { basePublicationCache: { publication: { identity: next } } },
    { publicationPairTransitionActive: () => false, scheduleBasePublicationRefresh() {} },
    { basePublicationRefreshState: { lastFailedToken: 'file-token' } },
    { readPostgresTransitionStatus: async () => { throw Error('database unavailable'); } }]) {
    await assert.rejects(classifier(branch)(error), e => e === error);
  }
  for (const patch of [{ sourceCycleId: '' }, { committedAt: 'bad' }, { generationId: 'g-mismatch' }]) {
    const published = { ...next, ...patch }, bad = await receiptFailure({ published });
    await assert.rejects(classifier({ readPostgresTransitionStatus: async () => ({ ...status, publication: published }) })(bad), e => e === bad);
  }
});

test('a database commit wakes an idle native reader even if the raw pointer was already advanced', async () => {
  let pg = base.identity, callback, scheduled = 0;
  const options = {
    storageMode: { postgresOnly: true }, postgresPool: {}, sqlitePublicationMatches,
    readPostgresPublicationIdentity: async () => ({ available: true, publication: pg }),
    shouldPreferPostgresRead: () => true, activeProjectionIdentityComplete: x => Boolean(x?.generationId),
    generationPointerToken: () => 'unchanged', basePublicationCache: { publication: base, token: 'unchanged' },
    shuttingDown: false, basePublicationRecheckTimer: null, basePublicationRefresh: null,
    setTimeout(fn) { callback = fn; return {}; },
    scheduleBasePublicationRefresh: () => { scheduled++; },
  };
  vm.runInNewContext(between('const postgresPublicationRecheckRequired', 'const clearPostgresPublicationRecheck')
    + '\narmPostgresPublicationRecheck()', options);
  const first = callback;
  await first();
  assert.equal(scheduled, 0);
  assert.notEqual(first, callback);
  pg = next;
  await callback();
  assert.equal(scheduled, 1);
});

test('publication switch drops completed and pending health failures even inside the retry window', async () => {
  for (const inflight of [false, true]) {
    let reject, calls = 0;
    const good = { ok: true };
    const runtime = {
      ...policy, nowIso: () => '2026-12-13T00:00:00.000Z', syncRunning: false,
      publicV1HealthCache: null, publicV1HealthFailure: null, publicV1HealthInflight: null,
      publicV1HealthCacheTtlMs: 60_000, publicV1HealthCacheGeneration: 0,
      sourceHealthCacheGeneration: 0, v1ListPayloadCacheGeneration: 0,
      v1CurrentPayloadCache: new Map(), v1HistoryPayloadCache: new Map(), v1MatchPayloadCache: new Map(),
      buildPublicV1Health: () => ++calls === 1
        ? new Promise((_, fail) => { reject = fail; })
        : Promise.resolve(good),
    };
    const { clear, get } = vm.runInNewContext(between('const clearApiReadCaches =', 'const relayFastResultWatcher =')
      + between('const getPublicV1Health =', 'const compactMetricSummary =')
      + '\n({clear:clearApiReadCaches,get:getPublicV1Health})', runtime);
    const old = get();
    if (inflight) clear();
    reject(new Error('previous generation unavailable'));
    assert.equal((await old).ok, false);
    if (!inflight) {
      assert.equal((await get()).ok, false);
      assert.equal(calls, 1);
      clear();
    }
    assert.equal(await get(), good);
    assert.equal(calls, 2);
  }
});

test('native resolver pairs once, validates semantics, rechecks PostgreSQL, releases on every refusal', async () => {
  for (const mode of ['ok', 'changed', 'offline', 'expired', 'corrupt', 'wrong-lease']) {
    const events = [];
    const lease = { generationId: mode === 'wrong-lease' ? 'other' : next.generationId,
      expiresAt: mode === 'expired' ? '2000-01-01T00:00:00.000Z' : '2099-01-01T00:00:00.000Z',
      path: 'pinned-lease', release: () => events.push('release') };
    const message = await new Promise(resolve => {
      vm.runInNewContext(source('publicationResolverWorker'), { require(name) {
        if (name === 'node:worker_threads') return {
          parentPort: { postMessage: resolve }, workerData: { requirePostgresPair: true, cachedPostgresIdentity: base.identity, ownerPid: 1 },
        };
        if (name === './sqliteStore.cjs') return {};
        if (name === './postgresStore.cjs') return { postgresEnabled: () => true,
          createPostgresPool: () => ({ end: async () => events.push('end') }) };
        if (name === './postgresProjectionStore.cjs') return { readPostgresPublicationIdentity: async () => {
          const first = events.length === 0;
          events.push('read');
          return { available: first || mode !== 'offline', publication: first || mode !== 'changed' ? next : identity('c') };
        } };
        if (name === './dataGenerationBundle.cjs') return {
          sqlitePublicationMatches,
          acquireCommittedPostgresPublicationReadLease({ postgresIdentity }) {
            assert.equal(postgresIdentity, next);
            events.push('pair');
            return { lease, publication: { identity: next, context: { generationId: next.generationId } } };
          },
          validateGenerationBundle(context) {
            assert.equal(context.generationId, next.generationId);
            events.push('validate');
            if (mode === 'corrupt') throw Error('invalid payload');
          },
        };
        throw Error(name);
      } }, { timeout: 2000 });
    });
    assert.equal(message.ok, mode === 'ok', mode);
    assert.deepEqual(events, ['read', 'pair', 'validate', ...(mode === 'corrupt' ? [] : ['read']), 'end',
      ...(mode === 'ok' ? [] : ['release'])]);
    if (mode === 'ok') assert.equal(message.lease.path, 'pinned-lease');
    else assert.equal(message.publication, undefined);
  }
});
