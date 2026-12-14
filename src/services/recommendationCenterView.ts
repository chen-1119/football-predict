import { parsePublishedReviewCoverage, type PublishedReviewCoverage } from './publishedReviewCoverage.ts';
import { modelIsFresh, overlapsComboEvent, validCoherentPrimary, type CoherentPrimary } from './coherentPrimarySelection.cjs';

export { publicationLifecycle, publicationLifecycleLabel } from './publishedRecommendationStatus.cjs';
export type Outcome = '1' | 'X' | '2';
export type ResultState = 'PENDING' | 'WON' | 'LOST' | 'VOID' | 'DISPUTED';
export interface HandicapAnalysis {
  version:'handicap-margin-v1'|'handicap-margin-v2'|'handicap-margin-v3'; market:'HHAD'; handicapLine:number; handicapLineText:string; tipCode:Outcome;
  scoreSupportPolicy?:'adaptive-tail-v1';
  tieBreakPolicy?:'stable-code-order';
  companionPolicyVersion?:'straight-conditioned-margin-v1'; probabilityBasis?:'conditional-on-straight-primary';
  rawProbabilities?:Record<Outcome,number>; companionRawProbabilities?:Record<Outcome,number>; probabilities:Record<Outcome,number>; modelProbability:number; modelGap:number; exactMargin:number; exactMarginProbability:number;
  overallProbabilities?:Record<Outcome,number>; overallTipCode?:Outcome; overallModelProbability?:number;
  straightProbabilities?:Record<Outcome,number>; distributionBasis?:string;
  coverProbability:number; landOnLineProbability:number; failCoverProbability:number; straightTipCode:Outcome|null; relation:string;
  lambdas:{home:number;away:number;source:string}; calibration:'unvalidated';
  marketReference?:{source:string;observedAt:string;selectedOdds:number;selectedProbability:number;aligned:boolean;odds?:Record<Outcome,number>}|null;
  historicalCalibration?:{version:string;applied:boolean;profileHash?:string|null;key?:string|null;reason?:string|null;weight?:number|null;metrics?:{rawBrier?:number;calibratedBrier?:number;rawHitRate?:number;calibratedHitRate?:number}|null}|null;
}
export interface HadDirectionSelection {
  version:'had-direction-selection-v1'|'had-direction-selection-v2'; mode:'model-leader'|'market-edge-override';
  category:'favorite-leader'|'draw-leader'|'nonfavorite-leader'|'balanced-draw'|'upset-signal';
  tipCode:Outcome; modelLeaderCode:Outcome; marketFavoriteCodes:Outcome[];
  marketRole:'favorite'|'draw'|'nonfavorite'; validation:'prospective-guarded-unvalidated';
  selected:{code:Outcome;modelProbability:number;marketProbability:number;odds:number;probabilityEdge:number;expectedValue:number;leaderDeficit:number;edgeAdvantage:number;expectedValueAdvantage:number};
}
export interface Decision {
  decisionId:string; sourceMatchId:string; matchId:string; eventVersion:string; businessDate:string;
  publishedAt:string; cutoffTime:string; kickoffTime:string; homeTeamName:string; awayTeamName:string;
  matchNo:string|null; tipCode:Outcome; odds:number; probabilities:Record<Outcome,number>;
  modelProbability:number; modelGeneratedAt:string; quoteObservedAt:string; recordHash:string; quoteSource?:string|null; quoteOdds?:Record<Outcome,number>;
  handicapAnalysis?:HandicapAnalysis|null;
  directionSelection?:HadDirectionSelection|null;
  primaryPickPolicyVersion?:'independent-market-primary-v1'|'coherent-market-primary-v1';
  coherentPrimary?:CoherentPrimary;
  supplementaryResearch?:SupplementaryResearch|null;
}
export interface SupplementaryResearch {
  version:'supplementary-research-v1'|'supplementary-research-v2';contentHash:string;researchOnly:true;
  exactScore:{home:number;away:number;label:string;probability:number};
  totalGoals:{label:string;probability:number;distribution:PublishedTotalGoals[]};
}
export interface SupplementaryResult {state:ResultState;actual?:string;score?:string|null;resultEventId?:string|null}
export interface SupplementarySummary {exactScore:Summary;totalGoals:Summary;excludedWithoutFrozenPicks:number}
export interface Settlement { state:ResultState; score?:string|null; actual?:Outcome; resultEventId?:string|null; legs?:Array<{decisionId:string;selectionId?:string;state:ResultState;score?:string|null}> }
export interface SelectionQuality {version:'recommendation-selection-quality-v1'|'recommendation-selection-quality-v2';assessmentBasis?:'coherent-primary-anchor-v1';assessedMarket?:'HAD'|'HHAD';status:'watch'|'reference-qualified';qualified:boolean;reasons:string[];samples:{elo:{home:number|null;away:number|null};form:{home:number|null;away:number|null}}|null;probabilityLead:number|null;marketProbability:number|null;modelMarketGap:number|null;expectedValue:number|null;marketFavorite:boolean;directionSelectionMode?:'model-leader'|'market-edge-override';marketRole?:'favorite'|'draw'|'nonfavorite'|null;crossTrack?:{referenceTipCode:Outcome;referenceRecordedAt:string;knownAtPublication:boolean}}
export interface PublishedScore {home:number;away:number;label:string;probability:number;hadCode:Outcome;hhadCode:Outcome|null}
export interface PublishedTotalGoals {label:string;probability:number}
export interface PublishedScores {status:'available'|'unavailable';version:'published-score-distribution-v1';decisionId:string;recordHash:string;topScores:PublishedScore[];alignedScores:PublishedScore[];totalGoals?:PublishedTotalGoals[]}
export interface OutcomeCategoryResearch {
  version:'outcome-category-research-v1';decisionId:string;recordHash:string;researchOnly:true;formalPromotionEligible:false;
  category:'strong-favorite'|'balanced-draw'|'upset-signal'|'watch';candidateCode:Outcome|null;
  modelLeaderCode?:Outcome;marketFavoriteCode?:Outcome;researchQualified:boolean;reasons:string[];evidenceCodes:string[];
  outcomes:Array<{code:Outcome;modelProbability:number;fairMarketProbability:number;odds:number;probabilityEdge:number;expectedValue:number;modelRank:number;marketRank:number}>;
}
export function directionSelectionLabel(selection:HadDirectionSelection|null|undefined,zh:boolean):string{
  if(!selection)return zh?'模型首选':'Model leader';
  if(selection.mode==='market-edge-override')return selection.category==='balanced-draw'
    ?(zh?'价值平局':'Value draw'):(zh?'非热门信号':'Nonfavorite signal');
  if(selection.marketRole==='draw')return zh?'模型平局首选':'Model draw leader';
  if(selection.marketRole==='nonfavorite')return zh?'模型非热门首选':'Model nonfavorite leader';
  return zh?'模型首选':'Model leader';
}

export function outcomeCategoryLabel(category:OutcomeCategoryResearch['category'],zh:boolean):string{
  const labels={
    'strong-favorite':zh?'热门走势':'Favorite tendency',
    'balanced-draw':zh?'均势防平':'Balanced draw',
    'upset-signal':zh?'非热门方向':'Nonfavorite signal',
    watch:zh?'暂无明确分类':'No clear category',
  };
  return labels[category];
}
export function outcomeResearchFavoriteValueWarning(research:OutcomeCategoryResearch,zh:boolean):string|null{
  if(research.category!=='strong-favorite'||research.researchQualified)return null;
  const candidate=research.outcomes.find(row=>row.code===research.candidateCode);
  if(!candidate)return null;
  if(candidate.expectedValue<0)return zh?'热门倾向，但模型估值为负，仅供观察':'Favorite tendency, but negative model EV; observation only';
  if(candidate.probabilityEdge<0.015||candidate.expectedValue<0.025)
    return zh?'热门倾向，但当前 SP 的价格优势不足，仅供观察':'Favorite tendency, but the current SP lacks sufficient price value; observation only';
  return null;
}
export function outcomeResearchReasonLabel(reason:string,zh:boolean):string{
  const labels:Record<string,[string,string]>={
    'input-evidence-unavailable':['缺少绑定的模型输入证据','Bound model inputs unavailable'],
    'input-arithmetic-unverified':['模型输入算术未核验','Model input arithmetic unverified'],
    'team-samples-insufficient':['球队历史样本不足','Insufficient team history'],
    'selection-quality-mismatch':['发布质量状态不一致','Published quality status mismatch'],
    'official-had-quote-unverified':['官方胜平负 SP 未核验','Official 1X2 SP unverified'],
    'quote-stale':['SP 超过15分钟有效期','SP older than the 15-minute limit'],
    'cross-track-direction-conflict':['同场其他已核验方向冲突','Conflict with another verified direction'],
    'category-holdout-unvalidated':['平局／非热门分类尚未通过独立验证','Draw or nonfavorite category lacks independent validation'],
    'no-category-signal':['三方向均未形成合格分类','No outcome meets category rules'],
    'price-edge-insufficient':['相对去水市场优势不足','Edge over de-vigged market insufficient'],
    'expected-value-insufficient':['模型概率乘 SP 的估值不足','Model probability × SP value insufficient'],
  };
  return (labels[reason]??[reason,reason])[zh?0:1];
}
export interface StrategyAssessment {
  version:'evidence-price-recommendation-v1';id:string;contentHash:string;asOf:string;
  decisionId:string;decisionRecordHash:string;scope:'shadow-reference-only';
  selectionStatus:'observation'|'research-value-candidates'|'unavailable';reasons:string[];
  formalEligible:false;primary:null;companion:null;calibration:{status:'unavailable'|'unverified'};
  candidates:Array<{id:string;market:'HAD'|'HHAD';tipCode:Outcome;modelProbability:number|null;modelExpectedValue:number|null;researchValueEligible:boolean;reasons:string[];risks:string[]}>;
}
export interface SingleRow { decision:Decision; settlement:Settlement; handicapSettlement?:Settlement|null;selectionQuality?:SelectionQuality|null;strategyAssessment?:StrategyAssessment|null;scoreDistribution?:PublishedScores|null;outcomeResearch?:OutcomeCategoryResearch|null;supplementarySettlement?:{exactScore:SupplementaryResult;totalGoals:SupplementaryResult}|null }
export function boundOfficialHandicapSp(analysis:HandicapAnalysis|null|undefined,direction:Outcome|null|undefined):number|null{
  const quote=analysis?.marketReference;
  if(!direction||quote?.source!=='sporttery:HHAD')return null;
  const value=quote.odds?.[direction]??(direction===analysis?.tipCode?quote.selectedOdds:null);
  return typeof value==='number'&&Number.isFinite(value)&&value>1?value:null;
}
// Count every published direction for the match day, including watch rows. A
// qualified-only UI filter must not make a concentrated slate look diversified.
export function sameDirectionConcentration(rows:SingleRow[]):{count:number;direction:Outcome}|null{
  if(rows.length<3)return null;
  const direction=rows[0].decision.tipCode;
  return rows.every(row=>row.decision.tipCode===direction)?{count:rows.length,direction}:null;
}
export interface ComboSelection {
  version:'combo-selection-v1'; selectionId:string; decisionId:string; decisionRecordHash:string; recordHash:string;
  market:'HAD'|'HHAD'; handicapLine:number; tipCode:Outcome; odds:number; modelProbability:number;
  probabilityBasis:'unconditional'; probabilities:Record<Outcome,number>; quoteOdds:Record<Outcome,number>; quoteObservedAt:string; quoteSource:string;
}
export interface Combo { version:'unified-combo-v1'|'unified-combo-v2'|'unified-combo-v3'; id:string; businessDate:string; size:2|3; totalOdds:number; rawTotalOdds:number; legs:Decision[]; decisionIds:string[]; selections?:ComboSelection[];selectionIds?:string[]; freezeAt:string; frozenAt?:string; generatedAt:string }
export interface ComboRow { combo:Combo; settlement:Settlement; currentAdvisory?:Array<{decisionId:string;referenceTipCode:Outcome;referenceRecordedAt:string;knownAtFreeze:boolean}> }
export interface DualResearchV2Row {
  version:'dual-choice-research-v2';id:string;sourceMatchId:string;matchId:string;eventVersion:string;businessDate:string;
  homeTeamName:string;awayTeamName:string;recordedAt:string;cutoffAt:string;recordHash:string;
  researchOnly:true;formalPromotion:false;totalStake:2;unionProbability:number;
  selections:Array<{market:'HAD'|'HHAD';tipCode:Outcome;handicapLine:number;odds:number;modelProbability:number;quoteObservedAt:string}>;
  settlement:{state:ResultState;grossReturn:number|null;netProfit:number|null;resultEventId:string|null};
}
export interface Summary { published:number;settled:number;won:number;lost:number;pending:number;void:number;disputed:number;hitRate:number|null;brier?:number|null;logLoss?:number|null;marketBrier?:number|null }
export interface HandicapBreakdown {coherentPrimaryV1?:Summary;independentPrimaryV1?:Summary;standaloneV1:Summary;companionV2All:Summary;companionV2WhenHadWon:Summary;companionV2BothWon:Summary;companionV3All?:Summary;companionV3WhenHadWon?:Summary;companionV3BothWon?:Summary}
export interface Lane {status:'ok'|'error';lastSuccessAt?:string;lastAttemptAt:string;errorCode?:string|null;inputAsOf?:string;candidateCount?:number;eligibleCount?:number;bindingFailures?:number;referenceCount?:number;watchCount?:number}
export interface ModelQualityCohort {settled:number;won:number;hitRate:number|null;brier:number|null;marketBrier:number|null;logLoss:number|null;marketLogLoss:number|null;flatStakeNetUnits:number|null;flatStakeRoi:number|null;independentMatchDays:number}
export interface HitRateTargetCohort {
  published:number;settled:number;won:number;pending:number;void:number;disputed:number;excludedSettlements:number;
  pendingFromPastBusinessDays:number;pendingPastBusinessDays:number;independentMatchDays:number;hitRate:number|null;
  hitRateInterval95:{lower:number;upper:number}|null;numericTargetReached:boolean|null;sampleSufficient:boolean;evidenceSufficient:boolean;blockers:string[];
}
export interface HitRateTarget {
  targetHitRate:number;minimumSettled:number;minimumMatchDays:number;asOfBusinessDate:string;formalPromotion:false;
  byModelVersion:Array<{modelVersion:string;overall:HitRateTargetCohort;windows:Record<'last7'|'last30',HitRateTargetCohort&{from:string;through:string}>}>;
}
export interface ModelQualityReport {independentMatchDays:number;settled:number;won:number;hitRate:number|null;marketTopHitRate:number|null;brier:number|null;marketBrier:number|null;logLoss:number|null;marketLogLoss:number|null;blockers:string[];minimumSettled:number;minimumMatchDays:number;bySpBucket?:Record<string,ModelQualityCohort>;byModelPriceSignal?:Record<string,ModelQualityCohort>;byDirectionSelectionMode?:Record<string,ModelQualityCohort>;byMarketRole?:Record<string,ModelQualityCohort>;hitRateTarget?:HitRateTarget}
export interface HandicapCalibrationGroup {
  key:string;rows:number;active:boolean;reason:string;bias:Record<Outcome,number>;meanRaw:Record<Outcome,number>;actualShare:Record<Outcome,number>;
  metrics?:{holdout?:number;rawBrier?:number;calibratedBrier?:number;rawLogLoss?:number;calibratedLogLoss?:number;rawHitRate?:number;calibratedHitRate?:number}|null;
}
export interface HandicapCalibrationProfile {version:string;profileHash:string;sampleRows:number;groups:Record<string,HandicapCalibrationGroup>}
export interface DayCoverageData {
  version:'recommendation-day-coverage-v1';businessDate:string;targetCount:number;publishableCount:number;qualifiedCount:number;unqualifiedCount:number;
  coverageRatio:number|null;updatedAt:string;missingTotal:number;hasMore:boolean;
  missing:Array<{matchId:string|null;sourceMatchId:string|null;homeTeamName:string;awayTeamName:string;reasonCode:string;reasonText:string}>;
}
export interface PrdPaperDirection {
  version:'prd-paper-direction-view-v1';id:string;recordHash:string;contentHash:string;businessDate:string;
  sourceMatchId:string;eventVersion:string;homeTeamId:string;awayTeamId:string;homeTeamName:string;awayTeamName:string;
  decidedAt:string;createdAt:string;cutoffAt:string;forecastAsOf:string;decisionPriceAsOf:string|null;modelHash:string;forecastHash:string;
  paperArtifactHash:string;acknowledgementHash:string;paperCommitObservedAt:string;
  formalEligible:false;productionEligible:false;primary:null;companion:null;modelValidation:'uncalibrated';
  selectionStatus:'paper-primary'|'watch-ev-tie'|'watch-no-eligible-option';
  paperPrimary:null|{market:'HAD'|'HHAD';tipCode:Outcome;handicapLine:number;probability:number;sp:number;marketProbability:number;edge:number;expectedValue:number;quoteReceivedAt:string;quoteRequestedAt:string;quoteHash:string};
  reasons:string[];
}
export interface PrdPaperDirectionsData {
  version:'prd-paper-pipeline-view-v1';businessDate:string;updatedAt:string;status:'awaiting-inputs'|'blocked'|'paper-recorded';
  records:PrdPaperDirection[];blockedCount:number;truncated:boolean;formalEligible:false;formalStrategyChanged:false;
  requestedStrategy:'prd-paper-recommendation-v1';activeFormalStrategy:null;legacyReferenceStrategy:'coherent-market-primary-v1';reasons:string[];
}
export interface RecommendationCenterData {
  strategySwitch?:{version:'trained-strategy-switch-v1';activeReferenceStrategy:'league-trained-baseline-v1';legacyPublicationEnabled:false;legacyFallbackEnabled:false;formalEligible:false;modelAdoptionCount:number};
  version:'recommendation-center-v1';updatedAt:string;businessDate:string;inputAsOf:string|null;resultAsOf:string|null;
  lanes:Partial<Record<'publish'|'combos'|'settlement'|'view',Lane>>;
  current:SingleRow[];previews:Combo[];todayCombos:ComboRow[];overlapDecisionIds:string[];
  todayDualResearch?:DualResearchV2Row[];
  review:{singles:SingleRow[];combos:ComboRow[];limit:number;statistics:{single:Summary;supplementary?:SupplementarySummary;qualifiedSingle?:Summary;handicap?:Summary;handicapBreakdown?:HandicapBreakdown;two:Summary;three:Summary};qualityReport?:ModelQualityReport;handicapCalibration?:HandicapCalibrationProfile;definition:string};
  excludedCorruptRecords:number;modelValidation:'unvalidated';
  coverage?:DayCoverageData;
  prdPaper?:PrdPaperDirectionsData;
  leagueBaseline?:LeagueBaselineDirections;
  reviewedAnalysis?:ReviewedAnalysis;
  reviewedRevisions?:ReviewedRevisions;
  reviewedAnalysisHistory?:ReviewedAnalysis;
  reviewedRevisionsHistory?:ReviewedRevisions;
  dailyBulletin?:DailyBulletin;
  publishedCoverage?:PublishedReviewCoverage;
}
export interface LeagueBaselineDirection {
 sourceMatchId:string;eventVersion:string;homeTeamId:string;awayTeamId:string;
 id:string;homeTeamName:string;awayTeamName:string;createdAt:string;cutoffAt:string;
 modelVersion:string;modelHash:string;parametersHash:string;direction:Outcome|null;
 recordHash:string;forecastHash:string;formalEligible:false;
 frozenHadQuote:{sp:number;receivedAt:string;receiptHash:string}|null;
 had:Record<Outcome,number>;scoreTop3:Array<{home:number;away:number;probability:number}>;
}
export interface ReviewedAnalysisRecord {
 eventId:string;eventVersion:string;businessDate:string;matchNum:string;homeTeamId:string;awayTeamId:string;
 homeTeamName:string;awayTeamName:string;market:'HAD'|'HHAD';handicap?:number;selection:'h'|'d'|'a';sp:number;originalSp:number;
 scores:number[][];confidence:'高'|'中'|'低';reason:string;analysisUrl:string;limitations:string[];cutoffAt:string;quoteObservedAt:string;
 evidence?:{hashes:string[];observedAt:string;missing:string[];verification:'official-single-source'};
 research?:{version:'evidence-first-editorial-v1';evidenceHash:string;directionHash:string;chosenAt:string;assessmentHash:string;coreComplete:boolean;availabilityComplete:boolean;lineupsConfirmed:boolean;comboPolicy:'dual-core-current-availability-v1';sourceCount:number;verification:'human-reviewed-literal-evidence'};
 comboEligible?:boolean;marketBaseline?:{kind:'normalized-inverse-sp';market:'HAD'|'HHAD';handicap:number|null;probabilities:{h:number;d:number;a:number}};
 review?:{revision:number;publishedAt:string;original:ReviewedAnalysisRecord;settlement:Settlement};
}
export interface ReviewedSingleRevision {key:string;revision:number;payloadSha256:string;previousRevisionHash:string|null;eventId:string;publishedAt:string;commitObservedAt:string;decision:ReviewedAnalysisRecord;settlement:Settlement}
export interface ReviewedComboRevision {key:string;revision:number;payloadSha256:string;previousRevisionHash:string|null;publishedAt:string;commitObservedAt:string;combo:ReviewedAnalysisCombo;decisions:ReviewedAnalysisRecord[];frozen:boolean;settlement:Settlement}
export interface ReviewedRevisions {state:'verified'|'unavailable';singles:ReviewedSingleRevision[];combos:ReviewedComboRevision[];pending:number}
export interface ReviewedAnalysisCombo {band:number;product:number|null;confidence:'高'|'中'|'低'|null;
 legs:Array<{eventId:string;matchNum:string;market:'HAD'|'HHAD';handicap?:number;selection:'h'|'d'|'a';sp:number}>}
