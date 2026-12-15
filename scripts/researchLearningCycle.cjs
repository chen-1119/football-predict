'use strict';

// A source-native, research-only learning cycle. This module never opens a
// registry, changes production weights, fetches data, or substitutes source
// publication dates for the actual receipt of a result.
const crypto = require('node:crypto');
const baseline = require('./runLeagueBaselineExperiment.cjs');
const { epochNanoseconds } = require('../src/services/prematchV3Clock.cjs');

const VERSION = 'research-learning-cycle-v1';
const STATE_VERSION = 'research-learning-state-v1';
const MODEL_VERSION = 'research-learning-model-v1';
const FORECAST_VERSION = 'research-learning-forecast-v1';
const DAY = 86400000;
const POLICY = Object.freeze({
  version: 'openliga-pl-research-policy-v1',
  regularization: 0.05, poissonWeight: 1,
  minimumBootstrapLabels: 100, minimumNewLabels: 10,
  forecastHorizonDays: 7, maximumResultAgeDays: 30,
  evaluationDays: 28, resultReceiptGraceHours: 48,
  minimumPairedRows: 30, minimumMatchDays: 6, requireCompletePairedCohort: true,
  bootstrapIterations: 10000, familyAlpha: 0.05,
  alphaSpending: 'alpha(k)=familyAlpha/(k*(k+1)); two endpoints share equally',
  logLossProbabilityFloor: 1e-12,
});
const fail = (value, message) => { if (!value) throw new Error(message); };
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(k => [k, canonical(value[k])]));
  return value;
}
const hash = value => crypto.createHash('sha256').update(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(canonical(value))).digest('hex');
const seal = body => ({ ...body, contentHash: hash(body) });
function verifySealed(value) { const { contentHash, ...body } = value || {}; return /^[a-f0-9]{64}$/.test(contentHash || '') && hash(body) === contentHash; }
const utc = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const addMs = (at, ms) => new Date(Date.parse(at) + ms).toISOString();
const before = (left, right) => epochNanoseconds(left) < epochNanoseconds(right);
const compareInstants = (left, right) => before(left, right) ? -1 : before(right, left) ? 1 : 0;
const actual = row => row.scoreHome > row.scoreAway ? '1' : row.scoreHome < row.scoreAway ? '2' : 'X';
const eventKey = (namespace, id) => `${namespace}:${id}`;
const entityKey = id => `openligadb:team:${id}`;
const labelHash = row => hash([row.sourceEventId, row.eventVersion, row.homeEntityId, row.awayEntityId, row.kickoffAt, row.scoreScope, row.scoreHome, row.scoreAway]);

function verifyState(state) {
  fail(verifySealed(state) && state.version === STATE_VERSION, 'research state hash/version mismatch');
  fail(hash(state.policy) === hash(POLICY) && state.policyHash === hash(POLICY), 'research policy changed; explicit new research series required');
  fail(state.researchOnly === true && state.productionEligible === false && state.registryWrites === 0, 'research state scope mismatch');
  fail(Number.isInteger(state.generation) && state.generation >= 0 && Array.isArray(state.forecasts) && Array.isArray(state.settlements)
    && Array.isArray(state.invalidations) && Array.isArray(state.comparisons) && Array.isArray(state.modelHistory), 'invalid research state structure');
  for (const row of [...state.forecasts, ...state.settlements, ...state.comparisons]) fail(verifySealed(row), 'immutable research record hash mismatch');
  return true;
}

function emptyState(snapshot, at) {
  return { version: STATE_VERSION, researchOnly: true, productionEligible: false, registryWrites: 0,
    policy: { ...POLICY }, policyHash: hash(POLICY), generation: 0, cycleNumber: 0,
    sourceNamespace: snapshot.sourceNamespace, league: snapshot.league, leagueId: snapshot.leagueId, season: snapshot.season,
    sourceVerification: 'community-source-unverified', originalRawRetainedInState: false,
    createdAt: at, lastAttemptAt: null, lastSuccessAt: null, lastTrainedAt: null,
    lastInputHash: null, lastSemanticHash: null, lastSourceReceivedAt: null,
    lastCycleHash: null, previousStateHash: null, championHash: null, previousChampionHash: null, challenger: null,
    candidateSequence: 0, modelHistory: [], observations: {}, forecasts: [], settlements: [], invalidations: [],
    comparisons: [], comparisonInvalidations: [], rollbacks: [], trainingAttempts: [],
    lastTrainingLabelHashes: [], lastTrainingLabelSetHash: null,
    status: 'blocked', reason: 'awaiting-bootstrap', newLabels: 0, queuedLabels: 0,
  };
}

