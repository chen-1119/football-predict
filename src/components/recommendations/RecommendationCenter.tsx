import { PublishedReviewCoveragePanel } from './PublishedReviewCoverage';
import { useEffect, useState } from 'react';
import { ReviewedAnalysisPanel, ReviewedComboLegs, ReviewedHistoryPanel } from './ReviewedAnalysis';
import { reviewedLabel } from '../../services/reviewedPresentation';
import type { ReviewedAnalysis, ReviewedAnalysisCombo, RecommendationCenterData } from '../../services/recommendationCenterView';
import { LeagueBaselineDirections } from './LeagueBaselineDirections';
import { DailyBulletinPanel } from './DailyBulletinPanel';
import { RefreshCw, ChevronDown, Search, ArrowUpRight } from 'lucide-react';
import { useRecommendationCenter } from '../../hooks/useRecommendationCenter';
import { TeamBadge } from '../TeamBadge';
import { FollowButton } from '../FollowButton';
import type { Team } from '../../services/mockData';
import { publicationLifecycle, publicationLifecycleLabel, quoteSourceLabel, comboLaneFresh, comboPreviewForSize, comboLegSelection, comboEligibilityEvidence, primaryMarketLabel, coherentProbabilityNote, handicapLineLabel, publishedHandicapCode, primarySelectionSummary, handicapExtensionText, handicapAnalysisBasis, calibrationSampleBasis, sameDirectionConcentration, directionSelectionLabel, outcomeCategoryLabel, outcomeResearchReasonLabel, outcomeResearchFavoriteValueWarning, type Decision, type Settlement, type Combo, type ComboSelection, type Summary, type Outcome, type OutcomeCategoryResearch, type HandicapCalibrationProfile, type HandicapBreakdown, type ModelQualityReport } from '../../services/recommendationCenterView';
import '../../styles/recommendation-center.css';
import './published-match-pick.css';
import { SelectionQualityNote, SupplementaryResearchNote, PublishedHadDistribution, PublishedPrimaryDirection, PublishedHadDirection, PublishedScoreDirection, StrategyAssessmentNote } from './SelectionQualityNote';
import { selectionPriceStatus, selectionReferenceLabel } from '../../services/publishedRecommendationStatus.cjs';
import type { SelectionQuality, ComboRow, SingleRow, SupplementarySummary } from '../../services/recommendationCenterView';
import { DayCoverage } from './DayCoverage';
import { DualResearchV2 } from './DualResearchV2';
import { MarketComparison } from './MarketComparison';
import { PrdPaperDirections } from './PrdPaperDirections';
import { publishedResultProjection, settlementResultLabel } from '../../services/publishedMatchRecommendation';
import { useRecommendationReviewPage } from '../../hooks/useRecommendationReviewPage';
import type { ReviewFilters, ReviewMarket, ReviewState, ReviewedSingleRow, ReviewedComboRow } from '../../services/recommendationReviewPage';

type Language='zh'|'en';
type RecommendationTab='single'|'two'|'three';
export type ReviewView = Omit<ReviewFilters,'pageSize'> & { historyDay:string };
interface Props {
  language:Language;
  onSelectMatch:(id:string)=>void;
  mode?:'recommendations'|'review';
  initialTab?:RecommendationTab;
  selectedTab?:RecommendationTab;
  onTabChange?:(tab:RecommendationTab)=>void;
  initialReview?: ReviewView;
  onReviewChange?: (view: ReviewView) => void;
}
const format=(s:string|null|undefined,lang:Language)=>s?new Intl.DateTimeFormat(lang==='zh'?'zh-CN':'en-GB',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(s)):'—';
const title=(code:Outcome,zh:boolean)=>code==='1'?(zh?'主胜':'Home'):code==='X'?(zh?'平局':'Draw'):(zh?'客胜':'Away');
const resultLabel=(s:Settlement['state'],zh:boolean)=>({PENDING:zh?'待赛果':'Pending',WON:zh?'命中':'Won',LOST:zh?'未命中':'Lost',VOID:zh?'无效':'Void',DISPUTED:zh?'赛果待核':'Disputed'}[s]);
const handicapTitle=(code:Outcome,zh:boolean)=>code==='1'?(zh?'让胜':'Handicap home'):code==='X'?(zh?'让平':'Handicap draw'):(zh?'让负':'Handicap away');

// This optional card is a current, display-only combination of committed picks.
// It neither replaces an archived combo nor changes a leg's frozen SP/direction.
export function highestAvailableReviewedTwo(data:ReviewedAnalysis|undefined,now:number):ReviewedAnalysisCombo|null{
 const today=new Date(now+8*3600000).toISOString().slice(0,10);
 if(!data||data.businessDate!==today||data.records.length>32||!data.combos.some(c=>c.band===10&&c.legs.length===0))return null;
 const records=data.records.filter(r=>r.businessDate===today&&now<Date.parse(r.cutoffAt)&&now<Date.parse(r.eventVersion)&&Number.isFinite(r.sp)&&r.sp>1&&r.sp<1000);
 if(new Set(records.map(r=>r.eventId)).size!==records.length)return null;
 const used=new Set(data.combos.filter(c=>c.legs.length===2).map(c=>c.legs.map(l=>l.eventId).sort().join(':')));
 let best:ReviewedAnalysisCombo|null=null;
 for(let i=0;i<records.length;i++)for(let j=i+1;j<records.length;j++){
  const pair=[records[i],records[j]];
  if(used.has(pair.map(r=>r.eventId).sort().join(':')))continue;
  let coefficient=1n,places=0;
  for(const r of pair){const [decimal,exponent='0']=String(r.sp).split('e'),[whole,fraction='']=decimal.split('.');coefficient*=BigInt(whole+fraction);places+=fraction.length-Number(exponent);}
  const product=Number(`${coefficient}e${-places}`);
  // A near-target card cannot be presented as achieving the 10x threshold.
  if(product<9||product>=10||(best?.product??0)>=product)continue;
  best={band:10,product,confidence:null,legs:pair.map(r=>({eventId:r.eventId,matchNum:r.matchNum,market:r.market,...(r.market==='HHAD'?{handicap:r.handicap}:{}),selection:r.selection,sp:r.sp}))};
 }
 return best;
}
export function reviewedCoverageCounts(data:RecommendationCenterData|undefined,now:number){
 const today=new Date(now+8*3600000).toISOString().slice(0,10);
 if(!data||data.businessDate!==today||data.coverage?.businessDate!==today)return null;
 const manual=new Set((data.reviewedAnalysis?.businessDate===today?data.reviewedAnalysis.records:[]).filter(r=>r.businessDate===today).map(r=>r.eventId));
 const model=new Set((data.leagueBaseline?.businessDate===today?data.leagueBaseline.records:[]).map(r=>r.sourceMatchId.replace(/^sporttery_/,'')));
 const all=new Set([...manual,...model]),target=data.coverage.targetCount;
 if(all.size>target)return null;
 return {target,manual:manual.size,model:model.size,published:all.size,missing:target-all.size,ratio:target?all.size/target:null};
}
function PublishedDirectionCoverage({data,now,zh}:{data:RecommendationCenterData|undefined;now:number;zh:boolean}){
 const counts=reviewedCoverageCounts(data,now);
 return <section className="rc-coverage" aria-label={zh?'当日比赛与推荐覆盖':'Match-day recommendation coverage'}>
  <h2>{zh?'当日推荐覆盖':'Published match-day coverage'}</h2>
  {counts?<><div className="rc-coverage__numbers">
   <div><span>{zh?'目标比赛':'Target matches'}</span><strong>{counts.target}</strong></div>
   <div><span>{zh?'已发布方向':'Published picks'}</span><strong>{counts.published}</strong></div>
   <div><span>{zh?'尚未推荐':'Without a pick'}</span><strong>{counts.missing}</strong></div>
   <div><span>{zh?'推荐覆盖率':'Pick coverage'}</span><strong>{counts.ratio===null?'—':`${Math.round(counts.ratio*100)}%`}</strong></div>
  </div><p>{zh?`人工审核 ${counts.manual} 场 · 球队模型 ${counts.model} 场；同场不重复计数。资料完整度、正式模型准入和命中率分别核验。`:`Reviewed editorial: ${counts.manual}; team model: ${counts.model}. Events are deduplicated; evidence completeness, model admission and accuracy remain separate.`}</p></>:<p role="status">{zh?'正在核对当日推荐覆盖，暂不显示零值。':'Checking match-day coverage; no zero count is inferred.'}</p>}
 </section>;
}