export interface ReviewedAnalysis {businessDate:string;updatedAt:string;createdAt?:string;publicationHash?:string;records:ReviewedAnalysisRecord[];
 combos:ReviewedAnalysisCombo[];threeCombos:ReviewedAnalysisCombo[];comboFreeze?:Array<{size:number;band:number;frozen:boolean}>;comboArchive?:{observedAt:string;view:ReviewedAnalysis;firstVersion?:{suppliedAt:string;combos:ReviewedAnalysisCombo[]}}}
function reviewedPriceProduct(prices:number[]):number{
 let coefficient=1n,scale=0;
 for(const price of prices){
  const [decimal,exponent='0']=price.toString().split('e'),[whole,fraction='']=decimal.split('.');
  coefficient*=BigInt(whole+fraction);scale+=fraction.length-Number(exponent);
 }
 return Number(`${coefficient}e${-scale}`);
}
function reviewedResearchSingleHash(value:Record<string,unknown>):string{
 const {publicationCreatedAt,publicationCommitObservedAt,...core}=value;void publicationCreatedAt;void publicationCommitObservedAt;
 return prdPaperPublicHash(core);
}
export function parseReviewedRevisions(value:unknown,rawAnalysis:unknown,original:ReviewedAnalysis,updatedAt:string):ReviewedRevisions{
 const v=object(value),day=original.businessDate,raw=list(object(rawAnalysis).records);
 if(v.version!=='reviewed-revisions-view-v1'||v.businessDate!==day||v.updatedAt!==updatedAt)throw Error('Review versions identity');
 if(v.state==='unavailable')return {state:'unavailable',singles:[],combos:[],pending:0};
 const {contentHash,...body}=v;
 if(v.state!=='verified'||paperHex(contentHash)!==boundedPublicHash(body,35*1024,512*1024)||v.originalPublicationHash!==original.publicationHash
  ||v.originalSettlementPreserved!==true||v.independentEventIncrement!==0||v.formalEligible!==false||v.modelAdoption!==false)throw Error('Review versions seal');
 const pending=list(v.pending);if(pending.length>608||list(v.singles).length>512||list(v.combos).length>96)throw Error('Review versions bound');
 const meta=(x:Obj)=>{
  const revision=number(x.revision),publishedAt=paperClock(x.publishedAt),ack=paperClock(x.commitObservedAt);
  if(!Number.isSafeInteger(revision)||revision<1||revision>16||publishedAt.ns>=ack.ns||ack.ns>paperClock(updatedAt).ns
   ||x.originalSettlementPreserved!==true||x.independentEventIncrement!==0)throw Error('Review version clock');
  const previousRevisionHash=x.previousRevisionHash===null?null:paperHex(x.previousRevisionHash);
  if((revision===1)!==(previousRevisionHash===null))throw Error('Review predecessor');
  paperHex(x.ackSha256);
  return {key:paperText(x.key,160),revision,payloadSha256:paperHex(x.payloadSha256),previousRevisionHash,publishedAt:publishedAt.text,commitObservedAt:ack.text};
 };
 const decision=(rawDecision:unknown,m:ReturnType<typeof meta>)=>{
  const r=object(rawDecision),first=original.records.find(d=>d.eventId===r.eventId);
  if(!first||['eventVersion','businessDate','homeTeamId','awayTeamId','homeTeamName','awayTeamName','matchNum'].some(k=>r[k]!==first[k as keyof ReviewedAnalysisRecord])||(first.research&&r.strategy!=='evidence-first-editorial-v1'))throw Error('Review event changed');
  const envelope={version:'reviewed-analysis-view-v1',businessDate:day,createdAt:m.publishedAt,commitObservedAt:m.commitObservedAt,updatedAt,
   publicationHash:m.payloadSha256,records:[r],combos:[],threeCombos:[],formalEligible:false};
  return parseReviewedAnalysis({...envelope,contentHash:reviewedAnalysisPublicHash(envelope)},day,updatedAt).records[0];
 };
 const singles=list(v.singles).map(x=>{
  const s=object(x),m=meta(s),d=decision(s.decision,m),first=object(raw.find(x=>object(x).eventId===d.eventId));
  const {publicationCreatedAt,publicationCommitObservedAt,...core}=first;void publicationCreatedAt;void publicationCommitObservedAt;
  if(s.eventId!==d.eventId||paperHex(s.originalDecisionHash)!==prdPaperPublicHash(core)
   ||m.key!==`reviewed-single-${day}-${d.eventId}-v${String(m.revision).padStart(2,'0')}`)throw Error('Review original binding');
  return {...m,eventId:d.eventId,decision:d,settlement:settlement(s.settlement)};
 });
 const combos=list(v.combos).map(x=>{
  const s=object(x),m=meta(s),ds=list(s.decisions).map(d=>decision(d,m)),c=object(s.combo),old=object(s.originalCombo),band=number(c.band);
  if(![2,3].includes(ds.length)||new Set(ds.map(d=>d.eventId)).size!==ds.length||![2.5,5,10].includes(band)||band!==old.band)throw Error('Review combo size');
  const bind=(value:Obj,records:ReviewedAnalysisRecord[])=>{
   const legs=list(value.legs);if(legs.length!==records.length)throw Error('Review combo legs');
   return legs.map((l,i)=>{const leg=object(l),d=records[i];
    if(leg.eventId!==d.eventId||leg.matchNum!==d.matchNum||leg.market!==d.market||leg.selection!==d.selection||leg.sp!==d.sp||(leg.handicap??null)!==(d.handicap??null))throw Error('Review combo leg changed');
    return {eventId:d.eventId,matchNum:d.matchNum,market:d.market,...(d.market==='HHAD'?{handicap:d.handicap}:{}),selection:d.selection,sp:d.sp};});
  };
  const legs=bind(c,ds),originals=ds.map(d=>original.records.find(r=>r.eventId===d.eventId)!);bind(old,originals);
  if(ds.some(record=>record.research)){
   if(c.strategy!=='evidence-first-editorial-v1'||c.source!=='frozen-reviewed-singles'||c.modelProbability!==null||c.expectedValue!==null||c.formalEligible!==false
    ||ds.some(record=>record.comboEligible!==true||!record.research?.coreComplete||!record.research.availabilityComplete||record.confidence==='低'))throw Error('Review research combo binding');
   for(const [index,leg]of list(c.legs).map(object).entries()){
    const rawDecision=object(list(s.decisions)[index]);if(paperHex(leg.singleHash)!==reviewedResearchSingleHash(rawDecision)||paperHex(leg.quoteHash)!==paperHex(rawDecision.quoteHash))throw Error('Review research combo binding');
   }
  }
  if(number(c.product)!==reviewedPriceProduct(ds.map(d=>d.sp))||number(c.product)<band||number(old.product)!==reviewedPriceProduct(originals.map(d=>d.sp)))throw Error('Review combo product');
  if(typeof s.frozen!=='boolean'||originals.some(d=>paperClock(updatedAt).ns>=paperClock(d.eventVersion).ns)&&s.frozen!==true
   ||m.key!==`reviewed-combo-${day}-${prdPaperPublicHash({size:ds.length,band,eventIds:ds.map(d=>d.eventId).sort()})}-v${String(m.revision).padStart(2,'0')}`)throw Error('Review combo identity');
  paperHex(s.baseArchiveSha256);if(!/^reviewed-combo-view-\d{4}-\d{2}-\d{2}-[a-f0-9]{64}$/.test(String(s.baseArchiveKey)))throw Error('Review combo source');
  return {...m,decisions:ds,combo:{band,legs,product:number(c.product),confidence:c.confidence as '高'|'中'|'低'},frozen:s.frozen,settlement:settlement(s.settlement)};
 });
 for(const rows of [singles,combos] as Array<Array<ReturnType<typeof meta>>>){
  const groups=new Map<string,Array<ReturnType<typeof meta>>>();
  for(const row of rows){const key=row.key.replace(/-v\d\d$/,'');const group=groups.get(key)??[];group.push(row);groups.set(key,group);}
  for(const group of groups.values()){group.sort((a,b)=>a.revision-b.revision);for(let i=0;i<group.length;i++)if(group[i].revision!==i+1
   ||i>0&&(group[i].previousRevisionHash!==group[i-1].payloadSha256||paperClock(group[i].publishedAt).ns<=paperClock(group[i-1].commitObservedAt).ns))throw Error('Review version chain');}
 }
 for(const single of singles){const previous=singles.find(row=>row.eventId===single.eventId&&row.revision===single.revision-1);if(previous?.decision.research&&!single.decision.research)throw Error('Review research downgrade');}
 for(const combo of combos){const previous=combos.find(row=>row.key.replace(/-v\d\d$/,'')===combo.key.replace(/-v\d\d$/,'')&&row.revision===combo.revision-1);if(previous?.decisions.some(record=>record.research)&&combo.decisions.some(record=>!record.research))throw Error('Review research downgrade');}
 return {state:'verified',singles,combos,pending:pending.length};
}
export function parseReviewedAnalysis(value:unknown,businessDate:string,updatedAt:string,allowComboArchive=false):ReviewedAnalysis{
 const v=object(value),rows=list(v.records),combos=list(v.combos),threeCombos=Object.hasOwn(v,'threeCombos')?list(v.threeCombos):[];
 if(Object.hasOwn(v,'comboArchive')&&!allowComboArchive)throw Error('Reviewed combo archive scope');
 if(v.version!=='reviewed-analysis-view-v1'||v.businessDate!==businessDate||v.updatedAt!==updatedAt||v.formalEligible!==false||rows.length>32||combos.length>3||threeCombos.length>3)throw Error('Reviewed analysis envelope');
 if(!rows.length){if(combos.length||threeCombos.length)throw Error('Reviewed analysis empty');return {businessDate,updatedAt,records:[],combos:[],threeCombos:[]};}
 const {contentHash,...body}=v;
 if(paperHex(contentHash)!==reviewedAnalysisPublicHash(body)||paperClock(v.createdAt).ns>=paperClock(v.commitObservedAt).ns||paperClock(v.commitObservedAt).ns>paperClock(updatedAt).ns)throw Error('Reviewed analysis seal');
 const freezes=Object.hasOwn(v,'comboFreeze')?list(v.comboFreeze).map(object):[];
 if(freezes.length>6||Object.hasOwn(v,'comboFreeze')!==(v.comboFreezePolicy==='persisted-original-groups-v1')||new Set(freezes.map(f=>f.size+'/'+f.band)).size!==freezes.length)throw Error('Reviewed frozen groups');
 for(const f of freezes){paperKeys(f,['size','band','sourceArchiveKey','sourceArchiveSha256','observedAt','originalComboHash','frozen']);
  if(![2,3].includes(number(f.size))||![2.5,5,10].includes(number(f.band))||typeof f.frozen!=='boolean'
   ||!new RegExp('^reviewed-combo-view-'+businessDate+'-[a-f0-9]{64}$').test(String(f.sourceArchiveKey))
   ||paperClock(f.observedAt).ns>paperClock(updatedAt).ns)throw Error('Reviewed frozen source');paperHex(f.sourceArchiveSha256);paperHex(f.originalComboHash);}
 const ids=new Set<string>();
 const records=rows.map(x=>{
  const r=object(x),eventId=paperText(r.eventId,20),selection=r.selection;
  if(!/^\d+$/.test(eventId)||ids.has(eventId)||!['h','d','a'].includes(String(selection))||r.businessDate!==businessDate||!['HAD','HHAD'].includes(String(r.market))||r.publicationMethod!=='reviewed-editorial'||r.formalEligible!==false||r.modelProbability!==null||r.modelVersion!==null)throw Error('Reviewed analysis record');ids.add(eventId);
  const handicap=r.market==='HHAD'?number(r.handicap):0;
  if((r.market==='HHAD'&&(!Number.isSafeInteger(handicap)||handicap===0||Math.abs(handicap)>12))||(r.market==='HAD'&&r.handicap!=null))throw Error('Reviewed handicap line');
  const cutoffAt=paperClock(r.cutoffAt).text,eventVersion=paperClock(r.eventVersion).text;
  const created=paperClock(r.publicationCreatedAt??v.createdAt),committed=paperClock(r.publicationCommitObservedAt??v.commitObservedAt);
  if(Object.hasOwn(r,'publicationCreatedAt')!==Object.hasOwn(r,'publicationCommitObservedAt')||created.ns>=committed.ns||committed.ns>paperClock(v.commitObservedAt).ns
   ||committed.ns>=paperClock(cutoffAt).ns||paperClock(cutoffAt).ns>paperClock(eventVersion).ns||paperClock(r.quoteObservedAt).ns>created.ns)throw Error('Reviewed analysis clock');
  const sp=number(r.sp),originalSp=number(r.originalSp),scores=list(r.scores).map(x=>list(x).map(number));
  if(sp<=1||originalSp<=1||scores.length!==2||scores.some(s=>s.length!==2||s.some(n=>!Number.isInteger(n)||n<0||n>15)||(s[0]+handicap===s[1]?'d':s[0]+handicap>s[1]?'h':'a')!==selection)||!['高','中','低'].includes(String(r.confidence)))throw Error('Reviewed analysis scores');
  const analysisUrl=paperText(r.analysisUrl,2000),url=new URL(analysisUrl);if(url.protocol!=='https:'||url.username||url.password)throw Error('Reviewed analysis URL');
  let evidence:ReviewedAnalysisRecord['evidence'];
  let research:ReviewedAnalysisRecord['research'],marketBaseline:ReviewedAnalysisRecord['marketBaseline'],comboEligible:boolean|undefined;
  if(['research','strategy','marketBaseline','comboEligible'].some(key=>Object.hasOwn(r,key))){
   const detail=object(r.research),baseline=object(r.marketBaseline),probabilities=object(baseline.probabilities);
   paperKeys(detail,['version','evidenceHash','directionHash','chosenAt','assessmentHash','coreComplete','availabilityComplete','lineupsConfirmed','comboPolicy','sourceCount','verification']);
   paperKeys(baseline,['kind','market','handicap','probabilities']);paperKeys(probabilities,['h','d','a']);
   const chosenAt=paperClock(detail.chosenAt).text,sourceCount=number(detail.sourceCount),chance={h:number(probabilities.h),d:number(probabilities.d),a:number(probabilities.a)};
   if(r.strategy!=='evidence-first-editorial-v1'||detail.version!==r.strategy||detail.verification!=='human-reviewed-literal-evidence'
    ||detail.comboPolicy!=='dual-core-current-availability-v1'||!Number.isSafeInteger(sourceCount)||sourceCount<2||sourceCount>16
    ||['coreComplete','availabilityComplete','lineupsConfirmed'].some(key=>typeof detail[key]!=='boolean')||typeof r.comboEligible!=='boolean'
    ||r.expectedValue!==null||paperClock(chosenAt).ns>paperClock(r.quoteObservedAt).ns
    ||((detail.coreComplete!==true||detail.availabilityComplete!==true)&&r.confidence!=='低')
    ||(r.comboEligible&&(detail.coreComplete!==true||detail.availabilityComplete!==true||r.confidence==='低'))
    ||baseline.kind!=='normalized-inverse-sp'||baseline.market!==r.market||baseline.handicap!==(r.market==='HHAD'?handicap:null)
    ||Object.values(chance).some(value=>value<=0||value>=1)||Math.abs(chance.h+chance.d+chance.a-1)>1e-10)throw Error('Reviewed research binding');
   research={version:'evidence-first-editorial-v1',evidenceHash:paperHex(detail.evidenceHash),directionHash:paperHex(detail.directionHash),chosenAt,
    assessmentHash:paperHex(detail.assessmentHash),coreComplete:detail.coreComplete as boolean,availabilityComplete:detail.availabilityComplete as boolean,
    lineupsConfirmed:detail.lineupsConfirmed as boolean,comboPolicy:'dual-core-current-availability-v1',sourceCount,verification:'human-reviewed-literal-evidence'};
   marketBaseline={kind:'normalized-inverse-sp',market:r.market as 'HAD'|'HHAD',handicap:r.market==='HHAD'?handicap:null,probabilities:chance};comboEligible=r.comboEligible;
  }
  if(Object.hasOwn(r,'evidenceAdoption')){const e=object(r.evidenceAdoption),{contentHash:eh,...eb}=e,ev=object(e.event),hashes=list(e.evidenceHashes).map(paperHex);
   if(paperHex(eh)!==prdPaperPublicHash(eb)||e.version!=='team-evidence-adoption-view-v1'||!paperHex(e.adoptionHash)||e.verification!=='official-single-source'
    ||e.secondIndependentSourceVerified!==false||e.formalEligible!==false||list(e.probabilityFactorsUsed).length||r.confidence!=='低'
    ||ev.sourceMatchId!==eventId||ev.eventVersion!==eventVersion||ev.businessDate!==businessDate||ev.homeTeamId!==r.homeTeamId||ev.awayTeamId!==r.awayTeamId
    ||hashes.length<1||hashes.length>4||JSON.stringify(hashes)!==JSON.stringify(r.evidenceHashes)||paperClock(e.asOf).ns!==created.ns)throw Error('Reviewed evidence binding');
   evidence={hashes,observedAt:paperClock(e.asOf).text,missing:list(e.missing).map(x=>paperText(x,100)),verification:'official-single-source'};
  }
  return {eventId,eventVersion,businessDate,matchNum:paperText(r.matchNum,30),homeTeamId:paperText(r.homeTeamId,100),awayTeamId:paperText(r.awayTeamId,100),homeTeamName:paperText(r.homeTeamName,100),awayTeamName:paperText(r.awayTeamName,100),market:r.market as 'HAD'|'HHAD',...(r.market==='HHAD'?{handicap}:{}),selection:selection as 'h'|'d'|'a',sp,originalSp,scores,confidence:r.confidence as '高'|'中'|'低',reason:paperText(r.reason,500),analysisUrl,limitations:list(r.limitations).map(v=>paperText(v,200)),cutoffAt,quoteObservedAt:paperClock(r.quoteObservedAt).text,...(evidence?{evidence}:{}),...(research?{research,marketBaseline,comboEligible}:{})};
 });
 const eligible=Object.hasOwn(v,'comboEligibleEventIds')?new Set(list(v.comboEligibleEventIds)):null;
 if(eligible&&[...eligible].some(id=>typeof id!=='string'||!ids.has(id)))throw Error('Reviewed combo eligibility');
 const parseCombos=(values:unknown[],size:2|3):ReviewedAnalysisCombo[]=>{
  const usedEvents=new Set<string>();
  const bands=new Set<number>(),groups=new Set<string>(),asOf=paperClock(updatedAt).ns;
  return values.map(x=>{
   const c=object(x),band=number(c.band);if(![2.5,5,10].includes(band)||bands.has(band))throw Error('Reviewed combo band');bands.add(band);
   if(c.strategy!==undefined&&(c.strategy!=='evidence-first-editorial-v1'||c.source!=='frozen-reviewed-singles'||c.modelProbability!==null||c.expectedValue!==null||c.formalEligible!==false))throw Error('Reviewed research combo');
   const bound=list(c.legs).map(x=>{const l=object(x),r=records.find(r=>r.eventId===l.eventId);if(!r||l.market!==r.market||(r.market==='HHAD'?l.handicap!==r.handicap:l.handicap!=null)||l.selection!==r.selection||l.sp!==r.sp||l.matchNum!==r.matchNum)throw Error('Reviewed combo binding');return r;});
   if(c.strategy!==undefined||bound.some(record=>record.research))for(const leg of list(c.legs).map(object)){
    const record=records.find(record=>record.eventId===leg.eventId)!,raw=object(rows.find(value=>object(value).eventId===record.eventId));
    if(c.strategy!=='evidence-first-editorial-v1'||record.comboEligible!==true||!record.research?.coreComplete||!record.research.availabilityComplete
     ||record.confidence==='低'||paperHex(leg.singleHash)!==reviewedResearchSingleHash(raw)||paperHex(leg.quoteHash)!==paperHex(raw.quoteHash))throw Error('Reviewed research combo binding');
   }
   const legs=bound.map(r=>({eventId:r.eventId,matchNum:r.matchNum,market:r.market,...(r.market==='HHAD'?{handicap:r.handicap}:{}),selection:r.selection,sp:r.sp}));
   if(!legs.length){if(c.product!==null||c.confidence!==null)throw Error('Reviewed combo empty');return {band,legs,product:null,confidence:null};}
   if(eligible)for(const leg of legs){
    if(!eligible.has(leg.eventId)||usedEvents.has(leg.eventId))throw Error('Reviewed combo eligibility or repeated event');
    usedEvents.add(leg.eventId);
   }
   const group=legs.map(l=>l.eventId).sort().join('/'),product=number(c.product);
   if(legs.length!==size||new Set(legs.map(l=>l.eventId)).size!==size||groups.has(group)||product<band||product!==reviewedPriceProduct(legs.map(l=>l.sp)))throw Error('Reviewed combo product');groups.add(group);
   const confidence=bound.some(r=>r.confidence==='低')?'低':bound.some(r=>r.confidence==='中')?'中':'高';
   if(c.confidence!==confidence)throw Error('Reviewed combo confidence');
   const frozen=freezes.find(f=>f.size===size&&f.band===band);
   if(frozen&&(paperHex(frozen.originalComboHash)!==prdPaperPublicHash(c)||bound.some(r=>paperClock(frozen.observedAt).ns>=paperClock(r.cutoffAt).ns)
    ||bound.some(r=>{const raw=object(rows.find(x=>object(x).eventId===r.eventId));return paperClock(frozen.observedAt).ns<paperClock(raw.publicationCommitObservedAt??v.commitObservedAt).ns;})))throw Error('Reviewed frozen combo binding');
   if(bound.some(r=>paperClock(r.cutoffAt).ns<=asOf)&&(!frozen||frozen.frozen!==true))throw Error('Reviewed combo cutoff');
   return {band,legs,product,confidence};
  });
 };
 const parsedCombos=parseCombos(combos,2),parsedThree=parseCombos(threeCombos,3);
 if(freezes.some(f=>!(f.size===2?parsedCombos:parsedThree).some(c=>c.band===f.band&&c.legs.length)))throw Error('Reviewed frozen group missing');
 return {businessDate,updatedAt,createdAt:paperClock(v.createdAt).text,publicationHash:paperHex(v.publicationHash),records,combos:parsedCombos,threeCombos:parsedThree,
  ...(freezes.length?{comboFreeze:freezes.map(f=>({size:number(f.size),band:number(f.band),frozen:f.frozen as boolean}))}:{})};
}
export function parseReviewedAnalysisHistory(value:unknown,currentBusinessDate:string,centerUpdatedAt:string):ReviewedAnalysis{
 const v=object(value),businessDate=date(v.businessDate),updatedAt=paperClock(v.updatedAt);
 if(businessDate>=currentBusinessDate||updatedAt.ns<paperClock(centerUpdatedAt).ns)throw Error('Reviewed history clock');
 const history=parseReviewedAnalysis(v,businessDate,updatedAt.text,true);
 // The history endpoint replays original single freezes at the actual read
 // clock. It does not reconstruct unpersisted combinations from past prices.
 const frozenHistory=v.comboFreezePolicy==='persisted-original-groups-v1';
 if(!history.records.length||((history.combos.length||history.threeCombos.length)&&!frozenHistory)
  ||frozenHistory&&(!history.comboFreeze?.length||history.comboFreeze.some(f=>f.frozen!==true)))throw Error('Reviewed history records');
 if(Object.hasOwn(v,'comboArchive')){
  const archive=object(v.comboArchive),source=object(archive.source),original=object(archive.view);
  const committed=archive.version==='reviewed-committed-combo-archive-v1';
  if(committed){
   paperKeys(archive,['version','businessDate','createdAt','settlementEligible','source','view','contentHash']);
   paperKeys(source,['kind','artifactKey','generationId','committedAt','observedAt','viewJsonSha256']);
   const {contentHash,...body}=archive;
   const stateHash=reviewedAnalysisPublicHash({records:original.records,publicationHash:original.publicationHash,draftHash:original.draftHash,combos:original.combos,threeCombos:original.threeCombos??[]});
   prdPaperPublicHash({...body,view:null});reviewedAnalysisPublicHash(original);
   if(source.kind!=='postgres-committed-view'||archive.settlementEligible!==false||paperHex(contentHash)!==boundedPublicHash(body,35*512,35*16384)
    ||source.artifactKey!==`reviewed-combo-view-${businessDate}-${stateHash}`||!/^g-[a-f0-9]{64}$/.test(text(source.generationId))
    ||paperClock(source.committedAt).ns>paperClock(source.observedAt).ns||paperClock(archive.createdAt).ns!==paperClock(source.observedAt).ns)throw Error('Reviewed committed archive identity');
  }else{
   paperKeys(archive,['version','businessDate','source','view',...(Object.hasOwn(archive,'firstVersion')?['firstVersion']:[])]);
   paperKeys(source,['receiptSha256','intentSha256','releaseSha256','observedAt','viewJsonSha256','productionWrites']);
   for(const key of ['receiptSha256','intentSha256','releaseSha256','viewJsonSha256'])paperHex(source[key]);
  }
  const observed=paperClock(source.observedAt),published=paperClock(original.updatedAt);
  if((!committed&&(archive.version!=='reviewed-combo-history-archive-v1'||source.productionWrites!==0))||archive.businessDate!==businessDate
   ||published.ns>observed.ns||observed.ns>updatedAt.ns||sha256Text(JSON.stringify(original))!==source.viewJsonSha256
   ||paperHex(original.publicationHash)!==paperHex(v.publicationHash)||paperHex(original.draftHash)!==paperHex(v.draftHash))throw Error('Reviewed combo archive binding');
  const saved=parseReviewedAnalysis(original,businessDate,published.text),originalRecords=list(original.records);
  if(originalRecords.length!==list(v.records).length||originalRecords.some((r,i)=>prdPaperPublicHash(r)!==prdPaperPublicHash(list(v.records)[i]))
   ||(!saved.combos.some(c=>c.legs.length)&&!(committed&&saved.threeCombos.some(c=>c.legs.length)))||(!committed&&saved.threeCombos.length)
   ||[...saved.combos,...saved.threeCombos].some(c=>c.legs.some(l=>paperClock(saved.records.find(r=>r.eventId===l.eventId)!.cutoffAt).ns<=observed.ns)))throw Error('Reviewed combo archive records');
  history.comboArchive={observedAt:observed.text,view:saved};
  if(Object.hasOwn(archive,'firstVersion')){
   const first=object(archive.firstVersion),provenance=object(first.source),{contentHash,...body}=first;
   paperKeys(first,['version','businessDate','source','recordHashes','combos','productionWrites','settlementEligible','contentHash']);
   paperKeys(provenance,['kind','imageSha256','suppliedAt','originalObservedAt']);
   const suppliedAt=paperClock(provenance.suppliedAt),hashes=list(first.recordHashes).map(paperHex);
   if(paperHex(contentHash)!==prdPaperPublicHash(body)||first.version!=='reviewed-combo-user-first-version-v1'||first.businessDate!==businessDate
    ||provenance.kind!=='user-provided-screenshot'||!paperHex(provenance.imageSha256)||provenance.originalObservedAt!==null||suppliedAt.ns>updatedAt.ns
    ||first.productionWrites!==0||first.settlementEligible!==false||hashes.length!==originalRecords.length
    ||hashes.some((h,i)=>h!==prdPaperPublicHash(originalRecords[i])))throw Error('Reviewed first version source');
   const bands=new Set<number>(),groups=new Set<string>(),values=list(first.combos);
   if(values.length!==3)throw Error('Reviewed first version count');
   const firstCombos=values.map(value=>{
    const c=object(value),band=number(c.band);paperKeys(c,['band','legs','product','confidence']);
    if(![2.5,5,10].includes(band)||bands.has(band))throw Error('Reviewed first version band');bands.add(band);
    const bound=list(c.legs).map(value=>{const l=object(value),r=history.records.find(r=>r.eventId===l.eventId);
     if(!r)throw Error('Reviewed first version event');paperKeys(l,['eventId','matchNum','market','selection','sp',...(r.market==='HHAD'?['handicap']:[])]);
     if(l.matchNum!==r.matchNum||l.market!==r.market||l.selection!==r.selection||l.sp!==r.sp||(r.market==='HHAD'?l.handicap!==r.handicap:l.handicap!=null))throw Error('Reviewed first version leg');return r;
    });
    const group=bound.map(r=>r.eventId).sort().join('/'),product=number(c.product),confidence=bound.some(r=>r.confidence==='低')?'低':bound.some(r=>r.confidence==='中')?'中':'高';
    if(bound.length!==2||bound[0].eventId===bound[1].eventId||groups.has(group)||product<band||product!==reviewedPriceProduct(bound.map(r=>r.sp))||c.confidence!==confidence)throw Error('Reviewed first version product');groups.add(group);
    return {band,product,confidence:confidence as '高'|'中'|'低',legs:bound.map(r=>({eventId:r.eventId,matchNum:r.matchNum,market:r.market,...(r.market==='HHAD'?{handicap:r.handicap}:{}),selection:r.selection,sp:r.sp}))};
   });
   history.comboArchive.firstVersion={suppliedAt:suppliedAt.text,combos:firstCombos};
  }
 }
 return history;
}
const modelCheckReasons = ['no-league','no-team','not-open','before-opening','cutoff','no-price','pending-ack','unverified'] as const;
export type ModelCheckReason = typeof modelCheckReasons[number];
interface ModelCheckSummary {
  checkedAt:string;
  counts:Partial<Record<ModelCheckReason,number>>;
}
export interface LeagueBaselineDirections {businessDate:string;updatedAt:string;records:LeagueBaselineDirection[];blocked:number;checkSummary?:ModelCheckSummary}
export function parseLeagueBaseline(value:unknown,businessDate:string,updatedAt:string):LeagueBaselineDirections{
 const p=object(value);
 if(p.version!=='league-baseline-directions-v1'||p.formalEligible!==false||p.businessDate!==businessDate||p.updatedAt!==updatedAt)throw new Error('Invalid league model envelope');
 const raw=list(p.records);if(raw.length>32)throw new Error('League model bound');const ids=new Set<string>();
 const records=raw.map(value=>{
  const r=object(value),{contentHash,...body}=r;
  if(paperHex(contentHash)!==prdPaperPublicHash(body)||r.version!=='league-baseline-direction-view-v1'||r.formalEligible!==false||r.businessDate!==businessDate)throw new Error('League model seal');
  const id=paperText(r.id,90);if(!/^league-forecast-[a-f0-9]{64}$/.test(id)||ids.has(id))throw new Error('League model duplicate');ids.add(id);
  const created=paperClock(r.createdAt),commit=paperClock(r.commitObservedAt),cutoff=paperClock(r.cutoffAt),event=object(r.event);
  if(created.ns>=commit.ns||commit.ns>=cutoff.ns||cutoff.ns>paperClock(event.eventVersion).ns||commit.ns>paperClock(updatedAt).ns)throw new Error('League model clock');
  const grid=object(r.grid),h=object(grid.had),had={1:number(h['1']),X:number(h.X),2:number(h['2'])};
  if(Object.values(had).some(p=>p<0||p>1)||Math.abs(Object.values(had).reduce((a,b)=>a+b,0)-1)>1e-9)throw new Error('League model probabilities');
  const direction=r.direction===null?null:outcome(r.direction),ranks=Object.entries(had).sort((a,b)=>b[1]-a[1]);
  if((ranks[0][1]-ranks[1][1]>1e-12?ranks[0][0]:null)!==direction)throw new Error('League model direction');
  const scoreTop3=list(grid.scoreTop3).map(value=>{const x=object(value),home=count(x.home),away=count(x.away),probability=number(x.probability);if(home>20||away>20||probability<0||probability>1)throw new Error('League score');return {home,away,probability};});
  if(scoreTop3.length!==3||r.modelVersion!=='league-trained-baseline-v1')throw new Error('League model version');
  const recordHash=paperHex(r.recordHash),forecastHash=paperHex(r.forecastHash);
  const comparisons=r.comparisons==null?[]:list(r.comparisons).map(object),hadComparisons=comparisons.filter(comparison=>comparison.market==='HAD');
  if(hadComparisons.length>1)throw new Error('Duplicate league HAD quote');
  let frozenHadQuote:LeagueBaselineDirection['frozenHadQuote']=null;
  if(direction&&hadComparisons[0]?.quote){
   const quote=object(hadComparisons[0].quote),odds=object(quote.odds),received=paperClock(quote.receivedAt);
   const sp=number(odds[{'1':'H',X:'D','2':'A'}[direction]]);
   if(sp<=1||quote.source!=='sporttery:HAD:signed-live'||received.ns>created.ns||paperClock(quote.cutoffTime).ns!==cutoff.ns)throw new Error('League frozen quote');
   frozenHadQuote={sp,receivedAt:received.text,receiptHash:paperHex(quote.receiptHash)};
  }
  return {id,sourceMatchId:paperText(event.sourceMatchId),eventVersion:paperClock(event.eventVersion).text,homeTeamId:paperText(event.homeTeamId),awayTeamId:paperText(event.awayTeamId),homeTeamName:paperText(r.homeTeamName),awayTeamName:paperText(r.awayTeamName),createdAt:created.text,cutoffAt:cutoff.text,
   modelVersion:r.modelVersion,modelHash:paperHex(r.modelHash),parametersHash:paperHex(r.parametersHash),direction,had,scoreTop3,
   recordHash,forecastHash,formalEligible:false as const,frozenHadQuote};
 });
 return {businessDate,updatedAt,records,blocked:count(p.blocked)};
}
type Obj=Record<string,unknown>;
const object=(v:unknown):Obj=>{if(!v||typeof v!=='object'||Array.isArray(v))throw new Error('Invalid recommendation response');return v as Obj;};
const text=(v:unknown):string=>{if(typeof v!=='string'||!v.trim())throw new Error('Missing recommendation field');return v;};
const number=(v:unknown):number=>{if(typeof v!=='number'||!Number.isFinite(v))throw new Error('Invalid recommendation number');return v;};
const count=(v:unknown)=>{const n=number(v);if(!Number.isSafeInteger(n)||n<0)throw new Error('Invalid count');return n;};
const stamp=(v:unknown)=>{const s=text(v);if(!Number.isFinite(Date.parse(s)))throw new Error('Invalid timestamp');return s;};
const date=(v:unknown)=>{const s=text(v);if(!/^\d{4}-\d{2}-\d{2}$/.test(s)||new Date(`${s}T00:00:00Z`).toISOString().slice(0,10)!==s)throw new Error('Invalid date');return s;};
const list=(v:unknown):unknown[]=>{if(!Array.isArray(v))throw new Error('Missing array');return v;};
const outcome=(v:unknown):Outcome=>{if(v!=='1'&&v!=='X'&&v!=='2')throw new Error('Invalid outcome');return v;};
const state=(v:unknown):ResultState=>{if(!['PENDING','WON','LOST','VOID','DISPUTED'].includes(String(v)))throw new Error('Invalid result');return v as ResultState;};
const paperText=(value:unknown,max=160):string=>{const s=text(value);if(s!==s.trim()||s.length>max||s.split('').some(c=>c.charCodeAt(0)<=31||c.charCodeAt(0)===127))throw new Error('Invalid PRD paper text');return s;};
const paperHex=(value:unknown):string=>{const s=paperText(value,64);if(!/^[a-f0-9]{64}$/.test(s))throw new Error('Invalid PRD paper hash');return s;};
const paperKeys=(value:Obj,keys:string[])=>{if(Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k)))throw new Error('Unsupported PRD paper schema');};
// Same strict calendar and nanosecond comparison as prematchV3Clock.cjs;
// signed clock bytes are retained, never rounded through Date.toISOString().
const paperClock=(value:unknown):{text:string;ns:bigint}=>{
 const s=paperText(value,64),m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:\d{2})$/.exec(s);
 if(!m)throw new Error('Invalid PRD paper clock');
 const [y,mo,d,h,mi,se]=[m[1],m[2],m[3],m[4],m[5],m[6]||'0'].map(Number),leap=y%4===0&&(y%100!==0||y%400===0),days=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
 if(y<1||mo<1||mo>12||d<1||d>days[mo-1]||h>23||mi>59||se>59||(m[8]!=='Z'&&(Number(m[8].slice(1,3))>23||Number(m[8].slice(4,6))>59)))throw new Error('Invalid PRD paper clock');
 const whole=s.replace(/\.\d{1,9}(?=Z|[+-]\d{2}:\d{2}$)/,''),milliseconds=Date.parse(whole);
 if(!Number.isFinite(milliseconds))throw new Error('Invalid PRD paper clock');
 return {text:s,ns:BigInt(milliseconds)*1000000n+BigInt((m[7]||'').padEnd(9,'0')||'0')};
};
// Public-body consistency only: this digest does not authenticate a collector,
// a model, or a PostgreSQL acknowledgement. Those checks belong to the server.
export function prdPaperPublicHash(value:unknown):string{
 return boundedPublicHash(value,512,16384);
}
// A reviewed daily view contains up to 32 individually bounded records, plus
// its header and two combo arrays. Keep the original paper/record budget per component;
// only the aggregate envelope receives the sum of those bounded budgets.
function reviewedAnalysisPublicHash(value:Obj):string{
 const records=list(value.records),combos=list(value.combos),hasThree=Object.hasOwn(value,'threeCombos'),threeCombos=hasThree?list(value.threeCombos):[];
 if(records.length>32||combos.length>3||threeCombos.length>3)throw new Error('Reviewed analysis envelope');
 for(const record of records)prdPaperPublicHash(record);
 prdPaperPublicHash(combos);
 if(hasThree)prdPaperPublicHash(threeCombos);
 const hasArchive=Object.hasOwn(value,'comboArchive');
 if(hasArchive){
  const archive=object(value.comboArchive),original=object(archive.view);
  if(Object.hasOwn(original,'comboArchive'))throw Error('Reviewed combo archive scope');
  reviewedAnalysisPublicHash(original);
  prdPaperPublicHash({...archive,view:null});
 }
 prdPaperPublicHash({...value,records:[],combos:[],...(hasThree?{threeCombos:[]}:{} ),...(hasArchive?{comboArchive:null}:{})});
 return boundedPublicHash(value,(hasArchive?71:35)*512,(hasArchive?71:35)*16384);
}
function boundedPublicHash(value:unknown,maxNodes:number,maxCharacters:number):string{
 let nodes=0;const stable=(v:unknown,depth:number):unknown=>{
  if(++nodes>maxNodes||depth>8)throw new Error('PRD paper hash exceeds budget');
  if(v===null||typeof v==='boolean'||typeof v==='string')return v;
  if(typeof v==='number'){if(!Number.isFinite(v))throw new Error('Invalid PRD paper hash number');return v;}
  if(Array.isArray(v))return v.map(item=>stable(item,depth+1));
  const o=object(v);return Object.fromEntries(Object.keys(o).sort().map(k=>[k,stable(o[k],depth+1)]));
 };
 const body=JSON.stringify(stable(value,0));if(body.length>maxCharacters)throw new Error('PRD paper hash exceeds budget');
 return sha256Text(body);
}
function sha256Text(body:string):string{
 const encoded=encodeURIComponent(body),bytes:number[]=[];
 for(let i=0;i<encoded.length;i++){if(encoded[i]==='%'){bytes.push(parseInt(encoded.slice(i+1,i+3),16));i+=2;}else bytes.push(encoded.charCodeAt(i));}
 const bitLength=bytes.length*8;bytes.push(0x80);while(bytes.length%64!==56)bytes.push(0);bytes.push(0,0,0,0,(bitLength>>>24)&255,(bitLength>>>16)&255,(bitLength>>>8)&255,bitLength&255);
 const k=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2],h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
 const rotate=(n:number,b:number)=>(n>>>b)|(n<<(32-b));
 for(let offset=0;offset<bytes.length;offset+=64){const w:number[]=[];for(let i=0;i<16;i++){const p=offset+i*4;w[i]=((bytes[p]<<24)|(bytes[p+1]<<16)|(bytes[p+2]<<8)|bytes[p+3])>>>0;}for(let i=16;i<64;i++){const a=w[i-15],b=w[i-2];w[i]=(w[i-16]+(rotate(a,7)^rotate(a,18)^(a>>>3))+w[i-7]+(rotate(b,17)^rotate(b,19)^(b>>>10)))>>>0;}
  let [a,b,c,d,e,f,g,z]=h;for(let i=0;i<64;i++){const t1=(z+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^((~e)&g))+k[i]+w[i])>>>0,t2=((rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c)))>>>0;z=g;g=f;f=e;e=(d+t1)>>>0;d=c;c=b;b=a;a=(t1+t2)>>>0;}[a,b,c,d,e,f,g,z].forEach((n,i)=>{h[i]=(h[i]+n)>>>0;});
 }
 return h.map(n=>n.toString(16).padStart(8,'0')).join('');
}
const paperTeamId=(name:string):string=>{let h=2166136261;for(const character of name.split('')){h^=character.charCodeAt(0);h=Math.imul(h,16777619);}return `team_${(h>>>0).toString(36)}`;};
export function parsePrdPaperDirections(value:unknown,businessDate:string,centerUpdatedAt:string):PrdPaperDirectionsData{
 const p=object(value);paperKeys(p,['version','businessDate','updatedAt','status','records','blockedCount','truncated','formalEligible','formalStrategyChanged','requestedStrategy','activeFormalStrategy','legacyReferenceStrategy','reasons']);
 if(p.version!=='prd-paper-pipeline-view-v1'||p.formalEligible!==false||p.formalStrategyChanged!==false||p.requestedStrategy!=='prd-paper-recommendation-v1'||p.activeFormalStrategy!==null||p.legacyReferenceStrategy!=='coherent-market-primary-v1'||!['awaiting-inputs','blocked','paper-recorded'].includes(String(p.status))||typeof p.truncated!=='boolean')throw new Error('Unsupported PRD paper pipeline');
 const day=date(p.businessDate),updated=paperClock(p.updatedAt),centerClock=paperClock(centerUpdatedAt),reasons=list(p.reasons).map(v=>paperText(v)),rawRecords=list(p.records),blockedCount=count(p.blockedCount);
 if(day!==businessDate||updated.ns>centerClock.ns||rawRecords.length>32||reasons.length>32||(p.status==='paper-recorded'&&rawRecords.length===0)||(p.status==='awaiting-inputs'&&rawRecords.length!==0)||(p.status==='blocked'&&!reasons.length))throw new Error('Invalid PRD paper pipeline state');
 const records=rawRecords.map(value=>{
  const r=object(value);paperKeys(r,['version','id','recordHash','contentHash','businessDate','sourceMatchId','eventVersion','homeTeamId','awayTeamId','homeTeamName','awayTeamName','decidedAt','createdAt','cutoffAt','forecastAsOf','decisionPriceAsOf','modelHash','forecastHash','paperArtifactHash','acknowledgementHash','paperCommitObservedAt','formalEligible','productionEligible','primary','companion','modelValidation','selectionStatus','paperPrimary','reasons']);
  const id=paperText(r.id,74),recordHash=paperHex(r.recordHash),contentHash=paperHex(r.contentHash),sourceMatchId=paperText(r.sourceMatchId,20),recordDay=date(r.businessDate),homeTeamName=paperText(r.homeTeamName),awayTeamName=paperText(r.awayTeamName),homeTeamId=paperText(r.homeTeamId,64),awayTeamId=paperText(r.awayTeamId,64);
  if(r.version!=='prd-paper-direction-view-v1'||!/^prd_paper_[a-f0-9]{64}$/.test(id)||!/^[1-9]\d{0,19}$/.test(sourceMatchId)||recordDay!==day||homeTeamId!==paperTeamId(homeTeamName)||awayTeamId!==paperTeamId(awayTeamName)||homeTeamId===awayTeamId||r.formalEligible!==false||r.productionEligible!==false||r.primary!==null||r.companion!==null||r.modelValidation!=='uncalibrated'||!['paper-primary','watch-ev-tie','watch-no-eligible-option'].includes(String(r.selectionStatus)))throw new Error('Invalid PRD paper direction');
  const event=paperClock(r.eventVersion),decided=paperClock(r.decidedAt),created=paperClock(r.createdAt),cutoff=paperClock(r.cutoffAt),forecast=paperClock(r.forecastAsOf),commit=paperClock(r.paperCommitObservedAt),price=r.decisionPriceAsOf===null?null:paperClock(r.decisionPriceAsOf),recordReasons=list(r.reasons).map(v=>paperText(v));
  if(forecast.ns>decided.ns||decided.ns>created.ns||created.ns>commit.ns||commit.ns>updated.ns||commit.ns-decided.ns>30000000000n||commit.ns>=cutoff.ns||cutoff.ns>event.ns||(price&&price.ns>decided.ns)||!recordReasons.length||recordReasons.length>32)throw new Error('Invalid PRD paper knowledge clock');
  const modelHash=paperHex(r.modelHash),forecastHash=paperHex(r.forecastHash),paperArtifactHash=paperHex(r.paperArtifactHash),acknowledgementHash=paperHex(r.acknowledgementHash);
  let paperPrimary:PrdPaperDirection['paperPrimary']=null;
  if(r.paperPrimary!==null){const q=object(r.paperPrimary);paperKeys(q,['market','tipCode','handicapLine','probability','sp','marketProbability','edge','expectedValue','quoteReceivedAt','quoteRequestedAt','quoteHash']);
   const market=q.market,tipCode=outcome(q.tipCode),handicapLine=number(q.handicapLine),probability=number(q.probability),sp=number(q.sp),marketProbability=number(q.marketProbability),edge=number(q.edge),expectedValue=number(q.expectedValue),received=paperClock(q.quoteReceivedAt),requested=paperClock(q.quoteRequestedAt),quoteHash=paperHex(q.quoteHash);
   if(!['HAD','HHAD'].includes(String(market))||!Number.isSafeInteger(handicapLine)||(market==='HAD'?handicapLine!==0:handicapLine===0||Math.abs(handicapLine)>5)||probability<0||probability>1||marketProbability<=0||marketProbability>=1||sp<=1||!/^\d+(?:\.\d{1,4})?$/.test(String(sp))||Math.abs(edge-(probability-marketProbability))>1e-12||Math.abs(expectedValue-(probability*sp-1))>1e-12||!(probability*sp>1.05&&edge>0.05)||requested.ns>received.ns||received.ns>decided.ns||created.ns-requested.ns>900000000000n||!price||price.ns<received.ns)throw new Error('Invalid PRD paper market, SP or price clock');
   paperPrimary={market:market as 'HAD'|'HHAD',tipCode,handicapLine,probability,sp,marketProbability,edge,expectedValue,quoteReceivedAt:received.text,quoteRequestedAt:requested.text,quoteHash};
  }
  if((r.selectionStatus==='paper-primary')!==Boolean(paperPrimary))throw new Error('Invalid PRD paper selection state');
  const {contentHash:ignoredHash,...body}=r;void ignoredHash;if(prdPaperPublicHash(body)!==contentHash)throw new Error('Invalid PRD paper public seal');
  return {version:'prd-paper-direction-view-v1' as const,id,recordHash,contentHash,businessDate:recordDay,sourceMatchId,eventVersion:event.text,homeTeamId,awayTeamId,homeTeamName,awayTeamName,decidedAt:decided.text,createdAt:created.text,cutoffAt:cutoff.text,forecastAsOf:forecast.text,decisionPriceAsOf:price?.text??null,modelHash,forecastHash,paperArtifactHash,acknowledgementHash,paperCommitObservedAt:commit.text,formalEligible:false as const,productionEligible:false as const,primary:null,companion:null,modelValidation:'uncalibrated' as const,selectionStatus:r.selectionStatus as PrdPaperDirection['selectionStatus'],paperPrimary,reasons:recordReasons};
 });
 if(new Set(records.map(r=>r.id)).size!==records.length||new Set(records.map(r=>`${r.sourceMatchId}:${r.eventVersion}`)).size!==records.length)throw new Error('Duplicate PRD paper event');
 return {version:'prd-paper-pipeline-view-v1',businessDate:day,updatedAt:updated.text,status:p.status as PrdPaperDirectionsData['status'],records,blockedCount,truncated:p.truncated,formalEligible:false,formalStrategyChanged:false,requestedStrategy:'prd-paper-recommendation-v1',activeFormalStrategy:null,legacyReferenceStrategy:'coherent-market-primary-v1',reasons};
}
export function prdPaperQuoteIsCurrent(record:PrdPaperDirection,now:number):boolean{
 try{if(!Number.isSafeInteger(now)||!record.paperPrimary)return false;const instant=BigInt(now)*1000000n,requested=paperClock(record.paperPrimary.quoteRequestedAt).ns,received=paperClock(record.paperPrimary.quoteReceivedAt).ns;
  return instant>=paperClock(record.paperCommitObservedAt).ns&&instant>=received&&instant<paperClock(record.cutoffAt).ns&&instant-requested<=900000000000n&&instant-received<=900000000000n;
 }catch{return false;}
}
const frozenQuoteOdds=(value:unknown):Record<Outcome,number>|undefined=>{
  if(value==null)return undefined;
  const raw=object(value),prices={'1':number(raw['1']),X:number(raw.X),'2':number(raw['2'])};
  if(Object.values(prices).some(price=>price<=1))throw new Error('Invalid frozen SP triplet');
  return prices;
};
function handicapAnalysis(v:unknown):HandicapAnalysis{
  const h=object(v),p=object(h.probabilities),probabilities={'1':number(p['1']),X:number(p.X),'2':number(p['2'])};
  if(!['handicap-margin-v1','handicap-margin-v2','handicap-margin-v3'].includes(String(h.version))||h.market!=='HHAD'||h.calibration!=='unvalidated')throw new Error('Unsupported handicap analysis');
  if(h.scoreSupportPolicy!==undefined&&h.scoreSupportPolicy!=='adaptive-tail-v1')throw new Error('Invalid score support policy');
  const stableTop=(p:Record<Outcome,number>)=>(['1','X','2'] as const).slice().sort((a,b)=>p[b]-p[a])[0];
  if(h.tieBreakPolicy!==undefined&&h.tieBreakPolicy!=='stable-code-order')throw new Error('Invalid handicap tie policy');
  const handicapLine=number(h.handicapLine),tipCode=outcome(h.tipCode),modelProbability=number(h.modelProbability);
  if(!Number.isSafeInteger(handicapLine)||handicapLine===0||Object.values(probabilities).some(n=>n<0||n>1)
    ||Math.abs(probabilities['1']+probabilities.X+probabilities['2']-1)>1e-6
    ||Math.abs(probabilities[tipCode]-modelProbability)>1e-9
    ||(h.tieBreakPolicy?stableTop(probabilities)!==tipCode:Object.entries(probabilities).some(([c,n])=>c!==tipCode&&n>=modelProbability)))throw new Error('Invalid handicap probabilities');
  const lambdas=object(h.lambdas),home=number(lambdas.home),away=number(lambdas.away);
  if(home<0||away<0||number(h.exactMargin)!==-handicapLine)throw new Error('Invalid handicap margin model');
  let marketReference:HandicapAnalysis['marketReference']=null;
  if(h.marketReference!=null){const m=object(h.marketReference),odds=frozenQuoteOdds(m.odds);marketReference={source:text(m.source),observedAt:stamp(m.observedAt),selectedOdds:number(m.selectedOdds),selectedProbability:number(m.selectedProbability),aligned:Boolean(m.aligned),...(odds?{odds}:{})};
    if(marketReference.selectedOdds<=1||marketReference.selectedProbability<0||marketReference.selectedProbability>1
      ||(odds&&odds[tipCode]!==marketReference.selectedOdds)
      ||(h.version==='handicap-margin-v3'&&(marketReference.source!=='sporttery:HHAD'||number(m.handicapLine)!==handicapLine)))throw new Error('Invalid handicap market reference');
    if(odds){const inverse=1/odds[tipCode],total=1/odds['1']+1/odds.X+1/odds['2'];if(Math.abs(inverse/total-marketReference.selectedProbability)>1e-5)throw new Error('Handicap price probability mismatch');}
  }
  const parseTriplet=(value:unknown)=>{const r=object(value);const x={'1':number(r['1']),X:number(r.X),'2':number(r['2'])};if(Object.values(x).some(n=>n<0||n>1)||Math.abs(x['1']+x.X+x['2']-1)>1e-6)throw new Error('Invalid handicap probability vector');return x;};
  const raw=h.rawProbabilities==null?undefined:parseTriplet(h.rawProbabilities);
  const companionRaw=h.companionRawProbabilities==null?undefined:parseTriplet(h.companionRawProbabilities);
  const overall=h.overallProbabilities==null?undefined:parseTriplet(h.overallProbabilities);
  const overallTipCode=h.overallTipCode==null?undefined:outcome(h.overallTipCode),overallModelProbability=h.overallModelProbability==null?undefined:number(h.overallModelProbability);
  if(h.version==='handicap-margin-v2'||h.version==='handicap-margin-v3'){
    if(h.companionPolicyVersion!=='straight-conditioned-margin-v1'||h.probabilityBasis!=='conditional-on-straight-primary'||!companionRaw||!overall||!overallTipCode||overallModelProbability==null)throw new Error('Invalid coherent handicap contract');
    if(Math.abs(overall[overallTipCode]-overallModelProbability)>1e-9||(h.tieBreakPolicy?stableTop(overall)!==overallTipCode:Object.entries(overall).some(([c,n])=>c!==overallTipCode&&n>=overallModelProbability)))throw new Error('Invalid overall handicap diagnostic');
  }
  let historicalCalibration:HandicapAnalysis['historicalCalibration']=null;
  if(h.historicalCalibration!=null){const c=object(h.historicalCalibration),metrics=c.metrics==null?null:object(c.metrics);historicalCalibration={version:text(c.version),applied:Boolean(c.applied),profileHash:c.profileHash==null?null:text(c.profileHash),key:c.key==null?null:text(c.key),reason:c.reason==null?null:text(c.reason),weight:c.weight==null?null:number(c.weight),metrics:metrics?{rawBrier:metrics.rawBrier==null?undefined:number(metrics.rawBrier),calibratedBrier:metrics.calibratedBrier==null?undefined:number(metrics.calibratedBrier),rawHitRate:metrics.rawHitRate==null?undefined:number(metrics.rawHitRate),calibratedHitRate:metrics.calibratedHitRate==null?undefined:number(metrics.calibratedHitRate)}:null};if(historicalCalibration.applied&&!/^[a-f0-9]{64}$/.test(historicalCalibration.profileHash||''))throw new Error('Invalid handicap calibration hash');}
  return {version:h.version as HandicapAnalysis['version'],scoreSupportPolicy:h.scoreSupportPolicy as HandicapAnalysis['scoreSupportPolicy'],tieBreakPolicy:h.tieBreakPolicy as HandicapAnalysis['tieBreakPolicy'],market:'HHAD',handicapLine,handicapLineText:text(h.handicapLineText),tipCode,
    companionPolicyVersion:h.companionPolicyVersion==='straight-conditioned-margin-v1'?'straight-conditioned-margin-v1':undefined,
    probabilityBasis:h.probabilityBasis==='conditional-on-straight-primary'?'conditional-on-straight-primary':undefined,
    rawProbabilities:raw,companionRawProbabilities:companionRaw,probabilities,modelProbability,overallProbabilities:overall,overallTipCode,overallModelProbability,
    straightProbabilities:h.straightProbabilities==null?undefined:parseTriplet(h.straightProbabilities),distributionBasis:h.distributionBasis==null?undefined:text(h.distributionBasis),
    modelGap:number(h.modelGap),exactMargin:number(h.exactMargin),exactMarginProbability:number(h.exactMarginProbability),
    coverProbability:number(h.coverProbability),landOnLineProbability:number(h.landOnLineProbability),failCoverProbability:number(h.failCoverProbability),
    straightTipCode:h.straightTipCode==null?null:outcome(h.straightTipCode),relation:text(h.relation),lambdas:{home,away,source:text(lambdas.source)},
    calibration:'unvalidated',marketReference,historicalCalibration};
}
function decision(v:unknown):Decision{
  const d=object(v),p=object(d.probabilities),probabilities={'1':number(p['1']),X:number(p.X),'2':number(p['2'])};
  if(d.version!=='unified-decision-v1'||d.market!=='HAD'||d.modelValidation!=='unvalidated')throw new Error('Unsupported decision contract');
  const tipCode=outcome(d.tipCode),odds=number(d.odds),modelProbability=number(d.modelProbability);
  if(Object.values(probabilities).some(n=>n<0||n>1)||Math.abs(probabilities['1']+probabilities.X+probabilities['2']-1)>1e-8||modelProbability!==probabilities[tipCode]||odds<=1)throw new Error('Direction and probabilities disagree');
  const publishedAt=stamp(d.publishedAt),kickoffTime=stamp(d.kickoffTime),cutoffTime=stamp(d.cutoffTime),quoteObservedAt=stamp(d.quoteObservedAt),modelGeneratedAt=stamp(d.modelGeneratedAt);
  if(Date.parse(publishedAt)>=Math.min(Date.parse(kickoffTime),Date.parse(cutoffTime))||Date.parse(quoteObservedAt)>Date.parse(publishedAt)||Date.parse(modelGeneratedAt)>Date.parse(publishedAt))throw new Error('Invalid pre-match publication');
  const recordHash=text(d.recordHash);if(!/^[a-f0-9]{64}$/.test(recordHash))throw new Error('Invalid record hash');
  const quoteSource=d.quoteSource==null?null:text(d.quoteSource);
  const quoteOdds=frozenQuoteOdds(d.quoteOdds);
  if(quoteOdds&&quoteOdds[tipCode]!==odds)throw new Error('Frozen HAD SP differs from selected SP');
  let directionSelection:HadDirectionSelection|null=null;
  if(d.directionSelection!==undefined||d.directionPolicyVersion!==undefined){
    const ds=object(d.directionSelection),selected=object(ds.selected);
    const mode=String(ds.mode),category=String(ds.category),marketRole=String(ds.marketRole);
    const modelLeaderCode=outcome(ds.modelLeaderCode),selectionTip=outcome(ds.tipCode);
    const favorites=list(ds.marketFavoriteCodes).map(outcome);
    const uniqueTop=(['1','X','2'] as const).slice().sort((a,b)=>probabilities[b]-probabilities[a])[0];
    if(!['had-direction-selection-v1','had-direction-selection-v2'].includes(String(d.directionPolicyVersion))||ds.version!==d.directionPolicyVersion
      ||!['model-leader','market-edge-override'].includes(mode)
      ||!['favorite-leader','draw-leader','nonfavorite-leader','balanced-draw','upset-signal'].includes(category)
      ||!['favorite','draw','nonfavorite'].includes(marketRole)||selectionTip!==tipCode||modelLeaderCode!==uniqueTop
      ||!favorites.length||favorites.some(code=>!['1','X','2'].includes(code))
      ||ds.validation!=='prospective-guarded-unvalidated')throw new Error('Invalid HAD direction selection');
    const parsedSelected={code:outcome(selected.code),modelProbability:number(selected.modelProbability),marketProbability:number(selected.marketProbability),
      odds:number(selected.odds),probabilityEdge:number(selected.probabilityEdge),expectedValue:number(selected.expectedValue),
      leaderDeficit:number(selected.leaderDeficit),edgeAdvantage:number(selected.edgeAdvantage),expectedValueAdvantage:number(selected.expectedValueAdvantage)};
    if(!quoteOdds)throw new Error('Direction selection requires frozen HAD prices');
    const inverseTotal=1/quoteOdds['1']+1/quoteOdds.X+1/quoteOdds['2'];
    const fair={'1':(1/quoteOdds['1'])/inverseTotal,X:(1/quoteOdds.X)/inverseTotal,'2':(1/quoteOdds['2'])/inverseTotal};
    const expectedFavorites=(['1','X','2'] as const).filter(code=>Math.abs(fair[code]-Math.max(fair['1'],fair.X,fair['2']))<=1e-12);
    const expectedRole=expectedFavorites.includes(tipCode)?'favorite':tipCode==='X'?'draw':'nonfavorite';
    const leaderEdge=probabilities[modelLeaderCode]-fair[modelLeaderCode],leaderEv=probabilities[modelLeaderCode]*quoteOdds[modelLeaderCode]-1;
    const expectedEdge=probabilities[tipCode]-fair[tipCode],expectedEv=probabilities[tipCode]*quoteOdds[tipCode]-1;
    const near=(a:number,b:number)=>Math.abs(a-b)<=1e-8*Math.max(1,Math.abs(b));
    if(parsedSelected.code!==tipCode||!near(parsedSelected.modelProbability,modelProbability)||parsedSelected.odds!==odds
      ||!near(parsedSelected.marketProbability,fair[tipCode])||!near(parsedSelected.probabilityEdge,expectedEdge)||!near(parsedSelected.expectedValue,expectedEv)
      ||!near(parsedSelected.leaderDeficit,probabilities[modelLeaderCode]-probabilities[tipCode])
      ||!near(parsedSelected.edgeAdvantage,expectedEdge-leaderEdge)||!near(parsedSelected.expectedValueAdvantage,expectedEv-leaderEv)
      ||marketRole!==expectedRole||favorites.length!==expectedFavorites.length||favorites.some(code=>!expectedFavorites.includes(code))
      ||(mode==='model-leader'&&tipCode!==modelLeaderCode)||(mode==='market-edge-override'&&tipCode===modelLeaderCode))
      throw new Error('Direction selection disagrees with frozen pick');
    if(ds.version==='had-direction-selection-v2'&&(ds.tieBreakPolicy!=='stable-code-order'||JSON.stringify(list(ds.tiedLeaderCodes))!==JSON.stringify((['1','X','2'] as const).filter(c=>Math.abs(probabilities[c]-probabilities[uniqueTop])<=1e-12))))throw new Error('Invalid direction tie policy');
    directionSelection={version:ds.version as HadDirectionSelection['version'],mode:mode as HadDirectionSelection['mode'],
      category:category as HadDirectionSelection['category'],tipCode:selectionTip,modelLeaderCode,marketFavoriteCodes:favorites,
      marketRole:marketRole as HadDirectionSelection['marketRole'],validation:'prospective-guarded-unvalidated',selected:parsedSelected};
  } else if(d.primaryPickPolicyVersion!=='coherent-market-primary-v1'&&Object.entries(probabilities).some(([c,n])=>c!==tipCode&&n>=modelProbability))throw new Error('Legacy direction is not the model leader');
  const parsedHandicap=d.handicapAnalysis==null?null:handicapAnalysis(d.handicapAnalysis);
  if(parsedHandicap&&parsedHandicap.straightTipCode!==tipCode)throw new Error('Handicap analysis is not bound to the straight pick');
  if(parsedHandicap?.marketReference&&(
    Date.parse(parsedHandicap.marketReference.observedAt)>Date.parse(publishedAt)
    ||Date.parse(parsedHandicap.marketReference.observedAt)>=Math.min(Date.parse(kickoffTime),Date.parse(cutoffTime))
  ))throw new Error('Handicap SP was observed after publication or cutoff');
  if(parsedHandicap?.version==='handicap-margin-v3'&&(parsedHandicap.distributionBasis!=='had-calibrated-poisson-score-matrix-v1'||!parsedHandicap.straightProbabilities||(['1','X','2'] as const).some(code=>Math.abs(parsedHandicap.straightProbabilities![code]-probabilities[code])>1e-8)))throw new Error('Incoherent straight and handicap probabilities');
  if(quoteSource==='500.com:jczq:HAD') {
    const receipt=object(d.quoteProvenance),quotes=object(receipt.quoteOdds);
    const k=tipCode==='1'?'odds1':tipCode==='X'?'oddsX':'odds2';
    if(receipt.version!=='500-jczq-had-copy-v1'||receipt.source!==quoteSource||receipt.officialDirect!==false
      ||receipt.market!=='HAD'||receipt.priceType!=='lottery-sp'||receipt.observedAt!==quoteObservedAt
      ||receipt.sourceMatchId!==d.sourceMatchId||Date.parse(String(receipt.kickoffTime))!==Date.parse(kickoffTime)
      ||number(quotes[k])!==odds||!!quoteOdds&&(['1','X','2'] as const).some((code)=>number(quotes[code==='1'?'odds1':code==='X'?'oddsX':'odds2'])!==quoteOdds[code])
      ||! /^[a-f0-9]{64}$/.test(text(receipt.receiptHash))) throw new Error('Invalid copied lottery SP receipt');
  }

  if(d.primaryPickPolicyVersion!==undefined&&!['independent-market-primary-v1','coherent-market-primary-v1'].includes(String(d.primaryPickPolicyVersion)))throw new Error('Unknown primary pick policy');
  if(d.primaryPickPolicyVersion!==undefined&&d.supplementaryPolicyVersion!=='supplementary-research-v2')throw new Error('Inconsistent primary pick policy');
  if(d.primaryPickPolicyVersion==='coherent-market-primary-v1'&&(!validCoherentPrimary(d.coherentPrimary,probabilities,parsedHandicap?.overallProbabilities,parsedHandicap?.handicapLine,Boolean(parsedHandicap?.marketReference))||object(d.coherentPrimary).hadCode!==tipCode||directionSelection||parsedHandicap?.historicalCalibration?.applied))throw new Error('Invalid coherent primary selection');
  return {coherentPrimary:d.coherentPrimary as CoherentPrimary|undefined,primaryPickPolicyVersion:d.primaryPickPolicyVersion as Decision['primaryPickPolicyVersion'],decisionId:text(d.decisionId),matchId:text(d.matchId),sourceMatchId:text(d.sourceMatchId),eventVersion:stamp(d.eventVersion),businessDate:date(d.businessDate),homeTeamName:text(d.homeTeamName),awayTeamName:text(d.awayTeamName),matchNo:d.matchNo==null?null:text(d.matchNo),publishedAt,kickoffTime,cutoffTime,tipCode,odds,probabilities,modelProbability,modelGeneratedAt,quoteObservedAt,recordHash,quoteSource,...(quoteOdds?{quoteOdds}:{}),handicapAnalysis:parsedHandicap,directionSelection, supplementaryResearch:parseSupplementaryResearch(d)};
}
function parseSupplementaryResearch(d:Obj):SupplementaryResearch|null{
  if(d.supplementaryPolicyVersion===undefined){if(d.supplementaryResearch!==undefined)throw new Error('Unversioned supplementary picks');return null;}
  if(!['supplementary-research-v1','supplementary-research-v2'].includes(String(d.supplementaryPolicyVersion)))throw new Error('Unsupported supplementary policy');
  if(d.supplementaryResearch===null)return null;
  const r=object(d.supplementaryResearch),h=d.handicapAnalysis==null?null:object(d.handicapAnalysis),exact=object(r.exactScore),total=object(r.totalGoals);
  const probability=(v:unknown)=>{const n=number(v);if(n<0||n>1)throw new Error('Invalid supplementary probability');return n;};
  const home=count(exact.home),away=count(exact.away),p=probability(exact.probability),label=text(exact.label);
  const totalLabel=text(total.label),totalProbability=probability(total.probability);
  const distribution=list(total.distribution).map(value=>{const row=object(value);return {label:text(row.label),probability:probability(row.probability)};});
  const code=(margin:number)=>margin>0?'1':margin<0?'2':'X';
  const winner=distribution.reduce((best,row)=>row.probability>best.probability?row:best,{label:'',probability:-1});
  const legacy=d.supplementaryPolicyVersion==='supplementary-research-v1';
  if(r.version!==d.supplementaryPolicyVersion||r.researchOnly!==true||r.formalPromotionEligible!==false||r.modelValidation!=='unvalidated'
    ||r.priceStatus!=='official-sp-unavailable'||r.odds!==null||r.probabilityBasis!=='unconditional-score-matrix'
    ||r.sourceMatchId!==d.sourceMatchId||r.eventVersion!==d.eventVersion||r.modelGeneratedAt!==d.modelGeneratedAt
    ||r.hadInputHash!==d.hadInputHash||r.handicapInputHash!==(h?.inputHash??null)
    ||exact.rule!==(legacy?'highest-probability-aligned-HAD-HHAD':'highest-probability-full-score-matrix')||total.rule!=='highest-probability-total-bucket-lowest-tie'
    ||label!==`${home}-${away}`||p<=0||(legacy&&(!h||code(home-away)!==d.tipCode||code(home-away+number(h.handicapLine))!==h.tipCode))
    ||distribution.length!==8||distribution.some((row,i)=>row.label!==(i===7?'7+':String(i)))
    ||Math.abs(distribution.reduce((sum,row)=>sum+row.probability,0)-1)>1e-9
    ||winner.label!==totalLabel||winner.probability!==totalProbability||! /^[a-f0-9]{64}$/.test(text(r.contentHash)))throw new Error('Invalid frozen supplementary picks');
  return {version:r.version as SupplementaryResearch['version'],contentHash:String(r.contentHash),researchOnly:true,
    exactScore:{home,away,label,probability:p},totalGoals:{label:totalLabel,probability:totalProbability,distribution}};
}
function supplementaryResults(value:unknown,d:Decision,parent:Settlement):SingleRow['supplementarySettlement']{
  if(value==null)return null;
  if(!d.supplementaryResearch)throw new Error('Supplementary result without frozen picks');
  const raw=object(value);
  const parse=(key:'exactScore'|'totalGoals'):SupplementaryResult=>{
    const row=object(raw[key]),result:SupplementaryResult={state:state(row.state),resultEventId:row.resultEventId==null?null:text(row.resultEventId)};
    if(result.resultEventId!==(parent.resultEventId??null))throw new Error('Supplementary result event mismatch');
    if(['WON','LOST'].includes(parent.state)){
      if(!parent.score)throw new Error('Missing official score');
      const [home,away]=parent.score.split('-').map(Number),actual=key==='exactScore'?parent.score:home+away>=7?'7+':String(home+away);
      if(row.actual!==actual||row.score!==parent.score||row.state!==(actual===d.supplementaryResearch![key].label?'WON':'LOST'))throw new Error('Supplementary settlement mismatch');
      result.actual=actual;result.score=parent.score;
    }else if(result.state!==parent.state||row.actual!=null||row.score!=null)throw new Error('Supplementary settlement state mismatch');
    return result;
  };
  return {exactScore:parse('exactScore'),totalGoals:parse('totalGoals')};
}
function settlement(v:unknown):Settlement{
  const s=object(v),result:Settlement={state:state(s.state)};
  if(s.score!=null){result.score=text(s.score);if(!/^\d+-\d+$/.test(result.score))throw new Error('Invalid score');}
  if(s.actual!=null)result.actual=outcome(s.actual);
  if(s.resultEventId!=null)result.resultEventId=text(s.resultEventId);
  if(s.legs!=null)result.legs=list(s.legs).map(v=>{const l=object(v);return {decisionId:text(l.decisionId),selectionId:l.selectionId==null?undefined:text(l.selectionId),state:state(l.state),score:l.score==null?null:text(l.score)};});
  return result;
}
function strategyAssessment(value:unknown,d:Decision):StrategyAssessment|null|undefined{
  if(value===undefined)return undefined;if(value===null)return null;
  const a=object(value),calibration=object(a.calibration),codes=['1','X','2'] as const;
  const finiteTree=(v:unknown,depth=0):void=>{
    if(depth>20)throw new Error('Strategy assessment nesting invalid');
    if(typeof v==='number')number(v);
    else if(v&&typeof v==='object')Object.values(v).forEach(item=>finiteTree(item,depth+1));
  };finiteTree(a);
  if(a.version!=='evidence-price-recommendation-v1'||a.scope!=='shadow-reference-only'
    ||a.decisionId!==d.decisionId||a.decisionRecordHash!==d.recordHash
    ||a.sourceMatchId!==d.sourceMatchId||a.eventVersion!==d.eventVersion||a.businessDate!==d.businessDate
    ||a.formalEligible!==false||a.primary!==null||a.companion!==null
    ||!['observation','research-value-candidates','unavailable'].includes(String(a.selectionStatus))
    ||!['unavailable','unverified'].includes(String(calibration.status))||calibration.conservativeProbability!==null
    ||!/^assessment_[a-f0-9]{64}$/.test(text(a.id))||!/^[a-f0-9]{64}$/.test(text(a.contentHash)))throw new Error('Invalid strategy assessment binding');
  const probability=(v:unknown)=>{const p=number(v);if(p<0||p>1)throw new Error('Invalid strategy probability');return p;};
  const nullable=(v:unknown,parse:(value:unknown)=>number)=>v===null?null:parse(v);
  const distributions=object(a.distributions);
  const vectors={} as Record<'HAD'|'HHAD',Record<Outcome,number>|null>;
  const fairVectors={} as typeof vectors,quoteVectors={} as typeof vectors;
  for(const market of ['HAD','HHAD'] as const){
    const row=object(distributions[market]);
    if(row.probabilityBasis!=='unconditional'||row.modelValidation!=='unvalidated')throw new Error('Invalid strategy distribution basis');
    let model:Record<Outcome,number>|null=null,fair:Record<Outcome,number>|null=null;
    for(const key of ['modelProbabilities','marketProbabilities']){
      if(row[key]===null)continue;const raw=object(row[key]),p={'1':probability(raw['1']),X:probability(raw.X),'2':probability(raw['2'])};
      if(Math.abs(p['1']+p.X+p['2']-1)>1e-6)throw new Error('Invalid strategy probability vector');
      if(key==='modelProbabilities')model=p;else fair=p;
    }
    const expected=market==='HAD'?d.probabilities:d.handicapAnalysis?.overallProbabilities;
    if(model&&expected&&codes.some(code=>Math.abs(model![code]-expected[code])>1e-8))throw new Error('Strategy probabilities differ from frozen decision');
    const quote=row.quoteOdds===null?null:frozenQuoteOdds(row.quoteOdds)??null;
    const expectedQuote=market==='HAD'?d.quoteOdds:d.handicapAnalysis?.marketReference?.odds;
    if(quote&&expectedQuote&&codes.some(code=>quote[code]!==expectedQuote[code]))throw new Error('Strategy prices differ from frozen decision');
    if((fair===null)!==(quote===null)||fair&&quote&&codes.some(code=>Math.abs(fair![code]-(1/quote[code])/codes.reduce((sum,item)=>sum+1/quote[item],0))>1e-8))throw new Error('Invalid strategy market prices');
    vectors[market]=model;fairVectors[market]=fair;quoteVectors[market]=quote;
  }
  const candidates=list(a.candidates).map((value):StrategyAssessment['candidates'][number]=>{
    const c=object(value),market=c.market,tipCode=outcome(c.tipCode);
    if((market!=='HAD'&&market!=='HHAD')||c.probabilityBasis!=='unconditional'||c.formalEligible!==false
      ||c.calibratedProbability!==null||c.conservativeProbability!==null||c.conservativeExpectedValue!==null
      ||typeof c.researchValueEligible!=='boolean')throw new Error('Invalid strategy candidate');
    const modelProbability=nullable(c.modelProbability,probability),marketProbability=nullable(c.marketProbability,probability);
    const odds=nullable(c.odds,number),ev=nullable(c.modelExpectedValue,number),gap=nullable(c.modelMarketGap,number),breakEven=nullable(c.breakEvenProbability,probability);
    if(modelProbability!==(vectors[market]?.[tipCode]??null)||marketProbability!==(fairVectors[market]?.[tipCode]??null)||odds!==(quoteVectors[market]?.[tipCode]??null)||odds!==null&&odds<=1
      ||(ev===null)!==(modelProbability===null||odds===null)||ev!==null&&Math.abs(ev-(modelProbability!*odds!-1))>1e-8
      ||(gap===null)!==(modelProbability===null||marketProbability===null)||gap!==null&&Math.abs(gap-(modelProbability!-marketProbability!))>1e-8
      ||(breakEven===null)!==(odds===null)||breakEven!==null&&Math.abs(breakEven-1/odds!)>1e-8)throw new Error('Invalid strategy price arithmetic');
    const reasons=list(c.reasons).map(text),risks=list(c.risks).map(text);
    if(c.researchValueEligible&&(reasons.length||ev===null||ev<=0))throw new Error('Invalid strategy research candidate');
    return{id:text(c.id),market,tipCode,modelProbability,modelExpectedValue:ev,researchValueEligible:c.researchValueEligible,reasons,risks};
  });
  if(candidates.length!==6||new Set(candidates.map(c=>`${c.market}:${c.tipCode}`)).size!==6||new Set(candidates.map(c=>c.id)).size!==6)throw new Error('Incomplete strategy candidates');
  const eligible=list(a.eligibleCandidates).map(value=>text(object(value).id)),expectedEligible=candidates.filter(c=>c.researchValueEligible).map(c=>c.id);
  const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,item])=>[key,canonical(item)])):value;
  if(list(a.eligibleCandidates).some(value=>JSON.stringify(canonical(value))!==JSON.stringify(canonical(list(a.candidates).find(candidate=>object(candidate).id===object(value).id)))))throw new Error('Strategy eligible candidate differs from source');
  if(eligible.length!==expectedEligible.length||new Set(eligible).size!==eligible.length||eligible.some(id=>!expectedEligible.includes(id))
    ||(a.selectionStatus==='research-value-candidates')!==(eligible.length>0))throw new Error('Invalid strategy eligibility summary');
  return{version:'evidence-price-recommendation-v1',id:text(a.id),contentHash:text(a.contentHash),asOf:stamp(a.asOf),decisionId:d.decisionId,decisionRecordHash:d.recordHash,scope:'shadow-reference-only',
    selectionStatus:a.selectionStatus as StrategyAssessment['selectionStatus'],reasons:list(a.reasons).map(text),formalEligible:false,primary:null,companion:null,
    calibration:{status:calibration.status as StrategyAssessment['calibration']['status']},candidates};
}
function single(v:unknown):SingleRow{
  const x=object(v),d=decision(x.decision),s=settlement(x.settlement);
  if(['WON','LOST'].includes(s.state)&&(!s.actual||!s.score||(s.actual===d.tipCode)!==(s.state==='WON')))throw new Error('Settlement disagrees with decision');
  const hs=x.handicapSettlement==null?null:settlement(x.handicapSettlement);
  if(hs&&['WON','LOST'].includes(hs.state)&&d.handicapAnalysis&&(!hs.actual||!hs.score||(hs.actual===(publishedHandicapCode(d)))!==(hs.state==='WON')))throw new Error('Handicap settlement disagrees with decision');
  let quality:SelectionQuality|null=null,scores:PublishedScores|null=null,research:OutcomeCategoryResearch|null=null;
  if(x.selectionQuality!=null){
    const q=object(x.selectionQuality),qualified=q.qualified===true;
    if(!['recommendation-selection-quality-v1','recommendation-selection-quality-v2'].includes(String(q.version))||q.validation!=='unvalidated'||q.status!==(qualified?'reference-qualified':'watch')||q.priceFilterApplied!==(q.version==='recommendation-selection-quality-v2'))throw new Error('Invalid selection quality');
    const pair=(v:unknown)=>{const a=object(v);return {home:a.home==null?null:count(a.home),away:a.away==null?null:count(a.away)};};
    const samples=q.samples==null?null:object(q.samples);
    quality={version:q.version as SelectionQuality['version'],status:qualified?'reference-qualified':'watch',qualified,reasons:list(q.reasons).map(text),samples:samples?{elo:pair(samples.elo),form:pair(samples.form)}:null,probabilityLead:q.probabilityLead==null?null:number(q.probabilityLead),marketProbability:q.marketProbability==null?null:number(q.marketProbability),modelMarketGap:q.modelMarketGap==null?null:number(q.modelMarketGap),expectedValue:q.expectedValue==null?null:number(q.expectedValue),marketFavorite:q.marketFavorite===true};
    if(q.crossTrack!=null){
      const c=object(q.crossTrack),referenceTipCode=outcome(c.referenceTipCode),referenceRecordedAt=stamp(c.referenceRecordedAt);
      if(c.version!=='recommendation-cross-track-conflict-v1'||c.reason!=='cross-track-direction-conflict'
        ||c.sourceMatchId!==d.sourceMatchId||Date.parse(String(c.eventVersion))!==Date.parse(d.eventVersion)
        ||c.market!=='HAD'||c.publishedTipCode!==d.tipCode||referenceTipCode===d.tipCode
        ||!(/^[a-f0-9]{64}$/.test(String(c.referenceHash||'')))
        ||Date.parse(referenceRecordedAt)>=Date.parse(d.cutoffTime)
        ||c.knownAtPublication!==(Date.parse(referenceRecordedAt)<=Date.parse(d.publishedAt))
        ||qualified||!quality.reasons.includes('cross-track-direction-conflict'))throw new Error('Invalid cross-track diagnostic');
      quality.crossTrack={referenceTipCode,referenceRecordedAt,knownAtPublication:c.knownAtPublication};
    }
    // The explicit current-view scope binds to the frozen coherent anchor.
    // Unscoped historical records retain their original HAD assessment.
    let assessedProbability:number|undefined=d.modelProbability,assessedOdds:number|undefined=d.odds;
    if(q.assessmentBasis!==undefined){
      if(q.assessmentBasis!=='coherent-primary-anchor-v1'||d.primaryPickPolicyVersion!=='coherent-market-primary-v1'||!d.coherentPrimary)throw new Error('Invalid selection quality assessment basis');
      quality.assessmentBasis=q.assessmentBasis;quality.assessedMarket=d.coherentPrimary.anchorMarket;
      if(d.coherentPrimary.anchorMarket==='HHAD'){
        const code=d.coherentPrimary.anchorCode;
        assessedProbability=d.handicapAnalysis?.overallProbabilities?.[code];
        assessedOdds=d.handicapAnalysis?.marketReference?.odds?.[code];
      }
    }
    if(quality.expectedValue!=null&&(assessedProbability==null||assessedOdds==null||Math.abs(quality.expectedValue-(assessedProbability*assessedOdds-1))>1e-8))throw new Error('Selection quality EV disagrees with frozen decision');
    if(qualified&&quality.reasons.length)throw new Error('Contradictory selection quality');
  }
  if(x.scoreDistribution!=null){
    const p=object(x.scoreDistribution);
    if(p.version!=='published-score-distribution-v1'||p.decisionId!==d.decisionId||p.recordHash!==d.recordHash||!['available','unavailable'].includes(String(p.status)))throw new Error('Invalid score binding');
    const score=(v:unknown):PublishedScore=>{const r=object(v),home=count(r.home),away=count(r.away),probability=number(r.probability);if(probability<=0||probability>1||r.label!==`${home}-${away}`)throw new Error('Invalid score probability');return {home,away,label:String(r.label),probability,hadCode:outcome(r.hadCode),hhadCode:r.hhadCode===null&&!d.handicapAnalysis?null:outcome(r.hhadCode)};};
    const topScores=list(p.topScores).map(score),alignedScores=list(p.alignedScores).map(score);
    const totalGoals=p.totalGoals===undefined?undefined:list(p.totalGoals).map(value=>{
      const row=object(value),probability=number(row.probability);
      if(probability<0||probability>1)throw new Error('Invalid total-goals probability');
      return {label:text(row.label),probability};
    });
    if(totalGoals&&(p.status==='available'
      ? totalGoals.length!==8||totalGoals.some((row,index)=>row.label!==(index===7?'7+':String(index)))
        ||Math.abs(totalGoals.reduce((sum,row)=>sum+row.probability,0)-1)>1e-9
        ||totalGoals.some((row,index)=>row.probability+1e-9<topScores.filter(score=>Math.min(7,score.home+score.away)===index).reduce((sum,score)=>sum+score.probability,0))
      :totalGoals.length!==0))throw new Error('Invalid total-goals binding');
    scores={version:p.version,status:p.status as PublishedScores['status'],decisionId:d.decisionId,recordHash:d.recordHash,topScores,alignedScores,totalGoals};
    if(scores.alignedScores.some(r=>r.hadCode!==d.tipCode||(d.primaryPickPolicyVersion==='coherent-market-primary-v1'?d.coherentPrimary?.hhadCode!=null&&r.hhadCode!==d.coherentPrimary.hhadCode:r.hhadCode!==(d.handicapAnalysis?.tipCode??null))))throw new Error('Incoherent aligned score');
  }
  if(d.supplementaryResearch&&scores?.status==='available'){
    const frozen=d.supplementaryResearch,aligned=frozen.version==='supplementary-research-v2'?scores.topScores[0]:scores.alignedScores[0];
    if(!aligned||aligned.label!==frozen.exactScore.label||aligned.probability!==frozen.exactScore.probability
      ||scores.totalGoals?.some((row,i)=>row.label!==frozen.totalGoals.distribution[i].label||row.probability!==frozen.totalGoals.distribution[i].probability))throw new Error('Supplementary picks differ from frozen matrix');
  }
  if(x.outcomeResearch!=null){
    const r=object(x.outcomeResearch),category=r.category;
    if(r.version!=='outcome-category-research-v1'||r.decisionId!==d.decisionId||r.recordHash!==d.recordHash
      ||r.researchOnly!==true||r.formalPromotionEligible!==false
      ||!['strong-favorite','balanced-draw','upset-signal','watch'].includes(String(category)))throw new Error('Invalid outcome research binding');
    const candidateCode=r.candidateCode==null?null:outcome(r.candidateCode);
    const modelLeaderCode=r.modelLeaderCode==null?undefined:outcome(r.modelLeaderCode);
    const marketFavoriteCode=r.marketFavoriteCode==null?undefined:outcome(r.marketFavoriteCode);
    const outcomes=list(r.outcomes).map(value=>{const o=object(value),code=outcome(o.code),modelProbability=number(o.modelProbability),fairMarketProbability=number(o.fairMarketProbability),odds=number(o.odds),probabilityEdge=number(o.probabilityEdge),expectedValue=number(o.expectedValue),modelRank=count(o.modelRank),marketRank=count(o.marketRank);
      if(modelProbability<0||modelProbability>1||fairMarketProbability<0||fairMarketProbability>1||odds<=1
        ||modelRank<1||modelRank>3||marketRank<1||marketRank>3
        ||Math.abs(modelProbability-d.probabilities[code])>1e-8||Math.abs(odds-(d.quoteOdds?.[code]??NaN))>1e-8
        ||Math.abs(probabilityEdge-(modelProbability-fairMarketProbability))>1e-8
        ||Math.abs(expectedValue-(modelProbability*odds-1))>1e-8)throw new Error('Invalid outcome research arithmetic');
      return {code,modelProbability,fairMarketProbability,odds,probabilityEdge,expectedValue,modelRank,marketRank};});
    if(outcomes.length!==0&&(
      outcomes.length!==3||new Set(outcomes.map(o=>o.code)).size!==3
      ||Math.abs(outcomes.reduce((total,o)=>total+o.fairMarketProbability,0)-1)>1e-8
      ||outcomes.some(o=>Math.abs(o.fairMarketProbability-(1/o.odds)/outcomes.reduce((total,item)=>total+1/item.odds,0))>1e-8)
      ||modelLeaderCode!==outcomes.find(o=>o.modelRank===1)?.code
      ||marketFavoriteCode!==outcomes.find(o=>o.marketRank===1)?.code))throw new Error('Invalid outcome research ranks');
    const reasons=list(r.reasons).map(text),evidenceCodes=list(r.evidenceCodes).map(text),researchQualified=r.researchQualified===true;
    const candidate=outcomes.find(o=>o.code===candidateCode);
    if(typeof r.researchQualified!=='boolean'
      ||(candidateCode&&!candidate)||(!candidateCode&&researchQualified)
      ||(researchQualified&&(category!=='strong-favorite'||reasons.length>0
        ||!candidate||candidate.probabilityEdge<0.015||candidate.expectedValue<0.025))
      ||(outcomes.length===0&&(category!=='watch'||candidateCode!==null))
      ||(category==='watch'&&candidateCode!==null)
      ||(category==='strong-favorite'&&(!candidate||candidateCode!==modelLeaderCode||candidateCode!==marketFavoriteCode))
      ||(category==='balanced-draw'&&(candidateCode!=='X'||!reasons.includes('category-holdout-unvalidated')))
      ||(category==='upset-signal'&&(!candidate||candidateCode==='X'||candidate.marketRank===1
        ||!reasons.includes('category-holdout-unvalidated'))))throw new Error('Contradictory outcome research');
    research={version:'outcome-category-research-v1',decisionId:d.decisionId,recordHash:d.recordHash,researchOnly:true,formalPromotionEligible:false,
      category:category as OutcomeCategoryResearch['category'],candidateCode,modelLeaderCode,marketFavoriteCode,researchQualified,reasons,evidenceCodes,outcomes};
  }
  return {decision:d,settlement:s,handicapSettlement:hs,supplementarySettlement:supplementaryResults(x.supplementarySettlement,d,s),selectionQuality:quality,strategyAssessment:strategyAssessment(x.strategyAssessment,d),scoreDistribution:x.scoreDistribution===undefined?undefined:scores,outcomeResearch:x.outcomeResearch===undefined?undefined:research};
}
function comboSelection(v:unknown,parent:Decision,rawParent:Obj):ComboSelection{
  const s=object(v),market=s.market,tipCode=outcome(s.tipCode),handicapLine=number(s.handicapLine),odds=number(s.odds),modelProbability=number(s.modelProbability);
  if(s.version!=='combo-selection-v1'||s.probabilityBasis!=='unconditional'||(market!=='HAD'&&market!=='HHAD'))throw new Error('Unsupported combo selection');
  const p=object(s.probabilities),q=object(s.quoteOdds),probabilities={'1':number(p['1']),X:number(p.X),'2':number(p['2'])},quoteOdds={'1':number(q['1']),X:number(q.X),'2':number(q['2'])};
  if(!Number.isSafeInteger(handicapLine)||Object.values(probabilities).some(n=>n<0||n>1)||Math.abs(probabilities['1']+probabilities.X+probabilities['2']-1)>1e-6||Math.abs(probabilities[tipCode]-modelProbability)>1e-9||Object.entries(probabilities).some(([code,n])=>code!==tipCode&&n>=modelProbability)||Object.values(quoteOdds).some(n=>n<=1)||quoteOdds[tipCode]!==odds)throw new Error('Invalid combo selection probability or SP');
  const selectionId=text(s.selectionId),decisionId=text(s.decisionId),decisionRecordHash=text(s.decisionRecordHash),recordHash=text(s.recordHash),quoteSource=text(s.quoteSource),quoteObservedAt=stamp(s.quoteObservedAt);
  if(decisionId!==parent.decisionId||decisionRecordHash!==parent.recordHash||!/^selection_[a-f0-9]{64}$/.test(selectionId)||!/^[a-f0-9]{64}$/.test(recordHash)||Date.parse(quoteObservedAt)>Date.parse(parent.publishedAt))throw new Error('Invalid selection evidence binding');
  let expectedProbabilities:Record<Outcome,number>,expectedQuotes:Obj,expectedSource:unknown,expectedObservedAt:unknown;
  if(market==='HAD'){
    if(handicapLine!==0||tipCode!==parent.tipCode||odds!==parent.odds)throw new Error('Changed HAD combo direction');
    expectedProbabilities=parent.probabilities;expectedQuotes=object(rawParent.quoteOdds);expectedSource=parent.quoteSource;expectedObservedAt=parent.quoteObservedAt;
  }else{
    const h=parent.handicapAnalysis,rawH=object(rawParent.handicapAnalysis),reference=object(rawH.marketReference);
    if(!h||handicapLine===0||handicapLine!==h.handicapLine)throw new Error('Invalid bound handicap line');
    expectedProbabilities=h.overallProbabilities??h.probabilities;expectedQuotes=object(reference.odds);expectedSource=reference.source;expectedObservedAt=reference.observedAt;
    if(h.probabilityBasis==='conditional-on-straight-primary'&&!h.overallProbabilities)throw new Error('Conditional probability cannot rank a combo');
  }
  if(quoteSource!==expectedSource||quoteObservedAt!==expectedObservedAt||(['1','X','2'] as const).some(code=>Math.abs(probabilities[code]-expectedProbabilities[code])>1e-9||quoteOdds[code]!==expectedQuotes[code]))throw new Error('Selection differs from archived market evidence');
  return {version:'combo-selection-v1',selectionId,decisionId,decisionRecordHash,recordHash,market,handicapLine,tipCode,odds,modelProbability,probabilityBasis:'unconditional',probabilities,quoteOdds,quoteObservedAt,quoteSource};
}
function combo(v:unknown):Combo{
  const c=object(v);if(c.size!==2&&c.size!==3)throw new Error('Invalid combo size');
  if(c.version!=='unified-combo-v1'&&c.version!=='unified-combo-v2'&&c.version!=='unified-combo-v3')throw new Error('Unsupported combo contract');
  const rawLegs=list(c.legs).map(object),legs=rawLegs.map(decision),ids=list(c.decisionIds).map(text);
  if(legs.length!==c.size||ids.length!==c.size||new Set(legs.map(l=>l.sourceMatchId)).size!==c.size||legs.some((l,i)=>l.decisionId!==ids[i]))throw new Error('Invalid combo decision binding');
  let selections:ComboSelection[]|undefined,selectionIds:string[]|undefined;
  if(c.version==='unified-combo-v2'||c.version==='unified-combo-v3'){
    const rawSelections=list(c.selections);selectionIds=list(c.selectionIds).map(text);
    if(rawSelections.length!==c.size||selectionIds.length!==c.size||new Set(selectionIds).size!==c.size)throw new Error('Invalid combo selection count');
    selections=rawSelections.map((s,i)=>comboSelection(s,legs[i],rawLegs[i]));
    if(selections.some((s,i)=>s.selectionId!==selectionIds![i]))throw new Error('Invalid combo selection binding');
  }else if(c.selections!=null||c.selectionIds!=null)throw new Error('Legacy combo cannot override its bound direction');
  const rawTotalOdds=number(c.rawTotalOdds),totalOdds=number(c.totalOdds),product=(selections??legs).reduce((p,l)=>p*l.odds,1);
  if(Math.abs(rawTotalOdds-product)>1e-8||rawTotalOdds<(c.size===2?2.5:5)||Math.abs(totalOdds-product)>.005001)throw new Error('Invalid SP product');
  const frozenAt=c.frozenAt==null?undefined:stamp(c.frozenAt);
  if(frozenAt&&legs.some(l=>Date.parse(frozenAt)>=Date.parse(l.cutoffTime)))throw new Error('Post-cutoff combo');
  return {version:c.version,id:text(c.id),businessDate:date(c.businessDate),size:c.size,totalOdds,rawTotalOdds,legs,decisionIds:ids,selections,selectionIds,freezeAt:stamp(c.freezeAt),frozenAt,generatedAt:stamp(c.generatedAt)};
}
const comboRow=(v:unknown):ComboRow=>{const x=object(v),c=combo(x.combo),s=settlement(x.settlement);if(!c.frozenAt)throw new Error('Unfrozen combo in record');if(s.legs&&(s.legs.length!==c.size||new Set(s.legs.map(l=>l.decisionId)).size!==c.size||s.legs.some(l=>!c.decisionIds.includes(l.decisionId)||(c.selections&&l.selectionId!==c.selections.find(a=>a.decisionId===l.decisionId)?.selectionId))))throw new Error('Settlement bindings disagree');
  const currentAdvisory=x.currentAdvisory==null?undefined:list(x.currentAdvisory).map(value=>{const a=object(value),decisionId=text(a.decisionId),referenceTipCode=outcome(a.referenceTipCode),referenceRecordedAt=stamp(a.referenceRecordedAt),index=c.decisionIds.indexOf(decisionId),leg=c.legs[index];if(index<0||c.selections?.[index]?.market==='HHAD'||referenceTipCode===leg.tipCode||Date.parse(referenceRecordedAt)>=Date.parse(leg.cutoffTime)||a.knownAtFreeze!==(Date.parse(referenceRecordedAt)<=Date.parse(c.frozenAt!)))throw new Error('Invalid current combo advisory');return {decisionId,referenceTipCode,referenceRecordedAt,knownAtFreeze:a.knownAtFreeze as boolean};});
  return {combo:c,settlement:s,currentAdvisory};};
