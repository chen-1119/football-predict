'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { createRelayFastResultWatcher } = require('../server/relayFastResultWatcher.cjs');

test('identical timeouts back off, keep pending and never delay a different result', async t => {
  let now = Date.now(), fingerprint = 'one';
  t.mock.method(Date, 'now', () => now);
  const calls = [];
  const watcher = createRelayFastResultWatcher({
    enabled: true, pollMs: 250, readFingerprint: () => fingerprint,
    runPublisher: async ({ fingerprint: key }) => {
      calls.push(key);
      if (key === 'two') return { ok: true, skipped: true };
      throw Object.assign(new Error('publisher timed out'), { code: 'PUBLISHER_TIMEOUT' });
    },
    logger: { warn() {} },
  });
  t.after(() => watcher.stop());
  await watcher.check();
  for (const delay of [500, 1000, 2000, 4000, 8000, 16000, 30000, 30000]) {
    const attempts = calls.length;
    now += delay - 1;
    await watcher.check({ force: true });
    assert.equal(calls.length, attempts);
    assert.equal(watcher.health().pending, true);
    assert.equal(watcher.health().lastSuccessAt, null);
    now += 1;
    await watcher.check();
    assert.equal(calls.length, attempts + 1);
  }
  fingerprint = 'two';
  await watcher.check();
  assert.equal(calls.at(-1), 'two');
  assert.equal(watcher.health().pending, false);
  assert.equal(watcher.health().lastError, null);
  assert.equal(watcher.health().lastPublishedAt, null);
  fingerprint = 'three';
  await watcher.check();
  now += 500;
  await watcher.check();
  assert.deepEqual(calls.slice(-3), ['two', 'three', 'three']);
});

test('a delayed permit denial cannot replace a newer queued result with the old one', async t => {
  let now = Date.now(), fingerprint = 'a', deny;
  t.mock.method(Date, 'now', () => now);
  const calls = [];
  const gate = new Promise(resolve => { deny = resolve; });
  const watcher = createRelayFastResultWatcher({
    enabled: true, pollMs: 250, readFingerprint: () => fingerprint,
    acquireRunPermit: async ({ fingerprint: key }) => key === 'a' ? gate : { acquired: true },
    runPublisher: async ({ fingerprint: key }) => { calls.push(key); return { ok: true, skipped: true }; },
  });
  t.after(() => watcher.stop());
  const initial = watcher.check();
  await Promise.resolve();
  fingerprint = 'b';
  const next = watcher.check();
  await Promise.resolve();
  deny({ acquired: false });
  await Promise.all([initial, next]);
  await watcher.check();
  assert.deepEqual(calls, []);
  now += 500;
  await watcher.check();
  assert.deepEqual(calls, ['b']);
});

test('a successful in-flight change revalidates a return to the prior result', async t => {
  let fingerprint = 'a', release;
  const gate = new Promise(resolve => { release = resolve; });
  const calls = [];
  const watcher = createRelayFastResultWatcher({
    enabled: true, readFingerprint: () => fingerprint,
    runPublisher: async ({ fingerprint: key }) => {
      calls.push(key);
      if (key === 'b') await gate;
      return { ok: true, skipped: true };
    },
  });
  t.after(() => watcher.stop());
  await watcher.check();
  fingerprint = 'b';
  const second = watcher.check();
  await Promise.resolve();
  fingerprint = 'a';
  const latest = watcher.check();
  await Promise.resolve();
  release();
  await Promise.all([second, latest]);
  await watcher.check();
  assert.deepEqual(calls, ['a', 'b', 'a']);
  assert.equal(watcher.health().pending, false);
});

test('stopping during a permit wait releases the permit without publishing or requeuing', async () => {
  for (const acquired of [true, false]) {
    let settle, releases = 0, runs = 0;
    const gate = new Promise(resolve => { settle = resolve; });
    const watcher = createRelayFastResultWatcher({
      enabled: true, readFingerprint: () => 'a', acquireRunPermit: () => gate,
      runPublisher: async () => { runs++; return { ok: true, skipped: true }; },
    });
    const pending = watcher.check();
    await Promise.resolve();
    const stopped = watcher.stop();
    settle(acquired ? { acquired, release() { releases++; } } : { acquired });
    await Promise.all([pending, stopped]);
    assert.equal(runs, 0);
    assert.equal(releases, Number(acquired));
    assert.equal(watcher.health().pending, false);
  }
});