function validateSnapshot(snapshot, at) {
  const source = require('./openLigaResearchSource.cjs');
  fail(source.verifySnapshot(snapshot), 'source snapshot verification failed');
  fail(utc(at) && utc(snapshot.receivedAt) && utc(snapshot.requestStartedAt)
    && snapshot.requestStartedAt <= snapshot.receivedAt && snapshot.receivedAt <= at, 'source receipt is future, unzoned, or reversed');
  fail(snapshot.source === 'openligadb' && snapshot.league === 'en.1'
    && snapshot.sourceNamespace === `openligadb:pl:${snapshot.season}` && Number.isInteger(snapshot.leagueId) && snapshot.leagueId > 0,
  'unsupported source identity');
  return true;
}

function invalidateEvent(state, key, reason, at, events) {
  for (const forecast of state.forecasts.filter(f => f.eventKey === key)) {
    if (state.invalidations.some(i => i.forecastHash === forecast.contentHash)) continue;
    const entry = { forecastHash: forecast.contentHash, eventKey: key, at, reason };
    state.invalidations.push(entry); events.push({ type: 'forecast-evidence-invalidated', ...entry });
    for (const comparison of state.comparisons.filter(c => c.pairedForecastHashes.includes(forecast.contentHash))) {
      if (state.comparisonInvalidations.some(i => i.comparisonHash === comparison.contentHash)) continue;
      const invalidation = { comparisonHash: comparison.contentHash, at, reason, eventKey: key,
        previouslyAdopted: comparison.decision === 'adopt-research-candidate' };
      state.comparisonInvalidations.push(invalidation);
      events.push({ type: 'comparison-evidence-invalidated', ...invalidation });
    }
  }
}

function ingest(state, snapshot, at, events) {
  let newLabels = 0;
  for (const row of snapshot.matches) {
    const key = eventKey(snapshot.sourceNamespace, row.sourceEventId), existing = state.observations[key];
    const eligible = row.status === 'finished' && row.scoreScope === 'regulation-90min'
      && [row.scoreHome, row.scoreAway].every(v => Number.isInteger(v) && v >= 0 && v <= 20)
      && epochNanoseconds(snapshot.receivedAt) >= epochNanoseconds(row.kickoffAt) + 90n * 60n * 1000000000n;
    if (!existing) {
      state.observations[key] = { eventKey: key, sourceEventId: row.sourceEventId, eventVersion: row.eventVersion,
        homeEntityId: row.homeEntityId, awayEntityId: row.awayEntityId, homeName: row.homeName, awayName: row.awayName,
        kickoffAt: row.kickoffAt, firstReceivedAt: snapshot.receivedAt, firstReceiptHash: snapshot.receiptHash,
        status: row.status, quarantined: row.status === 'quarantined' || (row.status === 'finished' && !eligible),
        label: eligible ? { hash: labelHash(row), scoreHome: row.scoreHome, scoreAway: row.scoreAway,
          scoreScope: row.scoreScope, receivedAt: snapshot.receivedAt, receiptHash: snapshot.receiptHash,
          rawSha256: snapshot.rawSha256, rawRowHash: row.rawRowHash } : null,
        conflicts: [] };
      events.push({ type: eligible ? 'new-result-label' : 'new-source-event', eventKey: key,
        eventVersion: row.eventVersion, receivedAt: snapshot.receivedAt, receiptHash: snapshot.receiptHash,
        quarantined: state.observations[key].quarantined, labelHash: eligible ? labelHash(row) : null });
      if (eligible) newLabels += 1;
      continue;
    }
    if (existing.quarantined) continue;
    let conflict = null;
    if (existing.eventVersion !== row.eventVersion) conflict = 'source-event-identity-or-kickoff-changed';
    else if (existing.label && (!eligible || existing.label.hash !== labelHash(row))) conflict = 'source-result-revised-or-withdrawn';
    else if (row.status === 'quarantined' || (row.status === 'finished' && !eligible)) conflict = 'source-result-quarantined';
    if (conflict) {
      existing.quarantined = true;
      existing.conflicts.push({ reason: conflict, receivedAt: snapshot.receivedAt, receiptHash: snapshot.receiptHash,
        eventVersion: row.eventVersion, observedStatus: row.status, observedLabelHash: eligible ? labelHash(row) : null });
      events.push({ type: 'source-event-quarantined', eventKey: key, reason: conflict, receiptHash: snapshot.receiptHash });
      invalidateEvent(state, key, conflict, at, events);
    } else if (eligible && !existing.label) {
      existing.label = { hash: labelHash(row), scoreHome: row.scoreHome, scoreAway: row.scoreAway,
        scoreScope: row.scoreScope, receivedAt: snapshot.receivedAt, receiptHash: snapshot.receiptHash,
        rawSha256: snapshot.rawSha256, rawRowHash: row.rawRowHash };
      existing.status = 'finished'; newLabels += 1;
      events.push({ type: 'new-result-label', eventKey: key, eventVersion: row.eventVersion,
        receivedAt: snapshot.receivedAt, receiptHash: snapshot.receiptHash, labelHash: existing.label.hash });
    } else if (existing.status !== row.status) {
      existing.status = row.status;
      events.push({ type: 'source-status-changed', eventKey: key, status: row.status, receivedAt: snapshot.receivedAt });
    }
  }
  return newLabels;
}

