'use strict';
const m=require('./leagueBaselineModel.cjs');
const {quoteInput,pricesFor}=require('./prdPaperRecommendation.cjs');
const {verifySignedCurrentEventIdentity}=require('../../scripts/recommendationPlatform/liveOfficialHad.cjs');
const opening=require('./sportteryOpeningPolicy.cjs');
const LEGACY_VERSION='league-baseline-recommendation-v1';
const VERSION='league-baseline-recommendation-v2';
const {epochNanoseconds}=require('./prematchV3Clock.cjs');

function make(args){
  const {match,asOf}=args;
  const input=match?.prospectiveForecastInput ?? match;
  const now=epochNanoseconds(asOf);
  let earliestCutoff = null;
  // Either view can carry a later suspension, lock or earlier sale deadline.
  for (const row of new Set([match,input])){
    m.check(row?.status==='SCHEDULED'&&row.resultDisposition!=='VOID'&&row.isOnSale!==false
      &&!['CLOSED','SUSPENDED','STOPPED'].includes(String(row.saleStatus||'').trim().toUpperCase())
      &&!row.predictionMeta?.lockedAt&&!row.predictionMeta?.lockedReason,'PROSPECTIVE_NOT_OPEN');
    for (const value of [row.buyEndTime,row.cutoffAt,row.cutoffTime,row.predictionMeta?.cutoffTime]){
      if(value==null||value==='')continue;
      const cutoff=epochNanoseconds(typeof value==='string'&&/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value)
        ?value.replace(' ','T')+'+08:00':value);
      m.check(now!==null&&cutoff!==null&&now<cutoff,'PROSPECTIVE_CUTOFF');
      if(earliestCutoff===null||cutoff<earliestCutoff)earliestCutoff=cutoff;
    }
  }
  // The signed forecast uses millisecond deadlines. Round earlier to avoid a
  // commit slipping over a submillisecond sale boundary.
  return build(args,VERSION,earliestCutoff===null?null:new Date(Number(earliestCutoff/1000000n)).toISOString());
}

function build({packet,match,snapshot,trustRegistry,asOf},version,prospectiveCutoff=null){
  m.check(Buffer.byteLength(JSON.stringify({packet,match,snapshot}))<=8*1024*1024,'INPUT_BOUND');
  m.check(m.verifyPacket(packet,asOf).valid,'PACKET_INVALID');
  const input=quoteInput(match);m.check(input,'PROSPECTIVE_IDENTITY');
  input.sourceMatchId=String(input.sourceMatchId||'').replace(/^sporttery_/,'');
  input.eventVersion=input.eventVersion||input.kickoffTime;
  const endpoints=snapshot?.endpoints?.filter(e=>e.method==='current');m.check(endpoints?.length===1,'CURRENT_ENDPOINT');
  const identity=verifySignedCurrentEventIdentity(input,endpoints[0],{asOf,trustRegistry});m.check(identity,'SIGNED_EVENT');
  const rows=endpoints[0].payload.value.matchInfoList.flatMap(g=>g.subMatchList).filter(r=>String(r.matchId)===input.sourceMatchId);
  const leagueName=String(rows[0]?.leagueAllName||rows[0]?.leagueAbbName||'').trim();
  const leagueId=require('../../scripts/storedResultTeamIdentity.cjs').derivedTeamId(leagueName).replace(/^team_/,'league_');
  m.check(rows.length===1&&leagueName&&leagueId===match.leagueId,'SIGNED_LEAGUE');
  input.leagueId=leagueId;input.neutral=match.neutral;
  m.check(opening.assessOpening({businessDate:input.businessDate,asOf}).eligible,'BEFORE_OPENING');
  // Obtain the line only from the signed join. A display/frozen line is not a
  // current price observation. An unavailable HHAD leaves that market absent.
  const audit={};
  const joined=require('../../scripts/recommendationPlatform/liveOfficialHandicap.cjs').joinOfficialHandicap([input],snapshot,
    {now:Date.parse(asOf),trustRegistry,audit});
  input.handicapLine=audit.reasonCounts?.['hhad-applied']===1?Number(joined[0].handicapLine):null;
  const cutoffAt=prospectiveCutoff&&prospectiveCutoff<identity.saleCutoff?prospectiveCutoff:identity.saleCutoff;
  const forecast=m.forecast(packet,input,{asOf,cutoffAt,inputHash:m.hash({input,identity:identity.contentHash})});
  const codes=p=>({H:p['1'],D:p.X,A:p['2']});
  // The signed feed can carry lines outside the score model's supported range.
  // Only archived v1 comparisons used the HAD vector for an unsupported line.
  const {had,hhad,tailMass}=forecast.grid;
  const line=version===LEGACY_VERSION?input.handicapLine:hhad?.line;
  const handicapProbabilities=hhad?.probabilities ?? (version===LEGACY_VERSION?had:null);
  const grid={had:codes(had),hhad:{probabilities:handicapProbabilities&&codes(handicapProbabilities)},tailMass};
  const bound={input,cutoffTime:cutoffAt,event:{sourceMatchId:input.sourceMatchId,businessDate:input.businessDate}};
  const markets=pricesFor({forecast:{grid,asOf,event:{integerHandicap:line||0}},quoteSnapshot:snapshot,
    openingProjection:{version:opening.VERSION,businessDate:input.businessDate,openingAt:opening.openingAtForBusinessDate(input.businessDate)}},bound,asOf,trustRegistry);
  m.check(Object.values(markets).some(v=>v.quote),'NO_SIGNED_PRICE');
  const comparisons=Object.values(markets).map(v=>({market:v.market,handicapLine:v.handicapLine,quote:v.quote,options:v.options,reasons:v.reasons}));
  // Each market is evaluated separately. HAD model tendency is never replaced
  // by a larger HHAD marginal probability; the price screen remains research.
  const body={version,createdAt:asOf,businessDate:input.businessDate,
    id:'league-forecast-'+m.hash([forecast.event,packet.contentHash]),modelVersion:packet.version,
    modelHash:packet.contentHash,parametersHash:packet.parametersHash,forecastHash:forecast.contentHash,
    homeTeamName:input.homeTeamName,awayTeamName:input.awayTeamName,forecast,comparisons,
    scope:'trained-baseline-reference',formalEligible:false,optionalFactorsUsed:[],
    registryKey:m.KEY(packet.league),identityHash:identity.contentHash};
  return m.seal(body);
}
// Both append and unacknowledged pending records must reproduce today's policy.
function verify(record, inputs) {
  if (record?.version !== VERSION) return false;
  try {
    const expected = make({ ...inputs, asOf: record.createdAt });
    return m.hash(expected) === m.hash(record);
  } catch {
    return false;
  }
}