export const parseRecommendationSingleRow=(value:unknown):SingleRow=>single(value);
export const parseRecommendationComboRow=(value:unknown):ComboRow=>comboRow(value);
function dualResearchV2(value:unknown):DualResearchV2Row{
  const r=object(value),recordedAt=stamp(r.recordedAt),cutoffAt=stamp(r.cutoffAt),eventVersion=stamp(r.eventVersion);
  if(r.version!=='dual-choice-research-v2'||r.researchOnly!==true||r.formalPromotion!==false||r.totalStake!==2
    ||!/^dual_research_v2_[a-f0-9]{64}$/.test(text(r.id))||!/^[a-f0-9]{64}$/.test(text(r.recordHash))
    ||Date.parse(recordedAt)>=Date.parse(cutoffAt)||Date.parse(recordedAt)>=Date.parse(eventVersion))throw new Error('Invalid dual research binding');
  const selections=list(r.selections).map(item=>{
    const s=object(item),market=s.market,tipCode=outcome(s.tipCode),handicapLine=number(s.handicapLine),
      odds=number(s.odds),modelProbability=number(s.modelProbability),quoteObservedAt=stamp(s.quoteObservedAt);
    if((market!=='HAD'&&market!=='HHAD')||!Number.isSafeInteger(handicapLine)
      ||(market==='HAD'&&handicapLine!==0)||(market==='HHAD'&&handicapLine===0)
      ||odds<=1||modelProbability<0||modelProbability>1
      ||Date.parse(quoteObservedAt)>Date.parse(recordedAt)||Date.parse(recordedAt)-Date.parse(quoteObservedAt)>15*60000)
      throw new Error('Invalid dual research selection');
    return {market:market as 'HAD'|'HHAD',tipCode,handicapLine,odds,modelProbability,quoteObservedAt};
  });
  if(selections.length!==2||selections[0].market===selections[1].market
    &&selections[0].tipCode===selections[1].tipCode)throw new Error('Duplicate dual research direction');
  const unionProbability=number(r.unionProbability);
  if(unionProbability<0||unionProbability>1||unionProbability+1e-6<Math.max(...selections.map(s=>s.modelProbability))
    ||unionProbability>selections.reduce((sum,s)=>sum+s.modelProbability,0)+1e-6)throw new Error('Invalid dual research union');
  if(selections[0].market===selections[1].market
    &&Math.abs(unionProbability-selections.reduce((sum,s)=>sum+s.modelProbability,0))>1e-6)
    throw new Error('Same-market outcomes must be exclusive');
  const settlementRaw=object(r.settlement),settlementState=state(settlementRaw.state),
    grossReturn=settlementRaw.grossReturn==null?null:number(settlementRaw.grossReturn),
    netProfit=settlementRaw.netProfit==null?null:number(settlementRaw.netProfit);
  if((grossReturn===null)!==(netProfit===null)||grossReturn!==null&&Math.abs(netProfit!-(grossReturn-2))>1e-6
    ||(['PENDING','DISPUTED'].includes(settlementState)&&(grossReturn!==null||netProfit!==null)))
    throw new Error('Invalid dual research settlement');
  return {version:'dual-choice-research-v2',id:text(r.id),sourceMatchId:text(r.sourceMatchId),matchId:text(r.matchId),
    eventVersion,businessDate:date(r.businessDate),homeTeamName:text(r.homeTeamName),awayTeamName:text(r.awayTeamName),
    recordedAt,cutoffAt,recordHash:text(r.recordHash),researchOnly:true,formalPromotion:false,totalStake:2,
    unionProbability,selections,settlement:{state:settlementState,grossReturn,netProfit,
      resultEventId:settlementRaw.resultEventId==null?null:text(settlementRaw.resultEventId)}};
}
function summary(v:unknown):Summary{
  const s=object(v),r:Summary={published:count(s.published),settled:count(s.settled),won:count(s.won),lost:count(s.lost),pending:count(s.pending),void:count(s.void),disputed:count(s.disputed),hitRate:null};
  if(r.won+r.lost!==r.settled||r.settled+r.pending+r.void+r.disputed!==r.published)throw new Error('Inconsistent statistics');
  r.hitRate=r.settled?r.won/r.settled:null;
  for(const k of ['brier','logLoss','marketBrier'] as const)if(s[k]!=null){r[k]=number(s[k]);if(r[k]!<0)throw new Error('Invalid model metric');}
  return r;
}
function supplementarySummary(v:unknown):SupplementarySummary{
  const s=object(v);
  if(s.version!=='supplementary-research-v1'||s.researchOnly!==true||s.modelValidation!=='unvalidated'||s.roi!==null)throw new Error('Invalid supplementary statistics');
  const exactScore=summary(s.exactScore),totalGoals=summary(s.totalGoals);
  if(['published','settled','pending','void','disputed'].some(key=>exactScore[key as keyof Summary]!==totalGoals[key as keyof Summary]))throw new Error('Supplementary denominator mismatch');
  return {exactScore,totalGoals,excludedWithoutFrozenPicks:count(s.excludedWithoutFrozenPicks)};
}
export const parseRecommendationSummary=(value:unknown):Summary=>summary(value);
function handicapBreakdown(v:unknown):HandicapBreakdown{
  const b=object(v),r:HandicapBreakdown={standaloneV1:summary(b.standaloneV1),companionV2All:summary(b.companionV2All),companionV2WhenHadWon:summary(b.companionV2WhenHadWon),companionV2BothWon:summary(b.companionV2BothWon)};
  if(b.coherentPrimaryV1!=null)r.coherentPrimaryV1=summary(b.coherentPrimaryV1);
  if(b.independentPrimaryV1!=null)r.independentPrimaryV1=summary(b.independentPrimaryV1);
  if(b.companionV3All!=null||b.companionV3WhenHadWon!=null||b.companionV3BothWon!=null){r.companionV3All=summary(b.companionV3All);r.companionV3WhenHadWon=summary(b.companionV3WhenHadWon);r.companionV3BothWon=summary(b.companionV3BothWon);}
  for(const [all,conditional,both] of [[r.companionV2All,r.companionV2WhenHadWon,r.companionV2BothWon],[r.companionV3All,r.companionV3WhenHadWon,r.companionV3BothWon]])if(all&&conditional&&both&&(conditional.published>all.published||both.published!==all.published||both.won>all.won||both.won!==conditional.won))throw new Error('Inconsistent handicap cohort statistics');
  return r;
}
function calibrationGroup(v:unknown):HandicapCalibrationGroup{
  const g=object(v),triplet=(x:unknown)=>{const o=object(x);return {'1':number(o['1']),X:number(o.X),'2':number(o['2'])};};
  const metrics=g.metrics==null?null:(()=>{const m=object(g.metrics);const result:NonNullable<HandicapCalibrationGroup['metrics']>={};for(const key of ['holdout','rawBrier','calibratedBrier','rawLogLoss','calibratedLogLoss','rawHitRate','calibratedHitRate'] as const)if(m[key]!=null)result[key]=number(m[key]);return result;})();
  return {key:text(g.key),rows:count(g.rows),active:Boolean(g.active),reason:text(g.reason),bias:triplet(g.bias),meanRaw:triplet(g.meanRaw),actualShare:triplet(g.actualShare),metrics};
}
function calibrationProfile(v:unknown):HandicapCalibrationProfile{
  const p=object(v),groupsObj=object(p.groups),groups:Record<string,HandicapCalibrationGroup>={};
  for(const [key,value] of Object.entries(groupsObj)){const parsed=calibrationGroup(value);if(parsed.key!==key)throw new Error('Calibration group key mismatch');groups[key]=parsed;}
  const profileHash=text(p.profileHash);if(!/^[a-f0-9]{64}$/.test(profileHash))throw new Error('Invalid calibration profile hash');
  return {version:text(p.version),profileHash,sampleRows:count(p.sampleRows),groups};
}
function hitRateTarget(value:unknown):HitRateTarget{
 const t=object(value);
 if(t.version!=='had-hit-rate-target-v1'||t.market!=='HAD'||t.scope!=='per-model-version-final-precutoff-published-single'
   ||t.thresholdScope!=='observational-target-only-not-formal-promotion'||t.evidenceRule!=='minimum-samples-and-days-and-95pct-wilson-lower-bound-at-target'
   ||t.formalPromotion!==false||t.targetHitRate!==.65||t.minimumSettled!==100||t.minimumMatchDays!==7)throw new Error('Invalid hit-rate target policy');
 const through=date(t.asOfBusinessDate),target=.65,minimumSettled=100,minimumMatchDays=7;
 const parseCohort=(raw:unknown):HitRateTargetCohort=>{
  const c=object(raw),published=count(c.published),settled=count(c.settled),won=count(c.won),pending=count(c.pending),voided=count(c.void),disputed=count(c.disputed),excludedSettlements=count(c.excludedSettlements),days=count(c.independentMatchDays);
  const pendingFromPastBusinessDays=count(c.pendingFromPastBusinessDays),pendingPastBusinessDays=count(c.pendingPastBusinessDays);
  const hitRate=c.hitRate===null?null:number(c.hitRate);
  if(won>settled||published!==settled+pending+voided+disputed+excludedSettlements||hitRate!==(settled?won/settled:null)
    ||days>settled||(settled===0?days!==0:days===0)||pendingFromPastBusinessDays>pending||pendingPastBusinessDays>pendingFromPastBusinessDays
    ||(pendingFromPastBusinessDays===0?pendingPastBusinessDays!==0:pendingPastBusinessDays===0))throw new Error('Invalid hit-rate target counts');
  let interval:HitRateTargetCohort['hitRateInterval95']=null;
  if(settled){
   const rawInterval=object(c.hitRateInterval95),lower=number(rawInterval.lower),upper=number(rawInterval.upper),z=1.959963984540054,p=won/settled,den=1+z*z/settled;
   const center=(p+z*z/(2*settled))/den,spread=z*Math.sqrt(p*(1-p)/settled+z*z/(4*settled*settled))/den;
   if(Math.abs(lower-Math.max(0,center-spread))>1e-10||Math.abs(upper-Math.min(1,center+spread))>1e-10)throw new Error('Invalid hit-rate target interval');
   interval={lower,upper};
  }else if(c.hitRateInterval95!==null)throw new Error('Empty hit-rate target interval');
  const numericTargetReached=hitRate===null?null:hitRate>=target,sampleSufficient=settled>=minimumSettled&&days>=minimumMatchDays;
  const blockers=[...(settled<minimumSettled?['insufficient-settled-events']:[]),...(days<minimumMatchDays?['insufficient-independent-match-days']:[]),...(!interval||interval.lower<target?['confidence-lower-bound-below-target']:[])];
  const actualBlockers=list(c.blockers).map(text);
  if(c.numericTargetReached!==numericTargetReached||c.sampleSufficient!==sampleSufficient||c.evidenceSufficient!==(blockers.length===0)
    ||actualBlockers.length!==blockers.length||new Set(actualBlockers).size!==actualBlockers.length||blockers.some(key=>!actualBlockers.includes(key)))throw new Error('Invalid hit-rate target status');
  return {published,settled,won,pending,void:voided,disputed,excludedSettlements,pendingFromPastBusinessDays,pendingPastBusinessDays,independentMatchDays:days,hitRate,hitRateInterval95:interval,numericTargetReached,sampleSufficient,evidenceSufficient:blockers.length===0,blockers};
 };
 const byModelVersion=list(t.byModelVersion).map(raw=>{
  const g=object(raw),modelVersion=text(g.modelVersion),overall=parseCohort(g.overall),w=object(g.windows);
  if(modelVersion==='unknown')throw new Error('Missing hit-rate target model version');
  const window=(key:'last7'|'last30',days:number)=>{
   const raw=object(w[key]),from=date(raw.from),end=date(raw.through),cohort=parseCohort(raw);
   const expected=new Date(Date.parse(through+'T00:00:00Z')-(days-1)*86400000).toISOString().slice(0,10);
   if(from!==expected||end!==through||cohort.independentMatchDays>days||cohort.pendingPastBusinessDays>days-1)throw new Error('Invalid hit-rate target window');
   return {...cohort,from,through:end};
  };
  const windows={last7:window('last7',7),last30:window('last30',30)};
  for(const key of ['published','settled','won','pending','void','disputed','excludedSettlements','independentMatchDays','pendingFromPastBusinessDays','pendingPastBusinessDays'] as const){
   if(windows.last7[key]>windows.last30[key]||windows.last30[key]>overall[key])throw new Error('Inconsistent hit-rate target windows');
  }
  return {modelVersion,overall,windows};
 });
 if(new Set(byModelVersion.map(g=>g.modelVersion)).size!==byModelVersion.length)throw new Error('Duplicate hit-rate target model version');
 return {targetHitRate:target,minimumSettled,minimumMatchDays,asOfBusinessDate:through,formalPromotion:false,byModelVersion};
}
function modelQuality(v:unknown):ModelQualityReport{
 const q=object(v),m=object(q.overall),policy=object(q.policy);
 if(q.version!=='frozen-quality-review-v1'||q.formalPromotion!==false)throw new Error('Invalid model quality report');
 const metric=(key:string)=>m[key]==null?null:number(m[key]);
 const near=(left:number,right:number)=>Math.abs(left-right)<=1e-8*Math.max(1,Math.abs(right));
 const totalSettled=count(m.settled),totalWon=count(m.won);
 if(totalWon>totalSettled||metric('hitRate')!==(totalSettled?totalWon/totalSettled:null))throw new Error('Invalid overall model quality rate');
 const group=(raw:unknown,keys:string[])=>{if(raw==null)return undefined;const groups=object(raw),result:Record<string,ModelQualityCohort>={};
  for(const key of keys){const item=object(groups[key]),settled=count(item.settled),won=count(item.won),value=(name:string)=>item[name]==null?null:number(item[name]);
   const net=value('flatStakeNetUnits'),roi=value('flatStakeRoi'),days=count(item.independentMatchDays);
   if(won>settled||count(item.pricedRows)!==settled||days>count(q.independentMatchDays)
      ||value('hitRate')!==(settled?won/settled:null)
      ||(settled===0&&(net!==null||roi!==null||days!==0))
      ||(settled>0&&(net===null||roi===null||!near(roi,net/settled))))throw new Error('Invalid model quality cohort');
   for(const name of ['brier','marketBrier','logLoss','marketLogLoss']){
    const score=value(name);if((settled===0&&score!==null)||(settled>0&&(score===null||score<0)))throw new Error('Invalid model quality score');
   }
   result[key]={settled,won,hitRate:value('hitRate'),brier:value('brier'),marketBrier:value('marketBrier'),logLoss:value('logLoss'),marketLogLoss:value('marketLogLoss'),flatStakeNetUnits:value('flatStakeNetUnits'),flatStakeRoi:value('flatStakeRoi'),independentMatchDays:count(item.independentMatchDays)};
  }
  const entries=Object.values(result);
  if(entries.reduce((total,item)=>total+item.settled,0)!==totalSettled||entries.reduce((total,item)=>total+item.won,0)!==totalWon)throw new Error('Incomplete model quality partition');
  const totalNet=metric('flatStakeNetUnits');
  if(totalNet!==null&&!near(entries.reduce((total,item)=>total+(item.flatStakeNetUnits??0),0),totalNet))throw new Error('Inconsistent model quality returns');
  for(const name of ['brier','marketBrier','logLoss','marketLogLoss'] as const){
   const overall=metric(name);if(overall!==null&&!near(entries.reduce((total,item)=>total+(item[name]??0)*item.settled,0)/totalSettled,overall))throw new Error('Inconsistent model quality scoring');
  }
  return result;
 };
 return {independentMatchDays:count(q.independentMatchDays),settled:totalSettled,won:totalWon,hitRate:metric('hitRate'),marketTopHitRate:metric('marketTopHitRate'),brier:metric('brier'),marketBrier:metric('marketBrier'),logLoss:metric('logLoss'),marketLogLoss:metric('marketLogLoss'),blockers:list(q.blockers).map(text),minimumSettled:count(policy.minimumSettled),minimumMatchDays:count(policy.minimumMatchDays),
  bySpBucket:group(q.bySpBucket,['sp_le_1_45','sp_gt_1_45_le_1_70','sp_gt_1_70_le_2_05','sp_gt_2_05_le_2_60','sp_gt_2_60']),
  byModelPriceSignal:group(q.byModelPriceSignal,['negative','nonnegative']),
  byDirectionSelectionMode:group(q.byDirectionSelectionMode,['model-leader','market-edge-override']),
  byMarketRole:group(q.byMarketRole,['favorite','draw','nonfavorite']),
  hitRateTarget:q.hitRateTarget==null?undefined:hitRateTarget(q.hitRateTarget)};
}
function dayCoverage(value:unknown):DayCoverageData{
  const c=object(value),targetCount=count(c.targetCount),publishableCount=count(c.publishableCount),qualifiedCount=count(c.qualifiedCount),unqualifiedCount=count(c.unqualifiedCount),missingTotal=count(c.missingTotal);
  if(c.version!=='recommendation-day-coverage-v1'||publishableCount>targetCount||qualifiedCount>publishableCount||unqualifiedCount!==targetCount-qualifiedCount||missingTotal!==unqualifiedCount||typeof c.hasMore!=='boolean')throw new Error('Invalid day coverage counts');
  const coverageRatio=c.coverageRatio==null?null:number(c.coverageRatio);
  if((targetCount===0&&coverageRatio!==null)||(targetCount>0&&(coverageRatio===null||Math.abs(coverageRatio-qualifiedCount/targetCount)>1e-9)))throw new Error('Invalid day coverage ratio');
  const missing=list(c.missing).map(item=>{const m=object(item);if(typeof m.homeTeamName!=='string'||typeof m.awayTeamName!=='string')throw new Error('Invalid coverage team');return {matchId:m.matchId==null?null:text(m.matchId),sourceMatchId:m.sourceMatchId==null?null:String(m.sourceMatchId),homeTeamName:m.homeTeamName||'待核球队',awayTeamName:m.awayTeamName||'待核球队',reasonCode:text(m.reasonCode),reasonText:text(m.reasonText)};});
  if(missing.length>missingTotal||(!c.hasMore&&missing.length!==missingTotal)||Boolean(c.hasMore)!==(missing.length<missingTotal))throw new Error('Invalid day coverage reasons');
  return {version:'recommendation-day-coverage-v1',businessDate:date(c.businessDate),targetCount,publishableCount,qualifiedCount,unqualifiedCount,coverageRatio,updatedAt:stamp(c.updatedAt),missingTotal,hasMore:c.hasMore,missing};
}
// The publish pass and the displayed view commit independently. Only associate
// a complete, same-day inspection with exactly the visible set of target IDs.
// This optional explanation must never invalidate the verified ledger.
function parseModelChecks(raw:unknown, data:RecommendationCenterData):ModelCheckSummary|undefined{
  const {leagueBaseline:model,coverage,businessDate,updatedAt}=data;
  if(!model||model.blocked||!coverage||coverage.businessDate!==businessDate||coverage.updatedAt!==updatedAt
    ||coverage.hasMore||coverage.targetCount!==coverage.missing.length||!coverage.targetCount||coverage.targetCount>32)return;
  try{
    const lane=object(raw);
    if(lane.status!=='ok'||lane.strategy!=='league-trained-baseline-v1'||lane.formalEligible!==false
      ||!['blocked','awaiting-mapped-events','reference-recorded'].includes(text(lane.modelStatus)))return;
    const snapshot=object(lane.modelChecks),checkedAt=stamp(snapshot.checkedAt);
    const times=[checkedAt,stamp(lane.lastAttemptAt),stamp(lane.lastSuccessAt),updatedAt].map(v=>Date.parse(v));
    if(snapshot.businessDate!==businessDate||times.some((t,i)=>new Date(t+8*3600000).toISOString().slice(0,10)!==businessDate
      ||(i>0&&t<times[i-1])))return;
    const checks=list(snapshot.checks);
    const remaining=new Set(coverage.missing.map(m=>m.sourceMatchId?.replace(/^sporttery_/,'')));
    if(checks.length!==coverage.targetCount||remaining.size!==checks.length)return;
    const recorded=new Set(model.records.map(r=>r.sourceMatchId.replace(/^sporttery_/,'')));
    const counts:ModelCheckSummary['counts']={};
    let blocked=0;
    for(const rawCheck of checks){
      const check=object(rawCheck),id=text(check.sourceMatchId),outcome=text(check.outcome);
      if(!/^\d{1,24}$/.test(id)||!remaining.delete(id))return;
      if(outcome==='recorded'){
        if(!recorded.has(id))return;
        continue;
      }
      const reason=modelCheckReasons.find(r=>r===outcome);
      if(!reason)return;
      if(reason!=='no-league')blocked++;
      // A closed or newly unavailable event can already have a valid freeze.
      if(!recorded.has(id))counts[reason]=(counts[reason]??0)+1;
    }
    if(count(lane.blocked)!==blocked||!Object.keys(counts).length)return;
    return {checkedAt,counts};
  }catch{return;}
}
export function parseRecommendationCenter(response:unknown):RecommendationCenterData{
  const root=object(response),x=object(root.recommendationCenter),review=object(x.review),stats=object(review.statistics),lanes=object(x.lanes);
  if(x.version!=='recommendation-center-v1'||x.modelValidation!=='unvalidated')throw new Error('Unsupported center contract');
  const parsedLanes:RecommendationCenterData['lanes']={};
  for(const k of ['publish','combos','settlement','view'] as const){if(lanes[k]==null)continue;const l=object(lanes[k]);if(l.status!=='ok'&&l.status!=='error')throw new Error('Invalid lane status');parsedLanes[k]={status:l.status,lastAttemptAt:stamp(l.lastAttemptAt),lastSuccessAt:l.lastSuccessAt==null?undefined:stamp(l.lastSuccessAt),errorCode:l.errorCode==null?null:text(l.errorCode),inputAsOf:l.inputAsOf==null?undefined:stamp(l.inputAsOf),candidateCount:l.candidateCount==null?undefined:count(l.candidateCount),eligibleCount:l.eligibleCount==null?undefined:count(l.eligibleCount),bindingFailures:l.bindingFailures==null?undefined:count(l.bindingFailures),referenceCount:l.referenceCount==null?undefined:count(l.referenceCount),watchCount:l.watchCount==null?undefined:count(l.watchCount)};}
  const result:RecommendationCenterData={version:'recommendation-center-v1',updatedAt:stamp(x.updatedAt),businessDate:date(x.businessDate),inputAsOf:x.inputAsOf==null?null:stamp(x.inputAsOf),resultAsOf:x.resultAsOf==null?null:stamp(x.resultAsOf),lanes:parsedLanes,current:list(x.current).map(single),previews:list(x.previews).map(combo),todayCombos:list(x.todayCombos).map(comboRow),todayDualResearch:x.todayDualResearch==null?[]:list(x.todayDualResearch).map(dualResearchV2),overlapDecisionIds:list(x.overlapDecisionIds).map(text),review:{singles:list(review.singles).map(single),combos:list(review.combos).map(comboRow),limit:count(review.limit),qualityReport:review.qualityReport==null?undefined:modelQuality(review.qualityReport),statistics:{single:summary(stats.single),supplementary:stats.supplementary==null?undefined:supplementarySummary(stats.supplementary),qualifiedSingle:stats.qualifiedSingle==null?undefined:summary(stats.qualifiedSingle),handicap:stats.handicap==null?undefined:summary(stats.handicap),handicapBreakdown:stats.handicapBreakdown==null?undefined:handicapBreakdown(stats.handicapBreakdown),two:summary(stats.two),three:summary(stats.three)},handicapCalibration:review.handicapCalibration==null?undefined:calibrationProfile(review.handicapCalibration),definition:text(review.definition)},excludedCorruptRecords:count(x.excludedCorruptRecords),modelValidation:'unvalidated',coverage:x.coverage==null?undefined:dayCoverage(x.coverage)};
  if(Object.hasOwn(x,'prdPaper'))result.prdPaper=parsePrdPaperDirections(x.prdPaper,result.businessDate,result.updatedAt);
  if(Object.hasOwn(x,'leagueBaseline'))result.leagueBaseline=parseLeagueBaseline(x.leagueBaseline,result.businessDate,result.updatedAt);
  if(Object.hasOwn(x,'reviewedAnalysis'))result.reviewedAnalysis=parseReviewedAnalysis(x.reviewedAnalysis,result.businessDate,result.updatedAt);
  if(Object.hasOwn(x,'reviewedRevisions')){
    if(!result.reviewedAnalysis)throw Error('Review versions missing originals');
    result.reviewedRevisions=parseReviewedRevisions(x.reviewedRevisions,x.reviewedAnalysis,result.reviewedAnalysis,result.updatedAt);
  }
  if(Object.hasOwn(x,'reviewedAnalysisHistory'))result.reviewedAnalysisHistory=parseReviewedAnalysisHistory(x.reviewedAnalysisHistory,result.businessDate,result.updatedAt);
  if(Object.hasOwn(x,'reviewedRevisionsHistory')){
    if(!result.reviewedAnalysisHistory)throw Error('Historical review versions missing originals');
    result.reviewedRevisionsHistory=parseReviewedRevisions(x.reviewedRevisionsHistory,x.reviewedAnalysisHistory,result.reviewedAnalysisHistory,result.reviewedAnalysisHistory.updatedAt);
  }
  if(Object.hasOwn(x,'strategySwitch')){
    const s=object(x.strategySwitch);
    if(s.version!=='trained-strategy-switch-v1'||s.activeReferenceStrategy!=='league-trained-baseline-v1'||s.legacyPublicationEnabled!==false||s.legacyFallbackEnabled!==false||s.formalEligible!==false||result.current.length||result.previews.length||result.todayCombos.length||result.todayDualResearch?.length)throw new Error('Invalid trained strategy switch');
    const modelAdoptionCount=count(s.modelAdoptionCount);
    if(modelAdoptionCount!==(result.leagueBaseline?.records.length??0))throw new Error('Invalid trained adoption count');
    result.strategySwitch={version:'trained-strategy-switch-v1',activeReferenceStrategy:'league-trained-baseline-v1',legacyPublicationEnabled:false,legacyFallbackEnabled:false,formalEligible:false,modelAdoptionCount};
    const checks=parseModelChecks(lanes.publish,result);
    if(checks&&result.leagueBaseline)result.leagueBaseline.checkSummary=checks;
  }
  if(Object.hasOwn(x,'dailyBulletin'))result.dailyBulletin=parseDailyBulletin(x.dailyBulletin,result.businessDate);
  if(x.publishedCoverage!=null)result.publishedCoverage=parsePublishedReviewCoverage(x.publishedCoverage);
  if(result.coverage&&result.coverage.businessDate!==result.businessDate)throw new Error('Day coverage date mismatch');
  if(new Set(result.current.map(r=>r.decision.decisionId)).size!==result.current.length)throw new Error('Duplicate current decision');
  if(result.todayDualResearch?.some(r=>r.businessDate!==result.businessDate)
    ||new Set(result.todayDualResearch?.map(r=>r.id)).size!==result.todayDualResearch?.length)
    throw new Error('Invalid today dual research');
  for(const c of result.previews)for(const leg of c.legs){const same=result.current.find(s=>s.decision.decisionId===leg.decisionId);if(same&&same.decision.recordHash!==leg.recordHash)throw new Error('Conflicting decision payload');}
  return result;
}
export function visiblePreview(c:Combo,now:number):boolean {
  return c.legs.every((l,i)=>{
    const observedAt=Date.parse(c.selections?.[i].quoteObservedAt??l.quoteObservedAt);
    const kickoff=Date.parse(l.kickoffTime);
    const quoteFresh=now<Date.parse(l.cutoffTime)&&now>=observedAt&&now-observedAt<=15*60000;
    return quoteFresh && now<kickoff && modelIsFresh(Date.parse(l.modelGeneratedAt),kickoff,now)
      && !c.legs.slice(0,i).some(other=>overlapsComboEvent(l,other));
  });
}

