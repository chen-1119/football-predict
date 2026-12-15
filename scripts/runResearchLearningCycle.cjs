'use strict';

// Explicit local research storage only. A scheduler may preserve these files,
// but this entry point has no production registry or publishing capability.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cycle = require('./researchLearningCycle.cjs');
const baseline = require('./runLeagueBaselineExperiment.cjs');
const source = require('./openLigaResearchSource.cjs');
const ROOT = path.resolve(__dirname, '..');
const MAX_JSON_BYTES = 128 * 1024 * 1024;
const fail = (value, message) => { if (!value) throw new Error(message); };
const now = () => new Date().toISOString();
const inside = (root, file) => file === root || file.startsWith(`${root}${path.sep}`);

function rejectSymlinks(file) {
  let current = path.resolve(file);
  for (;;) {
    if (fs.existsSync(current) || (() => { try { fs.lstatSync(current); return true; } catch { return false; } })()) {
      fail(!fs.lstatSync(current).isSymbolicLink(), 'research store must not contain symlinks');
    }
    const parent = path.dirname(current); if (parent === current) break; current = parent;
  }
}
function stateDirectory(directory, create = false) {
  fail(typeof directory === 'string' && path.isAbsolute(directory), 'absolute --state-dir required');
  const resolved = path.resolve(directory);
  fail(!inside(ROOT, resolved), 'research state directory must be outside the code repository');
  rejectSymlinks(resolved);
  if (create) fs.mkdirSync(resolved, { recursive: true, mode: 0o700 });
  if (fs.existsSync(resolved)) fail(fs.statSync(resolved).isDirectory() && fs.realpathSync(resolved) === resolved, 'invalid research state directory');
  return resolved;
}
function readJson(file) {
  rejectSymlinks(file);
  const stat = fs.statSync(file); fail(stat.isFile() && stat.size <= MAX_JSON_BYTES, 'invalid or oversized research JSON');
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
function artifactPath(directory, kind, hash) {
  fail(['models', 'cycles'].includes(kind) && /^[a-f0-9]{64}$/.test(hash || ''), 'invalid artifact reference');
  return path.join(directory, kind, `${hash}.json`);
}

function readStore(directory) {
  const root = stateDirectory(directory), file = path.join(root, 'state.json');
  if (!fs.existsSync(file)) return { exists: false, state: null, models: {}, cycles: [] };
  const state = readJson(file); cycle.verifyState(state);
  const models = {};
  for (const item of state.modelHistory) {
    fail(!Object.hasOwn(models, item.modelHash), 'duplicate model reference');
    const model = readJson(artifactPath(root, 'models', item.modelHash));
    cycle.assertModel(model, item.modelHash, state); models[item.modelHash] = model;
    fail(item.datasetHash === model.training.labelSetHash && item.availableAt === model.availableAt
      && item.trainingRows === model.training.rows, 'model index metadata mismatch');
  }
  for (const hash of [state.championHash, state.previousChampionHash, state.challenger?.modelHash, state.challenger?.championHash].filter(Boolean)) {
    fail(Object.hasOwn(models, hash), 'research model pointer is missing');
  }
  if (state.challenger) fail(state.challenger.championHash === state.championHash, 'challenger comparator differs from champion pointer');
  for (const forecast of state.forecasts) {
    fail(cycle.before(forecast.frozenAt, forecast.kickoffAt) && forecast.fixtureFirstReceivedAt <= forecast.frozenAt, 'forecast chronology mismatch');
    for (const prediction of [forecast.champion, forecast.challenger].filter(Boolean)) {
      const model = models[prediction.modelHash]; fail(model && model.availableAt === prediction.availableAt
        && model.availableAt <= forecast.frozenAt && model.training.latestResultReceivedAt <= forecast.frozenAt
        && model.training.labelSetHash === prediction.trainingLabelSetHash, 'forecast model provenance mismatch');
      fail(!model.training.labels.some(label => label.eventKey === forecast.eventKey), 'forecast target included in model training');
      cycle.score(prediction.probabilities, '1');
      const reprojected = baseline.projection(model.parameters, `openligadb:team:${forecast.homeEntityId}`,
        `openligadb:team:${forecast.awayEntityId}`, cycle.POLICY.poissonWeight);
      fail(['1', 'X', '2'].every(k => Math.abs(prediction.probabilities[k] - reprojected.probabilities[k]) <= 1e-12)
        && Math.abs(prediction.homeLambda - reprojected.homeLambda) <= 1e-12
        && Math.abs(prediction.awayLambda - reprojected.awayLambda) <= 1e-12
        && prediction.coldStart === reprojected.coldStart, 'forecast differs from its model artifact');
    }
  }
  const forecasts = new Map(state.forecasts.map(f => [f.contentHash, f]));
  fail(forecasts.size === state.forecasts.length, 'duplicate frozen forecast');
  const settled = new Set();
  for (const settlement of state.settlements) {
    const forecast = forecasts.get(settlement.forecastHash);
    fail(forecast && !settled.has(settlement.forecastHash), 'missing or duplicate settlement forecast');
    fail(settlement.eventVersion === forecast.eventVersion && settlement.eventKey === forecast.eventKey
      && forecast.frozenAt < settlement.resultReceivedAt && settlement.resultReceivedAt <= settlement.recordedAt,
    'settlement identity/clock mismatch');
    fail(cycle.hash(settlement.champion) === cycle.hash(cycle.score(forecast.champion.probabilities, settlement.outcome))
      && cycle.hash(settlement.challenger) === cycle.hash(forecast.challenger ? cycle.score(forecast.challenger.probabilities, settlement.outcome) : null),
    'settlement does not score original frozen probabilities');
    settled.add(settlement.forecastHash);
  }
  const chain = [], seen = new Set(); let head = state.lastCycleHash, number = state.cycleNumber;
  while (head) {
    fail(!seen.has(head), 'cycle chain contains a loop'); seen.add(head);
    const record = readJson(artifactPath(root, 'cycles', head));
    fail(cycle.verifySealed(record) && record.contentHash === head && record.version === cycle.VERSION
      && record.number === number && record.researchOnly === true && record.productionEligible === false, 'cycle chain hash/version mismatch');
    chain.push(record); head = record.previousCycleHash; number -= 1;
  }
  fail(number === 0 && chain.length === state.cycleNumber, 'cycle chain is incomplete');
  verifyLedgerBindings(state, chain, models);
  return { exists: true, state, models, cycles: chain };
}

function verifyLedgerBindings(state, reverseChain, models) {
  const events = [...reverseChain].reverse().flatMap(record => record.events);
  const matching = (type, field) => events.filter(e => e.type === type).map(e => field ? e[field] : Object.fromEntries(Object.entries(e).filter(([key]) => key !== 'type')));
  const sameRecords = (records, expected, message) => {
    fail(records.length === expected.length && cycle.hash(records.map(cycle.hash).sort()) === cycle.hash(expected.map(cycle.hash).sort()), message);
  };
  sameRecords(state.forecasts, matching('forecast-frozen', 'forecast'), 'frozen forecasts differ from immutable cycle ledger');
  sameRecords(state.settlements, matching('forecast-settled', 'settlement'), 'settlements differ from immutable cycle ledger');
  sameRecords(state.comparisons, matching('contest-closed', 'comparison'), 'comparisons differ from immutable cycle ledger');
  sameRecords(state.invalidations, matching('forecast-evidence-invalidated'), 'forecast invalidations differ from immutable cycle ledger');
  sameRecords(state.comparisonInvalidations, matching('comparison-evidence-invalidated'), 'comparison invalidations differ from immutable cycle ledger');
  sameRecords(state.rollbacks, matching('explicit-research-rollback'), 'rollbacks differ from immutable cycle ledger');
  const trained = matching('model-trained');
  fail(trained.length === state.modelHistory.length && trained.every((e, i) => e.modelHash === state.modelHistory[i].modelHash
    && e.datasetHash === models[e.modelHash]?.training.labelSetHash && e.rows === models[e.modelHash]?.training.rows), 'model versions differ from training ledger');
  const attempts = events.filter(e => ['model-trained', 'training-rejected'].includes(e.type)), latestAttempt = attempts.at(-1);
  fail(state.lastTrainingLabelSetHash === (latestAttempt?.datasetHash || null) && state.trainingAttempts.length === attempts.length,
    'training watermark differs from immutable ledger');
  const latestLabelHashes = !latestAttempt ? [] : latestAttempt.type === 'model-trained'
    ? models[latestAttempt.modelHash].training.labels.map(label => label.labelHash).sort() : latestAttempt.labelHashes;
  fail(cycle.hash(state.lastTrainingLabelHashes) === cycle.hash(latestLabelHashes), 'training label deduplication differs from immutable ledger');
  let champion = null, previous = null, challenger = null, candidateSequence = 0;
  const observed = new Map(), labelled = new Map(), quarantined = new Set();
  for (const event of events) {
    if (event.type === 'model-trained') {
      if (event.kind === 'cold-bootstrap-unvalidated') { fail(champion === null, 'repeated bootstrap pointer'); champion = event.modelHash; }
      else { candidateSequence += 1;
        fail(champion && !challenger && event.contest?.championHash === champion && event.contest?.modelHash === event.modelHash
          && event.contest.sequence === candidateSequence, 'invalid challenger transition'); challenger = event.contest; }
    } else if (event.type === 'contest-closed') {
      const c = event.comparison;
      fail(challenger && challenger.id === c.contestId && c.championHash === champion && c.challengerHash === challenger.modelHash,
        'comparison does not close the active contest');
      if (c.decision === 'adopt-research-candidate') { previous = champion; champion = challenger.modelHash; }
      challenger = null;
    } else if (event.type === 'explicit-research-rollback') {
      fail(event.fromHash === champion && event.toHash === previous && event.cancelledContestId === (challenger?.id || null), 'rollback pointer transition mismatch');
      previous = champion; champion = event.toHash; challenger = null;
    }
    if (['new-source-event', 'new-result-label'].includes(event.type)) {
      if (!observed.has(event.eventKey)) observed.set(event.eventKey, event);
      if (event.labelHash) { fail(!labelled.has(event.eventKey), 'duplicate accepted source label'); labelled.set(event.eventKey, event); }
      if (event.quarantined) quarantined.add(event.eventKey);
    }
    if (event.type === 'source-event-quarantined') quarantined.add(event.eventKey);
  }
  fail(state.championHash === champion && state.previousChampionHash === previous && cycle.hash(state.challenger) === cycle.hash(challenger),
    'research pointers differ from immutable transition ledger');
  fail(state.candidateSequence === candidateSequence, 'candidate alpha sequence differs from immutable ledger');
  fail(Object.keys(state.observations).length === observed.size, 'source events differ from immutable ledger');
  for (const [key, o] of Object.entries(state.observations)) {
    const first = observed.get(key), label = labelled.get(key);
    fail(first && first.eventVersion === o.eventVersion && first.receivedAt === o.firstReceivedAt && first.receiptHash === o.firstReceiptHash,
      'source event identity/first receipt differs from immutable ledger');
    fail(o.eventVersion === source.stableHash([state.sourceNamespace, o.sourceEventId, o.kickoffAt, o.homeEntityId, o.awayEntityId])
      && key === `${state.sourceNamespace}:${o.sourceEventId}` && o.eventKey === key, 'source event identity hash mismatch');
    fail(o.quarantined === quarantined.has(key), 'source quarantine differs from immutable ledger');
    if (label) {
      fail(o.label?.hash === label.labelHash && o.label.receivedAt === label.receivedAt && o.label.receiptHash === label.receiptHash
        && o.label.hash === cycle.hash([o.sourceEventId, o.eventVersion, o.homeEntityId, o.awayEntityId, o.kickoffAt,
          o.label.scoreScope, o.label.scoreHome, o.label.scoreAway]), 'source label differs from immutable ledger');
    } else fail(o.label === null, 'source label absent from immutable ledger');
  }
}

function verifyResearchStore(directory) {
  const store = readStore(directory);
  if (!store.exists) return { exists: false, stateHash: null, modelVersions: 0, cycles: 0 };
  const s = store.state;
  return { exists: true, stateHash: s.contentHash, championHash: s.championHash,
    previousChampionHash: s.previousChampionHash, challengerHash: s.challenger?.modelHash || null,
    modelVersions: s.modelHistory.length, cycles: store.cycles.length, forecasts: s.forecasts.length,
    settlements: s.settlements.length, lastSuccessAt: s.lastSuccessAt, lastTrainedAt: s.lastTrainedAt,
    researchOnly: true, productionEligible: false };
}

function acquireLock(directory) {
  const lock = path.join(directory, '.lock'); rejectSymlinks(lock);
  const token = crypto.randomBytes(24).toString('hex');
  let descriptor;
  try { descriptor = fs.openSync(lock, 'wx', 0o600); }
  catch (error) { if (error.code === 'EEXIST') throw new Error('research store is locked; inspect the owning run before removing a stale lock'); throw error; }
  try { fs.writeFileSync(descriptor, JSON.stringify({ token, pid: process.pid, startedAt: now() })); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
  return () => { rejectSymlinks(lock); const contents = readJson(lock); fail(contents.token === token, 'research lock ownership changed'); fs.unlinkSync(lock); };
}
function immutableWrite(directory, kind, object) {
  const parent = path.join(directory, kind); rejectSymlinks(parent); fs.mkdirSync(parent, { recursive: true, mode: 0o700 });
  const file = artifactPath(directory, kind, object.contentHash); rejectSymlinks(file);
  fail(cycle.verifySealed(object), 'unsealed immutable artifact');
  if (fs.existsSync(file)) { fail(cycle.hash(readJson(file)) === cycle.hash(object), 'immutable artifact collision'); return; }
  const descriptor = fs.openSync(file, 'wx', 0o600);
  try { fs.writeFileSync(descriptor, `${JSON.stringify(object, null, 2)}\n`); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
}
function atomicStateWrite(directory, state) {
  const file = path.join(directory, 'state.json'); rejectSymlinks(file); fail(cycle.verifySealed(state), 'unsealed state');
  const temporary = path.join(directory, `.state-${crypto.randomBytes(12).toString('hex')}.tmp`);
  const descriptor = fs.openSync(temporary, 'wx', 0o600);
  try { fs.writeFileSync(descriptor, `${JSON.stringify(state, null, 2)}\n`); fs.fsyncSync(descriptor); }
  finally { fs.closeSync(descriptor); }
  try { fs.renameSync(temporary, file); const dir = fs.openSync(directory, 'r'); try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); } }
  finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}
function implementationHashes() {
  return Object.fromEntries(['researchLearningCycle.cjs', 'runResearchLearningCycle.cjs', 'runLeagueBaselineExperiment.cjs',
    'collectLeagueTextHistory.cjs', 'openLigaResearchSource.cjs'].map(file => [file, cycle.hash(fs.readFileSync(path.join(__dirname, file)))]));
}
function parseArgs(argv) {
  const result = {};
  fail(argv.length > 0 && argv.length % 2 === 0, 'Usage: --state-dir DIR --snapshot FILE [--output FILE] | --state-dir DIR --rollback HASH --reason TEXT');
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]; fail(['--state-dir', '--snapshot', '--output', '--rollback', '--reason'].includes(flag) && !Object.hasOwn(result, flag), 'unknown or duplicate argument');
    fail(typeof argv[i + 1] === 'string' && argv[i + 1].length > 0, 'missing argument'); result[flag] = argv[i + 1];
  }
  fail(result['--state-dir'] && (!!result['--snapshot'] !== !!result['--rollback']), 'exactly one snapshot or rollback required');
  fail(!!result['--rollback'] === !!result['--reason'], 'rollback requires an explicit reason');
  return result;
}

