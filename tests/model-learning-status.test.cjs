'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { buildPublicModelLearningStatus: project, readModelLearningStatus } = require('../server/modelLearningStatus.cjs');
const { applyLearningCandidate, createLearningRegistry, rollbackChampion } = require('../scripts/modelLearningRegistry.cjs');
const { verifyRuntimeRegistry } = require('../scripts/modelLearningRuntime.cjs');
const fixture = require('./fixtures/model-learning-status.cjs');

const first = fixture.promotedFixture();
const next = fixture.fittedCandidate(0.9);
const second = applyLearningCandidate({ registry: first.registry, candidate: next.candidate, evaluation: next.evaluation,
  productionContract: fixture.contract, at: '2026-07-16T05:00:00.000Z', actor: fixture.actor });
assert.equal(second.decision.status, 'promoted', 'test fixture must pass the real, unchanged adoption gates');
const reseal = (summary, changes) => {
  const { contentHash: _hash, ...body } = summary;
  return fixture.sealLearningSummary({ ...body, ...changes });
};
const ready = fixture.runtimeSummary(first.registry);
const applied = fixture.runtimeSummary(first.registry, { status: 'applied', appliedMatches: 2,
  appliedArtifactHash: first.candidate.artifactHash, appliedAt: fixture.APPLIED });
const projectFirst = (changes = {}) => project({ checkedAt: fixture.CHECKED, registry: first.registry,
  run: fixture.runSummary(first.registry), runtime: ready, ...changes });

test('absent private records remain unavailable with unknown counts and no learned version', () => {
  const value = project({ checkedAt: fixture.CHECKED });
  assert.equal(value.availability, 'unavailable');
  assert.equal(value.lastRun, null);
  assert.equal(value.registry.artifactCount, null);
  assert.equal(value.registry.championArtifactHash, null);
  assert.equal(value.inference.appliedMatches, null);
  assert.equal(value.inference.artifactHash, null);
  assert.deepEqual(value.blockers, ['learning-registry-missing', 'learning-run-missing', 'learning-runtime-missing']);
  const empty = project({ checkedAt: fixture.CHECKED, registry: createLearningRegistry({ createdAt: fixture.CREATED }) });
  assert.equal(empty.registry.artifactCount, 0, 'a verified empty registry has a known zero count');
  assert.equal(empty.lastRun, null, 'a registry is not proof of a training run');
});

test('unknown fit and explicitly skipped fit are distinct from an evidenced completed fit', () => {
  const original = fixture.runSummary(first.registry);
  assert.equal(projectFirst().lastRun.trained, null);
  const skipped = reseal(original, { status: 'skipped', training: { attempted: false, trained: false, status: 'blocked',
    trainingRows: 0, newLabels: 0, backtestExecutionId: null, reasonCodes: ['no-new-training-labels'] } });
  const skipView = projectFirst({ run: skipped });
  assert.equal(skipView.lastRun.trained, false);
  assert.equal(skipView.lastRun.trainingRows, 0);
  assert.deepEqual(skipView.lastRun.reasonCodes, ['no-new-training-labels']);
  const fitted = reseal(original, { training: { attempted: true, trained: true, status: 'trained',
    trainingRows: 560, newLabels: 12, backtestExecutionId: 'synthetic-fit-execution-only', reasonCodes: [] } });
  assert.equal(projectFirst({ run: fitted }).lastRun.trained, true);
  for (const changes of [{ attempted: false }, { trainingRows: null }, { trainingRows: 0 }, { backtestExecutionId: null }]) {
    const invalid = reseal(fitted, { training: { ...fitted.training, ...changes } });
    const result = projectFirst({ run: invalid });
    assert.equal(result.availability, 'invalid');
    assert.equal(result.lastRun, null, 'training success needs this run\'s execution binding and a positive sample count');
  }
});

test('real runner decision statuses retain their run record without implying a new fit', () => {
  for (const status of ['promoted', 'shadow-blocked', 'error']) {
    const run = fixture.runSummary(first.registry, { status, idempotent: true });
    const result = projectFirst({ run });
    assert.equal(result.lastRun.status, status);
    assert.equal(result.lastRun.trained, null);
  }
});

