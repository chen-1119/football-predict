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
const dataRoute = 'https://raw.githubusercontent.com/chen-1119/football-predict/data/public/data/sync-meta.json';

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
      if (url === dataRoute) return options.data ? options.data() : Response.json({ updatedAt: '2026-12-12T02:56:33Z' });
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
  assert.deepEqual(h.calls.map(c => c.url), [accountRoute, scriptRoute, dataRoute]);
  for (const { request } of h.calls.slice(0, 2)) {
    assert.equal(request.method, 'GET');
    assert.equal(request.redirect, 'error');
    assert.equal(new Headers(request.headers).get('authorization'), 'Bearer ' + token);
  }
  const dataRequest = h.calls.at(-1).request;
  assert.equal(dataRequest.redirect, 'error');
  assert.equal(new Headers(dataRequest.headers).has('authorization'), false);
  assertPublic(dataRequest);
  assertPublic([result, h.messages]);
});

test('each permitted write verifies the account and passes the same identity and fixed config to Wrangler', async t => {
  for (const argv of [['deploy'], ...['GITHUB_TOKEN', 'MANUAL_TRIGGER_TOKEN', 'SPORTTERY_COLLECTOR_PRIVATE_KEY_PKCS8'].map(k => ['secret', 'put', k])]) {
    await t.test(argv.join(' '), async () => {
      const h = harness();
      const result = await h.invoke(argv);
      const reads = argv[0] === 'deploy' ? [accountRoute, scriptRoute, dataRoute] : [accountRoute, scriptRoute];
      assert.deepEqual(h.calls.slice(0, -1).map(c => c.url), reads);
      const second = h.calls[1];
      const write = h.calls.at(-1);
      assert.equal(write.type, 'write');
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

test('missing or unusable published metadata stops the deployment before upload', async t => {
  const failures = {
    'data not published': () => new Response(diagnostic, { status: 404 }),
    'invalid JSON': () => new Response(diagnostic),
    'missing publication time': () => Response.json({}),
    'bad timestamp': () => Response.json({ updatedAt: 'invalid' }),
    'request failed': () => { throw new Error(diagnostic); },
  };
  for (const [label, data] of Object.entries(failures)) {
    await t.test(label, async () => {
      for (const action of ['check', 'deploy']) {
        const h = harness({ data });
        await rejectsWithoutWrite(h, [action]);
        assert.deepEqual(h.calls.map(c => c.url), [accountRoute, scriptRoute, dataRoute]);
      }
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
    'entry point': { main: 'src/other.js' },
    'mismatched account': { account_id: otherAccount },
    'disabled workers.dev': { workers_dev: false },
    'custom routes': { routes: ['unrelated.example/*'] },
    'named environment': { env: { another: { name: 'different-worker' } } },
  })) {
    await t.test(label, () => rejectsWithoutWrite(harness({ config: { ...config, ...override } }), ['deploy']));
  }
});

test('wrong GitHub bindings fail before requesting Cloudflare credentials', async () => {
  for (const [key, value] of Object.entries({
    GITHUB_OWNER: 'other', GITHUB_REPO: 'another-repository', GITHUB_WORKFLOW_ID: 'other.yml',
    GITHUB_REF: 'data', GITHUB_DATA_REF: 'main',
  })) {
    const vars = { ...config.vars, [key]: value };
    const h = harness({ env: {}, config: { ...config, vars } });
    await rejectsWithoutWrite(h, ['deploy']);
    assert.deepEqual(h.calls, [], key);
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
  const reads = h.calls.filter(c => c.type === 'read');
  assert.deepEqual(reads.map(c => c.url), [accountRoute, scriptRoute, dataRoute]);
  assert.equal(new Headers(reads[1].request.headers).get('authorization'), 'Bearer ' + token);
  assertPublic(reads[2].request);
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

function workflowShell(t, stepName) {
  let bash = 'bash';
  if (process.platform === 'win32') {
    const gitExec = execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim();
    bash = path.resolve(gitExec, '../../../bin/bash.exe');
    if (!fs.existsSync(bash)) return t.skip('Git Bash is unavailable on this Windows host');
  }
  const step = workflow.split('      - name: ' + stepName + '\n')[1]?.split('\n      - ')[0];
  const match = step && /^        run: \|\n([\s\S]+)/m.exec(step);
  assert.ok(match, 'could not find shell script for ' + stepName);
  const script = match[1].replace(/^ {10}/gm, '');
  return (input, cwd) => {
    const env = { PATH: process.env.PATH, ...input };
    if (process.env.SystemRoot) env.SystemRoot = process.env.SystemRoot;
    const child = spawnSync(bash, ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
      cwd, env, encoding: 'utf8', timeout: 10000,
    });
    assert.ifError(child.error);
    return child;
  };
}

test('the workflow accepts only upstream main before checking out the dispatched commit', t => {
  const runStep = workflowShell(t, 'Validate deployment source');
  if (!runStep) return;
  const checkout = workflow.split('      - name: Checkout Code\n')[1]?.split('\n      - ')[0];
  assert.ok(workflow.indexOf('name: Validate deployment source') < workflow.indexOf('name: Checkout Code'));
  assert.ok(checkout?.includes('ref: ${{ github.sha }}'));
  assert.ok(checkout.includes('persist-credentials: false'));
  const repo = 'chen-1119/football-predict';
  for (const [repository, ref, status] of [
    [repo, 'refs/heads/main', 0],
    [repo, 'refs/heads/data', 1],
    [repo, 'refs/heads/feature', 1],
    [repo, 'refs/tags/main', 1],
    ['other/football-predict', 'refs/heads/main', 1],
    [repo, '', 1],
  ]) {
    const child = runStep({ GITHUB_REPOSITORY: repository, GITHUB_REF: ref });
    assert.equal(child.status, status, repository + ' ' + ref);
  }
});

test('the actual workflow shell fails for each missing required secret or incomplete optional pair', t => {
  const runStep = workflowShell(t, 'Validate Required Secrets');
  if (!runStep) return;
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
    const env = { GITHUB_OUTPUT: receipt };
    for (const key of scenario.supplied) env[key] = token;
    const child = runStep(env, scratch);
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