function forecastWindow(record, at) {
  const now = epochNanoseconds(at);
  const created = epochNanoseconds(record.createdAt);
  const cutoff = epochNanoseconds(record.forecast.cutoffAt);
  m.check(now !== null && created !== null && cutoff !== null
    && created < now && now < cutoff && now - created < 60000000000n, 'COMMIT_DEADLINE');
  return now;
}

function within(record, at) {
  const now = forecastWindow(record, at);
  // The calculator can close HHAD before the current endpoint closes HAD.
  for (const { quote } of record.comparisons) {
    if (quote === null) continue;
    const cutoff = epochNanoseconds(quote.cutoffTime);
    m.check(cutoff !== null && now < cutoff, 'COMMIT_DEADLINE');
  }
}

function readAcknowledged({ recordRow, ackRow }, { asOf, trustRegistry }) {
  const { verifyRow } = require('../../scripts/postgresPrivateModelArtifactStore.cjs');
  const saved = verifyRow(recordRow, recordRow?.artifact_key);
  const receipt = verifyRow(ackRow, saved.artifactKey + '-ack');
  const { contentHash, ...freeze } = saved.payload;
  const { contentHash: ackHash, ...ack } = receipt.payload;
  const { record, storedAt } = freeze;
  m.check(saved.artifactVersion === 'league-baseline-freeze-v1' && freeze.version === saved.artifactVersion
    && contentHash === m.hash(freeze) && freeze.createdAt === record.createdAt
    && /^league-forecast-[a-f0-9]{64}$/.test(saved.artifactKey) && record.id === saved.artifactKey, 'FREEZE_BINDING');
  m.check(receipt.artifactVersion === 'league-baseline-adoption-ack-v1' && ack.version === receipt.artifactVersion
    && ackHash === m.hash(ack) && ack.recordKey === record.id && ack.recordHash === record.contentHash
    && ack.storedSha256 === saved.payloadSha256 && ack.modelHash === record.modelHash
    && ack.parametersHash === record.parametersHash && ack.formalEligible === false, 'ACK_BINDING');

  const stored = epochNanoseconds(storedAt);
  const observed = epochNanoseconds(ack.observedAt);
  const readAt = epochNanoseconds(asOf);
  m.check(stored !== null && observed !== null && readAt !== null
    && stored <= observed && observed - stored <= 30000000000n && observed <= readAt
    && saved.generatedAt === new Date(record.createdAt).toISOString()
    && saved.updatedAt === new Date(storedAt).toISOString()
    && ack.createdAt === new Date(ack.observedAt).toISOString()
    && receipt.generatedAt === ack.createdAt && receipt.updatedAt === ack.createdAt, 'ACK_CLOCK');

  const inputs = { ...freeze.inputs, trustRegistry, asOf: record.createdAt };
  if (record.version === LEGACY_VERSION) {
    // Replay the original v1 clocks and derivation only for a bound, committed pair.
    forecastWindow(record, storedAt);
    forecastWindow(record, ack.observedAt);
    m.check(m.hash(build(inputs, LEGACY_VERSION)) === m.hash(record), 'FREEZE_REPLAY');
  } else {
    m.check(verify(record, inputs), 'FREEZE_REPLAY');
    within(record, storedAt);
    within(record, ack.observedAt);
  }
  return { record, observedAt: ack.observedAt, payloadSha256: saved.payloadSha256 };
}
module.exports={VERSION,make,verify,within,readAcknowledged};