test('residual prospective status stays bound to its own artifact and formal cohort without exposing private fields', () => {
  const prospective = fixture.prospectiveSummary(first.candidate.artifactHash);
  const result = projectFirst({ run: fixture.runSummary(first.registry, { prospective }) });
  assert.equal(result.prospective.status, 'collecting');
  assert.equal(result.prospective.artifactHash, first.candidate.artifactHash);
  assert.deepEqual(result.prospective.cohort, { settled: 4, finalized: 7, pending: 9 });
  assert.deepEqual(result.prospective.windows, { registered: 6, eligible: 0, winning: 0 });
  assert.equal(result.prospective.thresholds.minimumFormalSettled, 500);
  for (const forbidden of ['999', 'parameters', 'private-prospective-weight', '/private/', 'registryFile']) {
    assert(!JSON.stringify(result.prospective).includes(forbidden));
  }
  for (const changes of [{ artifactHash: next.candidate.artifactHash }, { chainValid: false },
    { frozenAt: '2026-07-16T09:00:00.000Z' }, { status: 'prospective-confirmed' }]) {
    const invalid = projectFirst({ run: fixture.runSummary(first.registry, { prospective: { ...prospective, ...changes } }) });
    assert.equal(invalid.prospective, null);
    assert(invalid.blockers.includes('learning-prospective-invalid'));
  }
  const waiting = projectFirst({ run: fixture.runSummary(first.registry, { prospective: {
    version: prospective.version, status: 'waiting-for-retrospective-evidence', formalPromotionEligible: false,
    cohort: null, windows: null, thresholds: null, blockers: ['residual-nomination-paired-rows-below-500'],
  } }) });
  assert.equal(waiting.prospective.artifactHash, null);
  assert.equal(waiting.prospective.cohort, null);
  assert.equal(waiting.prospective.windows, null);
  assert.equal(waiting.prospective.thresholds, null);
  assert.equal(projectFirst().prospective, null, 'the original blend trial is never a fallback for missing residual evidence');
});

test('summary hashes, temporal order and registry chronology are required before display', () => {
  const original = fixture.runSummary(first.registry);
  for (const invalid of [
    { ...original, status: 'failed' },
    reseal(original, { startedAt: '2026-07-16T09:00:00.000Z' }),
    reseal(original, { finishedAt: '2026-07-16T01:00:00.000Z' }),
    reseal(original, { finishedAt: null }),
  ]) assert.equal(projectFirst({ run: invalid }).lastRun, null);
  const future = projectFirst({ checkedAt: '2026-07-16T02:59:00.000Z' });
  assert.equal(future.registry.status, 'invalid');
  assert.equal(future.registry.championArtifactHash, null);
  const damaged = structuredClone(first.registry);
  damaged.artifacts[0].model.parameters.bias['1'] += 1;
  const result = projectFirst({ registry: damaged });
  assert.equal(result.registry.status, 'invalid');
  assert.equal(result.inference.status, 'invalid');
});

test('registration and successful loading alone do not assert actual prediction use', () => {
  const result = projectFirst();
  assert.equal(result.availability, 'available');
  assert.equal(result.registry.championArtifactHash, first.candidate.artifactHash);
  assert.equal(result.inference.status, 'awaiting-use');
  assert.equal(result.inference.appliedMatches, 0);
  assert.equal(result.inference.artifactHash, null);
  assert.equal(result.inference.observedAt, null);
  assert.equal(result.inference.matchesRegisteredChampion, null);
  const actual = projectFirst({ runtime: applied });
  assert.equal(actual.inference.status, 'applied');
  assert.equal(actual.inference.artifactHash, first.candidate.artifactHash);
  assert.equal(actual.inference.matchesRegisteredChampion, true);
  assert.equal(actual.inference.appliedMatches, 2);
});