/** Match identity stays bound to the original decision; display its selected market separately. */
export function comboLegSelection(c:Combo,index:number){
  const d=c.legs[index],s=c.selections?.[index];
  return s??{market:'HAD' as const,handicapLine:0,tipCode:d.tipCode,odds:d.odds,modelProbability:d.modelProbability,probabilityBasis:'unconditional' as const,quoteSource:d.quoteSource,quoteObservedAt:d.quoteObservedAt,selectionId:null};
}

export function handicapAnalysisBasis(d:Pick<Decision,'handicapAnalysis'>):'conditional'|'unconditional'{return d.handicapAnalysis?.probabilityBasis==='conditional-on-straight-primary'?'conditional':'unconditional';}

export function calibrationSampleBasis(profile:Pick<HandicapCalibrationProfile,'version'>|undefined):'all'|'had-won'{return profile?.version==='handicap-calibration-v1'?'all':'had-won';}

/** The combo lane, not the single-pick lane, owns preview availability.
 * View refreshes do not refresh its input clock. Quotes/cutoffs are still
 * checked per leg; frozen records are rendered separately even during errors. */
export function comboLaneFresh(data:RecommendationCenterData|undefined|null,now:number):boolean {
  if(!data||!Number.isFinite(now)||data.businessDate!==new Date(now+8*3600000).toISOString().slice(0,10))return false;
  const lane=data.lanes.combos;
  if(lane?.status!=='ok')return false;
  const fresh=(value:string|undefined|null)=>{
    const stamp=Date.parse(value||'');return Number.isFinite(stamp)&&stamp<=now&&now-stamp<=15*60000;
  };
  // Older API responses may lack the per-lane source clock. Their source
  // watermark is a compatibility fallback, never a single-pick status gate.
  return fresh(lane.inputAsOf??data.inputAsOf)&&fresh(lane.lastSuccessAt);
}
export function comboPreviewForSize(data:RecommendationCenterData|undefined|null,size:2|3,now:number,readFailed=false):Combo|undefined {
  if(readFailed||!comboLaneFresh(data,now)||!data)return undefined;
  if(data.todayCombos.some(r=>r.combo.size===size&&r.combo.businessDate===data.businessDate))return undefined;
  return data.previews.find(c=>c.size===size&&c.businessDate===data.businessDate&&visiblePreview(c,now));
}

