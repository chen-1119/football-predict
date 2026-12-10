'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const entry = path.resolve(__dirname, '../scripts/syncDataBranch.cjs');
const snapshot = 'public/data/prediction-snapshots.json';
const current = 'public/data/matches-current.json';
const optional = 'public/data/pre-match-signals.json';
const config = 'public/data/runtime-config.json';
const worldCup = 'public/data/worldcup-kimi-dataset.json';
const required = ['public/matches.json', 'public/odds-history.json', current,
  ...['matches-history', 'odds-history', 'sync-meta', 'external-signals', 'five-hundred-details']
    .map(name => 'public/data/' + name + '.json')];

const ledger = tag => JSON.stringify({ rows: [
  { capturedAt: '2026-10-31T23:59:59Z', tag },
  { capturedAt: '2026-11-01T00:00:00Z', tag },
], publicReferenceDecisions: [], publicReferenceEvidence: [] }, null, 2).replace(/\n/g, '\r\n') + '\r\n';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'data-branch-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const work = path.join(root, 'checkout');
  const origin = path.join(root, 'origin.git');
  fs.mkdirSync(work);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key)));
  Object.assign(env, { GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(root, 'empty.gitconfig'), GIT_TERMINAL_PROMPT: '0',
    GIT_AUTHOR_NAME: 'Fixture', GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture', GIT_COMMITTER_EMAIL: 'fixture@example.invalid' });
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '');
  function run(executable, args, options = {}) {
    const result = spawnSync(executable, args, { cwd: work, encoding: 'utf8', env,
      windowsHide: true, ...options });
    if (result.error) throw result.error;
    return result;
  }
  function success(result) {
    assert.equal(result.status, 0, [result.stdout, result.stderr].join('\n'));
    return result.stdout.trim();
  }
  const git = (args, options) => success(run('git', args, options));
  const cli = (...args) => run(process.execPath, [entry, ...args]);
  const remote = branch => git(['--git-dir', origin, 'rev-parse', 'refs/heads/' + branch]);
  const write = (file, data) => {
    const dest = path.join(work, file);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, data);
  };
  const read = file => fs.readFileSync(path.join(work, file), 'utf8');
  const remove = file => fs.unlinkSync(path.join(work, file));
  const fail = (...args) => {
    const result = cli(...args);
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    return result.stderr;
  };
  const receipt = name => path.join(root, name);
  git(['init', '--bare', '--initial-branch=main', origin]);
  git(['init', '--initial-branch=main']);
  git(['config', 'core.autocrlf', 'false']);
  git(['remote', 'add', 'origin', origin]);
  for (const file of [...required, optional, config, worldCup]) write(file, '{"version":"seed"}\n');
  write(snapshot, ledger('frozen-seed'));
  write('app.cjs', '// main code\n');
  git(['add', '.']);
  git(['commit', '-m', 'Frozen main seed']);
  git(['push', 'origin', 'main']);
  return { root, work, origin, env, run, git, remote, cli, success, read, write, remove, fail, receipt };
}

test('local publication bootstraps once, resumes the last data tree, and protects concurrent results', t => {
  const { work, origin, git, remote, cli, success, write, read, remove, fail, receipt } = fixture(t);
  const main = remote('main');
  const initial = receipt('initial');
  success(cli('restore', initial));
  assert.equal(fs.readFileSync(initial, 'utf8').trim(), 'absent');
  assert.equal(read(snapshot), ledger('frozen-seed'));
  write(current, '{"version":1}');
  write(snapshot, ledger('first run'));
  const privateFiles = ['.env', 'public/data/.env', 'public/data/gpt-predictions.json',
    'public/data/unlisted.json', 'server-data/private.json'];
  for (const file of privateFiles) write(file, 'private-test-marker\n');
  success(cli('publish', initial));
  const first = remote('data');
  assert.notEqual(first, main);
  const files = git(['--git-dir', origin, 'ls-tree', '-r', '--name-only', first]).split(/\r?\n/);
  assert.ok(files.includes('snapshot-transport/manifest.json') && files.includes(optional));
  assert.ok(files.some(name => /2026-10\.part$/.test(name)) && files.some(name => /2026-11\.part$/.test(name)));
  for (const file of [snapshot, 'app.cjs', ...privateFiles]) assert.ok(!files.includes(file), file);
  assert.doesNotMatch(git(['cat-file', '-p', first]), /^parent /m);
  assert.equal(remote('main'), main);
  assert.equal(git(['show', main + ':' + current]), '{"version":"seed"}');
  assert.equal(git(['diff', '--cached', '--name-only']), '');

  // Simulate another checkout of main, with newer compiled configuration.
  write(config, '{"version":"code-owned"}');
  write(worldCup, '{"version":"code-owned-worldcup"}');
  write(current, '{"version":"stale"}');
  write(snapshot, ledger('stale'));
  const second = receipt('second');
  success(cli('restore', second));
  assert.equal(fs.readFileSync(second, 'utf8').trim(), first);
  assert.equal(read(current), '{"version":1}');
  assert.equal(read(snapshot), ledger('first run'));
  assert.equal(read(config), '{"version":"code-owned"}');
  assert.equal(read(worldCup), '{"version":"code-owned-worldcup"}');
  const concurrent = receipt('concurrent');
  success(cli('restore', concurrent));
  assert.equal(fs.readFileSync(concurrent, 'utf8').trim(), first);
  write(current, '{"version":2}');
  write(snapshot, ledger('second run'));
  remove(optional);
  success(cli('publish', second));
  const next = remote('data');
  assert.notEqual(next, first);
  assert.doesNotMatch(git(['cat-file', '-p', next]), /^parent /m);
  write(current, '{"version":"stale writer"}');
  assert.match(fail('publish', concurrent), /stale info|rejected|stale|cannot lock ref/i);
  assert.equal(remote('data'), next);

  write(optional, '{"version":"retired local product"}');
  success(cli('materialize', next));
  assert.equal(fs.existsSync(path.join(work, optional)), false);
  assert.equal(read(current), '{"version":2}');
  assert.equal(read(snapshot), ledger('second run'));
  const repeat = receipt('repeat');
  success(cli('restore', repeat));
  assert.match(success(cli('publish', repeat)), /unchanged/i);
  assert.equal(remote('data'), next);
  assert.equal(remote('main'), main);
  assert.equal(git(['show', 'main:' + snapshot]), ledger('frozen-seed').trim());
});

