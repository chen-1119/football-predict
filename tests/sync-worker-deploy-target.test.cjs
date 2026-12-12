'use strict';

const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inspect } = require('node:util');
const { test } = require('node:test');
const { run } = require('../scripts/deploySyncWorker.cjs');

const name = 'football-predict-sync-trigger';
const hostname = name + '.doki981119.workers.dev';
const account = '1'.repeat(32);
const otherAccount = '2'.repeat(32);
const token = 'synthetic-api-credential';
const diagnostic = 'synthetic-private-diagnostic';
const configPath = path.resolve(__dirname, '../cloudflare/sync-trigger/wrangler.jsonc');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const root = path.resolve(__dirname, '..');
const workflow = fs.readFileSync(path.join(root, '.github/workflows/deploy-cloudflare-sync.yml'), 'utf8').replace(/\r\n/g, '\n');
const workersApi = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/workers/';
const accountRoute = workersApi + 'subdomain';
const scriptRoute = workersApi + 'scripts/' + name + '/subdomain';

function harness(options = {}) {
  const calls = [];
  const messages = [];
  const env = options.env || { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token };
  const deps = {
    env,
    config: options.config || structuredClone(config),
    log: (...args) => messages.push(inspect(args)),
    fetch: async (url, request) => {
      calls.push({ type: 'read', url: String(url), request });
      if (options.fetch) return options.fetch(url, request);
      if (url === accountRoute) return Response.json({ success: true, result: { subdomain: 'doki981119' } });
      if (url === scriptRoute) return Response.json({ success: true, result: { enabled: true } });
      throw new Error('Unexpected URL');
    },
    wrangler: async (args, { env: childEnv, capture }) => {
      calls.push({ type: capture ? 'auth' : 'write', args, env: childEnv });
      if (options.wrangler) return options.wrangler(args, { env: childEnv, capture });
      if (capture) throw new Error('Unexpected credential discovery');
    },
  };
  return { calls, messages, invoke: argv => run(argv, deps) };
}

function assertPublic(value) {
  const visible = typeof value === 'string' ? value : inspect(value, { depth: 8 });
  for (const privateValue of [token, diagnostic]) {
    assert.equal(visible.includes(privateValue), false, 'a credential or upstream detail was exposed');
  }
}

async function rejectsWithoutWrite(h, argv) {
  await assert.rejects(h.invoke(argv), error => {
    assertPublic(String(error));
    return true;
  });
  assert.deepEqual(h.calls.filter(c => c.type === 'write'), []);
  assertPublic(h.messages);
}

test('the read-only check binds the expected host to the explicitly selected account', async () => {
  const h = harness();
  const result = await h.invoke(['check']);
  assert.equal(result.hostname, hostname);
  assert.equal(result.accountId, account);
  assert.deepEqual(h.calls.map(c => c.type), ['read', 'read']);
  assert.deepEqual(h.calls.map(c => c.url), [accountRoute, scriptRoute]);
  for (const { request } of h.calls) {
    assert.equal(request.method, 'GET');
    assert.equal(request.redirect, 'error');
    assert.equal(new Headers(request.headers).get('authorization'), 'Bearer ' + token);
  }
  assertPublic([result, h.messages]);
});

test('each permitted write verifies the account and passes the same identity and fixed config to Wrangler', async t => {
  for (const argv of [['deploy'], ...['GITHUB_TOKEN', 'MANUAL_TRIGGER_TOKEN', 'SPORTTERY_COLLECTOR_PRIVATE_KEY_PKCS8'].map(k => ['secret', 'put', k])]) {
    await t.test(argv.join(' '), async () => {
      const h = harness();
      const result = await h.invoke(argv);
      assert.deepEqual(h.calls.map(c => c.type), ['read', 'read', 'write']);
      const [first, second, write] = h.calls;
      assert.deepEqual([first.url, second.url], [accountRoute, scriptRoute]);
      assert.equal(new Headers(second.request.headers).get('authorization'), 'Bearer ' + token);
      assert.equal(write.env.CLOUDFLARE_ACCOUNT_ID, account);
      assert.equal(write.env.CLOUDFLARE_API_TOKEN, token);
      assert.deepEqual(write.args.slice(0, argv.length), argv);
      assert.equal(write.args.includes('--keep-vars'), argv[0] === 'deploy');
      const opt = flag => {
        const index = write.args.indexOf(flag);
        assert.ok(index >= argv.length, 'missing ' + flag);
        return write.args[index + 1];
      };
      assert.equal(opt('--name'), name);
      assert.equal(path.normalize(opt('--config')), configPath);
      assertPublic([write.args, result, h.messages]);
    });
  }
});