function alignedHandicapCodes(straight:Outcome,line:number):Outcome[]{
  if(!Number.isSafeInteger(line)||line===0)return [];
  // This is a display policy for extending the 1X2 thesis, not a change to
  // score probabilities: a narrow win can still lose a deep handicap.
  if(straight==='1')return line<0?['1','X']:['1'];
  if(straight==='2')return line>0?['2','X']:['2'];
  return [line<0?'2':'1'];
}
function independentHandicapConflicts(straight:Outcome, handicap:Outcome, line:number):boolean{
  if(!Number.isSafeInteger(line)||line===0)return false;
  // The independently largest marginal outcomes may have no score in common.
  // Keep the frozen HHAD distribution, but do not present such a pair as two
  // recommendations that can land together.
  const hadLower=straight==='1'?1:straight==='X'?0:-Infinity;
  const hadUpper=straight==='2'?-1:straight==='X'?0:Infinity;
  const hhadLower=handicap==='1'?1-line:handicap==='X'?-line:-Infinity;
  const hhadUpper=handicap==='2'?-1-line:handicap==='X'?-line:Infinity;
  return Math.max(hadLower,hhadLower)>Math.min(hadUpper,hhadUpper);
}
export function primarySelectionSummary(d:Pick<Decision,'tipCode'|'odds'|'modelProbability'|'handicapAnalysis'|'primaryPickPolicyVersion'|'coherentPrimary'>){
  const h=d.handicapAnalysis;
  if(!h)return {had:{code:d.tipCode,odds:d.odds,probability:d.modelProbability},handicap:null};
  if(d.primaryPickPolicyVersion==='coherent-market-primary-v1'){
    const code=d.coherentPrimary?.hhadCode;
    return {had:{code:d.tipCode,odds:d.odds,probability:d.modelProbability},handicap:code&&h.overallProbabilities?{
      status:'recommend' as const,code,line:h.handicapLine,lineText:h.handicapLineText,
      probability:h.overallProbabilities[code],odds:h.marketReference?.odds?.[code]??null,
      calibrated:false,conditional:false,overallCode:h.overallTipCode??null,riskCode:null,riskProbability:null,suggestedCode:null,suggestedProbability:null}:null};
  }
  if(d.primaryPickPolicyVersion==='independent-market-primary-v1'&&h.overallTipCode&&h.overallProbabilities){
    const code=h.overallTipCode;
    const conflict=independentHandicapConflicts(d.tipCode,code,h.handicapLine);
    return {had:{code:d.tipCode,odds:d.odds,probability:d.modelProbability},handicap:{
      status:conflict?'pass' as const:'recommend' as const,code:conflict?null:code,line:h.handicapLine,lineText:h.handicapLineText,
      probability:conflict?null:h.overallProbabilities[code],odds:conflict?null:h.marketReference?.odds?.[code]??null,
      calibrated:false,conditional:false,overallCode:code,riskCode:conflict?code:null,
      riskProbability:conflict?h.overallProbabilities[code]:null,suggestedCode:null,suggestedProbability:null}};
  }
  const aligned=alignedHandicapCodes(d.tipCode,h.handicapLine);
  const probabilityFor=(code:Outcome)=>{const value=h.probabilities?.[code];return typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1?value:null;};
  const rankedAligned=aligned.filter(code=>probabilityFor(code)!==null).sort((a,b)=>(probabilityFor(b)??0)-(probabilityFor(a)??0));
  const suggestedCode=rankedAligned.length&&(probabilityFor(rankedAligned[0])??0)>0?rankedAligned[0]:null;
  const recommended=aligned.includes(h.tipCode);
  return {
    had:{code:d.tipCode,odds:d.odds,probability:d.modelProbability},
    handicap:{
      status:recommended?'recommend' as const:'pass' as const,
      code:recommended?h.tipCode:null,line:h.handicapLine,lineText:h.handicapLineText,
      probability:recommended?h.modelProbability:null,odds:recommended?h.marketReference?.selectedOdds??null:null,
      calibrated:h.historicalCalibration?.applied===true,conditional:h.probabilityBasis==='conditional-on-straight-primary',overallCode:h.overallTipCode??null,
      riskCode:recommended?null:h.tipCode,riskProbability:recommended?null:h.modelProbability,
      suggestedCode:recommended?null:suggestedCode,suggestedProbability:recommended||!suggestedCode?null:probabilityFor(suggestedCode),
    },
  };
}