test('missing or damaged data fails before a restore can replace local data or issue a receipt', t => {
  const f = fixture(t);
  f.remove(snapshot);
  f.fail('restore', f.receipt('missing-bootstrap'));
  assert.ok(!fs.existsSync(f.receipt('missing-bootstrap')));
  f.write(snapshot, '{"rows":[{"capturedAt":"2026-10-01"}]');
  f.fail('restore', f.receipt('invalid-bootstrap'));
  assert.ok(!fs.existsSync(f.receipt('invalid-bootstrap')));
  f.write(snapshot, ledger('initial'));
  f.write(current, '{"truncated":');
  f.fail('restore', f.receipt('invalid-seed-product'));
  assert.ok(!fs.existsSync(f.receipt('invalid-seed-product')));
  f.write(current, '{"ready":true}');
  f.git(['remote', 'set-url', 'origin', path.join(f.root, 'unreachable.git')]);
  f.fail('restore', f.receipt('unreachable'));
  assert.ok(!fs.existsSync(f.receipt('unreachable')));
  f.git(['remote', 'set-url', 'origin', f.origin]);
  const receipt = f.receipt('first');
  f.success(f.cli('restore', receipt));
  f.remove(current);
  f.fail('publish', receipt);
  f.write(current, '{"version":"complete"}');
  f.write(optional, '{broken}');
  f.fail('publish', receipt);
  f.write(optional, '{"valid":true}');
  f.success(f.cli('publish', receipt));
  const good = f.remote('data');
  const part = f.git(['ls-tree', '--name-only', '-r', good])
    .split(/\r?\n/).find(name => name.endsWith('2026-10.part'));
  assert.ok(part);
  f.write(current, '{"sentinel":"must survive"}');
  f.write(snapshot, ledger('must survive'));
  const corrupt = f.git(['hash-object', '-w', '--stdin'], { input: 'damaged' });
  const originalPart = f.run('git', ['cat-file', 'blob', good + ':' + part], { encoding: null });
  assert.equal(originalPart.status, 0);
  const changedPart = originalPart.stdout;
  changedPart[changedPart.length - 1] ^= 1;
  const wrongDigest = f.git(['hash-object', '-w', '--stdin'], { input: changedPart });
  const cases = [[current, false], ['snapshot-transport/manifest.json', false],
    [part, true], [current, true], [optional, true]];
  for (const [i, [file, damage]] of cases.entries()) {
    const indexEnv = { env: { ...f.env, GIT_INDEX_FILE: path.join(f.root, 'broken.index') } };
    f.git(['read-tree', good], indexEnv);
    const replacement = file === part ? wrongDigest : corrupt;
    const change = damage ?
      ['update-index', '--cacheinfo', '100644,' + replacement + ',' + file] :
      ['update-index', '--force-remove', '--', file];
    f.git(change, indexEnv);
    const broken = f.git(['commit-tree', f.git(['write-tree'], indexEnv), '-m', 'Broken fixture ' + i]);
    f.git(['push', '--force', 'origin', broken + ':refs/heads/data']);
    const missingReceipt = f.receipt('failed-' + i);
    f.fail('restore', missingReceipt);
    assert.ok(!fs.existsSync(missingReceipt));
    f.fail('materialize', broken);
    assert.equal(f.read(current), '{"sentinel":"must survive"}');
    assert.equal(f.read(snapshot), ledger('must survive'));
  }
});