test('missing or untrusted subdomain evidence cannot authorize any write', async t => {
  const responses = {
    'wrong workers.dev account': () => Response.json({ success: true, result: { subdomain: 'football-predict-1339809579' } }),
    'deceptive suffix': () => Response.json({ success: true, result: { subdomain: 'doki981119.attacker.test' } }),
    'absent subdomain': () => Response.json({ success: true, result: {} }),
    'failed Cloudflare envelope': () => Response.json({ success: false, result: { subdomain: 'doki981119' }, errors: [{ message: diagnostic }] }),
    'HTTP failure': () => new Response(diagnostic, { status: 403 }),
    'malformed JSON': () => new Response(diagnostic, { status: 200 }),
    'transport failure': () => { throw new Error(diagnostic + token); },
  };
  for (const [label, fetch] of Object.entries(responses)) {
    await t.test(label, async () => {
      for (const argv of [['deploy'], ['secret', 'put', 'GITHUB_TOKEN']]) {
        const h = harness({ fetch });
        await rejectsWithoutWrite(h, argv);
        assert.equal(h.calls.filter(c => c.type === 'read').length, 1);
      }
    });
  }
});

test('the Worker must already exist and serve its workers.dev route', async t => {
  const cases = {
    'unknown script': () => new Response(diagnostic, { status: 404 }),
    'disabled route': () => Response.json({ success: true, result: { enabled: false } }),
    'missing route flag': () => Response.json({ success: true, result: {} }),
  };
  for (const [label, response] of Object.entries(cases)) {
    await t.test(label, async () => {
      for (const argv of [['check'], ['deploy'], ['secret', 'put', 'GITHUB_TOKEN']]) {
        const h = harness({ fetch: url => url === accountRoute
          ? Response.json({ success: true, result: { subdomain: 'doki981119' } })
          : response() });
        await rejectsWithoutWrite(h, argv);
        assert.deepEqual(h.calls.map(c => c.url), [accountRoute, scriptRoute]);
      }
    });
  }
});

test('callers cannot redirect a deploy or secret write using extra arguments', async t => {
  for (const argv of [
    ['deploy', '--name', 'unrelated-worker'],
    ['deploy', '--config', 'unreviewed.jsonc'],
    ['secret', 'put', 'GITHUB_TOKEN', '--env', 'other'],
    ['secret', 'put', 'UNSUPPORTED'],
  ]) {
    await t.test(argv.join(' '), () => rejectsWithoutWrite(harness(), argv));
  }
});

test('configuration drift cannot direct the verified credential to another resource', async t => {
  for (const [label, override] of Object.entries({
    'worker name': { name: 'different-worker' },
    'mismatched account': { account_id: otherAccount },
    'disabled workers.dev': { workers_dev: false },
    'custom routes': { routes: ['unrelated.example/*'] },
    'named environment': { env: { another: { name: 'different-worker' } } },
  })) {
    await t.test(label, () => rejectsWithoutWrite(harness({ config: { ...config, ...override } }), ['deploy']));
  }
});

test('local OAuth discovery checks the selected account and reuses that credential for the write', async () => {
  const env = {};
  const h = harness({ env, wrangler: (args, { capture }) => {
    if (!capture) return;
    if (args[0] === 'whoami') return JSON.stringify({ accounts: [{ id: account }] });
    if (args[0] === 'auth' && args[1] === 'token') return JSON.stringify({ type: 'oauth', token });
    throw new Error('Unexpected Wrangler subcommand');
  } });
  const result = await h.invoke(['deploy']);
  const authReads = h.calls.filter(c => c.type === 'auth');
  assert.equal(authReads.length, 2);
  assert.deepEqual(h.calls.filter(c => c.type === 'read').map(c => c.url), [accountRoute, scriptRoute]);
  assert.equal(new Headers(h.calls.at(-2).request.headers).get('authorization'), 'Bearer ' + token);
  assert.equal(h.calls.at(-1).type, 'write');
  assert.equal(h.calls.at(-1).env.CLOUDFLARE_ACCOUNT_ID, account);
  assert.equal(h.calls.at(-1).env.CLOUDFLARE_API_TOKEN, token);
  assertPublic([result, h.messages]);
});

