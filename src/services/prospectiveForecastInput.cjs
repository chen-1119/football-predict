'use strict';
const {buildInputEvidence,validInputEvidence}=require('./recommendationInputEvidence.cjs');
const {epochNanoseconds}=require('./prematchV3Clock.cjs');
const exactClock = value => typeof value === 'string' && value.trim()
  ? epochNanoseconds(/Z$|[+-]\d{2}:\d{2}$/.test(value) ? value : value.replace(' ', 'T') + '+08:00') : null;
const identity = m => JSON.stringify([String(m?.sourceMatchId || m?.id || '').replace(/^sporttery_/, ''), exactClock(m?.eventVersion || m?.kickoffTime)?.toString() || null, m?.homeTeamId, m?.awayTeamId]);
const fields = [
  'id','sourceMatchId','eventVersion','businessDate','matchDate','kickoffDate','kickoffTime','buyEndTime','cutoffAt','cutoffTime','matchNo','matchNumStr',
  'status','resultDisposition','isOnSale','saleStatus','homeTeamId','awayTeamId','homeTeamName','awayTeamName','leagueId',
  'odds','oddsSource','oddsReceivedAt','oddsObservedAt','oddsUpdatedAt','sourceCycleId',
  'handicapOdds','handicapLine','handicapOddsSource','handicapOddsPoolCode','handicapOddsReceivedAt','handicapOddsObservedAt',
  'handicapOddsUpdatedAt','handicapOddsSourceUrl'
];
function compactScoreInputs(model) {
  if (!model || typeof model !== 'object') return {};
  const lambdas=model.calculationTrace?.poisson?.lambdas;
  const expected=model.calculationTrace?.expectedGoals?.values;
  const blend=model.lambdaBlend;
  return {
    calculationTrace: {
      poisson: { lambdas: { home: lambdas?.home ?? null, away: lambdas?.away ?? null } },
      expectedGoals: { values: { finalHome: expected?.finalHome ?? null, finalAway: expected?.finalAway ?? null } },
    },
    lambdaBlend: {
      marketHomeLambda: blend?.marketHomeLambda ?? null,
      marketAwayLambda: blend?.marketAwayLambda ?? null,
    },
  };
}

// The current-cycle model and quote travel together. Frozen display decisions
// keep their original probabilities and timestamps in the parent match.
function attachProspectiveForecastInputs(matches, freshMatches, now, v3Options = {}) {
  const grouped = new Map();
  for (const row of freshMatches) { const key = identity(row); const rows = grouped.get(key) || []; rows.push(row); grouped.set(key, rows); }
  return matches.map(match => {
    const result = { ...match, prospectiveForecastInput: null };
    const rows = grouped.get(identity(match));
    if (rows?.length !== 1 || match.status !== 'SCHEDULED') return result;
    const fresh = rows[0], model = fresh.probabilityModel;
    const cutoffValues = [fresh.kickoffTime,fresh.buyEndTime,fresh.cutoffAt,fresh.cutoffTime,fresh.predictionMeta?.cutoffTime].filter(v => v != null && v !== '');
    const cutoffs = cutoffValues.map(exactClock), generated = exactClock(model?.generatedAt);
    const nowExact = Number.isSafeInteger(now) ? BigInt(now)*1000000n : null;
    if (fresh.status !== 'SCHEDULED' || fresh.predictionMeta?.lockedAt || fresh.predictionMeta?.lockedReason
      || nowExact === null || generated === null || generated > nowExact
      || cutoffs.some(v => v === null) || !cutoffs.length || cutoffs.some(v => nowExact >= v)) return result;
    const input = Object.fromEntries(fields.filter(key => fresh[key] !== undefined).map(key => [key, fresh[key]]));
    input.probabilityModel = {
      version: model.version,
      generatedAt: model.generatedAt,
      sourceMatchId: fresh.sourceMatchId,
      eventVersion: fresh.eventVersion || fresh.kickoffTime,
      dataQuality: model.dataQuality,
      oneXTwo: { final: model.oneXTwo?.final },
      ...compactScoreInputs(model),
      inputEvidence: buildInputEvidence(model,fresh),
    };
    input.predictionMeta = { cutoffTime: fresh.predictionMeta?.cutoffTime };
    // Only the current-cycle evidence enters the detached V3 shadow. It cannot
    // supply probabilities, publication authority, or rewrite the frozen parent.
    input.prematchV3Assessment = require('./prematchV3Assessment.cjs').buildPrematchV3Assessment(fresh,
      {...v3Options, asOf: new Date(now).toISOString()});
    // Stored source facts are reviewable research, not an admitted numeric
    // feature family. In particular, probabilityUseApproved=false snapshots
    // cannot bypass the existing V3 source/parameter gates.
    const teamResearch = require('./teamEvidencePrematchBridge.cjs').researchForMatch(
      fresh, v3Options.storedTeamEvidence, new Date(now).toISOString(),
    );
    if (teamResearch) input.storedTeamEvidenceResearch = structuredClone(teamResearch);
    // Carry current-cycle HAD/HHAD source objects only. Never borrow a later
    // quote from the parent frozen match or refresh a receipt by copying metadata.
    const had = fresh.externalSignals?.bookmakerOdds?.had;
    const hhad = fresh.externalSignals?.bookmakerOdds?.hhad;
    if (had?.lotterySpReceipt || hhad) {
      input.externalSignals = { bookmakerOdds: {
        ...(had?.lotterySpReceipt ? { had: structuredClone(had) } : {}),
        ...(hhad ? { hhad: structuredClone(hhad) } : {}),
      } };
    }
    result.prospectiveForecastInput = structuredClone(input);
    return result;
  });
}
function forecastInputFor(match) {
  // Legacy rows can explicitly carry undefined. The current-cycle rejection marker is null.
  if (match?.prospectiveForecastInput === undefined) return match;
  const input = match.prospectiveForecastInput;
  if (!input) return null;
  if (identity(input) !== identity(match) || input.id !== match.id || input.status !== match.status
    || input.businessDate !== match.businessDate || input.buyEndTime !== match.buyEndTime
    || exactClock(input.cutoffAt)!==exactClock(match.cutoffAt) || exactClock(input.cutoffTime)!==exactClock(match.cutoffTime)
    || match.resultDisposition === 'VOID' || match.isOnSale === false
    || ['CLOSED', 'SUSPENDED', 'STOPPED'].includes(String(match.saleStatus || '').toUpperCase())) return null;
  if(input.probabilityModel?.inputEvidence!=null&&!validInputEvidence(input.probabilityModel.inputEvidence,input.probabilityModel,input))return null;
  // Carry the earlier deadline into the signed quote join and the new decision.
  // Leave the frozen display and the detached model untouched.
  const parent=match.predictionMeta?.cutoffTime, child=input.predictionMeta?.cutoffTime;
  if(parent!=null && parent!==''){
    const {time}=require('./publishedForecastPolicy.cjs');
    const parentAt=time(parent), childAt=child==null||child===''?Infinity:time(child);
    if(!Number.isFinite(parentAt)||Number.isNaN(childAt))return null;
    if(parentAt<childAt)return {...input,predictionMeta:{...input.predictionMeta,cutoffTime:parent}};
  }
  return input;
}
module.exports = { attachProspectiveForecastInputs, forecastInputFor, compactScoreInputs };
