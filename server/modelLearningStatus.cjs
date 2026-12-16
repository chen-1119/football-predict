'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { privateArtifactPath, verifyLearningSummary, verifyRuntimeRegistry } = require('../scripts/modelLearningRuntime.cjs');

const VERSION = 'public-model-learning-status-v1';
const MAX_BYTES = 16 * 1024 * 1024;
const HASH = /^[a-f0-9]{64}$/;
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const flag = value => typeof value === 'boolean' ? value : null;
const hash = value => typeof value === 'string' && HASH.test(value) ? value : null;
function instant(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return null;
  const at = Date.parse(value);
  return Number.isFinite(at) && new Date(at).toISOString() === (value.length === 20 ? value.replace('Z', '.000Z') : value) ? value : null;
}
function codes(values) {
  if (!Array.isArray(values)) return [];
  // Reasons are symbolic identifiers. Paths, free-text errors and actor data
  // stay private even if a producer adds them to a future status payload.
  return [...new Set(values.filter(value => typeof value === 'string'
    && /^[a-z][a-zA-Z0-9-]*(?::[a-zA-Z0-9_.<>=!-]{1,100})?$/.test(value) && value.length <= 160))].slice(0, 64);
}
function verifiedSummary(value, version) {
  try { return verifyLearningSummary(value, version) === true; } catch { return false; }
}
function prospectiveProjection(value, run, now) {
  const active = ['collecting', 'prospective-confirmed'].includes(value?.status);
  const frozenAt = instant(value?.frozenAt), artifactHash = hash(value?.artifactHash);
  if (!value || value.version !== 'model-learning-prospective-v1'
    || !['waiting-for-retrospective-evidence', 'collecting', 'prospective-confirmed'].includes(value.status)
    || (active && (!frozenAt || !artifactHash || value.chainValid !== true
      || Date.parse(frozenAt) > Math.min(now, Date.parse(run.finishedAt))
      || (run.decision?.artifactHash && run.decision.artifactHash !== artifactHash)))
    || (value.status === 'prospective-confirmed' && value.formalPromotionEligible !== true)
    || (value.status !== 'prospective-confirmed' && value.formalPromotionEligible === true)) return null;
  const formal = value.cohort?.formal, windows = value.windows, thresholds = value.thresholds;
  return { status: value.status, frozenAt: active ? frozenAt : null, artifactHash: active ? artifactHash : null,
    formalPromotionEligible: flag(value.formalPromotionEligible),
    cohort: active && formal ? { settled: count(formal.settled), finalized: count(formal.finalized), pending: count(formal.pending) } : null,
    windows: active && windows ? { registered: count(windows.registeredWindows), eligible: count(windows.eligibleWindows), winning: count(windows.winningWindows) } : null,
    thresholds: thresholds ? Object.fromEntries(['minimumFormalSettled', 'windows', 'windowDays', 'minimumRowsPerWindow', 'requiredWinningWindows']
      .map(key => [key, count(thresholds[key])])) : null,
    blockers: codes(value.blockers),
  };
}
function buildPublicModelLearningStatus({ run = null, registry = null, runtime = null, checkedAt = new Date().toISOString(), invalidSources = [] } = {}) {
  if (!instant(checkedAt)) throw new Error('invalid learning status check time');
  const now = Date.parse(checkedAt), blockers = [];
  const result = {
    version: VERSION, checkedAt, availability: 'unavailable', lastRun: null, prospective: null,
    registry: { status: 'unavailable', championArtifactHash: null, artifactCount: null, lastDecision: null, recentDecisions: [] },
    inference: { status: 'unavailable', artifactHash: null, observedAt: null, appliedMatches: null, matchesRegisteredChampion: null, blockers: [] },
    blockers,
  };
  let invalid = false, available = false, registryValid = false;
  const issue = (name, bad = false) => { blockers.push(name); if (bad) invalid = true; };
  if (!registry) {
    if (invalidSources.includes('registry')) result.registry.status = 'invalid';
    issue(invalidSources.includes('registry') ? 'learning-registry-invalid' : 'learning-registry-missing', invalidSources.includes('registry'));
  }
  else {
    let verified;
    try { verified = verifyRuntimeRegistry(registry); } catch { verified = { valid: false }; }
    const chronologyValid = instant(registry.createdAt) && Date.parse(registry.createdAt) <= now
      && Array.isArray(registry.entries) && registry.entries.every(entry => instant(entry.at) && Date.parse(entry.at) <= now);
    if (!verified.valid || !chronologyValid) { result.registry.status = 'invalid'; issue('learning-registry-invalid', true); }
    else {
      registryValid = true; available = true;
      const decisions = registry.entries.filter(entry => ['promoted', 'shadow-blocked', 'rollback'].includes(entry.status)
        && instant(entry.at) && Date.parse(entry.at) <= now).slice(-5).reverse().map(entry => ({
        at: entry.at, status: entry.status, artifactHash: hash(entry.candidateArtifactHash), blockers: codes(entry.blockers),
      }));
      result.registry = { status: 'valid', championArtifactHash: hash(verified.championArtifactHash),
        artifactCount: registry.artifacts.length, lastDecision: decisions[0] || null, recentDecisions: decisions };
    }
  }
  if (!run) issue(invalidSources.includes('run') ? 'learning-run-invalid' : 'learning-run-missing', invalidSources.includes('run'));
  else {
    const started = instant(run.startedAt), finished = run.finishedAt === null ? null : instant(run.finishedAt);
    const valid = verifiedSummary(run, 'model-learning-run-v1')
      && started && Date.parse(started) <= now
      && ['running', 'promoted', 'shadow-blocked', 'error', 'success', 'completed', 'blocked', 'failed', 'skipped'].includes(run.status)
      && (run.status === 'running' ? run.finishedAt === null : finished && Date.parse(finished) >= Date.parse(started) && Date.parse(finished) <= now)
      && run.training && typeof run.training === 'object'
      && (run.training.trained !== true || (run.training.attempted === true && count(run.training.trainingRows) > 0
        && typeof run.training.backtestExecutionId === 'string' && run.training.backtestExecutionId.length > 0));
    if (!valid) issue('learning-run-invalid', true);
    else {
      available = true;
      result.lastRun = { startedAt: started, finishedAt: finished, status: run.status,
        trainingAttempted: flag(run.training.attempted), trained: flag(run.training.trained),
        trainingRows: count(run.training.trainingRows), newLabels: count(run.training.newLabels),
        reasonCodes: codes([...(Array.isArray(run.reasonCodes) ? run.reasonCodes : []), ...(Array.isArray(run.training.reasonCodes) ? run.training.reasonCodes : [])]) };
      if (run.prospective !== null && run.prospective !== undefined) {
        result.prospective = prospectiveProjection(run.prospective, run, now);
        if (!result.prospective) issue('learning-prospective-invalid', true);
      }
      if (registryValid && run.registry?.registryHash !== registry.registryHash) issue('learning-run-registry-mismatch');
    }
  }
  if (!runtime) {
    if (invalidSources.includes('runtime')) result.inference.status = 'invalid';
    issue(invalidSources.includes('runtime') ? 'learning-runtime-invalid' : 'learning-runtime-missing', invalidSources.includes('runtime'));
  }
  else {
    const generated = instant(runtime.generatedAt), appliedMatches = count(runtime.appliedMatches);
    let valid = verifiedSummary(runtime, 'model-learning-runtime-v1') && generated && Date.parse(generated) <= now
      && ['blocked', 'ready-unused', 'applied'].includes(runtime.status) && appliedMatches !== null;
    let applied = false;
    if (valid && runtime.status !== 'blocked') {
      const artifact = registryValid && registry.artifacts.find(row => row.artifactHash === runtime.loadedArtifactHash);
      const loadedAt = instant(runtime.loadedAt), availableAt = instant(runtime.availableAt);
      const loadedChampion = registryValid && registry.entries.filter(entry => ['promoted', 'rollback'].includes(entry.status)
        && Date.parse(entry.at) <= Date.parse(loadedAt)).at(-1);
      valid = Boolean(artifact && hash(runtime.contractHash) && hash(runtime.registryHash)
        && loadedChampion?.nextChampionArtifactHash === artifact.artifactHash && loadedChampion.at === availableAt
        && runtime.registeredChampionArtifactHash === artifact.artifactHash
        && artifact.modelHash === runtime.loadedModelHash
        && artifact.inferenceImplementationHash === runtime.inferenceImplementationHash
        && artifact.featureSchemaVersion === runtime.featureSchemaVersion && artifact.policyVersion === runtime.policyVersion
        && loadedAt && availableAt && Date.parse(availableAt) <= Date.parse(loadedAt) && Date.parse(loadedAt) <= Date.parse(generated)
        && registry.entries.some(entry => entry.status === 'promoted' && entry.nextChampionArtifactHash === artifact.artifactHash
          && instant(entry.at) && Date.parse(entry.at) <= Date.parse(loadedAt)));
      if (valid && runtime.status === 'applied') {
        const appliedAt = instant(runtime.appliedAt);
        valid = appliedMatches > 0 && runtime.appliedArtifactHash === runtime.loadedArtifactHash
          && appliedAt && Date.parse(appliedAt) >= Date.parse(loadedAt) && Date.parse(appliedAt) <= Date.parse(generated);
        applied = Boolean(valid);
      } else if (valid) valid = appliedMatches === 0 && runtime.appliedArtifactHash === null && runtime.appliedAt === null;
    } else if (valid) valid = appliedMatches === 0 && runtime.appliedArtifactHash === null && runtime.appliedAt === null;
    if (!valid) { result.inference.status = 'invalid'; issue('learning-runtime-invalid', true); }
    else {
      available = true;
      const matches = applied ? runtime.appliedArtifactHash === result.registry.championArtifactHash : null;
      const mismatch = registryValid && runtime.registryHash && runtime.registryHash !== registry.registryHash;
      result.inference = { status: runtime.status === 'blocked' ? 'blocked' : applied && matches && !mismatch ? 'applied' : 'awaiting-use',
        artifactHash: applied ? runtime.appliedArtifactHash : null, observedAt: applied ? runtime.appliedAt : null,
        appliedMatches, matchesRegisteredChampion: matches,
        blockers: codes([...(Array.isArray(runtime.blockers) ? runtime.blockers : []), ...(mismatch ? ['learning-runtime-registry-mismatch'] : [])]) };
    }
  }
  result.availability = invalid ? 'invalid' : available ? 'available' : 'unavailable';
  return result;
}