/** Shared copy keeps recommendation, fixture and detail cards on one policy. */
export function handicapExtensionText(h:NonNullable<ReturnType<typeof primarySelectionSummary>['handicap']>,language:'zh'|'en'){
  const zh=language==='zh';
  const title=(code:Outcome)=>zh?({'1':'让胜',X:'让平','2':'让负'}[code]):({'1':'Handicap home',X:'Handicap draw','2':'Handicap away'}[code]);
  if(h.status==='recommend')return {
    title:`${handicapLineLabel(h.line,zh)} · ${title(h.code!)}`,
    detail:`${h.conditional?(zh?'条件占比 ':'Conditional share '):(zh?'无条件概率 ':'Unconditional probability ')}${(h.probability!*100).toFixed(1)}%${h.odds?' · SP '+h.odds.toFixed(2):''}${!h.conditional?(zh?' · 低置信':' · low confidence'):h.calibrated?(zh?' · 已校准':' · calibrated'):''}`,
  };
  return {
    title:`${handicapLineLabel(h.line,zh)} · ${zh?'不追让球':'Pass handicap'}`,
    detail:`${h.conditional?(zh?'条件模型偏 ':'Conditional model leans '):(zh?'盘口模型偏 ':'Model leans ')}${title(h.riskCode!)} ${(h.riskProbability!*100).toFixed(1)}%${h.suggestedCode?(zh?' · 同向备选 ':' · aligned alternative ')+title(h.suggestedCode)+' '+(h.suggestedProbability!*100).toFixed(1)+'%':''}`,
  };
}

