const assert = require('node:assert/strict');
const { test } = require('node:test');

const worker = import('../cloudflare/sync-trigger/src/index.js').then(module => module.default);

test('sync metadata comes from data and the workflow status comes from main', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { hostname, pathname, searchParams } = new URL(url);
    requests.push({ hostname, pathname, branch: searchParams.get('branch'), authorized: new Headers(init.headers).has('authorization') });
    if (hostname === 'raw.githubusercontent.com') {
      return Response.json({ updatedAt: new Date().toISOString(), sourceCycleId: 'published-data' });
    }
    return Response.json({ workflow_runs: [] });
  });
  const response = await (await worker).fetch(new Request('https://example.test/api/sync-meta'), { GITHUB_TOKEN: 'test' });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).sourceCycleId, 'published-data');
  assert.deepEqual(requests, [
    { hostname: 'raw.githubusercontent.com', pathname: '/chen-1119/football-predict/data/public/data/sync-meta.json', branch: null, authorized: false },
    { hostname: 'api.github.com', pathname: '/repos/chen-1119/football-predict/actions/workflows/sync.yml/runs', branch: 'main', authorized: true },
  ]);
});

test('first publication and upstream errors never fall back to metadata from main', async t => {
  for (const upstream of [
    new Response('not published', { status: 404 }),
    new Response('private upstream detail', { status: 503 }),
    Response.json({}),
  ]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => upstream);
    const response = await (await worker).fetch(new Request('https://example.test/api/sync-meta'), {
      GITHUB_REF: 'main', GITHUB_DATA_REF: 'published',
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { ok: false, error: 'Sync data unavailable', key: 'sync-meta' });
    assert.equal(fetch.mock.callCount(), 1);
    assert.equal(new URL(fetch.mock.calls[0].arguments[0]).pathname, '/chen-1119/football-predict/published/public/data/sync-meta.json');
    fetch.mock.restore();
  }
});

test('manual dispatch stays on the configured workflow ref even before the data ref exists', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const { hostname, pathname, searchParams } = new URL(url);
    assert.equal(hostname, 'api.github.com');
    requests.push(pathname);
    if (pathname.endsWith('/runs')) {
      assert.equal(searchParams.get('branch'), 'release/main');
      return Response.json({ workflow_runs: [] });
    }
    assert.match(pathname, /\/dispatches$/);
    assert.deepEqual(JSON.parse(init.body), { ref: 'release/main', inputs: { source: 'cloudflare-manual' } });
    return new Response(null, { status: 204 });
  });
  const request = new Request('https://example.test/trigger', { method: 'POST', headers: { authorization: 'Bearer local-fixture' } });
  const response = await (await worker).fetch(request, {
    GITHUB_REF: 'release/main', GITHUB_DATA_REF: 'published',
    GITHUB_TOKEN: 'test', MANUAL_TRIGGER_TOKEN: 'local-fixture',
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).ref, 'release/main');
  assert.equal(requests.length, 2);
});