function validLabels(state) { return Object.values(state.observations).filter(o => o.label && !o.quarantined).sort((a, b) => a.eventKey.localeCompare(b.eventKey)); }
function trainingRows(state, labels) {
  return labels.map(o => ({ id: o.eventKey, league: state.league, date: o.kickoffAt.slice(0, 10),
    home: entityKey(o.homeEntityId), away: entityKey(o.awayEntityId), homeGoals: o.label.scoreHome, awayGoals: o.label.scoreAway }));
}
function validateProbabilities(probabilities) {
  fail(probabilities && ['1', 'X', '2'].every(k => Number.isFinite(probabilities[k]) && probabilities[k] >= 0 && probabilities[k] <= 1)
    && Math.abs(['1', 'X', '2'].reduce((s, k) => s + probabilities[k], 0) - 1) < 1e-10, 'invalid frozen probabilities');
}
function score(probabilities, outcome) {
  validateProbabilities(probabilities); fail(['1', 'X', '2'].includes(outcome), 'invalid outcome');
  return { brier: ['1', 'X', '2'].reduce((s, k) => s + (probabilities[k] - Number(k === outcome)) ** 2, 0),
    logLoss: -Math.log(Math.max(POLICY.logLossProbabilityFloor, probabilities[outcome])) };
}

function settle(state, at, events) {
  for (const forecast of state.forecasts) {
    if (state.settlements.some(s => s.forecastHash === forecast.contentHash)
      || state.invalidations.some(i => i.forecastHash === forecast.contentHash)) continue;
    const observation = state.observations[forecast.eventKey];
    if (!observation?.label || observation.quarantined || observation.eventVersion !== forecast.eventVersion) continue;
    const result = observation.label;
    if (!(before(forecast.frozenAt, observation.kickoffAt) && before(forecast.frozenAt, result.receivedAt)
      && epochNanoseconds(result.receivedAt) >= epochNanoseconds(observation.kickoffAt) + 90n * 60n * 1000000000n && result.receivedAt <= at)) continue;
    const outcome = actual(result);
    const settlement = seal({ version: 'research-learning-settlement-v1', forecastHash: forecast.contentHash,
      eventKey: forecast.eventKey, eventVersion: forecast.eventVersion, recordedAt: at, resultReceivedAt: result.receivedAt,
      labelHash: result.hash, receiptHash: result.receiptHash, rawSha256: result.rawSha256,
      scoreHome: result.scoreHome, scoreAway: result.scoreAway, outcome,
      champion: score(forecast.champion.probabilities, outcome),
      challenger: forecast.challenger ? score(forecast.challenger.probabilities, outcome) : null });
    state.settlements.push(settlement); events.push({ type: 'forecast-settled', settlement });
  }
}