test('inconsistent runtime counts, clocks and loaded model identities fail closed', () => {
  for (const changes of [
    { appliedMatches: 0 }, { appliedMatches: '2' }, { appliedMatches: -1 },
    { appliedArtifactHash: next.candidate.artifactHash }, { loadedModelHash: 'f'.repeat(64) },
    { registeredChampionArtifactHash: next.candidate.artifactHash },
    { availableAt: fixture.LOADED }, { loadedAt: '2026-07-16T02:59:00.000Z' },
    { appliedAt: '2026-07-16T03:00:00.000Z' }, { appliedAt: '2026-07-16T04:31:00.000Z' },
    { generatedAt: '2026-07-16T09:00:00.000Z' }, { featureSchemaVersion: 'unrelated' },
  ]) {
    const result = projectFirst({ runtime: reseal(applied, changes) });
    assert.equal(result.inference.status, 'invalid', JSON.stringify(changes));
    assert.equal(result.inference.artifactHash, null);
  }
  assert.equal(projectFirst({ runtime: { ...applied, appliedMatches: 3 } }).inference.status, 'invalid');
  assert.equal(projectFirst({ runtime: reseal(ready, { appliedMatches: 1 }) }).inference.status, 'invalid');
});

test('a new registry retains verified historical use without calling the new champion applied', () => {
  const result = projectFirst({ registry: second.registry, runtime: applied });
  assert.equal(result.registry.championArtifactHash, next.candidate.artifactHash);
  assert.equal(result.inference.artifactHash, first.candidate.artifactHash);
  assert.equal(result.inference.matchesRegisteredChampion, false);
  assert.equal(result.inference.status, 'awaiting-use');
  assert(result.inference.blockers.includes('learning-runtime-registry-mismatch'));
  assert(result.blockers.includes('learning-run-registry-mismatch'));
  const staleLoad = reseal(applied, { loadedAt: '2026-07-16T05:30:00.000Z',
    appliedAt: '2026-07-16T06:00:00.000Z', generatedAt: '2026-07-16T06:30:00.000Z' });
  assert.equal(projectFirst({ registry: second.registry, runtime: staleLoad }).inference.status, 'invalid',
    'an artifact promoted in the past is not necessarily champion when it is loaded');
});

test('a blocked new candidate changes the registry snapshot while preserving the applied champion evidence', () => {
  const blocked = applyLearningCandidate({ registry: first.registry, candidate: next.candidate,
    evaluation: { ...next.evaluation, inputAudit: { ok: false, promotionEligible: false } },
    productionContract: fixture.contract, at: '2026-07-16T05:00:00.000Z', actor: fixture.actor });
  assert.equal(blocked.decision.status, 'shadow-blocked');
  const result = projectFirst({ registry: blocked.registry, runtime: applied });
  assert.equal(result.registry.championArtifactHash, first.candidate.artifactHash);
  assert.equal(result.inference.artifactHash, first.candidate.artifactHash);
  assert.equal(result.inference.matchesRegisteredChampion, true, 'snapshot changes do not manufacture a version mismatch');
  assert.equal(result.inference.appliedMatches, 2);
  assert.equal(result.inference.observedAt, fixture.APPLIED);
  assert.equal(result.inference.status, 'awaiting-use');
  assert(result.inference.blockers.includes('learning-runtime-registry-mismatch'));
});

test('rollback replays to the real champion and publishes only the decision whitelist', () => {
  const rolled = rollbackChampion({ registry: second.registry, targetArtifactHash: first.candidate.artifactHash,
    at: '2026-07-16T07:00:00.000Z', actor: fixture.actor, reason: 'synthetic rollback verification' });
  assert.equal(verifyRuntimeRegistry(rolled.registry).valid, true);
  const result = projectFirst({ registry: rolled.registry, runtime: null });
  assert.equal(result.registry.championArtifactHash, first.candidate.artifactHash);
  assert.deepEqual(result.registry.lastDecision, { at: '2026-07-16T07:00:00.000Z', status: 'rollback',
    artifactHash: first.candidate.artifactHash, blockers: [] });
  assert.equal(result.registry.recentDecisions[1].artifactHash, next.candidate.artifactHash);
  const text = JSON.stringify(result);
  for (const privateField of ['parameters', 'coefficients', 'trainingDataHash', 'implementations',
    'synthetic-status-test-only', 'synthetic rollback verification']) assert(!text.includes(privateField));
});

