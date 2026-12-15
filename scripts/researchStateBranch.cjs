'use strict';

// Transport data only. Never check out or execute code from the state branch.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { verifyResearchStore } = require('./runResearchLearningCycle.cjs');
const { loadState: loadSourceState } = require('./collectOpenLigaResearch.cjs');
const { verifySnapshot } = require('./openLigaResearchSource.cjs');

const ROOT = path.resolve(__dirname, '..');
const BRANCH = 'quant-research-state';
const REF = 'refs/heads/' + BRANCH;
const VERSION = 'quant-research-branch-v1';
const MAX_FILE = 16 * 1024 * 1024;
const MAX_TOTAL = 128 * 1024 * 1024;
const allowed = name => /^(?:README\.md|DATA_LICENSE\.md|run-status\.json|source\/(?:cache|snapshot)\.json|source\/receipts\/[a-f0-9]{64}\.json|learning\/state\.json|learning\/(?:models|cycles)\/[a-f0-9]{64}\.json)$/.test(name);
const immutable = name => /^(?:source\/receipts|learning\/(?:models|cycles))\//.test(name);
const inside = (file, directory) => file === directory || file.startsWith(directory + path.sep);

function git(repoDir, args, { input, env, accept = [0], maxBuffer = MAX_TOTAL } = {}) {
  const result = spawnSync('git', ['-C', repoDir, ...args], {
    input, encoding: null, maxBuffer, timeout: 120000,
    env: { ...process.env, ...env },
  });
  if (result.error) throw result.error;
  if (!accept.includes(result.status)) {
    // Do not echo remote URLs, credentials, payloads or full transport output.
    throw Error('research git ' + args[0] + ' failed with exit ' + result.status);
  }
  return { status: result.status, output: result.stdout };
}
const gitText = (repoDir, args, options) => git(repoDir, args, options).output.toString('utf8').trim();