export function quoteSourceLabel(d:Pick<Decision,'quoteSource'>,language:'zh'|'en'):string {
  if(d.quoteSource==='500.com:jczq:HAD')return language==='zh'?'500竞彩页面转录':'500 JCZQ SP copy';
  if(/^sporttery:(?:had|hhad)(?:$|:)/i.test(d.quoteSource||''))return language==='zh'?'竞彩网来源SP':'Sporttery-sourced SP';
  return language==='zh'?'已存档SP，来源见原记录':'Archived SP; see original source';
}

export function publishedHandicapCode(d:Pick<Decision,'primaryPickPolicyVersion'|'coherentPrimary'|'handicapAnalysis'>):Outcome|null{
  return d.primaryPickPolicyVersion==='coherent-market-primary-v1'?d.coherentPrimary?.hhadCode??null:
    d.primaryPickPolicyVersion==='independent-market-primary-v1'?d.handicapAnalysis?.overallTipCode??null:d.handicapAnalysis?.tipCode??null;
}
export function primaryMarketLabel(d:Pick<Decision,'coherentPrimary'>,market:'HAD'|'HHAD',zh:boolean):string{
  const name=market==='HAD'?(zh?'胜平负':'1X2'):(zh?'让球':'Handicap');
  if(d.coherentPrimary&&market==='HHAD'&&!d.coherentPrimary.hhadCode)return name+(zh?' · 暂不可用':' · unavailable');
  return name+(d.coherentPrimary?(d.coherentPrimary.anchorMarket===market?(zh?' · 主方向':' · primary'):(zh?' · 条件分支':' · conditional branch')):(zh?'首选':' primary'));
}

