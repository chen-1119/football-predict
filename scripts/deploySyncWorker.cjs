'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const WORKER_NAME = 'football-predict-sync-trigger';
const EXPECTED_HOST = 'football-predict-sync-trigger.doki981119.workers.dev';
const SYNC_TARGET = {
  GITHUB_OWNER: 'chen-1119',
  GITHUB_REPO: 'football-predict',
  GITHUB_WORKFLOW_ID: 'sync.yml',
  GITHUB_REF: 'main',
  GITHUB_DATA_REF: 'data',
};
const API_BASE = 'https://api.cloudflare.com/client/v4';
const CONFIG_PATH = path.resolve(__dirname, '../cloudflare/sync-trigger/wrangler.jsonc');
const SECRET_NAMES = new Set(['GITHUB_TOKEN', 'MANUAL_TRIGGER_TOKEN', 'SPORTTERY_COLLECTOR_PRIVATE_KEY_PKCS8']);
const CONFIG_ARGS = ['--config', CONFIG_PATH, '--env-file', os.devNull];

function validateArgs(args) {
  if (args.length === 1 && ['check', 'deploy'].includes(args[0])) return;
  if (args.length === 3 && args[0] === 'secret' && args[1] === 'put' && SECRET_NAMES.has(args[2])) return;
  throw new Error('Usage: deploySyncWorker.cjs check | deploy | secret put <approved secret name>');
}