test('blocked runtime and reason-code projection cannot leak private paths or error text', () => {
  const runtime = fixture.sealLearningSummary({ version: 'model-learning-runtime-v1', generatedAt: fixture.GENERATED,
    status: 'blocked', registryHash: null, appliedMatches: 0, appliedArtifactHash: null, appliedAt: null,
    blockers: ['private-registry-missing', 'same-match-rows:17<500', 'risk-tier:watch!=stable',
      'champion-featureSchemaVersion-mismatch', '/private/model-weights.json',
      'Error reading /private/file', '<script>alert(1)</script>'], weights: { secret: 'private-weight' } });
  const result = project({ checkedAt: fixture.CHECKED, runtime });
  assert.equal(result.inference.status, 'blocked');
  assert.deepEqual(result.inference.blockers, ['private-registry-missing', 'same-match-rows:17<500',
    'risk-tier:watch!=stable', 'champion-featureSchemaVersion-mismatch']);
  assert.equal(result.lastRun, null);
  assert(!JSON.stringify(result).includes('private-weight'));
  assert(!JSON.stringify(result).includes('/private/'));
});

test('reader uses only the configured private artifacts and distinguishes absent, corrupt and oversized files', async t => {
  const store = await fs.mkdtemp(path.join(os.tmpdir(), 'model-learning-status-'));
  t.after(() => fs.rm(store, { recursive: true, force: true }));
  const artifacts = path.join(store, 'model-artifacts');
  await fs.mkdir(artifacts);
  await fs.writeFile(path.join(store, 'model-evaluation.json'), JSON.stringify({ training: { trained: true } }));
  assert.equal((await readModelLearningStatus({ storeDir: store, env: {}, checkedAt: fixture.CHECKED })).availability, 'unavailable');
  await fs.writeFile(path.join(artifacts, 'model-learning-run.json'), '{broken');
  await fs.writeFile(path.join(artifacts, 'model-learning-registry.json'), '[]');
  const large = await fs.open(path.join(artifacts, 'model-learning-runtime.json'), 'w');
  await large.truncate(16 * 1024 * 1024 + 1); await large.close();
  const invalid = await readModelLearningStatus({ storeDir: store, env: {}, checkedAt: fixture.CHECKED });
  assert.equal(invalid.availability, 'invalid');
  assert.equal(invalid.registry.status, 'invalid');
  assert.equal(invalid.inference.status, 'invalid');
  assert(!JSON.stringify(invalid).includes(store));
  const files = { MODEL_LEARNING_REGISTRY_FILE: path.join(store, 'private-registry.json'),
    MODEL_LEARNING_RUN_STATUS_FILE: path.join(store, 'private-run.json'), MODEL_LEARNING_RUNTIME_STATUS_FILE: path.join(store, 'private-runtime.json') };
  await Promise.all([
    fs.writeFile(files.MODEL_LEARNING_REGISTRY_FILE, JSON.stringify(first.registry)),
    fs.writeFile(files.MODEL_LEARNING_RUN_STATUS_FILE, JSON.stringify(fixture.runSummary(first.registry))),
    fs.writeFile(files.MODEL_LEARNING_RUNTIME_STATUS_FILE, JSON.stringify(applied)),
  ]);
  const valid = await readModelLearningStatus({ storeDir: store, env: files, checkedAt: fixture.CHECKED });
  assert.equal(valid.availability, 'available');
  assert.equal(valid.inference.status, 'applied');
  assert(!JSON.stringify(valid).includes(store));
  const outside = await readModelLearningStatus({ storeDir: path.join(store, 'separate-private-store'), env: files, checkedAt: fixture.CHECKED });
  assert.equal(outside.availability, 'invalid', 'public or unrelated path overrides cannot supply private learning evidence');
  assert.equal(outside.registry.status, 'invalid');
  assert.equal(outside.inference.status, 'invalid');
});