async function readStatusFile(file, storeDir) {
  try {
    const privateFile = privateArtifactPath(file, storeDir);
    const stat = await fs.stat(privateFile);
    if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_BYTES) return { value: null, invalid: true };
    const raw = await fs.readFile(privateFile);
    if (raw.length > MAX_BYTES) return { value: null, invalid: true };
    const value = JSON.parse(raw.toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? { value, invalid: false } : { value: null, invalid: true };
  } catch (error) { return { value: null, invalid: error.code !== 'ENOENT' }; }
}
async function readModelLearningStatus({ storeDir, env = process.env, checkedAt = new Date().toISOString() } = {}) {
  const store = path.resolve(storeDir || env.SERVER_STORE_DIR || path.join(__dirname, '..', 'server-data'));
  const base = path.join(store, 'model-artifacts');
  const paths = { run: env.MODEL_LEARNING_RUN_STATUS_FILE || path.join(base, 'model-learning-run.json'),
    registry: env.MODEL_LEARNING_REGISTRY_FILE || path.join(base, 'model-learning-registry.json'),
    runtime: env.MODEL_LEARNING_RUNTIME_STATUS_FILE || path.join(base, 'model-learning-runtime.json') };
  const rows = await Promise.all(Object.entries(paths).map(async ([key, file]) => [key, await readStatusFile(file, store)]));
  return buildPublicModelLearningStatus({ checkedAt,
    ...Object.fromEntries(rows.map(([key, row]) => [key, row.value])),
    invalidSources: rows.filter(([, row]) => row.invalid).map(([key]) => key),
  });
}
module.exports = { VERSION, buildPublicModelLearningStatus, readModelLearningStatus };