function readConfig() {
  // Wrangler can discover a generated deploy config in an ancestor directory.
  let dir = path.dirname(CONFIG_PATH);
  while (true) {
    if (fs.existsSync(path.join(dir, '.wrangler/deploy/config.json'))) {
      throw new Error('Remove the Wrangler config redirect before using this entry point.');
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  try {
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    throw new Error('Cannot read the checked-in Sync Worker configuration as JSON.');
  }
}

function wranglerEnv(source) {
  // Keep OS/npm and local login context. Remove alternate API endpoints,
  // credentials, log options and environment selection from the child process.
  const result = {};
  for (const [key, value] of Object.entries(source)) {
    if (!/^(CF_|CLOUDFLARE_|WRANGLER_|SYNC_WORKER_|NODE_DEBUG$|DEBUG$)/i.test(key)) result[key] = value;
  }
  result.CLOUDFLARE_API_BASE_URL = API_BASE;
  result.WRANGLER_SEND_METRICS = 'false';
  return result;
}

function invokeWrangler(args, { env, capture }) {
  const windows = process.platform === 'win32';
  const npxArgs = ['--yes', '--package=wrangler@4.172.1', '--', 'wrangler', ...args];
  if (windows) npxArgs.unshift(path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npx-cli.js'));
  const child = spawnSync(windows ? process.execPath : 'npx', npxArgs, {
    cwd: path.dirname(CONFIG_PATH),
    env,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    encoding: 'utf8',
    windowsHide: true,
  });
  if (child.error || child.status !== 0) {
    // Captured auth output can contain the credential. Never include it in errors.
    throw new Error('Wrangler command failed. Check Wrangler installation and Cloudflare authorization.');
  }
  return child.stdout;
}

async function readWranglerJson(wrangler, args, env) {
  try {
    const output = await wrangler([...args, '--json', ...CONFIG_ARGS], { env, capture: true });
    return JSON.parse(output);
  } catch {
    throw new Error('Unable to read the active Wrangler identity. Check the Cloudflare login.');
  }
}

async function resolveIdentity(env, wrangler) {
  let token = env.CLOUDFLARE_API_TOKEN;
  let accountId = env.CLOUDFLARE_ACCOUNT_ID;
  if ((env.CI === 'true' || env.GITHUB_ACTIONS === 'true') && (!token || !accountId)) {
    throw new Error('CI requires explicit CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.');
  }
  const childEnv = wranglerEnv(env);
  if (!token) {
    const auth = await readWranglerJson(wrangler, ['auth', 'token'], childEnv);
    if (auth && ['oauth', 'api_token'].includes(auth.type)) token = auth.token;
  }
  if (typeof token !== 'string' || !token || /\s/.test(token)) throw new Error('Missing Cloudflare bearer credential.');
  childEnv.CLOUDFLARE_API_TOKEN = token;
  if (!accountId) {
    const identity = await readWranglerJson(wrangler, ['whoami'], childEnv);
    if (!Array.isArray(identity?.accounts) || identity.accounts.length !== 1) {
      throw new Error('Set CLOUDFLARE_ACCOUNT_ID explicitly when Wrangler cannot identify a single account.');
    }
    accountId = identity.accounts[0]?.id;
  }
  if (typeof accountId !== 'string' || !/^[a-f0-9]{32}$/.test(accountId)) throw new Error('Invalid Cloudflare account ID.');
  childEnv.CLOUDFLARE_ACCOUNT_ID = accountId;
  return childEnv;
}

async function readSubdomain(env, fetch, resource) {
  let response;
  let body;
  try {
    response = await fetch(`${API_BASE}/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/workers/${resource}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` },
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
    });
    if (response.ok) body = await response.json();
  } catch {
    throw new Error(`Unable to read Cloudflare ${resource}.`);
  }
  if (!response.ok) throw new Error(`Cloudflare ${resource} request failed (HTTP ${Number(response.status)}).`);
  if (body?.success !== true) throw new Error(`Unable to verify Cloudflare ${resource}.`);
  return body.result;
}

async function checkHostname(env, fetch) {
  const account = await readSubdomain(env, fetch, 'subdomain');
  const subdomain = account?.subdomain;
  if (typeof subdomain !== 'string' || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(subdomain)) {
    throw new Error('Cloudflare returned no valid account subdomain.');
  }
  const hostname = `${WORKER_NAME}.${subdomain}.workers.dev`;
  if (hostname !== EXPECTED_HOST) throw new Error(`Refusing Worker target ${hostname}. Expected ${EXPECTED_HOST}.`);
  const route = await readSubdomain(env, fetch, `scripts/${WORKER_NAME}/subdomain`);
  if (route?.enabled !== true) throw new Error(`The existing workers.dev route for ${hostname} must be enabled.`);
  return hostname;
}

async function checkPublishedData(fetch) {
  const { GITHUB_OWNER, GITHUB_REPO, GITHUB_DATA_REF } = SYNC_TARGET;
  const url = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/${GITHUB_DATA_REF}/public/data/sync-meta.json`;
  let meta;
  try {
    // Match the Worker's public read without passing Cloudflare credentials to GitHub.
    const response = await fetch(url, {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error();
    meta = await response.json();
  } catch {
    throw new Error('Cannot read public/data/sync-meta.json from data. Check the latest sync before deploying.');
  }
  const times = [meta?.lastAttemptAt, meta?.updatedAt, meta?.capturedAt];
  if (!times.some(value => typeof value === 'string' && Number.isFinite(Date.parse(value)))) {
    throw new Error('The data branch has no valid sync publication time.');
  }
}

async function run(argv, { env = process.env, wrangler = invokeWrangler, fetch = globalThis.fetch, config, log = console.log } = {}) {
  validateArgs(argv);
  const settings = config === undefined ? readConfig() : config;
  if (settings?.name !== WORKER_NAME || settings.main !== 'src/index.js' || settings.workers_dev === false ||
      settings.env || settings.route || settings.routes) {
    throw new Error(`Sync Worker config must target only ${EXPECTED_HOST}.`);
  }
  for (const [key, expected] of Object.entries(SYNC_TARGET)) {
    if (settings.vars?.[key] !== expected) throw new Error(`Sync Worker requires ${key}=${expected}.`);
  }
  if (env.CLOUDFLARE_ENV || env.WRANGLER_ENV || env.CF_ACCOUNT_ID || env.CF_API_BASE_URL ||
      (env.WRANGLER_API_ENVIRONMENT && env.WRANGLER_API_ENVIRONMENT !== 'production') ||
      (env.CLOUDFLARE_API_BASE_URL && env.CLOUDFLARE_API_BASE_URL !== API_BASE)) {
    throw new Error('Remove environment or endpoint overrides before checking the Sync Worker target.');
  }
  const childEnv = await resolveIdentity(env, wrangler);
  const accountId = childEnv.CLOUDFLARE_ACCOUNT_ID;
  if (Object.hasOwn(settings, 'account_id') && settings.account_id !== accountId) {
    throw new Error('The configured Wrangler account differs from the active Cloudflare account.');
  }
  const hostname = await checkHostname(childEnv, fetch);
  log(`Verified Cloudflare Worker target ${hostname}.`);
  if (argv[0] !== 'secret') {
    await checkPublishedData(fetch);
    log('Verified public sync metadata on data.');
  }
  if (argv[0] !== 'check') {
    const command = argv[0] === 'deploy' ? ['deploy', '--keep-vars'] : argv;
    await wrangler([...command, '--name', WORKER_NAME, ...CONFIG_ARGS], { env: childEnv, capture: false });
  }
  return { hostname, accountId };
}

if (require.main === module) {
  run(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { run };