export function handicapLineLabel(line:number,zh:boolean):string{
  const signed=`${line>0?'+':''}${line}`;
  return zh?`主队${line<0?'让':'受让'}${Math.abs(line)}球（${signed}）`:`Home handicap ${signed}`;
}

export function coherentProbabilityNote(d:Pick<Decision,'primaryPickPolicyVersion'|'coherentPrimary'>,zh:boolean):string|null{
  const c=d.primaryPickPolicyVersion==='coherent-market-primary-v1'?d.coherentPrimary:null;
  if(!c?.hhadCode||c.companionConditionalProbability==null||c.jointProbability==null)return null;
  const conditional=(c.companionConditionalProbability*100).toFixed(2),joint=(c.jointProbability*100).toFixed(2);
  return zh?`主方向成立时，冻结条件分支占比 ${conditional}%；两方向同时成立的无条件概率 ${joint}%。条件分支不是独立推荐，接近一半的占比不代表明显优势。条件占比不用于串关，也不是实际命中率。`:
    `If the primary lands, the frozen conditional branch has a ${conditional}% share. Both landing has ${joint}% unconditional probability. This branch is not an independent recommendation; a share near one half is not a clear advantage. Conditional shares are not used for combos and are not observed hit rates.`;
}

/** Counts and reasons are reported evidence, never inferred from an empty preview. */
export function comboEligibilityEvidence(data:RecommendationCenterData|null|undefined,zh:boolean){
  const lane=data?.lanes.combos;
  const values:Array<[string,number|undefined]>=[
    [zh?'合格候选':'Eligible candidates',lane?.candidateCount],
    [zh?'参考':'Reference',lane?.referenceCount],
    [zh?'观察':'Watch',lane?.watchCount],
  ];
  const summary=values.filter(([,value])=>value!==undefined).map(([label,value])=>`${label} ${value}`).join(' · ');
  const coverage=data?.coverage?.businessDate===data?.businessDate?data?.coverage:undefined;
  const reasons=coverage?.missing.map(row=>`${row.homeTeamName} - ${row.awayTeamName}：${row.reasonText}`)??[];
  return {summary,reasons,partial:coverage?.hasMore===true};
}

export interface BulletinPick {
 id:string;sourceMatchId:string;homeTeamName:string;awayTeamName:string;matchNo:string|null;kickoffTime:string;cutoffAt:string;
 publishedAt:string;modelVersion:string;confidence:'high'|'medium'|'low';summary:string;analysisLink:string|null;
 selection:{market:'HAD'|'HHAD';tipCode:'1'|'X'|'2';handicapLine:number;label:string;odds:number};
 scores:Array<{home:number;away:number;label:string;probability:number}>;quoteObservedAt:string;
 marketProbabilities:Record<'1'|'X'|'2',number>;evidence:Array<{name:string;status:string;text:string;sources:Array<{url:string}>}>;
}
interface Stats {published:number;settled:number;won:number;hitRate:number|null;scoreTop1:number;scoreTop2:number;pending:number;excluded:number}
export interface DailyBulletin {
 version:'jincai-daily-bulletin-v1';businessDate:string;updatedAt:string;status:string;
 schedule?:{earlyAt:string;featuredAt:string;fullAt:string;reviewAt:string};records:BulletinPick[];
 tiers:Array<{minimum:number;status:string;reason?:string;totalOdds:number|null;legs:Array<{id:string;homeTeamName:string;awayTeamName:string;matchNo:string|null;selection:BulletinPick['selection']}>}>;
 review:null|{previousBusinessDate:string;previous:Stats;cumulative:Stats;confidence:Record<string,Stats>;markets:Record<string,Stats>;combos:Array<{id:string;businessDate:string;minimum:number;state:string}>};
}
const dailyObj=(v:unknown):Record<string,unknown>=>v!==null&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};
const dailyStr=(v:unknown)=>typeof v==='string'&&v.length<=2000;
const dailyStamp=(v:unknown)=>dailyStr(v)&&Number.isFinite(Date.parse(v as string));
export function parseDailyBulletin(v:unknown,day:string):DailyBulletin|undefined {
 const x=dailyObj(v);if(x.version!=='jincai-daily-bulletin-v1'||x.businessDate!==day||!dailyStamp(x.updatedAt)||!Array.isArray(x.records)||x.records.length>512||!Array.isArray(x.tiers)||x.tiers.length>3)return undefined;
 const seen=new Set();
 for(const raw of x.records){const r=dailyObj(raw),s=dailyObj(r.selection);
  if(!dailyStr(r.id)||seen.has(r.id)||!dailyStr(r.homeTeamName)||!dailyStr(r.awayTeamName)||!dailyStamp(r.kickoffTime)||!dailyStamp(r.cutoffAt)||!dailyStamp(r.publishedAt)||!dailyStamp(r.quoteObservedAt)
   ||!['high','medium','low'].includes(String(r.confidence))||!['HAD','HHAD'].includes(String(s.market))||!['1','X','2'].includes(String(s.tipCode))
   ||!Number.isSafeInteger(s.handicapLine)||(s.market==='HAD'&&s.handicapLine!==0)||typeof s.odds!=='number'||!Number.isFinite(s.odds)||s.odds<=1||!dailyStr(s.label)
   ||!Array.isArray(r.scores)||r.scores.length!==2||!Array.isArray(r.evidence)||r.evidence.length!==6||!dailyStr(r.summary)||!dailyStr(r.modelVersion))return undefined;
  for(const q of r.scores){const score=dailyObj(q);if(!Number.isSafeInteger(score.home)||!Number.isSafeInteger(score.away)||(score.home as number)<0||(score.away as number)<0||score.label!==`${score.home}-${score.away}`)return undefined;
   const margin=(score.home as number)-(score.away as number)+(s.market==='HHAD'?s.handicapLine as number:0);if((margin>0?'1':margin<0?'2':'X')!==s.tipCode)return undefined;}
  if(r.analysisLink!==null){try{if(new URL(String(r.analysisLink)).protocol!=='https:')return undefined;}catch{return undefined;}}
  if(r.evidence.some(f=>!dailyStr(dailyObj(f).name)||!dailyStr(dailyObj(f).text)||!['unverified','verified'].includes(String(dailyObj(f).status))))return undefined;
  const probs=dailyObj(r.marketProbabilities);if(['1','X','2'].some(c=>typeof probs[c]!=='number'||!Number.isFinite(probs[c])||(probs[c] as number)<0||(probs[c] as number)>1))return undefined;
  seen.add(r.id);
 }
 for(const raw of x.tiers){const t=dailyObj(raw);if(![2.5,5,10].includes(Number(t.minimum))||!Array.isArray(t.legs))return undefined;
  if(t.status==='available'){if(t.legs.length!==2||typeof t.totalOdds!=='number'||t.totalOdds<Number(t.minimum))return undefined;
   const a=dailyObj(t.legs[0]),b=dailyObj(t.legs[1]);if(a.id===b.id||[a,b].some(l=>!dailyStr(l.id)||!dailyStr(l.homeTeamName)||!dailyStr(l.awayTeamName)||!dailyStr(dailyObj(l.selection).label)))return undefined;
   const product=Number(dailyObj(a.selection).odds)*Number(dailyObj(b.selection).odds);if(!Number.isFinite(product)||Math.abs(product-t.totalOdds)>1e-8)return undefined;
  }else if(t.status!=='unavailable'||t.totalOdds!==null||t.legs.length!==0)return undefined;
 }
 if(x.schedule&&Object.values(dailyObj(x.schedule)).some(v=>typeof v==='string'&&v.includes('T')&&!dailyStamp(v)))return undefined;
 if(x.review!==null){const review=dailyObj(x.review);for(const stat of [review.previous,review.cumulative,...Object.values(dailyObj(review.confidence)),...Object.values(dailyObj(review.markets))]){
   const s=dailyObj(stat);if(['published','settled','won','scoreTop1','scoreTop2','pending','excluded'].some(k=>!Number.isSafeInteger(s[k])||(s[k] as number)<0)
    ||Number(s.won)>Number(s.settled)||s.hitRate!==(Number(s.settled)?Number(s.won)/Number(s.settled):null))return undefined;}
   if(!Array.isArray(review.combos)||review.combos.some(c=>!dailyStr(dailyObj(c).id)||!['WON','LOST','PENDING','VOID','DISPUTED'].includes(String(dailyObj(c).state))))return undefined;}
 return x as unknown as DailyBulletin;
}