function remoteHead(repoDir) {
  const result = git(repoDir, ['ls-remote', '--exit-code', '--heads', 'origin', REF], { accept: [0, 2], maxBuffer: 8192 });
  if (result.status === 2) return null;
  const lines = result.output.toString('utf8').trim().split('\n');
  assert(lines.length === 1 && /^[a-f0-9]{40}\s+refs\/heads\/quant-research-state$/.test(lines[0]), 'unexpected research remote ref');
  return lines[0].split(/\s+/)[0];
}
function entries(repoDir, commit) {
  if (!commit) return new Map();
  const raw = git(repoDir, ['ls-tree', '-rz', commit]).output.toString('utf8');
  const result = new Map();
  for (const entry of raw.split('\0').filter(Boolean)) {
    const match = /^(100644) blob ([a-f0-9]{40})\t(.+)$/.exec(entry);
    assert(match && allowed(match[3]), 'research branch contains an unsupported path or mode');
    result.set(match[3], match[2]);
  }
  assert(result.size <= 20000, 'research file count bound');
  return result;
}
function externalDirectory(directory, repoDir) {
  assert(path.isAbsolute(directory), 'absolute research directory required');
  fs.mkdirSync(directory, { recursive: true });
  const real = fs.realpathSync(directory);
  assert(!fs.lstatSync(directory).isSymbolicLink() && !inside(real, fs.realpathSync(repoDir)), 'research data must be outside the checkout');
  return real;
}
function atomicJson(file, value) {
  const temporary = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  try { fs.renameSync(temporary, file); } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
function restore({ directory, checkpoint, repoDir = ROOT }) {
  directory = externalDirectory(directory, repoDir);
  assert(fs.readdirSync(directory).length === 0, 'restore requires a fresh empty research directory');
  assert(path.isAbsolute(checkpoint) && !inside(checkpoint, directory) && !fs.existsSync(checkpoint), 'new checkpoint outside published data required');
  const baseSha = remoteHead(repoDir);
  if (baseSha) {
    git(repoDir, ['fetch', '--no-tags', '--depth=1', 'origin', baseSha]);
    assert(gitText(repoDir, ['rev-parse', 'FETCH_HEAD']) === baseSha, 'restored state ref changed');
  }
  const files = entries(repoDir, baseSha);
  let total = 0;
  for (const [name, sha] of files) {
    const size = Number(gitText(repoDir, ['cat-file', '-s', sha]));
    assert(Number.isSafeInteger(size) && size > 0 && size <= MAX_FILE && (total += size) <= MAX_TOTAL, 'research blob size bound');
    const bytes = git(repoDir, ['cat-file', 'blob', sha], { maxBuffer: MAX_FILE }).output;
    if (name.endsWith('.json')) JSON.parse(bytes.toString('utf8'));
    const destination = path.join(directory, name);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, bytes, { flag: 'wx', mode: 0o600 });
  }
  verifySourceState(directory, localFiles(directory));
  if (fs.existsSync(path.join(directory, 'learning', 'state.json'))) verifyResearchStore(path.join(directory, 'learning'));
  atomicJson(checkpoint, { version: VERSION, branch: BRANCH, baseSha, restoredAt: new Date().toISOString() });
  return { ok: true, status: baseSha ? 'restored' : 'bootstrap', branch: BRANCH, baseSha, files: files.size, bytes: total };
}
function localFiles(directory) {
  const result = new Map();
  let total = 0;
  function visit(current, prefix = '') {
    for (const item of fs.readdirSync(current, { withFileTypes: true })) {
      const name = prefix + item.name, file = path.join(current, item.name);
      assert(!item.isSymbolicLink(), 'research symlinks are forbidden');
      if (item.isDirectory()) {
        assert(/^(?:source|learning|source\/receipts|learning\/models|learning\/cycles)$/.test(name), 'unsupported research directory');
        visit(file, name + '/');
      } else {
        assert(item.isFile() && allowed(name), 'unsupported research publication path');
        const size = fs.statSync(file).size;
        assert(size > 0 && size <= MAX_FILE && (total += size) <= MAX_TOTAL, 'research publication size bound');
        const bytes = fs.readFileSync(file);
        if (name.endsWith('.json')) JSON.parse(bytes.toString('utf8'));
        result.set(name, bytes);
      }
    }
  }
  visit(directory);
  assert(result.size <= 20000, 'research publication file count bound');
  return result;
}
function verifySourceState(directory, files) {
  if (!files.has('source/cache.json')) {
    assert(![...files.keys()].some(name => name.startsWith('source/')), 'source data requires a validated cache');
    return null;
  }
  const declared = JSON.parse(files.get('source/cache.json').toString('utf8'));
  const state = loadSourceState(path.join(directory, 'source'), declared.season);
  for (const [name, bytes] of files) {
    if (!name.startsWith('source/receipts/') && name !== 'source/snapshot.json') continue;
    const snapshot = JSON.parse(bytes.toString('utf8'));
    assert(verifySnapshot(snapshot) && snapshot.sourceNamespace === state.cache.sourceNamespace, 'invalid public source projection');
    assert(name === 'source/snapshot.json' ? snapshot.projectionHash === state.cache.snapshotProjectionHash
      : name === 'source/receipts/' + snapshot.projectionHash + '.json', 'source projection path or current pointer mismatch');
  }
  assert(state.snapshot === null ? !files.has('source/snapshot.json') : files.has('source/snapshot.json'), 'source snapshot/cache presence mismatch');
  return state;
}
function verifyBlockedBootstrap(sourceState, files) {
  assert(sourceState && files.has('run-status.json') && ![...files.keys()].some(name => name.startsWith('learning/')),
    'a validated research learning state or explicit blocked bootstrap is required');
  const report = JSON.parse(files.get('run-status.json').toString('utf8'));
  const collectorFailed = report.collectionOutcome === 'failure' && report.learningOutcome === 'skipped'
    && sourceState.cache.lastAttempt?.status === 'failed' && sourceState.cache.failureCount > 0 && sourceState.cache.retryAfterAt;
  const firstFitFailed = report.collectionOutcome === 'success' && report.learningOutcome === 'failure' && sourceState.snapshot !== null;
  assert(report.version === 'quant-research-run-status-v1' && report.researchOnly === true && report.productionEligible === false
    && report.learning?.ok !== true && (collectorFailed || firstFitFailed), 'bootstrap failure must be explicit and bound to source state');
  return { exists: false, learningExists: false, bootstrapBlocked: true, sourceCacheHash: sourceState.cache.cacheHash };
}
function publish({ directory, checkpoint, repoDir = ROOT, verifyStore = verifyResearchStore }) {
  directory = externalDirectory(directory, repoDir);
  assert(path.isAbsolute(checkpoint) && !inside(checkpoint, directory), 'checkpoint must not be published');
  const previous = JSON.parse(fs.readFileSync(checkpoint, 'utf8'));
  assert(previous.version === VERSION && previous.branch === BRANCH
    && (previous.baseSha === null || /^[a-f0-9]{40}$/.test(previous.baseSha)), 'research checkpoint identity');
  assert(remoteHead(repoDir) === previous.baseSha, 'research state changed; restore and recompute before publishing');
  let verification = verifyStore(path.join(directory, 'learning'));
  for (const name of ['README.md', 'DATA_LICENSE.md']) {
    assert(!fs.lstatSync(path.join(directory, name), { throwIfNoEntry: false })?.isSymbolicLink(), 'attribution symlinks are forbidden');
  }
  fs.copyFileSync(path.join(ROOT, 'docs', 'quant-research-state-readme.md'), path.join(directory, 'README.md'));
  fs.copyFileSync(path.join(ROOT, 'docs', 'openligadb-data-license.md'), path.join(directory, 'DATA_LICENSE.md'));
  const files = localFiles(directory), prior = entries(repoDir, previous.baseSha);
  const sourceState = verifySourceState(directory, files);
  if (verification?.exists !== true) verification = verifyBlockedBootstrap(sourceState, files);
  for (const name of prior.keys()) assert(files.has(name), 'existing research history may not be deleted');
  const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'research-state-index-'));
  const env = { GIT_INDEX_FILE: path.join(temporary, 'index'),
    GIT_AUTHOR_NAME: 'github-actions[bot]', GIT_COMMITTER_NAME: 'github-actions[bot]',
    GIT_AUTHOR_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com',
    GIT_COMMITTER_EMAIL: '41898282+github-actions[bot]@users.noreply.github.com' };
  try {
    git(repoDir, ['read-tree', '--empty'], { env });
    for (const [name, bytes] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
      const sha = gitText(repoDir, ['hash-object', '-w', '--stdin'], { input: bytes, env });
      if (immutable(name) && prior.has(name)) assert(prior.get(name) === sha, 'immutable research artifact was changed');
      git(repoDir, ['update-index', '--add', '--cacheinfo', '100644,' + sha + ',' + name], { env });
    }
    const tree = gitText(repoDir, ['write-tree'], { env });
    if (previous.baseSha && tree === gitText(repoDir, ['rev-parse', previous.baseSha + '^{tree}'])) {
      return { ok: true, status: 'unchanged', durable: true, branch: BRANCH, commit: previous.baseSha, files: files.size };
    }
    const args = ['commit-tree', tree];
    if (previous.baseSha) args.push('-p', previous.baseSha);
    const commit = gitText(repoDir, args, { env, input: Buffer.from('Persist research learning cycle\n') });
    const parents = gitText(repoDir, ['show', '-s', '--format=%P', commit]);
    assert(parents === (previous.baseSha || ''), 'research commit must append directly to restored head');
    // A lease is an exact expected-head CAS. The direct-parent check above
    // forbids history replacement; a concurrent change/delete is rejected.
    git(repoDir, ['push', '--force-with-lease=' + REF + ':' + (previous.baseSha || ''), 'origin', commit + ':' + REF]);
    assert(remoteHead(repoDir) === commit, 'published research ref could not be confirmed');
    return { ok: true, status: 'published', durable: true, branch: BRANCH, commit, tree, files: files.size, verification };
  } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
}
function main(args) {
  assert(args.length === 5 && ['restore', 'publish'].includes(args[0]) && args[1] === '--directory' && args[3] === '--checkpoint',
    'Usage: node scripts/researchStateBranch.cjs restore|publish --directory <absolute-state-dir> --checkpoint <new-absolute-checkpoint>');
  const options = { directory: args[2], checkpoint: args[4] };
  return (args[0] === 'restore' ? restore : publish)(options);
}
if (require.main === module) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)))); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
module.exports = { BRANCH, VERSION, allowed, immutable, remoteHead, entries, localFiles, verifySourceState, restore, publish, main };
