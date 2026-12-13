import type { DataSyncState } from '../context/AppContextCore';

type Language = 'zh' | 'en';
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

// Only describe the server decision. Never derive a fresh or eligible flag on the client.
export function publicationNote(data: DataSyncState, language: Language) {
  if (data.currentPublicationFresh !== false) return '';
  const zh = language === 'zh';
  const age = data.publicationAgeSeconds;
  const duration = count(age) ? (zh ? `（检查时已过 ${Math.floor(age / 60)} 分 ${age % 60} 秒）`
    : ` (${Math.floor(age / 60)}m ${age % 60}s old at last check)`) : '';
  const source = data.primarySourceFresh === true
    ? (zh ? '主数据源已更新，' : 'The primary feed is current. ') : '';
  if (!duration) return source + (zh ? '正式数据时效待核验。' : 'Publication freshness is unconfirmed.');
  return source + (zh ? '正式数据已过时' : 'The published snapshot is stale') + duration;
}

export function modelNotes(data: DataSyncState, language: Language): string[] {
  const zh = language === 'zh';
  if (data.modelEvaluationFresh === false) {
    return [zh ? '评估尚未通过时效或覆盖检查，暂不展示旧评估明细。' : 'Evaluation freshness or coverage is unverified. Older details are hidden.'];
  }
  if (data.modelRiskStable !== false) return [];
  const evaluation = data.modelEvaluation;
  const risk = evaluation?.backtest?.riskTiers;
  const current = data.modelHealth?.evaluation;
  const timestamp = Date.parse(current?.generatedAt || '');
  const pending = [zh ? '风险稳定性未通过，等待对应评估明细。' : 'Risk checks have not passed. Matching details are pending.'];
  if (!Number.isFinite(timestamp) || evaluation?.ok !== true ||
    Date.parse(evaluation.generatedAt || '') !== timestamp || Date.parse(risk?.generatedAt || '') !== timestamp ||
    risk?.overall?.tier !== current?.riskTier) return pending;

  const notes = new Set<string>();
  for (const reason of risk?.overall?.reasons || []) {
    const e = reason.evidence || {};
    const sample = (label: string, rows: unknown, target: unknown) => {
      notes.add(count(rows) && count(target) && target > rows
        ? `${label} ${rows}/${target}` : label);
    };
    switch (reason.code) {
      case 'probability-sample-small':
        sample(zh ? '概率回测样本不足' : 'Probability sample below target', e.probabilityRows, e.targetRows);
        break;
      case 'market-baseline-small':
        sample(zh ? '市场对照样本不足' : 'Market comparison below target', e.marketBaselineRows, e.targetRows);
        break;
      case 'input-audit-promotion-blocked': {
        const blocks = Array.isArray(e.promotionBlockers) ? e.promotionBlockers : [];
        const sizes = blocks.length === 1 && typeof blocks[0] === 'string'
          ? /^promotion-cohort-rows:(\d+)<(\d+)$/.exec(blocks[0]) : null;
        if (sizes) sample(zh ? '符合时间要求的样本不足' : 'Time-qualified sample below target', Number(sizes[1]), Number(sizes[2]));
        else notes.add(zh ? '赛前样本审核未通过' : 'Pre-match input checks did not pass');
        break;
      }
      case 'current-model-trails-market':
        notes.add(zh ? '当前模型的概率预测落后于市场基准' : 'Probability estimates trail the market baseline');
        break;
      case 'shadow-candidate-not-ready':
        notes.add(zh ? '候选模型尚未通过独立验证' : 'Independent validation of the candidate is incomplete');
        break;
      case 'calibration-error-watch':
        notes.add(zh ? '部分概率分组的实际命中率与预测有偏差' : 'Observed hit rates differ from predicted probabilities in some ranges');
        break;
      case 'clv-rate-watch':
        notes.add(zh ? '优于收盘价的样本占比偏低' : 'Too few prices beat the closing line');
        break;
      case 'recommendation-sample-missing':
        notes.add(zh ? '尚无符合要求的已结算正式推荐' : 'No eligible settled formal recommendations yet');
        break;
      default:
        notes.add(zh ? '其他风险检查尚未通过' : 'Additional risk checks have not passed');
    }
  }
  return notes.size ? [...notes] : pending;
}