function FrozenMatchTeams({d}:{d:Decision}){
  // Badge lookup follows the archived names, never a replacement current fixture.
  const team=(side:'home'|'away'):Team=>{
    const name=side==='home'?d.homeTeamName:d.awayTeamName;
    return {id:`${d.decisionId}:${side}`,name:{zh:name,en:name},shortName:{zh:name,en:name},logo:'',value:'',color:'#64748b'};
  };
  return <><span className="rc-team-label"><TeamBadge team={team('home')} size="sm" className="rc-team-badge"/><span className="rc-team-name">{d.homeTeamName}</span></span><span className="rc-team-versus">vs</span><span className="rc-team-label"><TeamBadge team={team('away')} size="sm" className="rc-team-badge"/><span className="rc-team-name">{d.awayTeamName}</span></span></>;
}
function handicapNarrative(d:Decision,zh:boolean){
  const h=d.handicapAnalysis;if(!h)return '';
  if(handicapAnalysisBasis(d)==='unconditional')return zh?'本条为旧版独立让球分析，依据完整净胜球分布；不以胜平负首选命中为前提。':'This archived standalone handicap analysis uses the full goal-margin distribution, without conditioning on the 1X2 pick.';
  if(d.tipCode==='1'&&h.handicapLine<0){
    if(h.tipCode==='1')return zh?'在主胜成立的比分路径里，净胜球分布更偏穿盘，因此让胜优先。':'Given the home-win thesis lands, the margin distribution leans to covering.';
    if(h.tipCode==='X')return zh?`在主胜成立的比分路径里，更集中在净胜${Math.abs(h.handicapLine)}球，因此让平优先。`:'Given the home-win thesis lands, the margin is concentrated exactly on the handicap.';
    if(Math.abs(h.handicapLine)===1)return zh?'主胜与主让1的让负不能同时成立；新版不会把让负作为该场伴随首选。':'A home win and -1 handicap-away cannot both occur; v2 will not publish that as the companion pick.';
    return zh?`主胜仍可能成立，但模型更偏只赢1至${Math.abs(h.handicapLine)-1}球，无法覆盖${h.handicapLineText}。这是窄胜风险，顶部不追让球。`:'A home win remains possible, but the expected winning margin is too small to cover the larger handicap. This is narrow-win risk; the top extension is a pass.';
  }
  if(d.tipCode==='2'&&h.handicapLine>0){
    if(h.tipCode==='2')return zh?'在客胜成立的比分路径里，客队净胜幅度更偏穿盘，因此让负优先。':'Given the away-win thesis lands, the away margin leans to covering.';
    if(h.tipCode==='X')return zh?`在客胜成立的比分路径里，更集中在客队净胜${Math.abs(h.handicapLine)}球，因此让平优先。`:'Given the away-win thesis lands, the away margin is concentrated exactly on the handicap.';
    if(Math.abs(h.handicapLine)===1)return zh?'客胜与主受让1的让胜不能同时成立；新版不会把让胜作为该场伴随首选。':'An away win and home +1 handicap-home cannot both occur; v2 will not publish that as the companion pick.';
    return zh?`客胜仍可能成立，但模型更偏只赢1至${Math.abs(h.handicapLine)-1}球，无法覆盖主队受让${h.handicapLineText}。这是窄胜风险，顶部不追让球。`:'An away win remains possible, but the winning margin is too small to beat the larger receiving handicap. This is narrow-win risk; the top extension is a pass.';
  }
  return zh?'该方向比较的是胜平负首选成立后的让球结果；串关另用不附加这一条件的完整让球概率。':'This companion compares handicap outcomes conditional on the 1X2 pick; combo selection uses the unconditional handicap probabilities.';
}
function HandicapBlock({d,settlement,language}:{d:Decision;settlement?:Settlement|null;language:Language}){
  const h=d.handicapAnalysis;if(!h)return null;const zh=language==='zh',pass=primarySelectionSummary(d).handicap?.status==='pass';
  if(d.primaryPickPolicyVersion==='coherent-market-primary-v1'&&!d.coherentPrimary?.hhadCode)return <section className="rc-handicap" data-probability-basis="unavailable"><header>{primaryMarketLabel(d,'HHAD',zh)}</header><p>{zh?'本条未绑定可用让球报价，暂无伴随方向；冻结概率保留供复盘。':'This record has no available bound handicap price or companion direction. Frozen probabilities remain archived.'}</p></section>;
  if(d.primaryPickPolicyVersion&&publishedHandicapCode(d)&&h.overallProbabilities){
    const code=publishedHandicapCode(d)!,probability=h.overallProbabilities[code],odds=h.marketReference?.odds?.[code];
    const q=h.marketReference?.odds;
    const marketProbability=q?(1/q[code])/(1/q['1']+1/q.X+1/q['2']):null;
    return <section className="rc-handicap" data-probability-basis="unconditional">
      <header><div><span>{pass?(zh?'让球独立概率 · 与主方向互斥':'Standalone HHAD probability · conflicts with 1X2'):primaryMarketLabel(d,'HHAD',zh)} · {zh?'无条件概率':'Unconditional probability'} · {handicapLineLabel(h.handicapLine,zh)}</span><strong>{handicapTitle(code,zh)}</strong></div>
        <span className={`rc-state rc-state--${settlement?.state||'PENDING'}`}>{settlement?resultLabel(settlement.state,zh):(zh?'待赛果':'Pending')}</span></header>
      <p>{d.coherentPrimary?(zh?'保留旧记录的主方向与条件分支；条件分支不是独立推荐。以下展示完整让球无条件概率，不把条件分支占比当作模型胜率。':'The frozen primary and conditional branch are retained; the branch is not an independent pick. These are complete unconditional handicap probabilities, not the conditional branch share.'):pass?(zh?'独立让球概率最高项与胜平负首选不能同时命中，因此本场不把它作为第二条推荐；保留原始概率供风险诊断和复盘。':'The standalone HHAD leader cannot win together with the 1X2 primary, so it is not a second pick for this match. Original probabilities remain for risk analysis and review.'):(zh?'按完整比分分布累计让胜、让平、让负，选择最高概率项。低置信；条件概率仅用于下方解释。':'Select the largest unconditional handicap probability from the complete score matrix. Low confidence; conditional shares are explanatory only.')}</p>
      <div className="rc-handicap__probabilities">{(['1','X','2'] as const).map(c=><div key={c} className={c===code?'is-selected':''}><span>{handicapTitle(c,zh)}</span><strong>{(h.overallProbabilities![c]*100).toFixed(1)}%</strong></div>)}</div>
      <div className="rc-handicap__meta">{odds&&<span>SP {odds.toFixed(2)} · {zh?'模型估值':'Model EV'} {(100*(probability*odds-1)).toFixed(1)}%</span>}{marketProbability!=null&&<span>{zh?'相对市场':'Model edge'} {(100*(probability-marketProbability)).toFixed(1)}pp</span>}</div>
      <details><summary>{zh?'胜平负首选成立时的净胜球解释':'Margins conditional on the 1X2 pick'}</summary><p>{(['1','X','2'] as const).map(c=>`${handicapTitle(c,zh)} ${(h.probabilities[c]*100).toFixed(1)}%`).join(' · ')}</p></details>
    </section>;
  }
  return <section className="rc-handicap">
    <header><div><span>{pass?(zh?'让球概率诊断':'Handicap probability diagnostic'):h.probabilityBasis==='conditional-on-straight-primary'?(zh?'让球伴随分析':'Companion handicap analysis'):(zh?'让球分析':'Handicap analysis')} {h.handicapLineText}</span><strong>{handicapTitle(h.tipCode,zh)}</strong></div>
      <span className={`rc-state rc-state--${settlement?.state||'PENDING'}`}>{settlement?resultLabel(settlement.state,zh):(zh?'待赛果':'Pending')}</span></header>
    <p>{handicapNarrative(d,zh)}</p>{pass&&<small className="rc-handicap__warning">{zh?'顶部延伸：不追让球。同向备选仅供比较，不是新增推荐；以下完整三项概率及赛果保留原记录，用于风险诊断和复盘。':'Top extension: pass the handicap. Aligned alternatives are comparisons, not additional picks; the original three-way probabilities and results remain for risk diagnosis and review.'}</small>}{h.probabilityBasis==='conditional-on-straight-primary'&&<small className="rc-handicap__basis">{zh?'以下三项为“胜平负首选成立”条件下的净胜球占比，不是独立HHAD命中率。':'The three shares below are conditional on the 1X2 thesis landing; they are not standalone HHAD hit probabilities.'}</small>}{h.overallTipCode&&h.overallTipCode!==h.tipCode&&<small className="rc-handicap__diagnostic">{zh?'独立HHAD全局最高项':'Standalone HHAD top'}：{handicapTitle(h.overallTipCode,zh)} · {zh?'未作为伴随首选':'not used as companion pick'}</small>}{h.historicalCalibration?.applied&&<small className="rc-handicap__learned">{zh?'历史盘口校准已启用':'Historical handicap calibration active'} · {h.historicalCalibration.key}</small>}
    <div className="rc-handicap__probabilities">{(['1','X','2'] as const).map(code=><div key={code} className={code===h.tipCode?'is-selected':''}><span>{handicapTitle(code,zh)}</span><strong>{(h.probabilities[code]*100).toFixed(1)}%</strong></div>)}</div>
    <div className="rc-handicap__meta"><span>{h.probabilityBasis==='conditional-on-straight-primary'?(zh?'条件卡盘占比':'Conditional land-on-line share'):(zh?'卡盘概率':'Land on line')} {(h.landOnLineProbability*100).toFixed(1)}%</span><span>{zh?'对应净胜球':'Exact margin'} {h.exactMargin>0?'+':''}{h.exactMargin}</span>
      {h.marketReference?.selectedOdds&&<span>{zh?'让球SP':'HHAD SP'} {h.marketReference.selectedOdds.toFixed(2)}</span>}</div>
  </section>;
}
function PrimaryPickHeader({d,language}:{d:Decision;language:Language}){
  const zh=language==='zh',summary=primarySelectionSummary(d),h=summary.handicap,extension=h?handicapExtensionText(h,language):null;
  const probabilityNote=coherentProbabilityNote(d,zh);
  const hadCard=<div key="HAD" className={`rc-primary-pick rc-primary-pick--had${d.directionSelection?.mode==='market-edge-override'?' is-value-override':''}`}>
      <span>{primaryMarketLabel(d,'HAD',zh)} <em className="rc-direction-mode">{d.coherentPrimary?(zh?'统一比分模型':'Shared score model'):directionSelectionLabel(d.directionSelection,zh)}</em></span>
      <strong>{title(summary.had.code,zh)}</strong>
      <small>SP {summary.had.odds.toFixed(2)} · {zh?'无条件概率':'Unconditional probability'} {(summary.had.probability*100).toFixed(1)}%{d.directionSelection?.mode==='market-edge-override'
        ?` · ${zh?'相对市场':'edge'} ${d.directionSelection.selected.probabilityEdge>=0?'+':''}${(d.directionSelection.selected.probabilityEdge*100).toFixed(1)}pp`:''}</small>
    </div>;
  const hhadCard=<div key="HHAD" className={`rc-primary-pick rc-primary-pick--hhad${h?.status==='pass'?' is-pass':''}`} data-handicap-extension={h?.status??'unavailable'}><span>{h?.status==='pass'?(zh?'让球不追':'Pass handicap'):d.primaryPickPolicyVersion?primaryMarketLabel(d,'HHAD',zh):(zh?'让球延伸':'Handicap extension')}</span>{extension?<><strong>{extension.title}</strong><small>{extension.detail}</small></>:<><strong>—</strong><small>{zh?'等待有效让球线与净胜球数据':'Awaiting valid handicap inputs'}</small></>}</div>;
  const cards=d.coherentPrimary?.anchorMarket==='HHAD'?[hhadCard,hadCard]:[hadCard,hhadCard];
  return <><div className="rc-primary-picks" aria-label={zh?'冻结主方向与条件分支':'Frozen primary and conditional branch'}>{cards[0]}{probabilityNote?<details className="rc-probability-basis"><summary>{zh?'冻结条件分支 · 非独立推荐':'Frozen conditional branch · not an independent pick'}</summary>{cards[1]}<small>{probabilityNote}</small></details>:cards[1]}</div><PublishedHadDistribution decision={d} language={language}/><small>{zh?'参考 / 观察 · 未校准；冻结主方向不代表价值推荐。':'Reference / watch · uncalibrated; the frozen primary is not a value recommendation.'}</small></>;
}
function OutcomeResearchPanel({research,language,now,quoteObservedAt,cutoffTime,kickoffTime}:{research:OutcomeCategoryResearch|null|undefined;language:Language;now:number;quoteObservedAt:string;cutoffTime:string;kickoffTime:string}){
  if(!research)return null;
  const zh=language==='zh',candidate=research.outcomes.find(row=>row.code===research.candidateCode);
  const quoteAt=Date.parse(quoteObservedAt),quoteFresh=Number.isFinite(quoteAt)&&now>=quoteAt&&now-quoteAt<=15*60000;
  const open=now<Math.min(Date.parse(cutoffTime),Date.parse(kickoffTime)),active=research.researchQualified&&quoteFresh&&open;
  const favoriteValueWarning=outcomeResearchFavoriteValueWarning(research,zh);
  return <section className="rc-outcome-research" data-outcome-category={research.category} data-research-qualified={active} aria-label={zh?'胜平负分类研究':'1X2 category study'}>
    <div className="rc-outcome-research__heading"><div><small>{zh?'胜平负分类研究 · 非正式推荐':'1X2 category study · not a formal pick'}</small><strong>{outcomeCategoryLabel(research.category,zh)}</strong></div><span>{active&&candidate?(zh?`${title(candidate.code,true)} · 研究候选`:`${title(candidate.code,false)} · study candidate`):!open?(zh?'已截止 · 仅供复盘':'Cutoff passed · review only'):!quoteFresh?(zh?'报价过期 · 观望':'Price expired · watch'):favoriteValueWarning??(candidate?(zh?`${title(candidate.code,true)} · 分类观察`:`${title(candidate.code,false)} · category observation`):(zh?'证据不足 · 观望':'Evidence limited · watch'))}</span></div>
    <div className="rc-outcome-research__grid">{research.outcomes.map(item=><div key={item.code} className={item.code===research.candidateCode?(active?'is-candidate':'is-observation'):undefined}><strong>{title(item.code,zh)}</strong><span>{zh?'模型':'Model'} {(item.modelProbability*100).toFixed(1)}% · {zh?'市场去水':'Market fair'} {(item.fairMarketProbability*100).toFixed(1)}%</span><small>SP {item.odds.toFixed(2)} · {zh?'模型估值':'Model EV'} {item.expectedValue>=0?'+':''}{(item.expectedValue*100).toFixed(1)}%</small></div>)}</div>
    <p>{active&&candidate?(zh?'这是当前报价下的分类候选，尚未通过独立比赛日验证，不会替换上方已发布方向或进入串关。':'This is a category study candidate at the frozen price. It has not passed independent match-day validation and does not replace the published pick or enter combos.'):candidate?(zh?'该方向只是分类观察，证据未达到研究候选门槛；不会替换已发布方向或进入串关。':'This outcome is a category observation below the study gate; it does not replace the published pick or enter combos.'):(zh?'本场只展示三方向比较，不根据热门或高 SP 强行改选。':'The three outcomes are compared without forcing the favorite or a higher-SP alternative.')}{research.reasons.length?` ${zh?'限制：':'Limits: '}${research.reasons.slice(0,2).map(reason=>outcomeResearchReasonLabel(reason,zh)).join(zh?'、':'; ')}。`:''}</p>
  </section>;
}
function RecordDetails({d,selection,language,onSelectMatch}:{d:Decision;selection?:ComboSelection;language:Language;onSelectMatch?:(id:string)=>void}){
  const zh=language==='zh';
  return <details className="rc-details"><summary><ChevronDown size={14} aria-hidden="true"/>{zh?'分析依据与冻结版本':'Evidence & frozen version'}</summary>
    <div><p>{d.coherentPrimary?(zh?'本腿复用本场已发布的兼容方向，不另选互斥方向。串关概率使用完整无条件概率；条件占比不参与排序。':'This leg reuses the published compatible direction. Combo ranking uses unconditional probabilities, never conditional shares.'):selection?.market==='HHAD'?(zh?'本腿选取完整让球概率中最高的方向，未使用“胜平负先命中”的条件占比；因此可以与单场卡片的伴随方向不同。盘口和SP均取自本条冻结记录。':'This leg uses the highest unconditional handicap probability, not the share conditional on a correct 1X2 pick. It may differ from the companion pick. The handicap and SP are archived with this selection.'):(zh?'胜平负首选取自完整模型概率的最大项；串关从同一决策中选择胜平负或让球玩法，每场只入选一腿。':'The 1X2 pick is the maximum of the model vector. A combo selects 1X2 or handicap from the same decision, with one leg per match.')}</p>
      <dl>{selection&&<><dt>{zh?'选定玩法':'Selected market'}</dt><dd>{selection.market==='HHAD'?(zh?'让球胜平负':'Handicap 1X2'):(zh?'胜平负':'1X2')}{selection.market==='HHAD'?` (${selection.handicapLine>0?'+':''}${selection.handicapLine})`:''}</dd><dt>{zh?'选定方向 / SP':'Pick / SP'}</dt><dd>{selection.market==='HHAD'?handicapTitle(selection.tipCode,zh):title(selection.tipCode,zh)} · {selection.odds.toFixed(2)}</dd><dt>{zh?'完整模型概率':'Unconditional model probability'}</dt><dd>{(selection.modelProbability*100).toFixed(1)}% · {zh?'尚未验证':'unvalidated'}</dd></>}<dt>{zh?'SP来源':'SP source'}</dt><dd>{quoteSourceLabel(selection??d,language)}{selection?` (${selection.quoteSource})`:''}</dd><dt>{zh?'模型生成':'Model generated'}</dt><dd>{format(d.modelGeneratedAt,language)}</dd><dt>{zh?'SP采集':'SP observed'}</dt><dd>{format(selection?.quoteObservedAt??d.quoteObservedAt,language)}</dd><dt>{zh?'实际发布':'Published'}</dt><dd>{format(d.publishedAt,language)}</dd><dt>{zh?'决策版本':'Decision ID'}</dt><dd className="rc-id">{d.decisionId}</dd>{selection&&<><dt>{zh?'串关选项版本':'Selection ID'}</dt><dd className="rc-id">{selection.selectionId}</dd></>}</dl>
      {onSelectMatch&&<button type="button" className="rc-link" onClick={()=>onSelectMatch(d.matchId)}>{zh?'查看球队与赛程资料':'Team & fixture information'}</button>}
    </div></details>;
}
function Pick({d,strategyAssessment,scoreDistribution,supplementarySettlement,settlement,handicapSettlement,quality,outcomeResearch,language,onSelectMatch,reviewSelection,now}:{d:Decision;strategyAssessment?:SingleRow['strategyAssessment'];scoreDistribution?:SingleRow['scoreDistribution'];supplementarySettlement?:SingleRow['supplementarySettlement'];settlement:Settlement;handicapSettlement?:Settlement|null;quality?:SelectionQuality|null;outcomeResearch?:OutcomeCategoryResearch|null;language:Language;onSelectMatch:(id:string)=>void;reviewSelection?:ReviewedSingleRow;now:number}){
  const zh=language==='zh';
  const selectedMarket=reviewSelection?.selectedMarket==='HAD'||reviewSelection?.selectedMarket==='HHAD'?reviewSelection.selectedMarket:undefined;
  const result=publishedResultProjection({decision:d,settlement,handicapSettlement},selectedMarket)!;
  const selected=result.displayed.settlement;
  return <article className="rc-pick" data-decision-id={d.decisionId} data-record-hash={d.recordHash} data-selection-status={reviewSelection?.selectedMarket==='HHAD'?'diagnostic':quality?.status??'reference'} data-price-status={reviewSelection?.selectedMarket==='HHAD'?'unknown':selectionPriceStatus(quality)}><header><span>{d.matchNo||d.sourceMatchId} · {format(d.kickoffTime,language)} · {reviewSelection?.selectedMarket==='HHAD'?(zh?'让球归档诊断':'Archived handicap diagnostic'):selectionReferenceLabel(quality,language)}</span><span className={`rc-state rc-state--${selected?.state||'PENDING'}`} data-result-market={result.displayed.market}>{result.coherent?`${primaryMarketLabel(d,result.displayed.market,zh)}：`:''}{settlementResultLabel(selected,language)}</span></header>
    <div className="rc-pick__main"><h3 className="rc-team-matchup"><FrozenMatchTeams d={d}/></h3>{settlement.score&&<span className="rc-match-score" aria-label={zh?'90分钟赛果':'90-minute result'}>{settlement.score.replace('-', ' : ')}</span>}</div>
    <PublishedPrimaryDirection decision={d} language={language} now={now} quality={quality} selectedMarket={selectedMarket}/>
    <FollowButton matchId={d.matchId} decisionId={d.decisionId} compact />
    <div className="rc-card-footer"><span>{zh?'发布于':'Published'} {format(d.publishedAt,language)} · {zh?'冻结 SP 采集':'Frozen SP observed'} {format(d.quoteObservedAt,language)}</span><button type="button" className="rc-match-link" onClick={()=>onSelectMatch(d.matchId)}>{zh?'比赛详情':'Match details'}<ArrowUpRight size={14} aria-hidden="true"/></button></div>
    <details className="rc-pick__basis"><summary>{zh?'查看依据':'View evidence'}</summary><div className="rc-pick__basis-content">
    {!result.explicitMarket&&result.companion&&<small data-companion-result-market={result.companion.market}>{primaryMarketLabel(d,result.companion.market,zh)}：{settlementResultLabel(result.companion.settlement,language)}</small>}
    {reviewSelection&&<div className="rc-review-selection"><span>{reviewSelection.selectedMarket==='HHAD'?(d.primaryPickPolicyVersion==='coherent-market-primary-v1'?primaryMarketLabel(d,'HHAD',zh):d.primaryPickPolicyVersion?(zh?'已发布独立让球首选':'Published independent handicap pick'):(zh?'归档让球方向诊断 · 非单场发布推荐':'Archived handicap diagnostic · not a published single pick')):(zh?'已发布胜平负方向':'Published 1X2 pick')}</span><strong>{reviewSelection.selectedMarket==='HHAD'&&d.handicapAnalysis?handicapTitle(publishedHandicapCode(d)!,zh):title(d.tipCode,zh)}</strong><small>{reviewSelection.selectedOdds==null?(zh?'冻结SP缺失':'Frozen SP unavailable'):`SP ${reviewSelection.selectedOdds.toFixed(2)}`}</small>{reviewSelection.selectedMarket==='HHAD'&&!d.primaryPickPolicyVersion&&d.handicapAnalysis?.probabilityBasis==='conditional-on-straight-primary'&&<small className="rc-review-selection__basis">{zh?'此方向以胜平负首选成立为条件，可能不同于完整让球概率最高项。':'This companion is conditional on the 1X2 pick and may differ from the unconditional handicap leader.'}</small>}</div>}
    <StrategyAssessmentNote assessment={strategyAssessment} language={language}/>
    <PublishedHadDirection decision={d} language={language}/>
    <PublishedScoreDirection decision={d} scoreDistribution={scoreDistribution} language={language}/>
    {strategyAssessment&&<small>{zh?'原冻结方向 · 供复盘与版本对照':'Original frozen directions · review and version comparison'}</small>}
    <PrimaryPickHeader d={d} language={language}/>
    <SupplementaryResearchNote compact research={d.supplementaryResearch} decision={d} scoreDistribution={scoreDistribution} settlement={supplementarySettlement} language={language}/>
    {publicationLifecycle(d,now)!=='open'&&<small role="status">{publicationLifecycleLabel(publicationLifecycle(d,now),language)}</small>}
    {!reviewSelection&&d.directionSelection?.mode!=='market-edge-override'&&<OutcomeResearchPanel research={outcomeResearch} language={language} now={now} quoteObservedAt={d.quoteObservedAt} cutoffTime={d.cutoffTime} kickoffTime={d.kickoffTime}/>}
    {reviewSelection?.selectedMarket!=='HHAD'&&<SelectionQualityNote quality={quality} language={language}/>}
    <details className="rc-analysis"><summary><span>{zh?'概率与让球分析':'Probabilities & handicap analysis'}</span><ChevronDown size={16} aria-hidden="true"/></summary><div className="rc-analysis__body">
      <MarketComparison decision={d} language={language}/>
      <HandicapBlock d={d} settlement={handicapSettlement} language={language}/>
    </div></details>
    <RecordDetails d={d} language={language} onSelectMatch={onSelectMatch}/>
    </div></details>
  </article>;
}
function ComboCard({combo,settlement,language,onSelectMatch,reviewSelection,currentAdvisory}:{combo:Combo;settlement?:Settlement;language:Language;onSelectMatch:(id:string)=>void;reviewSelection?:ReviewedComboRow;currentAdvisory?:ComboRow['currentAdvisory']}){
  const zh=language==='zh';
  return <article className="rc-combo" data-combo-id={combo.id}><header><div><small>{zh?'参考串关 · 模型未验证':'Reference combo · model unvalidated'}</small><h3>{combo.size}{zh?'串1':'-leg combo'}</h3></div><div><strong>SP {combo.totalOdds.toFixed(2)}</strong><small>{zh?'下限':'Minimum'} {combo.size===2?'2.50':'5.00'}</small></div></header>
    <div className="rc-combo__status"><span className={`rc-state rc-state--${settlement?.state||'PENDING'}`}>{settlement?resultLabel(settlement.state,zh):(zh?'即时方案 · 未冻结':'Preview · not frozen')}</span>{reviewSelection&&<span>{reviewSelection.selectedMarket==='MIXED'?(zh?'混合玩法':'Mixed markets'):reviewSelection.selectedMarket==='HHAD'?(zh?'让球胜平负':'Handicap 1X2'):(zh?'胜平负':'1X2')}</span>}<span>{combo.frozenAt?(zh?'冻结':'Frozen'):(zh?'计划冻结':'Freeze at')} {format(combo.frozenAt||combo.freezeAt,language)}</span></div>
    {!!currentAdvisory?.length&&<p className="rc-notice" role="note" data-frozen-combo-conflict="true">{zh?`当前赛前参考与这条已冻结组合的 ${currentAdvisory.length} 腿胜平负方向相反；${currentAdvisory.some(item=>!item.knownAtFreeze)?'至少一条分歧在冻结后才记录。':'分歧在冻结时已记录。'}原组合与 SP 保留供复盘，当前仅作观望。`:`A pre-match reference now conflicts with ${currentAdvisory.length} frozen 1X2 leg(s). ${currentAdvisory.some(item=>!item.knownAtFreeze)?'At least one conflict was recorded after freezing.':'The conflict was recorded by freeze time.'} The original combo and SP remain for review; watch only.`}</p>}
    {combo.legs.map((leg,index)=>{const pick=comboLegSelection(combo,index),handicap=pick.market==='HHAD',result=settlement?.legs?.find(l=>l.decisionId===leg.decisionId);return <section className="rc-combo__leg" key={leg.decisionId}><div className="rc-leg-heading"><span className="rc-leg-number">{index+1}</span><div><strong className="rc-team-matchup"><FrozenMatchTeams d={leg}/></strong><small>{leg.matchNo||leg.sourceMatchId} · {format(leg.kickoffTime,language)}</small></div><strong className="rc-leg-pick"><span className={`rc-market-label${handicap?' rc-market-label--hhad':''}`}>{handicap?(zh?'让球胜平负':'Handicap 1X2'):(zh?'胜平负':'1X2')}{handicap?` ${pick.handicapLine>0?'+':''}${pick.handicapLine}`:''}</span><span>{handicap?handicapTitle(pick.tipCode,zh):title(pick.tipCode,zh)} <small>SP {pick.odds.toFixed(2)}</small></span></strong></div>
      <div className="rc-leg-meta"><span>{quoteSourceLabel(pick,language)}</span><span>{zh?'SP采集':'SP observed'} {format(pick.quoteObservedAt,language)}</span>{result&&<span>{result.score||'—'} · {resultLabel(result.state,zh)}</span>}</div>
      <button type="button" className="rc-link rc-leg-link" onClick={()=>onSelectMatch(leg.matchId)}
        aria-label={`${zh?'查看单场分析':'View match analysis'} · ${leg.homeTeamName} vs ${leg.awayTeamName}`}>
        {zh?'查看单场分析':'View match analysis'} <ArrowUpRight size={14} aria-hidden="true"/>
      </button>
      <RecordDetails d={leg} selection={combo.selections?.[index]} language={language}/></section>;})}
    <p className="rc-disclaimer">{zh?'组合按未校准的混合模型概率在合格玩法中排序，市场概率参与基础估计，SP 另用于价格筛选；不是低 SP 必胜，也未验证价格优势或真实串关命中率。每场只选一腿。':'Eligible legs are ranked by uncalibrated mixed-model probabilities. Market probabilities enter the base estimate; SP also screens prices. Neither low SP nor this ranking proves price value or combo accuracy. One leg per match.'}</p>
  </article>;
}
function Stats({value,zh,scoped=false,diagnostic=false,hadOnly=false}:{value:Summary|undefined;zh:boolean;scoped?:boolean;diagnostic?:boolean;hadOnly?:boolean}){return <section className="rc-stats-wrap" aria-label={zh?'历史表现汇总':'Historical performance summary'}><div className="rc-stats-heading"><strong>{diagnostic?(zh?'归档让球方向诊断':'Archived handicap direction review'):hadOnly?(zh?'胜平负归档统计（HAD）':'Archived 1X2 results (HAD)'):(zh?'历史表现':'Historical performance')}</strong><small>{diagnostic?(zh?'按冻结 HHAD 方向结算，含不同版本的主方向与伴随方向；不是主方向汇总。v2/v3 的发布概率以胜平负首选成立为条件。':'Results use frozen HHAD directions across primary and companion roles, not a primary-pick aggregate. Published v2/v3 probabilities are conditional on the 1X2 pick.'):hadOnly?(zh?'沿用 HAD 冻结方向结算，不代表当前主方向汇总；HHAD 主方向结果见对应让球记录。':'Results retain frozen HAD directions, not the current primary-pick aggregate. HHAD primary results appear on their handicap records.'):null}{scoped?(zh?' 按当前玩法与版本统计 · 日期、状态和搜索不改变总体分母':' Current market and version · date, status and search do not alter this cohort'):(zh?' 仅已结算计入命中率':' Hit rate uses settled records only')}</small></div><div className="rc-stats">{[
  [zh?'命中率':'Hit rate',value?.hitRate==null?'—':`${(value.hitRate*100).toFixed(1)}%`],
  [zh?'命中 / 已结算':'Won / Settled',value?`${value.won} / ${value.settled}`:'—'],[zh?'待赛果':'Pending results',value?.pending??'—'],
  [zh?'已发布':'Published',value?.published??'—'],[zh?'待核 / 无效':'Disputed / Void',value?`${value.disputed} / ${value.void}`:'—'],
].map(([label,v],index)=><div key={label} className={index===0?'is-primary':undefined}><span>{label}</span><strong>{v}</strong></div>)}</div></section>;}
function HitRateTargetReview({report,language}:{report:ModelQualityReport;language:Language}){
  const target=report.hitRateTarget;if(!target)return null;
  const zh=language==='zh',pct=(value:number|null)=>value===null?'—':`${(value*100).toFixed(1)}%`;
  const goal=`${Math.round(target.targetHitRate*100)}%`;
  return <details className="rc-review-insights" data-hit-rate-target="observational"><summary><div><strong>{zh?`${goal}目标进度`:`${goal} target progress`}</strong><span>{zh?`按模型版本 · 截至 ${target.asOfBusinessDate}`:`By model version · through ${target.asOfBusinessDate}`}</span></div><ChevronDown size={18} aria-hidden="true"/></summary>
    <div className="rc-review-insights__body"><p>{zh?`目标命中率 ${goal}；下列为真实已结算胜平负单场成绩，不含串关、双选或待赛果。按竞彩日统计每场最后一次赛前发布，版本分开，不随列表筛选变化。`:`Target hit rate ${goal}; actual settled published 1X2 singles below exclude combos, dual choices and pending results. Each event uses its last pre-match publication, grouped by match day and model version, independent of list filters.`}</p>
      {target.byModelVersion.length?target.byModelVersion.map(group=><section className="rc-performance" key={group.modelVersion}><header><strong>{group.modelVersion}</strong></header><div className="rc-performance__rows">{(['last7','last30'] as const).map(key=>{
        const row=group.windows[key],status=row.settled===0?(zh?'待积累赛果':'Awaiting results'):!row.sampleSufficient?(row.numericTargetReached?(zh?'数值达标 · 样本不足':'Numeric target met · too few samples'):(zh?'未达目标 · 样本不足':'Below target · too few samples')):!row.numericTargetReached?(zh?'未达数值目标':'Below numeric target'):!row.evidenceSufficient?(zh?'数值达标 · 证据不足':'Numeric target met · insufficient evidence'):(zh?'观察证据达标 · 未经独立验证':'Observational evidence met · not independently validated');
        return <article key={key} data-target-window={key}><div><strong>{key==='last7'?(zh?'近7日':'Last 7 days'):(zh?'近30日':'Last 30 days')}</strong><small>{row.from} — {row.through}</small><small>{status}</small></div><div><strong>{pct(row.hitRate)}</strong><small>{zh?'命中 / 已结算':'Won / settled'} {row.won} / {row.settled} · {zh?'待赛果':'Pending'} {row.pending}</small><small>{zh?'独立竞彩日':'Independent match days'} {row.independentMatchDays} · {zh?'95%区间':'95% interval'} {row.hitRateInterval95?`${pct(row.hitRateInterval95.lower)}–${pct(row.hitRateInterval95.upper)}`:'—'}</small></div></article>;
      })}</div></section>):<p>{zh?'尚无可按模型版本核验的发布样本。':'No verifiable published samples by model version yet.'}</p>}
      <small>{zh?`观察证据要求至少 ${target.minimumSettled} 场已结算、${target.minimumMatchDays} 个独立竞彩日，且95%区间下限达到 ${goal}。数值达标不代表模型通过独立验证，也不会自动转为正式推荐。`:`Observational evidence requires ${target.minimumSettled} settled events, ${target.minimumMatchDays} independent match days and a 95% interval lower bound of ${goal}. Reaching the numeric target does not validate the model or promote formal recommendations.`}</small>
    </div>
  </details>;
}
function SpBandReview({report,language}:{report:ModelQualityReport;language:Language}){
  if(!report.bySpBucket)return null;
  const zh=language==='zh';
  const labels:Record<string,string>={sp_le_1_45:'SP ≤ 1.45',sp_gt_1_45_le_1_70:'1.45 < SP ≤ 1.70',sp_gt_1_70_le_2_05:'1.70 < SP ≤ 2.05',sp_gt_2_05_le_2_60:'2.05 < SP ≤ 2.60',sp_gt_2_60:'SP > 2.60'};
  const pct=(value:number|null)=>value==null?'—':`${(value*100).toFixed(1)}%`;
  return <details className="rc-review-insights" data-sp-band-review="observational"><summary><div><strong>{zh?'全量胜平负单场 SP 分组':'All published 1X2 picks by SP band'}</strong><span>{zh?`同一批已结算比赛 ${report.settled} 场，不随页面筛选变化；不是提高 SP 的选场规则`:`Same ${report.settled} settled matches, unaffected by page filters; not a higher-SP selection rule`}</span></div><ChevronDown size={18} aria-hidden="true"/></summary><div className="rc-review-insights__body"><div className="rc-performance__rows">{Object.entries(labels).map(([key,label])=>{const group=report.bySpBucket?.[key];return <article key={key}><div><strong>{label}</strong><small>{zh?'样本 / 命中':'Samples / wins'} {group?.settled??0} / {group?.won??0} · {zh?'命中率':'Hit rate'} {pct(group?.hitRate??null)}</small></div><div><strong>{zh?'单位注净值':'Flat-stake net'} {group?.flatStakeNetUnits==null?'—':group.flatStakeNetUnits.toFixed(2)}</strong><small>Brier {zh?'模型':'model'} {group?.brier?.toFixed(3)??'—'} / {zh?'同期市场':'same-event market'} {group?.marketBrier?.toFixed(3)??'—'}</small></div></article>;})}</div><p>{zh?'以上仅为已冻结方向的观察性分组；SP 不是概率本身。模型期望值为负的场次同样保留在复盘里，样本不足时不改变发布权重或强制选择冷门。':'These are observational groups of frozen directions. SP is not a probability. Negative model-EV rows remain in review; small samples do not change weights or force underdogs.'}</p>{report.byModelPriceSignal&&<p>{zh?'模型价格诊断（非校准收益预测）':'Model price arithmetic (not calibrated return prediction)'}：{zh?'期望值为负':'negative EV'} {report.byModelPriceSignal.negative?.settled??0} {zh?'场':'matches'} · {zh?'非负':'nonnegative'} {report.byModelPriceSignal.nonnegative?.settled??0} {zh?'场':'matches'}</p>}</div></details>;
}
function SupplementaryPerformance({stats,language}:{stats?:SupplementarySummary;language:Language}){
 if(!stats)return null;
 const zh=language==='zh';
 return <section className="rc-review-windows" aria-label={zh?'比分与总进球冻结研究统计':'Frozen score and total-goals research statistics'}>
  {(['exactScore','totalGoals'] as const).map(key=>{const row=stats[key];return <div key={key}>
   <span>{key==='exactScore'?(zh?'同向比分研究':'Aligned score study'):(zh?'总进球研究':'Total-goals study')}</span>
   <strong>{row.hitRate==null?'—':`${(row.hitRate*100).toFixed(1)}%`}</strong>
   <small>{zh?'命中 / 已结算':'Hits / settled'} {row.won} / {row.settled} · {zh?'待赛果':'Pending'} {row.pending}</small>
  </div>;})}
  <p>{zh?`全台账独立研究统计（不随下方筛选变化）。仅统计发布时冻结的首选；${stats.excludedWithoutFrozenPicks} 条缺少冻结首选的记录未计入。未绑定官方 SP，不计算收益率，模型尚未验证。`:`Separate all-ledger study (unaffected by filters below). Only picks frozen at publication count; ${stats.excludedWithoutFrozenPicks} records without frozen picks are excluded. No official SP, no ROI, model unvalidated.`}</p>
 </section>;
}
function ReviewWindows({seven,thirty,language}:{seven?:Summary;thirty?:Summary;language:Language}){
  const zh=language==='zh';
  return <section className="rc-review-windows" aria-label={zh?'最近7日与30日成绩':'Last seven and thirty day results'}>{[[7,seven],[30,thirty]].map(([days,value])=>{const item=value as Summary|undefined;return <div key={String(days)}><span>{zh?`近${days}日`:`Last ${days} days`}</span><strong>{item?.hitRate==null?'—':`${(item.hitRate*100).toFixed(1)}%`}</strong><small>{zh?'命中 / 已结算':'Won / settled'} {item?`${item.won} / ${item.settled}`:'—'} · {zh?'待赛果':'Pending'} {item?.pending??'—'}</small></div>;})}</section>;
}
function HandicapPerformance({breakdown,legacy,zh}:{breakdown?:HandicapBreakdown;legacy?:Summary;zh:boolean}){
  if(!breakdown)return legacy?<div className="rc-handicap-summary"><span>{zh?'让球历史合计 · 尚未按版本拆分':'Handicap history · version split unavailable'}</span><strong>{legacy.hitRate==null?'—':`${(legacy.hitRate*100).toFixed(1)}%`}</strong><small>{zh?'命中 / 已结算':'Won / Settled'} {legacy.won} / {legacy.settled}</small></div>:null;
  const rows:Array<{key:string;label:string;scope:string;value:Summary}>=[{key:'v1',label:zh?'旧版独立让球 · v1':'Standalone handicap · v1',scope:zh?'全部旧版已结算场次':'All settled legacy matches',value:breakdown.standaloneV1}];
  if(breakdown.coherentPrimaryV1)rows.push({key:'coherent-primary',label:zh?'兼容策略 · HHAD方向':'Coherent policy · HHAD directions',scope:zh?'含主方向与伴随方向，不是主方向汇总':'Includes primary and companion directions, not a primary-pick aggregate',value:breakdown.coherentPrimaryV1});
  if(breakdown.independentPrimaryV1)rows.push({key:'independent-primary',label:zh?'独立让球首选':'Independent handicap primary',scope:zh?'全部新版已结算场次':'All settled new-policy matches',value:breakdown.independentPrimaryV1});
  for(const version of [2,3] as const){
    const all=version===2?breakdown.companionV2All:breakdown.companionV3All,conditional=version===2?breakdown.companionV2WhenHadWon:breakdown.companionV3WhenHadWon,both=version===2?breakdown.companionV2BothWon:breakdown.companionV3BothWon;
    if(!all||!conditional||!both)continue;
    const name=version===3?(zh?'统一比分模型 v3':'Coherent score model v3'):(zh?'伴随模型 v2':'Companion model v2');
    rows.push({key:`v${version}-all`,label:name+(zh?' · 让球命中':' · handicap hit'),scope:zh?'全部该版已结算场次':'All settled matches in this version',value:all},
      {key:`v${version}-conditional`,label:name+(zh?' · 主方向命中后':' · after 1X2 hit'),scope:zh?'仅胜平负首选命中的场次':'Only matches where the 1X2 pick won',value:conditional},
      {key:`v${version}-both`,label:name+(zh?' · 双方向同时命中':' · both picks hit'),scope:zh?'全部该版已结算场次':'All settled matches in this version',value:both});
  }
  return <section className="rc-performance" aria-label={zh?'按版本与样本拆分的让球命中率':'Handicap performance by version and sample'}><header><strong>{zh?'让球命中率 · 分开看样本':'Handicap hit rates · separate samples'}</strong><p>{zh?'“主方向命中后”的比例只回答条件问题，不等于让球整体命中率，也不用于串关概率。待赛果不计为未命中。':'The rate after a correct 1X2 pick is conditional. It is neither an overall handicap hit rate nor a combo probability. Pending results are not losses.'}</p></header><div className="rc-performance__rows">{rows.map(row=><article key={row.key}><div><strong>{row.label}</strong><small>{zh?'分母：':'Denominator: '}{row.scope}</small></div><div><strong>{row.value.hitRate==null?'—':`${(row.value.hitRate*100).toFixed(1)}%`}</strong><small>{zh?'命中 / 已结算':'Won / Settled'} {row.value.won} / {row.value.settled} · {zh?'待赛果':'Pending'} {row.value.pending}</small></div></article>)}</div></section>;
}
const groupLabel=(key:string,zh:boolean)=>{
  const [base,straight]=key.split('|straight:');
  const baseLabel=base==='home-give-1'?(zh?'主让1':'Home -1'):base==='home-give-2'?(zh?'主让2':'Home -2'):base==='home-give-3plus'?(zh?'主让3+':'Home -3+'):base==='home-receive-1'?(zh?'主受让1':'Home +1'):base==='home-receive-2'?(zh?'主受让2':'Home +2'):(zh?'主受让3+':'Home +3+');
  return straight?baseLabel+' · '+(straight==='1'?(zh?'主胜场景':'Home-win context'):straight==='X'?(zh?'平局场景':'Draw context'):(zh?'客胜场景':'Away-win context')):baseLabel;
};
function HandicapCalibrationPanel({profile,language}:{profile?:HandicapCalibrationProfile;language:Language}){
  const zh=language==='zh';
  const conditional=calibrationSampleBasis(profile)==='had-won';
  const groups=profile?Object.values(profile.groups).filter(g=>!conditional||g.key.includes('|straight:')).sort((a,b)=>a.key.localeCompare(b.key)):[];
  return <section className="rc-calibration"><header><div><span>{zh?'盘口强度分组复盘':'Handicap calibration by line'}</span><strong>{profile?.sampleRows??0}{conditional?(zh?'个主方向命中样本':' HAD-hit frozen samples'):(zh?'个全部样本':' total frozen samples')}</strong></div><small>{zh?'只有时间前推验证通过的分组才自动影响新让球方向。':'Only holdout-validated groups can change new handicap picks.'}</small></header>
    {groups.length?<div className="rc-calibration__grid">{groups.map(g=>{const m=g.metrics;const awayBias=g.bias['2'];return <article key={g.key} className={g.active?'is-active':''}><div className="rc-calibration__top"><strong>{groupLabel(g.key,zh)}</strong><span>{g.active?(zh?'已启用':'Active'):(zh?'观察中':'Observe')}</span></div><div className="rc-calibration__numbers"><span>{zh?'样本':'Samples'} <b>{g.rows}</b></span><span>{zh?'让负偏差':'Hcap-away bias'} <b>{awayBias>=0?'+':''}{(awayBias*100).toFixed(1)}pp</b></span><span>{zh?'实际让负':'Actual hcap-away'} <b>{(g.actualShare['2']*100).toFixed(1)}%</b></span></div>{m&&<div className="rc-calibration__metrics"><span>Brier {m.rawBrier?.toFixed(3)??'—'} → {m.calibratedBrier?.toFixed(3)??'—'}</span><span>{zh?'验证命中':'Holdout hit'} {m.rawHitRate==null?'—':(m.rawHitRate*100).toFixed(1)+'%'} → {m.calibratedHitRate==null?'—':(m.calibratedHitRate*100).toFixed(1)+'%'}</span></div>}<small>{g.active?(zh?'该组偏差会按收缩权重修正新概率，不会硬改方向。':'This group adjusts new probabilities with shrinkage, never a forced pick.'):(zh?'样本不足或样本外表现未改善，暂不改动新预测。':'No live adjustment until sample/holdout checks pass.')}</small></article>;})}</div>:<p className="rc-empty">{zh?'正在积累让球冻结样本；未达到门槛前保持原净胜球模型。':'Collecting frozen handicap samples; the raw goal-margin model remains unchanged until thresholds are met.'}</p>}</section>;
}
export function RecommendationCenter({language,onSelectMatch,mode='recommendations',initialTab='single',selectedTab,onTabChange,initialReview,onReviewChange}:Props){
  const now=Date.now();
  const today=new Date(now+8*3600000).toISOString().slice(0,10);
  const yesterday=new Date(now-16*3600000).toISOString().slice(0,10);
  const initialDay=initialReview?.historyDay;
  const isReviewDay=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value) && value<today &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
  const [historyDay,setHistoryDay]=useState(initialDay && isReviewDay(initialDay) ? initialDay : '');
  const {data,loading,failed,authorizationRequired,transitioning,refresh}=useRecommendationCenter(mode==='review' && historyDay ? historyDay : undefined);
  const [localTab,setLocalTab]=useState(initialReview?.kind ?? initialTab),[,setClockTick]=useState(0);
  const tab=selectedTab??localTab;
  const setTab=(next:RecommendationTab)=>{setLocalTab(next);onTabChange?.(next);setFilters(current=>({...current,market:'ALL',version:'',page:1}));};
  const [filters,setFilters]=useState<{query:string;date:string;market:ReviewMarket;version:string;state:ReviewState;page:number}>({
    query: initialReview?.q ?? '', date: initialReview?.date ?? '', market: initialReview?.market ?? 'ALL',
    version: initialReview?.version ?? '', state: initialReview?.state ?? 'ALL', page: initialReview?.page ?? 1
  });
  const [debouncedQuery,setDebouncedQuery]=useState(initialReview?.q ?? '');
  useEffect(() => {
    if (mode !== 'review' || !onReviewChange) return;
    const { date, market, state, page, version } = filters;
    onReviewChange({ historyDay, kind: tab, q: debouncedQuery, date, market, state, page, version });
  }, [mode, historyDay, tab, filters, debouncedQuery, onReviewChange]);
  const [qualifiedOnly,setQualifiedOnly]=useState(false);
  // The interval wakes an idle page; every data render must use the actual
  // clock. A saved tick can precede a newly received lane timestamp by seconds.
  useEffect(()=>{const timer=window.setInterval(()=>setClockTick(tick=>tick+1),10000);return ()=>window.clearInterval(timer);},[]);
  useEffect(()=>{const timer=window.setTimeout(()=>setDebouncedQuery(filters.query.trim().normalize('NFKC')),250);return ()=>window.clearTimeout(timer);},[filters.query]);
  const zh=language==='zh',review=mode==='review';
  const modelQuality=data?.review.qualityReport;
  const reviewFilters:ReviewFilters={kind:tab,market:filters.market,date:filters.date,version:filters.version,state:filters.state,q:debouncedQuery,page:filters.page,pageSize:12};
  const reviewPage=useRecommendationReviewPage(reviewFilters,review);
  const coverageRestricted=authorizationRequired || (review && reviewPage.authorizationRequired);
  const ledgerCoverage=review ? reviewPage.data?.publishedCoverage : undefined;
  const centerCoverage=data?.publishedCoverage;
  // Filter and publication requests finish independently and can arrive out of order.
  const incomingCoverage=ledgerCoverage && (!centerCoverage || Date.parse(ledgerCoverage.asOf)>=Date.parse(centerCoverage.asOf))
    ? ledgerCoverage : centerCoverage;
  const [lastReviewCoverage,setLastReviewCoverage]=useState<typeof incomingCoverage>();
  const keepPrevious=review && lastReviewCoverage && (!incomingCoverage || Date.parse(incomingCoverage.asOf)<Date.parse(lastReviewCoverage.asOf));
  const publishedCoverage=coverageRestricted ? undefined : keepPrevious ? lastReviewCoverage : incomingCoverage;
  useEffect(()=>{
    if(!review||coverageRestricted)setLastReviewCoverage(undefined);
    else if(publishedCoverage)setLastReviewCoverage(publishedCoverage);
  },[review,coverageRestricted,publishedCoverage]);
  const coverageLoading=!publishedCoverage && (loading || (review && reviewPage.loading)) && !coverageRestricted;
  const publicationDays=review && publishedCoverage ? [...new Set(
    (['manual','trained','legacy'] as const).flatMap(track=>(publishedCoverage.tracks[track]?.days??[])
      .filter(day=>day.businessDate<today && day.publishedRecords>0).map(day=>day.businessDate))
  )].sort().reverse() : [];
  const returnedDay=coverageRestricted ? undefined : data?.reviewedAnalysisHistory?.businessDate;
  if(returnedDay && returnedDay<today && !publicationDays.includes(returnedDay)){
    publicationDays.push(returnedDay);
    publicationDays.sort().reverse();
  }
  const latestDay=publicationDays[0];
  const reviewDay=historyDay || latestDay || yesterday;
  const chooseDay=(day:string)=>{if(isReviewDay(day))setHistoryDay(day);};
  useEffect(()=>{
    if(review && !historyDay && !loading && !failed && !coverageRestricted && latestDay && returnedDay!==latestDay)
      setHistoryDay(latestDay);
  },[review,historyDay,loading,failed,coverageRestricted,returnedDay,latestDay]);
  const summary=review?reviewPage.data?.summary.all:data?.review.statistics[tab==='single'?'single':tab];
  const handicapSummary=data?.review.statistics.handicap;
  const currentDay=data?.businessDate===today;
  const sameDirection=!review&&currentDay?sameDirectionConcentration(data?.current??[]):null;
  const priceUnsupported=!review&&currentDay?data?.current.filter(row=>selectionPriceStatus(row.selectionQuality)==='unsupported').length??0:0;
  const stale=!currentDay||!data?.inputAsOf||now-Date.parse(data.inputAsOf)>15*60000||data.lanes.publish?.status==='error';
  const reviewDelayed=data?.lanes.settlement?.status==='error';
  const rows=review?tab==='single'?(reviewPage.data?.rows as ReviewedSingleRow[]|undefined)||[]:[]:currentDay?data?.current.filter(row=>!qualifiedOnly||row.selectionQuality?.qualified)||[]:[];
  const size=tab==='two'?2:3;
  const frozen=review?tab==='single'?[]:(reviewPage.data?.rows as ReviewedComboRow[]|undefined)||[]:currentDay?data?.todayCombos.filter(r=>r.combo.size===size)||[]:[];
  const visibleRows=rows,visibleFrozen=frozen;
  const filteredCount=review?reviewPage.data?.total??0:tab==='single'?rows.length:frozen.length;
  const hasFilters=Boolean(filters.query.trim()||filters.date||filters.version)||filters.market!=='ALL'||filters.state!=='ALL';
  const clearFilters=()=>setFilters({query:'',date:'',market:'ALL',version:'',state:'ALL',page:1});
  const comboFresh=comboLaneFresh(data,now);
  const preview=!review&&!frozen.length?comboPreviewForSize(data,size,now,failed):undefined;
  const comboCandidates=data?.lanes.combos?.candidateCount;
  const comboEvidence=comboEligibilityEvidence(data,zh);
  const comboUnavailable=failed||!comboFresh;
  const expired=(stamp:string|null|undefined)=>{const observed=Date.parse(stamp||'');return Number.isFinite(observed)&&now-observed>15*60000;};
  const expiredPreviewQuote=data?.previews.filter(c=>c.size===size).some(c=>c.legs.some((leg,index)=>now<Date.parse(leg.cutoffTime)&&expired(comboLegSelection(c,index).quoteObservedAt)));
  const allCurrentQuotesExpired=Boolean(data?.current.length)&&!data!.previews.some(c=>c.size===size)&&data!.current.every(row=>expired(row.decision.quoteObservedAt));
  const quoteExpired=currentDay&&(expired(data?.lanes.combos?.inputAsOf??data?.inputAsOf)||expiredPreviewQuote||allCurrentQuotesExpired);
  const comboWaitingMessage=failed?(zh?'连接恢复中，等待重新读取组合；已冻结记录仍然保留。':'Reconnecting to reload combos; frozen records are retained.'):!currentDay?(zh?'正在等待今天的赛前数据；新报价到达后自动重算，已冻结的历史记录仍可复盘。':'Waiting for today’s pre-match data. New quotes will trigger recalculation; frozen history remains available.'):quoteExpired?(zh?'报价已超过15分钟有效期，等待新报价后自动重算；已冻结记录仍然保留。':'Quotes are older than the 15-minute limit. Combos will recalculate after fresh quotes arrive; frozen records are retained.'):data?.lanes.combos?.errorCode==='SOURCE_STALE'?(zh?'当前报价未通过新鲜度校验（有效期15分钟），等待新报价后自动重算；已冻结记录仍然保留。':'Current quotes failed freshness checks (15-minute limit). Waiting for fresh quotes to recalculate; frozen records are retained.'):(zh?'串关数据正在更新，等待新报价后自动重算；已冻结记录仍然保留。':'Combo data is updating. Waiting for fresh quotes to recalculate; frozen records are retained.');
  // A retained current publication can become historical at midnight. Its revisions still belong to that same source.
  const {analysis:reviewedData,revisions:reviewedRevisions}=data?.reviewedAnalysis?.records.length
    ? {analysis:data.reviewedAnalysis,revisions:data.reviewedRevisions}
    : {analysis:data?.reviewedAnalysisHistory,revisions:data?.reviewedRevisionsHistory};
  const hasReviewed=!review&&!authorizationRequired&&Boolean(reviewedData?.records.length);
  const reviewedToday=hasReviewed&&!failed&&currentDay&&reviewedData?.businessDate===today;
  const reviewedHistory=hasReviewed&&reviewedData&&reviewedData.businessDate<today;
  const reviewedVisible=reviewedToday||reviewedHistory;
  const trainedTodayVisible=!review&&!failed&&!authorizationRequired&&tab==='single'&&currentDay&&data?.leagueBaseline?.businessDate===data.businessDate&&(data.leagueBaseline.records.length>0);
  const displayDay=review ? reviewDay : today;
  const publicationUnavailable=failed||!currentDay||data?.lanes.publish?.status==='error';
  const coverageData=publicationUnavailable?undefined:data;
  const renderDayCoverage=(data:RecommendationCenterData|null|undefined)=>(
    <DayCoverage coverage={data?.coverage} businessDate={today} qualifiedOnly={qualifiedOnly}
      onQualifiedOnlyChange={setQualifiedOnly} onSelectMatch={onSelectMatch} language={language}/>
  );
  const waitingForToday=!review&&!loading&&tab==='single'&&!reviewedToday&&!trainedTodayVisible&&!data?.current.length;
  const todayCounts=!review&&tab==='single'&&data?.strategySwitch&&!publicationUnavailable
    ? reviewedCoverageCounts(data,now) : null;
  const tabQuery=tab==='single'?'':'tab='+tab;
  const bestPath='/best'+(tabQuery?'?'+tabQuery:'');
  const maximumTwo=!review&&!failed&&!authorizationRequired&&tab==='two'?highestAvailableReviewedTwo(reviewedData,now):null;
  const reviewedDisplay=maximumTwo&&reviewedData?{...reviewedData,combos:reviewedData.combos.filter(c=>!(c.band===10&&c.legs.length===0))}:reviewedData;
  const publicationCheckedAt=data?.lanes.publish?.lastSuccessAt;
  const transitionMessage=zh?'数据切换中，正在重新读取推荐与复盘。':'Publication update in progress. Refreshing recommendations and results.';
  const activeInputs=!currentDay?null:tab==='single'?data?.inputAsOf:data?.lanes.combos?.inputAsOf??data?.inputAsOf;
  if (review && coverageRestricted) {
    return <section className="recommendation-center" aria-labelledby="rc-title">
      <h1 id="rc-title">{zh?'赛后复盘':'Result Review'}</h1>
      <p role="alert">{zh?'请使用网站访问权限重新登录。':'Please sign in with your website access.'}</p>
      <a className="rc-link" href="/auth?returnTo=%2Freview">{zh?'登录':'Sign in'}</a>
    </section>;
  }
  if (!review && (authorizationRequired || (failed && !data))) {
    return <section className="recommendation-center" aria-labelledby="rc-title">
      <h1 id="rc-title">{zh ? '今日推荐' : 'Today’s Recommendations'}</h1>
      <div className="rc-empty" role="alert">
        <strong>{authorizationRequired
          ? (zh ? '请登录后查看今日推荐' : 'Sign in to view today’s recommendations')
          : transitioning ? transitionMessage : (zh ? '今日推荐读取失败' : 'Today’s recommendations could not be loaded')}</strong>
        {authorizationRequired
          ? <a className="rc-link" href={tabQuery?'/auth?returnTo='+encodeURIComponent(bestPath):'/auth'}>{zh ? '登录' : 'Sign in'}</a>
          : <button type="button" className="rc-link" onClick={refresh}>{zh ? '重新读取' : 'Retry'}</button>}
      </div>
      <a className="rc-link" href={'/review'+(tabQuery?'?'+tabQuery:'')}>{zh ? '查看历史推荐与命中率' : 'View past recommendations and results'}</a>
    </section>;
  }
  return <section className="recommendation-center" aria-labelledby="rc-title">
    <header className="rc-heading"><div><span className="rc-eyebrow">{(zh?(review?'复盘竞彩日 ':'比赛日 '):'MATCH DAY ')+displayDay}</span><h1 id="rc-title">{review?(zh?'赛后复盘':'Result Review'):(zh?'今日推荐':'Today’s Recommendations')}</h1>{review && <p>{zh?'查看真实赛果，复盘每一次选择。':'Review every selection against actual results.'}</p>}</div><button type="button" className="rc-refresh" onClick={()=>{refresh();if(review)reviewPage.refresh();}} disabled={loading||reviewPage.loading} aria-label={zh?'刷新推荐与复盘':'Refresh recommendations and review'}><RefreshCw size={16} aria-hidden="true"/>{loading||reviewPage.loading?(zh?'更新中':'Updating'):(zh?'刷新':'Refresh')}</button></header>
    <div className="rc-tabs" role="group" aria-label={zh?'推荐类型':'Recommendation type'}>
      {(['single','two','three'] as const).map(t => (
        <button key={t} type="button" aria-pressed={tab===t} onClick={event => {
          if (tab !== t) setTab(t);
          // A pinned switch should reveal the start of the new result set.
          event?.currentTarget?.closest('.recommendation-center')?.scrollIntoView?.({block:'start',behavior:'instant'});
        }}>
          {t==='single'?(zh?'单场推荐':'Singles'):t==='two'?(zh?'2串1':'2-leg combo'):(zh?'3串1':'3-leg combo')}
          {t==='two' && <small>SP≥2.50</small>}
        </button>
      ))}
    </div>
    {review&&!coverageRestricted&&<nav className="rc-review-days" aria-label={zh?'复盘日期与赛果':'Review dates and results'}>
      <label>{zh?'竞彩日':'Match day'}<input type="date" value={reviewDay} max={yesterday} onChange={event=>chooseDay(event.target.value)}/></label>
      <button type="button" aria-pressed={reviewDay===yesterday} onClick={()=>chooseDay(yesterday)}>{zh?'昨日':'Yesterday'} · {yesterday.slice(5)}</button>
      {latestDay&&latestDay!==yesterday&&<button type="button" aria-pressed={reviewDay===latestDay} onClick={()=>chooseDay(latestDay)}>{zh?'最近发布':'Last published'} · {latestDay.slice(5)}</button>}
      {publicationDays.length>0&&<select aria-label={zh?'历史推荐竞彩日':'Publication match day'} value={publicationDays.includes(reviewDay)?reviewDay:''} onChange={event=>chooseDay(event.target.value)}>
        <option disabled value="">{zh?'有发布记录的日期':'Publication dates'}</option>
        {publicationDays.map(day=><option key={day} value={day}>{day} · {zh?'单场已发布':'Published singles'}</option>)}
      </select>}
      <a href={'/fixtures/history?date='+reviewDay+(tabQuery?'&'+tabQuery:'')}>{zh?'当日赛果':'Day’s results'} →</a>
      <a href={bestPath}>{zh?'今日推荐':'Today’s picks'} →</a>
    </nav>}
    {!review&&!data?.strategySwitch&&<DailyBulletinPanel data={data?.dailyBulletin} now={now} failed={failed||coverageRestricted}/>}
    {transitioning&&<p className="rc-notice" role="status">{transitionMessage}</p>}
    {waitingForToday&&!transitioning&&<p className="rc-notice" role="status">
      {publicationUnavailable
        ? (zh?'今日推荐暂时无法核验，请稍后刷新。':'Today’s picks cannot be verified yet. Please refresh later.')
        : todayCounts?.target===0
          ? (zh?'当前竞彩日暂无目标比赛。':'There are no target matches for this match day.')
          : (zh?'今日暂无新推荐。':'No new picks have been published today.')}
    </p>}
    {reviewedHistory&&tab!=='single'&&!failed&&currentDay&&!frozen.length&&!preview&&comboFresh&&!quoteExpired&&
      <p className="rc-notice" role="status">{zh?'今日暂无新发布的'+size+'串1组合。':'No new '+size+'-leg combos have been published today.'}</p>}
    {reviewedToday&&<ReviewedAnalysisPanel data={reviewedDisplay} revisions={reviewedRevisions} tab={tab} now={now} failed={false}/>}
    {maximumTwo&&reviewedData&&<section className="rc-paper" aria-label="最高可用2串1" data-reviewed-display-only="highest-available-two">
      <h2>最高可用2串1（目标10倍）</h2>
      <article className="rc-paper__record rc-combo-record">
        <strong>实际 {maximumTwo.product} 倍</strong>
        <p>{maximumTwo.legs.map(l=>`${l.matchNum} ${reviewedLabel(l)} ${l.sp}`).join(' × ')} = {maximumTwo.product}</p>
        <p>按已发布单场组合的当前展示参考，未达到10倍；保留原方向与发布SP。组合赔率不等于命中概率。</p>
        <ReviewedComboLegs combo={maximumTwo} records={reviewedData.records} businessDate={reviewedData.businessDate} edition="已发布单场 · 展示参考"/>
      </article>
    </section>}
    {!review&&tab==='single'&&<LeagueBaselineDirections data={data?.leagueBaseline} language={language} now={now} failed={failed||authorizationRequired}/>}
    {!review&&tab==='single'&&<PrdPaperDirections data={data?.prdPaper} language={language} now={now} loading={loading} failed={failed||authorizationRequired}/>}
    {!review&&data?.strategySwitch&&<p role="status">{zh?'赛前综合分析采用已审核方向；球队模型另列其真实采用记录。旧策略已停止发布。原赛前综合分析可在本页查看历史，赛后复盘保留原策略台账。':'Reviewed editorial directions and actual trained-model records are identified separately. Legacy publishing remains disabled. Reviewed history is shown here; the original strategy ledger remains in Result Review.'}</p>}
    {!review&&!data?.strategySwitch&&<h2 className="rc-legacy-heading" data-legacy-strategy="coherent-market-primary-v1">{zh?'旧策略冻结记录':'Frozen records from the previous strategy'}</h2>}
    <div className="rc-meta">
      <span className="rc-reference-label">{zh?'参考推荐 · 模型验证中':'Reference picks · Model unvalidated'}</span>
      {!review&&data?.updatedAt&&<span>{publicationCheckedAt?(zh?'推荐同步':'Picks synced'):(zh?'页面更新':'Page updated')} {format(publicationCheckedAt||data.updatedAt,language)}</span>}
      {!review&&<span>{zh?'行情更新':'Inputs updated'} {activeInputs?format(activeInputs,language)
        :loading?(zh?'读取中':'Loading'):failed?(zh?'暂不可读':'Unavailable'):(zh?'等待赛前行情输入':'Awaiting pre-match prices')}</span>}
      {(!review||data?.resultAsOf)&&<span>{zh?'赛果核对':'Results checked'} {data?.resultAsOf?format(data.resultAsOf,language)
        :loading?(zh?'读取中':'Loading'):failed?(zh?'暂不可读':'Unavailable'):(zh?'等待赛果':'Awaiting results')}</span>}
    </div>
    {!review&&tab==='single'&&(data?.strategySwitch?<PublishedDirectionCoverage data={coverageData??undefined} now={now} zh={zh}/>:renderDayCoverage(coverageData))}
    {!review&&tab==='single'&&sameDirection&&<details className="rc-direction-record-evidence"><summary>{zh?'查看原HAD记录依据':'View frozen HAD record evidence'}</summary><p className="rc-notice rc-notice--concentration" role="note" data-direction-concentration={sameDirection.direction}>{zh?`原冻结HAD记录同向：当前竞彩日 ${sameDirection.count} 场胜平负记录均为${title(sameDirection.direction,true)}，其中可能包含条件分支；这不是当前主方向汇总，也不能据此判断命中率。`:`Frozen HAD records: all ${sameDirection.count} match-day 1X2 records are ${title(sameDirection.direction,false)}, including possible conditional branches. This is not a current-primary aggregate and does not establish accuracy.`}</p></details>}
    {!review&&tab==='single'&&priceUnsupported>0&&<p className="rc-notice rc-notice--price" role="note" data-price-unsupported={priceUnsupported}>{zh?`价格提示：今天 ${priceUnsupported} / ${data?.current.length??0} 场冻结模型方向的“模型概率 × SP − 1”为负。入选不等于价格已验证；这些方向仅供复盘研究。`:`Price check: ${priceUnsupported} / ${data?.current.length??0} frozen model directions have negative model probability × SP − 1. Reference admission does not validate price; these directions remain research references.`}</p>}
    {!review&&tab==='single'&&currentDay&&!failed&&data&&<details className="rc-dual-research-evidence"><summary>{zh?'双选研究依据 · 非正式推荐':'Dual-choice study evidence · not formal picks'}</summary><section className="rc-dual-research-list" aria-label={zh?'双选研究':'Dual-choice study'}>
      <h2>{zh?'双选研究':'Dual-choice study'}</h2>
      <p>{zh?'同场两个方向按各自 SP 单独记录；玩法由当场实际开放的官方报价决定，可为两项让球方向。研究结果不计入正式推荐或串关。':'Two outcomes of one match are recorded at their own SP. The pair follows whichever official markets are open, including two handicap outcomes. This study is separate from formal picks and parlays.'}</p>
      {data.todayDualResearch?.length?data.todayDualResearch.map(row=><DualResearchV2 key={row.id} row={row} language={language} onSelectMatch={onSelectMatch}/>):<div className="rc-empty"><strong>{zh?'今日暂无合格双选研究':'No eligible dual-choice study today'}</strong><p>{zh?'等待当天比赛的赛前模型证据与新鲜、完整的官方赔率；缺少胜平负不会单独阻止让球双选。':'Awaiting verified pre-match model evidence and fresh complete official SP. Missing 1X2 alone does not block a handicap pair.'}</p></div>}
    </section></details>}
    {tab==='single'&&<PublishedReviewCoveragePanel data={publishedCoverage} selectedDay={review?reviewDay:undefined} loading={coverageLoading} failed={failed||coverageRestricted||(review&&reviewPage.failed)} language={language}/>}
    {reviewedHistory&&<details className="rc-review-insights" key={reviewedData.businessDate} data-reviewed-archive={reviewedData.businessDate}>
      <summary><div><strong>{zh?'历史推荐':'Published history'} · {reviewedData.businessDate}</strong>
        <span>{zh?'仅供复盘，未计入今日推荐':'For review only, excluded from today’s picks'}</span></div><ChevronDown size={18} aria-hidden="true"/></summary>
      <div className="rc-review-insights__body">
        {failed&&<p role="status">{zh?'刷新失败，保留上次核验的历史记录。':'Refresh failed. Showing the last verified archive.'}</p>}
        <a className="rc-link" href={'/review?'+(tabQuery?tabQuery+'&':'')+'historyDay='+reviewedData.businessDate}>
          {zh?'查看 '+reviewedData.businessDate+' 竞彩日复盘':'Review picks from '+reviewedData.businessDate} →
        </a>
        <ReviewedAnalysisPanel data={reviewedData} revisions={reviewedRevisions} tab={tab} now={now} failed={false}/>
      </div>
    </details>}
    {review&&!coverageRestricted&&<ReviewedHistoryPanel selectedDay={reviewDay} managedDate onSelectDay={chooseDay} coverage={publishedCoverage}
      history={data?.reviewedAnalysisHistory} revisions={data?.reviewedRevisionsHistory} loading={loading} failed={failed}
      now={now} tab={tab} language={language} retry={refresh}/>}
    <details className="rc-review-insights" data-legacy-statistics="archive">
    <summary>{zh?'旧策略统计与模型评估 · 展开历史档案':'Legacy statistics and model evaluation · expand archive'}</summary>
    <p>{zh?'以下仅统计旧策略冻结记录。近期人工审核和训练模型参考列入单场页“已发布推荐统计”，分别结算；不加入旧模型概率指标。':'The following statistics cover frozen legacy records only. Recent editorial and trained-model references appear in the single-match published statistics, with separate settlements and probability metrics.'}</p>
    {review&&<h2 className="rc-legacy-heading">{zh?(tab==='single'?'旧策略台账 · 下方统计仅属原HAD及让球诊断':'旧策略组合 · 按原冻结版本统计'):(tab==='single'?'Legacy ledger · original HAD and handicap diagnostics only':'Legacy combos · original frozen versions')}</h2>}
    <Stats value={summary} zh={zh} scoped={review} diagnostic={review&&tab==='single'&&filters.market==='HHAD'} hadOnly={tab==='single'&&(!review||filters.market!=='HHAD')}/>
    {review&&<ReviewWindows seven={reviewPage.data?.summary.windows.last7} thirty={reviewPage.data?.summary.windows.last30} language={language}/>}
    {review&&tab==='single'&&modelQuality&&<HitRateTargetReview report={modelQuality} language={language}/>}
    {tab==='single'&&modelQuality&&<><div className="rc-empty" data-model-quality="unvalidated"><strong>{zh?'模型仍在验证中':'Model validation in progress'}</strong><p>{zh?'同场比较：模型':'Same-event comparison: model'} {modelQuality.hitRate==null?'—':`${(modelQuality.hitRate*100).toFixed(1)}%`} · {zh?'市场热门':'Market favorite'} {modelQuality.marketTopHitRate==null?'—':`${(modelQuality.marketTopHitRate*100).toFixed(1)}%`} · {modelQuality.settled}{zh?'场已结算':' settled'}</p><p>Brier {zh?'模型':'model'} {modelQuality.brier?.toFixed(3)??'—'} / {zh?'同期市场':'same-event market'} {modelQuality.marketBrier?.toFixed(3)??'—'} · LogLoss {modelQuality.logLoss?.toFixed(3)??'—'} / {modelQuality.marketLogLoss?.toFixed(3)??'—'}</p><small>{zh?`目前覆盖 ${modelQuality.independentMatchDays} 个有赛果竞彩日；评估要求至少 ${modelQuality.minimumSettled} 场、${modelQuality.minimumMatchDays} 日，并优于同场市场概率。缺赛果不计入命中率，当前报告不是独立回测。`:`${modelQuality.independentMatchDays} settled match days; review requires ${modelQuality.minimumSettled} events, ${modelQuality.minimumMatchDays} days and better probability metrics than the same-event market. Missing results are excluded; this is observational, not a held-out backtest.`}</small></div><SpBandReview report={modelQuality} language={language}/></>}
    {review&&tab==='single'&&<SupplementaryPerformance stats={data?.review.statistics.supplementary} language={language}/>}
    {review&&tab==='single'&&<details className="rc-review-insights"><summary><div><strong>{zh?'让球复盘与模型校准':'Handicap review & calibration'}</strong><span>{zh?'按版本查看命中率、样本分母与验证结果':'Compare versions, denominators and validation results'}</span></div><ChevronDown size={18} aria-hidden="true"/></summary><div className="rc-review-insights__body"><HandicapPerformance breakdown={data?.review.statistics.handicapBreakdown} legacy={handicapSummary} zh={zh}/><HandicapCalibrationPanel profile={data?.review.handicapCalibration} language={language}/></div></details>}
    </details>
    {review&&reviewPage.failed&&!reviewPage.data?<p className="rc-notice" role="alert">{zh?'当前筛选读取失败，不能把缺失数据记为零成绩；请重试。':'This review filter failed to load. Missing data is not zero performance; please retry.'}</p>:!transitioning&&(failed||review&&reviewPage.failed)?<p className="rc-notice" role="status">{zh?'连接恢复中；保留上次已发布记录，不将读取失败显示为零成绩。':'Reconnecting. Retaining the last published records; errors do not reset statistics.'}</p>:null}
    {!review&&!loading&&!failed&&(tab==='single'?activeInputs&&stale:!reviewedToday&&(!comboFresh||quoteExpired))&&<p className="rc-notice" role="status">{tab!=='single'?comboWaitingMessage:(zh?'当前显示已发布快照，行情更新延迟；旧快照不作为新串关输入。':'Published snapshots are retained while inputs are delayed; old snapshots do not create new combos.')}</p>}
    {reviewDelayed&&<p className="rc-notice">{zh?'赛果核对正在恢复，新推荐发布不受此任务影响。':'Result verification is recovering; recommendation publication is independent.'}</p>}
    {!review&&tab==='single'&&rows.length>0&&rows.every(row=>!row.decision.handicapAnalysis)&&<p className="rc-notice" role="status">{zh?'让球分析等待包含进球期望与盘口的新数据，更新后自动显示；旧冻结记录保留原内容。':'Handicap analysis will appear automatically when goal estimates and handicap lines arrive. Existing frozen records retain their original content.'}</p>}
    {(data?.excludedCorruptRecords||0)>0&&<p className="rc-notice">{zh?'有记录正在单独核验，当前统计不包含这些记录。':'Some records are quarantined for verification and excluded from these statistics.'}</p>}
    {review&&<section className="rc-review-tools" aria-label={zh?'复盘明细筛选':'Review detail filters'}>
      <h2 className="rc-ledger-heading">{zh?'旧策略台账':'Legacy ledger'} <small>{zh?'独立筛选 · 默认全部日期':'Separate filters · all dates by default'}</small></h2>
      <div className="rc-filters">
      <label className="rc-search"><Search size={17} aria-hidden="true"/><span className="rc-sr-only">{zh?'搜索球队或比赛编号':'Search team or match number'}</span><input type="search" value={filters.query} placeholder={zh?'搜索球队或比赛编号':'Search team or match number'} onChange={event=>setFilters(current=>({...current,query:event.target.value,page:1}))}/></label>
      <label className="rc-status-filter"><span>{zh?'台账日期':'Ledger date'}</span><input type="date" value={filters.date} onChange={event=>setFilters(current=>({...current,date:event.target.value,page:1}))}/></label>
      <label className="rc-status-filter"><span>{zh?'玩法':'Market'}</span><select value={filters.market} onChange={event=>setFilters(current=>({...current,market:event.target.value as ReviewMarket,version:'',page:1}))}><option value="ALL">{tab==='single'?(zh?'胜平负基线':'1X2 baseline'):(zh?'全部玩法':'All markets')}</option>{tab!=='single'&&<option value="HAD">{zh?'胜平负':'1X2'}</option>}<option value="HHAD">{tab==='single'?(zh?'归档让球方向诊断':'Archived handicap diagnostic'):(zh?'让球胜平负':'Handicap 1X2')}</option>{tab!=='single'&&<option value="MIXED">{zh?'混合玩法':'Mixed markets'}</option>}</select></label>
      <label className="rc-status-filter"><span>{zh?'模型版本':'Model version'}</span><select value={filters.version} onChange={event=>setFilters(current=>({...current,version:event.target.value,page:1}))}><option value="">{zh?'全部版本':'All versions'}</option>{reviewPage.data?.versions.map(item=><option key={item.key} value={item.key}>{item.label} ({item.count})</option>)}</select></label>
      <label className="rc-status-filter"><span>{zh?'结算状态':'Result status'}</span><select value={filters.state} onChange={event=>setFilters(current=>({...current,state:event.target.value as ReviewState,page:1}))}><option value="ALL">{zh?'全部状态':'All results'}</option>{(['WON','LOST','PENDING','DISPUTED','VOID'] as const).map(state=><option key={state} value={state}>{resultLabel(state,zh)}</option>)}</select></label>
      {hasFilters&&<button type="button" className="rc-clear" onClick={clearFilters}>{zh?'清除筛选':'Clear filters'}</button>}
    </div><p className="rc-results-count" aria-live="polite">{!reviewPage.data?(reviewPage.loading?(zh?'正在查询当前筛选…':'Loading this filter…'):reviewPage.failed?(zh?'当前筛选读取失败，条数不可用。':'Filter failed; count unavailable.'):(zh?'正在等待复盘数据。':'Awaiting review data.')):(zh?`共 ${filteredCount} 条${hasFilters?'符合条件的':''}明细 · 第 ${filters.page} 页，每页 ${reviewFilters.pageSize} 条`:`${filteredCount} matching records · page ${filters.page}, ${reviewFilters.pageSize} per page`)}</p></section>}
    {(review?reviewPage.loading&&!reviewPage.data:loading&&!data)?<div className="rc-empty" role="status">{zh?'正在读取推荐与复盘…':'Loading recommendations and review…'}</div>:review&&!reviewPage.data?<div className="rc-empty" role="alert"><strong>{zh?'复盘暂不可用':'Review unavailable'}</strong><p>{zh?'当前筛选没有取得有效台账；请刷新重试。':'This filter has no verified ledger response. Refresh to retry.'}</p><button type="button" className="rc-link" onClick={reviewPage.refresh}>{zh?'重试读取':'Retry'}</button></div>:tab==='single'?
      <div className="rc-picks">{visibleRows.length?visibleRows.map(row=><Pick key={row.decision.decisionId} d={row.decision} strategyAssessment={row.strategyAssessment} scoreDistribution={row.scoreDistribution} supplementarySettlement={row.supplementarySettlement} settlement={row.settlement} handicapSettlement={row.handicapSettlement} quality={row.selectionQuality} outcomeResearch={review?undefined:row.outcomeResearch} language={language} onSelectMatch={onSelectMatch} reviewSelection={review?row as ReviewedSingleRow:undefined} now={now}/>):reviewedVisible||waitingForToday||trainedTodayVisible?null:<div className="rc-empty"><strong>{review?(zh?'此条件暂无复盘记录':'No review records for these filters'):(zh?'暂时没有可展示的推荐':'No recommendations yet')}</strong><p>{review?(zh?'调整竞彩日、玩法、模型版本或结算状态再试。':'Try another day, market, model version or result status.'):(zh?'有效赛前数据到达后会自动更新，已冻结的历史记录继续保留。':'Eligible pre-match data will update automatically. Existing frozen records are retained.')}</p>{review&&hasFilters&&<button type="button" className="rc-link" onClick={clearFilters}>{zh?'清除筛选':'Clear filters'}</button>}</div>}</div>:
      <div className="rc-combos">{visibleFrozen.map(row=><ComboCard key={row.combo.id} combo={row.combo} settlement={row.settlement} language={language} onSelectMatch={onSelectMatch} currentAdvisory={review?undefined:row.currentAdvisory} reviewSelection={review?row as ReviewedComboRow:undefined}/>)}{preview&&<ComboCard combo={preview} language={language} onSelectMatch={onSelectMatch}/>}{!visibleFrozen.length&&!preview&&!reviewedVisible&&<div className="rc-empty"><strong>{review&&hasFilters?(zh?'没有符合条件的串关':'No matching combos'):(zh?'暂无可展示的组合':'No combo to show')}</strong><p>{review?(hasFilters?(zh?'试试其他球队名称，或选择全部结算状态。':'Try another team or select all result states.'):(zh?'暂无该类型的冻结复盘记录。':'No frozen review records for this size.')):
        comboUnavailable||quoteExpired?comboWaitingMessage:
        typeof comboCandidates==='number'&&comboCandidates<size?(zh?`本轮通过筛选的候选为${comboCandidates}场，${size}串1需要${size}场不同比赛。候选条件满足后重新计算。`:`${comboCandidates} valid matches available; this combo requires ${size} distinct matches.`):
        (zh?`今日无合格组合。仅使用样本、模型领先幅度与价格分歧均通过筛选的玩法；当前可用${comboCandidates??'—'}场，胜平负及让球首选尚未组成满足SP≥${size===2?'2.50':'5.00'}的${size}串1；不会改选第二方向凑SP。`:`No qualifying combo today. The available 1X2 and handicap primary picks do not form a ${size}-leg combination with SP≥${size===2?'2.50':'5.00'}; secondary directions are not substituted.`)}</p>{!review&&!comboUnavailable&&!quoteExpired&&<>{comboEvidence.summary&&<p data-combo-counts="reported">{comboEvidence.summary} · {zh?'分类可能重叠，不相加':'Categories may overlap; do not add counts'}</p>}{comboEvidence.reasons.length>0&&<details><summary>{comboEvidence.partial?(zh?'已返回的筛选原因（部分）':'Returned screening reasons (partial)'):(zh?'本次覆盖检查的筛选原因':'Screening reasons from this coverage check')}</summary><ul>{comboEvidence.reasons.map((reason,index)=><li key={index}>{reason}</li>)}</ul></details>}</>}{review&&hasFilters&&<button type="button" className="rc-link" onClick={clearFilters}>{zh?'清除筛选':'Clear filters'}</button>}</div>}</div>}
    {review&&(reviewPage.data?.pageCount||0)>1&&<nav className="rc-pagination" aria-label={zh?'复盘分页':'Review pages'}><button type="button" disabled={filters.page<=1||reviewPage.loading} onClick={()=>setFilters(current=>({...current,page:current.page-1}))}>{zh?'上一页':'Previous'}</button><span>{zh?`第 ${filters.page} / ${reviewPage.data?.pageCount} 页`:`Page ${filters.page} / ${reviewPage.data?.pageCount}`}</span><button type="button" disabled={filters.page>=(reviewPage.data?.pageCount||0)||reviewPage.loading} onClick={()=>setFilters(current=>({...current,page:current.page+1}))}>{zh?'下一页':'Next'}</button></nav>}
    <footer className="rc-footnote">{zh?'下方旧策略单场统计截止前最后一个真实发布版本；人工与训练参考按上方各自口径。串关统计冻结时绑定的版本，未结算不记为未命中。':'Single statistics use the last actually published version before cutoff; combos use their bound frozen versions. Pending results are not losses.'}{review&&reviewPage.data?` ${zh?'当前筛选共有':'Filtered ledger has'} ${reviewPage.data.total}${zh?'条，按页读取完整台账。':' records, loaded page by page.'}`:''}</footer>
  </section>;
}