test('ambiguous or unavailable local credentials cannot select a production account', async t => {
  for (const [label, reply] of Object.entries({
    'ambiguous accounts': args => args[0] === 'whoami'
      ? JSON.stringify({ accounts: [{ id: account }, { id: otherAccount }] })
      : JSON.stringify({ type: 'oauth', token }),
    'no usable token': args => args[0] === 'whoami'
      ? JSON.stringify({ accounts: [{ id: account }] })
      : JSON.stringify({ type: 'oauth' }),
    'unparseable private output': () => diagnostic + token,
    'Wrangler unavailable': () => { throw new Error(diagnostic + token); },
  })) {
    await t.test(label, () => rejectsWithoutWrite(harness({ env: {}, wrangler: reply }), ['secret', 'put', 'GITHUB_TOKEN']));
  }
});

test('local and CI writes enter through the same checked deployment command', () => {
  const scripts = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts;
  const guard = 'node scripts/deploySyncWorker.cjs';
  assert.equal(scripts['cf:sync:check'], guard + ' check');
  assert.equal(scripts['cf:sync:deploy'], guard + ' deploy');
  assert.equal(scripts['cf:sync:secret'], guard + ' secret put');
  assert.ok(workflow.includes('run: ' + guard + ' deploy'));
  for (const key of ['GITHUB_TOKEN', 'MANUAL_TRIGGER_TOKEN', 'SPORTTERY_COLLECTOR_PRIVATE_KEY_PKCS8']) {
    assert.ok(workflow.includes('| ' + guard + ' secret put ' + key), key);
  }
  assert.doesNotMatch(workflow, /\bwrangler\s+(?:deploy|secret\s+put)\b/);
});

test('the actual workflow shell fails for each missing required secret or incomplete optional pair', t => {
  let bash = 'bash';
  if (process.platform === 'win32') {
    const gitExec = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
    bash = path.resolve(gitExec, '../../../bin/bash.exe');
    if (!fs.existsSync(bash)) return t.skip('Git Bash is unavailable on this Windows host');
  }
  const step = workflow.split('      - name: Validate Required Secrets\n')[1]?.split('\n      - ')[0];
  const match = step && /\n        run: \|\n([\s\S]+)$/.exec(step);
  assert.ok(match, 'could not find the Validate Required Secrets shell script');
  const script = match[1].replace(/^ {10}/gm, '');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-target-inputs-'));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true }));
  const required = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'SYNC_WORKER_GITHUB_TOKEN'];
  const optional = ['SYNC_WORKER_MANUAL_TOKEN', 'SYNC_WORKER_SPORTTERY_COLLECTOR_PRIVATE_KEY_PKCS8'];
  const cases = [
    { supplied: required, ok: true, collector: false },
    { supplied: [...required, ...optional], ok: true, collector: true },
    ...required.map(missing => ({ supplied: [...required.filter(k => k !== missing), ...optional], missing })),
    ...optional.map(missing => ({ supplied: [...required, ...optional.filter(k => k !== missing)], missing })),
  ];
  for (const [i, scenario] of cases.entries()) {
    const receipt = 'output-' + i;
    const env = { GITHUB_OUTPUT: receipt, PATH: process.env.PATH };
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
    for (const key of scenario.supplied) env[key] = token;
    const child = spawnSync(bash, ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
      cwd: scratch, env, encoding: 'utf8', timeout: 10000,
    });
    assert.ifError(child.error);
    assertPublic(child.stdout + child.stderr);
    if (scenario.ok) {
      assert.equal(child.status, 0, child.stderr);
      assert.ok(fs.readFileSync(path.join(scratch, receipt), 'utf8').split(/\r?\n/).includes('collector_ready=' + scenario.collector));
    } else {
      assert.equal(child.status, 1, 'expected rejection for missing ' + scenario.missing);
      assert.ok((child.stdout + child.stderr).includes(scenario.missing));
    }
  }
});
