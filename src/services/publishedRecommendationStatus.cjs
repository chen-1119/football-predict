'use strict';

// Shared by the candidate builder, live validation and cached browser previews.
function modelIsFresh(generatedAt, kickoff, now) {
  const ageLimit = kickoff - now <= 2 * 3600000 ? 3600000 : kickoff - now <= 6 * 3600000 ? 3 * 3600000 : 12 * 3600000;
  return Number.isFinite(kickoff) && generatedAt <= now && now - generatedAt <= ageLimit;
}

function overlapsComboEvent(a,b){
  const source = d => String(d.sourceMatchId).trim().replace(/^sporttery_/,'');
  if(source(a)===source(b))return true;
  const teamKeys = d => [
    ...[d.homeTeamId,d.awayTeamId].map(id=>id==null?'':'id:'+String(id).trim()),
    ...[d.homeTeamName,d.awayTeamName].map(name=>typeof name==='string'
      &&name.trim()?'name:'+name.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase():''),
  ].filter(Boolean);
  const other=teamKeys(b);
  return teamKeys(a).some(key=>other.includes(key));
}

// Frozen price arithmetic never promotes a direction into validated advice.
function selectionPriceStatus(quality){
 if(!quality||quality.expectedValue==null)return 'unknown';
 return quality.expectedValue<0?'unsupported':'model-supported';
}
function selectionReferenceLabel(quality,language){
 const zh=language==='zh';
 if(!quality)return zh?'模型方向 · 证据待核':'Model direction · evidence pending';
 return !quality.qualified?(zh?'低置信 · 保留唯一首选':'Low confidence · single primary retained')
  :selectionPriceStatus(quality)==='unsupported'?(zh?'模型方向 · 当前价格不支持':'Model direction · price not supported')
  :(zh?'参考入选 · 模型未验证':'Reference-qualified · model unvalidated');
}
function publicationLifecycle(d,now){
 const cutoff=Date.parse(d.cutoffTime),kickoff=Date.parse(d.kickoffTime);
 if(!Number.isFinite(now)||!Number.isFinite(cutoff)||!Number.isFinite(kickoff)||now>=Math.min(cutoff,kickoff))return 'review-only';
 const observed=Date.parse(d.quoteObservedAt);
 return !Number.isFinite(observed)||now<observed||now-observed>15*60000?'quote-stale':'open';
}
function publicationLifecycleLabel(status,language){
 return status==='review-only'?(language==='zh'?'已截止 · 仅供复盘':'Cutoff passed · review only')
  :status==='quote-stale'?(language==='zh'?'SP待更新 · 观望':'SP refresh pending · watch'):'';
}
module.exports={modelIsFresh,overlapsComboEvent,selectionPriceStatus,selectionReferenceLabel,publicationLifecycle,publicationLifecycleLabel};
