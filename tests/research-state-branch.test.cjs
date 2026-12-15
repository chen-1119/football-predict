'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const transport = require('../scripts/researchStateBranch.cjs');
const collector = require('../scripts/collectOpenLigaResearch.cjs');

function git(directory, args) {
  return execFileSync('git', ['-C', directory, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'research-branch-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const origin = path.join(directory, 'remote.git'), repoDir = path.join(directory, 'code');
  fs.mkdirSync(origin); fs.mkdirSync(repoDir);
  git(origin, ['init', '--bare']);
  git(repoDir, ['init', '-b', 'main']);
  git(repoDir, ['config', 'user.name', 'Research test']);
  git(repoDir, ['config', 'user.email', 'test@example.invalid']);
  fs.writeFileSync(path.join(repoDir, 'main.txt'), 'Main code remains unchanged.\n');
  git(repoDir, ['add', 'main.txt']); git(repoDir, ['commit', '-m', 'initial code']);
  git(repoDir, ['remote', 'add', 'origin', origin]); git(repoDir, ['push', 'origin', 'main']);
  return { directory, origin, repoDir, main: git(repoDir, ['rev-parse', 'HEAD']) };
}
function restore(f, label) {
  const directory = path.join(f.directory, label), checkpoint = path.join(f.directory, label + '.checkpoint.json');
  const result = transport.restore({ directory, checkpoint, repoDir: f.repoDir });
  return { directory, checkpoint, repoDir: f.repoDir, result };
}
function writeStatus(context, value) {
  fs.writeFileSync(path.join(context.directory, 'run-status.json'), JSON.stringify({ version: 'transport-test-only', value }));
}
// Transport fixtures deliberately do not pretend to be trained model stores.
// The actual store validator is exercised by the cycle suite and the rejection
// test below; this stub isolates Git CAS and archival behavior.
const verifyStore = () => ({ exists: true, transportFixture: true });

test('real Git restore/publish persists only the data branch and restores exact bytes', t => {
  const f = fixture(t), first = restore(f, 'first');
  assert.equal(first.result.status, 'bootstrap');
  writeStatus(first, 1);
  const published = transport.publish({ ...first, verifyStore });
  assert.equal(published.durable, true);
  assert.equal(git(f.origin, ['rev-parse', 'refs/heads/main']), f.main);
  assert.equal(git(f.repoDir, ['rev-parse', 'HEAD']), f.main);
  assert.equal(git(f.repoDir, ['status', '--porcelain']), '');
  const again = restore(f, 'again');
  assert.equal(again.result.baseSha, published.commit);
  assert.equal(fs.readFileSync(path.join(again.directory, 'run-status.json'), 'utf8'),
    fs.readFileSync(path.join(first.directory, 'run-status.json'), 'utf8'));
  const unchanged = transport.publish({ ...again, verifyStore });
  assert.equal(unchanged.status, 'unchanged');
  assert.equal(unchanged.commit, published.commit);
});
test('concurrent state advancement is rejected rather than overwriting another cycle', t => {
  const f = fixture(t), initial = restore(f, 'initial'); writeStatus(initial, 0);
  transport.publish({ ...initial, verifyStore });
  const left = restore(f, 'left'), right = restore(f, 'right');
  writeStatus(left, 'left'); const accepted = transport.publish({ ...left, verifyStore });
  writeStatus(right, 'right');
  assert.throws(() => transport.publish({ ...right, verifyStore }), /state changed/);
  assert.equal(transport.remoteHead(f.repoDir), accepted.commit);
});
test('the actual push lease rejects races after preflight, including remote deletion', t => {
  const f = fixture(t), initial = restore(f, 'initial'); writeStatus(initial, 0);
  transport.publish({ ...initial, verifyStore });
  const left = restore(f, 'left'), right = restore(f, 'right');
  writeStatus(left, 'newer'); writeStatus(right, 'stale');
  let advanced;
  assert.throws(() => transport.publish({ ...right, verifyStore: () => {
    advanced = transport.publish({ ...left, verifyStore });
    return verifyStore();
  } }), /git push failed/);
  assert.equal(transport.remoteHead(f.repoDir), advanced.commit);
  const deleted = restore(f, 'deleted'); writeStatus(deleted, 'must not recreate');
  assert.throws(() => transport.publish({ ...deleted, verifyStore: () => {
    git(f.origin, ['update-ref', '-d', 'refs/heads/' + transport.BRANCH]);
    return verifyStore();
  } }), /git push failed/);
  assert.equal(transport.remoteHead(f.repoDir), null);
});
test('attribution symlinks are rejected before copying over their target', t => {
  const f = fixture(t), initial = restore(f, 'initial'); writeStatus(initial, 0);
  const victim = path.join(f.directory, 'retained.txt'); fs.writeFileSync(victim, 'retained');
  fs.symlinkSync(victim, path.join(initial.directory, 'README.md'));
  assert.throws(() => transport.publish({ ...initial, verifyStore }), /attribution symlinks/);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'retained');
  assert.equal(transport.remoteHead(f.repoDir), null);
});
test('immutable artifact mutation/deletion and executable or symlink payloads cannot be published', t => {
  const f = fixture(t), initial = restore(f, 'initial'); writeStatus(initial, 0);
  const artifact = 'learning/models/' + 'a'.repeat(64) + '.json';
  fs.mkdirSync(path.dirname(path.join(initial.directory, artifact)), { recursive: true });
  fs.writeFileSync(path.join(initial.directory, artifact), '{"transportFixture":1}');
  const accepted = transport.publish({ ...initial, verifyStore });
  const modified = restore(f, 'modified');
  fs.writeFileSync(path.join(modified.directory, artifact), '{"transportFixture":2}');
  assert.throws(() => transport.publish({ ...modified, verifyStore }), /immutable/);
  fs.unlinkSync(path.join(modified.directory, artifact));
  assert.throws(() => transport.publish({ ...modified, verifyStore }), /may not be deleted/);
  const script = restore(f, 'script');
  fs.writeFileSync(path.join(script.directory, 'run.cjs'), 'throw Error("must never execute")');
  assert.throws(() => transport.publish({ ...script, verifyStore }), /unsupported/);
  fs.unlinkSync(path.join(script.directory, 'run.cjs'));
  fs.symlinkSync(path.join(f.repoDir, 'main.txt'), path.join(script.directory, 'run-status.json') + '.link');
  assert.throws(() => transport.publish({ ...script, verifyStore }), /symlinks/);
  assert.equal(transport.remoteHead(f.repoDir), accepted.commit);
});
test('default publisher rejects a missing or invalid model store before any push', t => {
  const f = fixture(t), initial = restore(f, 'initial'); writeStatus(initial, 0);
  assert.throws(() => transport.publish(initial), /validated research learning state/);
  assert.equal(transport.remoteHead(f.repoDir), null);
  fs.mkdirSync(path.join(initial.directory, 'learning'));
  fs.writeFileSync(path.join(initial.directory, 'learning', 'state.json'), '{"championHash":"forged"}');
  assert.throws(() => transport.publish(initial));
  assert.equal(transport.remoteHead(f.repoDir), null);
});
test('a failed first collection preserves verified backoff across real Git runners without claiming a model', t => {
  const f = fixture(t), first = restore(f, 'first');
  const failedAt = '2026-12-15T18:00:00.000Z';
  const cache = collector.sealCache({ ...collector.initialCache(2026), lastCheckAt: failedAt,
    failureCount: 1, retryAfterAt: '2026-12-15T19:00:00.000Z',
    lastAttempt: { status: 'failed', at: failedAt, requests: 1, checkedGroups: [], errorCode: 'OPENLIGA_HTTP_429', httpStatus: 429 } });
  assert(collector.verifyCache(cache));
  fs.mkdirSync(path.join(first.directory, 'source'));
  fs.writeFileSync(path.join(first.directory, 'source', 'cache.json'), JSON.stringify(cache));
  const status = { version: 'quant-research-run-status-v1', collectionOutcome: 'failure', learningOutcome: 'skipped',
    learning: null, researchOnly: true, productionEligible: false };
  fs.writeFileSync(path.join(first.directory, 'run-status.json'), JSON.stringify(status));
  const published = transport.publish(first);
  assert.equal(published.durable, true);
  assert.equal(published.verification.learningExists, false);
  assert.equal(published.verification.bootstrapBlocked, true);
  const next = restore(f, 'next');
  const recovered = collector.loadState(path.join(next.directory, 'source'), 2026);
  assert.equal(recovered.cache.retryAfterAt, cache.retryAfterAt);
  assert.equal(recovered.cache.failureCount, 1);
  assert.equal(recovered.snapshot, null);
  assert.equal(fs.existsSync(path.join(next.directory, 'learning', 'state.json')), false);
  fs.writeFileSync(path.join(next.directory, 'run-status.json'), JSON.stringify({ ...status, learningOutcome: 'success' }));
  assert.throws(() => transport.publish(next), /bootstrap failure/);
  assert.equal(transport.remoteHead(f.repoDir), published.commit);
});
test('missing branch is distinct from an unreadable remote and restore rejects untrusted modes', t => {
  const f = fixture(t);
  assert.equal(transport.remoteHead(f.repoDir), null);
  git(f.repoDir, ['remote', 'set-url', 'origin', path.join(f.directory, 'missing.git')]);
  assert.throws(() => transport.remoteHead(f.repoDir), /failed/);
  git(f.repoDir, ['remote', 'set-url', 'origin', f.origin]);
  git(f.repoDir, ['switch', '-c', transport.BRANCH]);
  fs.writeFileSync(path.join(f.repoDir, 'run.cjs'), 'untrusted');
  git(f.repoDir, ['add', 'run.cjs']); git(f.repoDir, ['commit', '-m', 'untrusted state branch']);
  git(f.repoDir, ['push', 'origin', transport.BRANCH]); git(f.repoDir, ['switch', 'main']);
  assert.throws(() => restore(f, 'untrusted'), /unsupported path or mode/);
});