function main(argv) {
  const options = parseArgs(argv), directory = stateDirectory(options['--state-dir'], true);
  if (options['--output']) {
    const output = path.resolve(options['--output']);
    fail(path.isAbsolute(options['--output']) && path.dirname(output) === directory
      && !['state.json', 'snapshot.json', '.lock'].includes(path.basename(output)) && !fs.existsSync(output), 'output must be a new report directly inside state-dir');
    rejectSymlinks(output);
  }
  const unlock = acquireLock(directory); let prior = null;
  try {
    const store = readStore(directory); prior = store.state;
    const hashes = implementationHashes(); let outcome;
    if (options['--rollback']) {
      fail(store.exists, 'cannot rollback an empty research store');
      outcome = cycle.rollback({ state: prior, models: store.models, targetHash: options['--rollback'], reason: options['--reason'] });
    } else {
      fail(path.isAbsolute(options['--snapshot']), 'absolute --snapshot required');
      const snapshot = readJson(options['--snapshot']);
      outcome = cycle.advance({ snapshot, state: prior, models: store.models, implementationHashes: hashes });
    }
    fail(cycle.hash(hashes) === cycle.hash(implementationHashes()), 'research implementation changed during the run');
    for (const artifact of outcome.artifacts) immutableWrite(directory, 'models', artifact);
    if (outcome.cycle) immutableWrite(directory, 'cycles', outcome.cycle);
    // A long fit must not turn a now-started match into a retroactive forecast.
    const commitAt = now();
    for (const event of outcome.cycle?.events || []) if (event.type === 'forecast-frozen') {
      fail(event.forecast.frozenAt <= commitAt && cycle.before(commitAt, event.forecast.kickoffAt), 'kickoff crossed before forecast persistence; rerun to exclude it');
    }
    fail(!prior || readJson(path.join(directory, 'state.json')).contentHash === prior.contentHash, 'research state changed while locked');
    atomicStateWrite(directory, outcome.state);
    const verified = verifyResearchStore(directory);
    const summary = { ...outcome.summary, stateDir: directory, storeVerified: verified.exists };
    if (options['--output']) fs.writeFileSync(options['--output'], `${JSON.stringify(summary, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    return summary;
  } catch (error) {
    // Preserve the last known valid model/forecast ledger on failures. Operational
    // status can change without inventing a new training or immutable cycle.
    if (prior && fs.existsSync(path.join(directory, 'state.json'))
      && readJson(path.join(directory, 'state.json')).contentHash === prior.contentHash) {
      const failed = structuredClone(prior); delete failed.contentHash;
      failed.generation += 1; failed.previousStateHash = prior.contentHash;
      failed.lastAttemptAt = now(); failed.status = 'blocked'; failed.reason = `run-failed:${error.message}`;
      atomicStateWrite(directory, cycle.seal(failed));
    }
    throw error;
  } finally { unlock(); }
}

if (require.main === module) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)))); }
  catch (error) { console.error(JSON.stringify({ status: 'blocked', reason: error.message, trained: false, researchOnly: true, productionEligible: false })); process.exitCode = 1; }
}
module.exports = { main, parseArgs, verifyResearchStore, readStore, stateDirectory, acquireLock };