function randomGenerator(seed) {
  let a = parseInt(hash(seed).slice(0, 8), 16) >>> 0;
  return () => { a += 0x6D2B79F5; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
function pairedComparison(forecasts, settlements, contest) {
  const byHash = new Map(settlements.map(s => [s.forecastHash, s]));
  const rows = forecasts.map(f => ({ forecast: f, settlement: byHash.get(f.contentHash) })).filter(r => r.settlement);
  const days = [...new Set(rows.map(r => r.forecast.kickoffAt.slice(0, 10)))].sort();
  const alpha = POLICY.familyAlpha / (contest.sequence * (contest.sequence + 1)), endpointAlpha = alpha / 2;
  const means = side => rows.length ? Object.fromEntries(['brier', 'logLoss'].map(metric => [metric,
    rows.reduce((sum, r) => sum + r.settlement[side][metric], 0) / rows.length])) : { brier: null, logLoss: null };
  const champion = means('champion'), challenger = means('challenger');
  const result = { pairedRows: rows.length, frozenPairedRows: forecasts.length, matchDays: days.length,
    pairedForecastHashes: rows.map(r => r.forecast.contentHash).sort(), champion, challenger,
    differences: rows.length ? { brier: challenger.brier - champion.brier, logLoss: challenger.logLoss - champion.logLoss } : null,
    confidence: { method: 'paired-UTC-match-day-block-bootstrap', approximate: true,
      iterations: POLICY.bootstrapIterations, seriesAlphaBudget: POLICY.familyAlpha, contestAlpha: alpha, endpointAlpha,
      upperBounds: null, seed: hash([contest.id, 'predeclared-block-bootstrap']),
      limitations: 'Approximate day-block resampling; not proof of calibration, production suitability, market advantage or profit.' },
    decision: 'retain-research-champion', reason: null };
  if (rows.length < POLICY.minimumPairedRows) result.reason = 'insufficient-paired-rows';
  else if (days.length < POLICY.minimumMatchDays) result.reason = 'insufficient-distinct-match-days';
  else if (rows.length !== forecasts.length) result.reason = 'incomplete-paired-cohort';
  else if (endpointAlpha < 1 / (POLICY.bootstrapIterations + 1)) result.reason = 'bootstrap-tail-resolution-insufficient';
  else {
    const blocks = days.map(day => rows.filter(r => r.forecast.kickoffAt.startsWith(day)));
    const random = randomGenerator(result.confidence.seed), samples = { brier: [], logLoss: [] };
    for (let n = 0; n < POLICY.bootstrapIterations; n += 1) {
      let count = 0, brier = 0, logLoss = 0;
      for (let d = 0; d < blocks.length; d += 1) for (const r of blocks[Math.floor(random() * blocks.length)]) {
        count += 1; brier += r.settlement.challenger.brier - r.settlement.champion.brier;
        logLoss += r.settlement.challenger.logLoss - r.settlement.champion.logLoss;
      }
      samples.brier.push(brier / count); samples.logLoss.push(logLoss / count);
    }
    const index = Math.min(POLICY.bootstrapIterations - 1, Math.ceil((1 - endpointAlpha) * POLICY.bootstrapIterations) - 1);
    result.confidence.upperBounds = Object.fromEntries(['brier', 'logLoss'].map(k => [k, samples[k].sort((a, b) => a - b)[index]]));
    if (result.differences.brier < 0 && result.differences.logLoss < 0
      && result.confidence.upperBounds.brier < 0 && result.confidence.upperBounds.logLoss < 0) {
      result.decision = 'adopt-research-candidate'; result.reason = 'predeclared-approximate-paired-research-gate-passed';
    } else result.reason = 'paired-improvement-gate-not-met';
  }
  return result;
}

function closeDueContest(state, models, at, events) {
  const contest = state.challenger;
  if (!contest || at < contest.receiptCutoffAt) return;
  const forecasts = state.forecasts.filter(f => f.contestId === contest.id);
  const eligible = state.settlements.filter(s => s.challenger && s.resultReceivedAt <= contest.receiptCutoffAt
    && !state.invalidations.some(i => i.forecastHash === s.forecastHash));
  const result = pairedComparison(forecasts, eligible, contest);
  if (taintedModel(models[contest.modelHash], state) || taintedModel(models[contest.championHash], state)) {
    result.decision = 'retain-research-champion'; result.reason = 'comparison-model-training-label-invalidated';
  }
  const comparison = seal({ version: 'research-learning-comparison-v1', contestId: contest.id,
    championHash: contest.championHash, challengerHash: contest.modelHash, sequence: contest.sequence,
    windowStartsAt: contest.windowStartsAt, windowEndsAt: contest.windowEndsAt, receiptCutoffAt: contest.receiptCutoffAt,
    decidedAt: at, ...result, researchOnly: true, productionEligible: false });
  state.comparisons.push(comparison); state.challenger = null;
  if (comparison.decision === 'adopt-research-candidate') {
    state.previousChampionHash = state.championHash; state.championHash = contest.modelHash;
  }
  events.push({ type: 'contest-closed', comparison });
}

function assertModel(model, expectedHash, state) {
  fail(verifySealed(model) && model.contentHash === expectedHash && model.version === MODEL_VERSION, 'model artifact hash/version mismatch');
  fail(model.policyHash === state.policyHash && model.sourceNamespace === state.sourceNamespace && model.leagueId === state.leagueId
    && model.researchOnly === true && model.productionEligible === false, 'model artifact scope mismatch');
  fail(model.parameters.poisson.converged === true && utc(model.availableAt), 'model unavailable or unconverged');
}
function taintedModel(model, state) {
  return model.training.labels.some(label => { const o = state.observations[label.eventKey];
    return !o || o.quarantined || o.label?.hash !== label.labelHash; });
}

function train(state, labels, models, clock, implementationHashes, events) {
  const trainedLabels = new Set(state.lastTrainingLabelHashes), queued = labels.filter(o => !trainedLabels.has(o.label.hash));
  state.queuedLabels = queued.length;
  const datasetHash = hash(labels.map(o => [o.eventKey, o.label.hash]));
  state.labelSetHash = datasetHash;
  if (state.challenger) return { status: 'unchanged', reason: 'challenger-awaiting-fixed-window', artifact: null };
  if (!state.championHash && labels.length < POLICY.minimumBootstrapLabels) return { status: 'blocked', reason: 'insufficient-bootstrap-labels', artifact: null };
  if (labels.length < POLICY.minimumBootstrapLabels) return { status: 'blocked', reason: 'insufficient-valid-training-labels', artifact: null };
  if (state.lastTrainingLabelSetHash === datasetHash) return { status: 'unchanged', reason: 'no-new-training-labels', artifact: null };
  if (state.championHash && queued.length < POLICY.minimumNewLabels) return { status: 'unchanged', reason: 'new-label-threshold-not-reached', artifact: null };
  const startedAt = clock(); fail(utc(startedAt), 'invalid fit clock');
  const parameters = baseline.fit(trainingRows(state, labels), POLICY.regularization);
  const completedAt = clock(); fail(utc(completedAt) && completedAt >= startedAt, 'fit clock regressed');
  state.lastTrainingLabelSetHash = datasetHash;
  state.lastTrainingLabelHashes = labels.map(o => o.label.hash).sort(); state.queuedLabels = 0;
  state.trainingAttempts.push({ datasetHash, startedAt, completedAt, rows: labels.length, converged: parameters.poisson.converged });
  if (!parameters.poisson.converged) {
    events.push({ type: 'training-rejected', reason: 'model-did-not-converge', datasetHash, rows: labels.length,
      labelHashes: state.lastTrainingLabelHashes, startedAt, completedAt });
    return { status: 'blocked', reason: 'model-did-not-converge', artifact: null };
  }
  const kind = state.championHash ? 'challenger' : 'cold-bootstrap-unvalidated';
  const artifact = seal({ version: MODEL_VERSION, researchOnly: true, productionEligible: false,
    sourceNamespace: state.sourceNamespace, league: state.league, leagueId: state.leagueId,
    policyHash: state.policyHash, kind, fitStartedAt: startedAt, availableAt: completedAt, implementationHashes,
    training: { labelSetHash: datasetHash, rows: labels.length,
      firstKickoffAt: labels.map(o => o.kickoffAt).sort(compareInstants)[0], lastKickoffAt: labels.map(o => o.kickoffAt).sort(compareInstants).at(-1),
      latestResultReceivedAt: labels.map(o => o.label.receivedAt).sort().at(-1),
      labels: labels.map(o => ({ eventKey: o.eventKey, eventVersion: o.eventVersion, labelHash: o.label.hash })) }, parameters });
  models[artifact.contentHash] = artifact;
  state.modelHistory.push({ modelHash: artifact.contentHash, kind, availableAt: completedAt, trainingRows: labels.length, datasetHash });
  state.lastTrainedAt = completedAt;
  if (!state.championHash) state.championHash = artifact.contentHash;
  else {
    state.candidateSequence += 1;
    const windowEndsAt = addMs(completedAt, POLICY.evaluationDays * DAY);
    state.challenger = { id: hash([artifact.contentHash, state.championHash, state.candidateSequence, state.policyHash]),
      sequence: state.candidateSequence, modelHash: artifact.contentHash, championHash: state.championHash,
      windowStartsAt: completedAt, windowEndsAt,
      receiptCutoffAt: addMs(windowEndsAt, POLICY.resultReceiptGraceHours * 3600000) };
  }
  events.push({ type: 'model-trained', modelHash: artifact.contentHash, kind, datasetHash, rows: labels.length,
    availableAt: completedAt, contest: state.challenger });
  return { status: 'trained', reason: kind, artifact };
}

function freeze(state, labels, models, clock, source, events) {
  const at = clock(); fail(utc(at), 'invalid freeze clock');
  const counts = { created: 0, paired: 0, exclusions: {} };
  const excluded = reason => { counts.exclusions[reason] = (counts.exclusions[reason] || 0) + 1; };
  if (!state.championHash) { excluded('no-research-champion'); return counts; }
  const champion = models[state.championHash]; assertModel(champion, state.championHash, state);
  const latestKickoff = labels.map(o => o.kickoffAt).sort(compareInstants).at(-1);
  if (!latestKickoff || Date.parse(at) - Date.parse(latestKickoff) > POLICY.maximumResultAgeDays * DAY) {
    excluded('source-results-older-than-30-days'); return counts;
  }
  if (taintedModel(champion, state)) { excluded('champion-training-label-invalidated'); return counts; }
  const horizon = addMs(at, POLICY.forecastHorizonDays * DAY);
  const currentEvents = new Map(source.matches.map(row => [row.sourceEventId, row]));
  for (const o of Object.values(state.observations).sort((a, b) => a.eventKey.localeCompare(b.eventKey))) {
    if (o.label || o.quarantined || o.status !== 'scheduled') continue;
    const current = currentEvents.get(o.sourceEventId);
    if (!current) { excluded('event-not-in-current-source-snapshot'); continue; }
    if (current.eventVersion !== o.eventVersion) { excluded('current-source-event-version-mismatch'); continue; }
    if (!before(at, o.kickoffAt)) { excluded('kickoff-not-in-future'); continue; }
    if (before(horizon, o.kickoffAt)) { excluded('outside-seven-day-horizon'); continue; }
    if (champion.availableAt > at) { excluded('champion-not-yet-available'); continue; }
    let candidate = null, contestId = null;
    if (state.challenger && !before(o.kickoffAt, state.challenger.windowStartsAt) && before(o.kickoffAt, state.challenger.windowEndsAt)) {
      candidate = models[state.challenger.modelHash]; assertModel(candidate, state.challenger.modelHash, state);
      if (candidate.availableAt > at || taintedModel(candidate, state)) { excluded('challenger-unavailable-or-training-label-invalidated'); continue; }
      contestId = state.challenger.id;
    }
    const key = hash([o.eventKey, o.eventVersion, state.championHash, candidate?.contentHash || null]);
    if (state.forecasts.some(f => f.key === key)) continue;
    if (contestId && state.forecasts.some(f => f.eventKey === o.eventKey && f.contestId && f.contestId !== contestId)) {
      excluded('event-already-used-in-another-contest'); continue;
    }
    const project = model => {
      const projected = baseline.projection(model.parameters, entityKey(o.homeEntityId), entityKey(o.awayEntityId), POLICY.poissonWeight);
      validateProbabilities(projected.probabilities);
      return { modelHash: model.contentHash, availableAt: model.availableAt, trainingLabelSetHash: model.training.labelSetHash,
        probabilities: projected.probabilities, homeLambda: projected.homeLambda, awayLambda: projected.awayLambda, coldStart: projected.coldStart };
    };
    const forecast = seal({ version: FORECAST_VERSION, key, eventKey: o.eventKey, sourceEventId: o.sourceEventId,
      eventVersion: o.eventVersion, homeEntityId: o.homeEntityId, awayEntityId: o.awayEntityId,
      homeName: o.homeName, awayName: o.awayName, kickoffAt: o.kickoffAt, frozenAt: at,
      fixtureFirstReceivedAt: o.firstReceivedAt, sourceReceiptHash: source.receiptHash, sourceInputHash: source.projectionHash,
      policyHash: state.policyHash, contestId, champion: project(champion), challenger: candidate ? project(candidate) : null,
      researchOnly: true, productionEligible: false, marketComparisonAvailable: false, calibrationMeasured: false });
    state.forecasts.push(forecast); events.push({ type: 'forecast-frozen', forecast });
    counts.created += 1; if (candidate) counts.paired += 1;
  }
  return counts;
}

function finish(state, prior, at, events, summary) {
  state.generation = (prior?.generation || 0) + 1;
  state.previousStateHash = prior?.contentHash || null;
  state.lastSuccessAt = at;
  let cycle = null;
  if (events.length) {
    state.cycleNumber += 1;
    cycle = seal({ version: VERSION, number: state.cycleNumber, previousCycleHash: state.lastCycleHash,
      priorStateHash: prior?.contentHash || null, completedAt: at, inputHash: state.lastInputHash,
      events, summary, researchOnly: true, productionEligible: false });
    state.lastCycleHash = cycle.contentHash;
  }
  state.lastRun = summary;
  const sealed = seal(state);
  return { state: sealed, cycle, summary: { ...summary, stateHash: sealed.contentHash, cycleHash: cycle?.contentHash || null } };
}

function advance({ snapshot, state: prior = null, models: suppliedModels = {}, clock = () => new Date().toISOString(), implementationHashes = {} }) {
  const startedAt = clock(); validateSnapshot(snapshot, startedAt);
  if (prior) verifyState(prior);
  const state = prior ? structuredClone(prior) : emptyState(snapshot, startedAt); delete state.contentHash;
  fail(state.sourceNamespace === snapshot.sourceNamespace && state.leagueId === snapshot.leagueId && state.season === snapshot.season,
    'source namespace/league ID changed');
  fail(!state.lastSourceReceivedAt || snapshot.receivedAt >= state.lastSourceReceivedAt, 'source receipt clock regressed');
  fail(!state.lastSourceReceivedAt || snapshot.receivedAt !== state.lastSourceReceivedAt || snapshot.projectionHash === state.lastInputHash,
    'same receipt clock has different source content');
  const models = { ...suppliedModels }, events = [];
  for (const modelHash of [state.championHash, state.challenger?.modelHash].filter(Boolean)) {
    assertModel(models[modelHash], modelHash, state);
    fail(models[modelHash].implementationHashes['runLeagueBaselineExperiment.cjs'] === implementationHashes['runLeagueBaselineExperiment.cjs'],
      'model probability implementation changed; explicit new research series required');
  }
  state.lastAttemptAt = startedAt; state.lastInputHash = snapshot.projectionHash;
  state.lastSemanticHash = snapshot.semanticHash; state.lastSourceReceivedAt = snapshot.receivedAt;
  state.newLabels = ingest(state, snapshot, startedAt, events);
  // Settlement/expiry are time-driven even when the source's semantic hash did not change.
  settle(state, startedAt, events); closeDueContest(state, models, startedAt, events);
  const labels = validLabels(state), trained = train(state, labels, models, clock, implementationHashes, events);
  const freezeCounts = freeze(state, labels, models, clock, snapshot, events);
  const completedAt = clock(); fail(utc(completedAt) && completedAt >= startedAt, 'cycle clock regressed');
  state.status = trained.status; state.reason = trained.reason;
  const activeComparison = [...state.comparisons].reverse().find(c => c.challengerHash === state.championHash && c.decision === 'adopt-research-candidate');
  const championEvidence = activeComparison
    ? state.comparisonInvalidations.some(i => i.comparisonHash === activeComparison.contentHash) ? 'adoption-evidence-invalidated' : 'passed-approximate-prospective-research-gate'
    : state.championHash ? 'cold-bootstrap-unvalidated' : 'no-champion';
  state.championEvidence = championEvidence;
  const summary = { version: VERSION, status: state.status, reason: state.reason, trained: !!trained.artifact,
    startedAt, completedAt, inputHash: state.lastInputHash, semanticHash: state.lastSemanticHash,
    labelSetHash: state.labelSetHash, validLabels: labels.length, newLabels: state.newLabels, queuedLabels: state.queuedLabels,
    quarantinedEvents: Object.values(state.observations).filter(o => o.quarantined).length,
    championHash: state.championHash, previousChampionHash: state.previousChampionHash,
    challengerHash: state.challenger?.modelHash || null, challenger: state.challenger, championEvidence,
    modelVersions: state.modelHistory.length, forecasts: state.forecasts.length, settlements: state.settlements.length,
    newForecasts: freezeCounts.created, newPairedForecasts: freezeCounts.paired, freezeExclusions: freezeCounts.exclusions,
    newSettlements: events.filter(e => e.type === 'forecast-settled').length,
    comparison: events.find(e => e.type === 'contest-closed')?.comparison || null,
    researchOnly: true, productionEligible: false, registryWrites: 0, marketComparisonAvailable: false, calibrationMeasured: false,
    sourceVerification: 'community-source-unverified', originalRawRetainedInState: false };
  return { ...finish(state, prior, completedAt, events, summary), artifacts: trained.artifact ? [trained.artifact] : [] };
}

function rollback({ state: prior, models, targetHash, reason, clock = () => new Date().toISOString() }) {
  verifyState(prior); fail(typeof reason === 'string' && reason.trim().length >= 3 && reason.length <= 1000, 'rollback reason required');
  fail(targetHash === prior.previousChampionHash && targetHash !== prior.championHash, 'rollback target must be the previous research champion');
  assertModel(models[targetHash], targetHash, prior);
  fail(!taintedModel(models[targetHash], prior), 'rollback target has invalidated training data');
  const at = clock(); fail(utc(at), 'invalid rollback clock');
  const state = structuredClone(prior); delete state.contentHash;
  const record = { at, fromHash: state.championHash, toHash: targetHash, reason: reason.trim(), cancelledContestId: state.challenger?.id || null };
  state.previousChampionHash = state.championHash; state.championHash = targetHash; state.challenger = null;
  state.rollbacks.push(record); state.lastAttemptAt = at; state.status = 'unchanged'; state.reason = 'explicit-research-rollback';
  state.championEvidence = 'explicit-rollback-research-model';
  const summary = { version: VERSION, status: 'unchanged', reason: state.reason, trained: false,
    completedAt: at, championHash: targetHash, previousChampionHash: state.previousChampionHash,
    challengerHash: null, modelVersions: state.modelHistory.length, researchOnly: true, productionEligible: false, registryWrites: 0 };
  return { ...finish(state, prior, at, [{ type: 'explicit-research-rollback', ...record }], summary), artifacts: [] };
}

module.exports = { VERSION, STATE_VERSION, MODEL_VERSION, FORECAST_VERSION, POLICY, DAY, canonical, hash, seal,
  verifySealed, verifyState, validateSnapshot, assertModel, score, pairedComparison, before, advance, rollback };
