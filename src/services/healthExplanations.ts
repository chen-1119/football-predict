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

// The producer emits UTC. Date.parse alone also accepts rollover dates and partial dates.
function evaluationTime(value: unknown): number {
  if (typeof value !== 'string') return NaN;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms) || ms > Date.now()) return NaN;
  const iso = new Date(ms).toISOString();
  return value === iso || value === iso.replace('.000Z', 'Z') ? ms : NaN;
}

export function modelNotes(data: DataSyncState, language: Language): string[] {
  const zh = language === 'zh';
  const current = data.modelHealth?.evaluation;
  if (data.modelEvaluationFresh === false || current?.coverageOk === false ||
    current?.odds?.ok === false || current?.predictionSnapshots?.ok === false) {
    return [zh ? '评估尚未通过时效或覆盖检查，暂不展示旧评估明细。' : 'Evaluation freshness or coverage is unverified. Older details are hidden.'];
  }
  if (data.modelRiskStable !== false) return [];
  const evaluation = data.modelEvaluation;
  const backtest = evaluation?.backtest;
  const risk = backtest?.riskTiers;
  const timestamp = evaluationTime(current?.generatedAt);
  const pending = [zh ? '风险稳定性未通过，等待对应评估明细。' : 'Risk checks have not passed. Matching details are pending.'];
  if (data.modelEvaluationFresh !== true || current?.ok !== true || current.coverageOk !== true ||
    evaluation?.ok !== true || !Number.isFinite(timestamp) ||
    evaluationTime(evaluation.generatedAt) !== timestamp || evaluationTime(backtest?.generatedAt) !== timestamp ||
    evaluationTime(risk?.generatedAt) !== timestamp || (current.version && current.version !== backtest?.version) ||
    (current.riskTier !== 'watch' && current.riskTier !== 'degraded') ||
    risk?.overall?.tier !== current.riskTier || !Array.isArray(risk.overall.reasons)) return pending;

  const notes = new Set<string>();
  for (const reason of risk.overall.reasons) {
    if (!reason || reason.tier === 'stable') continue;
    const e = reason.evidence || {};
    const sample = (label: string, rows: unknown, target: unknown) => {
      notes.add(count(rows) && count(target) && target > rows
        ? `${label} ${rows}/${target}` : label);
    };
    switch (reason.code) {
      case 'input-audit-failed':
        notes.add(zh ? '赛前样本审核未通过' : 'Pre-match input checks did not pass');
        break;
      case 'probability-sample-critical':
        sample(zh ? '概率回测样本低于最低要求' : 'Probability sample below minimum', e.probabilityRows, e.minimumRows);
        break;
      case 'probability-sample-small':
        sample(zh ? '概率回测样本不足' : 'Probability sample below target', e.probabilityRows, e.targetRows);
        break;
      case 'market-baseline-critical':
        sample(zh ? '市场对照样本低于最低要求' : 'Market comparison below minimum', e.marketBaselineRows, e.minimumRows);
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
      case 'market-comparison-missing':
        notes.add(zh ? '与市场基准的对比结果不完整' : 'The market comparison is incomplete');
        break;
      case 'current-model-trails-market':
        notes.add(zh ? '当前模型的概率预测落后于市场基准' : 'Probability estimates trail the market baseline');
        break;
      case 'shadow-candidate-missing':
        notes.add(zh ? '暂无可供验证的候选模型' : 'No candidate model is available for validation');
        break;
      case 'shadow-candidate-not-ready':
        notes.add(zh ? '候选模型尚未通过独立验证' : 'Independent validation of the candidate is incomplete');
        break;
      case 'calibration-buckets-missing':
        notes.add(zh ? '缺少分组校准数据' : 'Calibration data by probability range is missing');
        break;
      case 'calibration-error-high':
        notes.add(zh ? '部分概率分组的实际命中率与预测偏差过大' : 'Some observed hit rates differ substantially from predicted probabilities');
        break;
      case 'calibration-error-watch':
        notes.add(zh ? '部分概率分组的实际命中率与预测有偏差' : 'Observed hit rates differ from predicted probabilities in some ranges');
        break;
      case 'clv-sample-critical':
        sample(zh ? '收盘价对照样本低于最低要求' : 'Closing price sample below minimum', e.clvRows, e.minimumRows);
        break;
      case 'clv-sample-small':
        sample(zh ? '收盘价对照样本不足' : 'Closing price sample below target', e.clvRows, e.targetRows);
        break;
      case 'clv-rate-watch':
        notes.add(zh ? '优于收盘价的样本占比偏低' : 'Too few prices beat the closing line');
        break;
      case 'recommendation-sample-missing':
        notes.add(zh ? '尚无符合要求的已结算正式推荐' : 'No eligible settled formal recommendations yet');
        break;
      case 'recommendation-buckets-degraded':
      case 'recommendation-buckets-watch':
        notes.add(zh ? '部分正式推荐分组的赔率、样本或表现未达标' : 'Some recommendation groups failed odds, sample or performance checks');
        break;
      case 'publication-risk-floor':
        notes.add(zh ? '正式发布与最新评估的风险等级不同，按较高风险处理' : 'The higher risk level applies when the publication and latest evaluation differ');
        break;
      default:
        notes.add(zh ? '其他风险检查尚未通过' : 'Additional risk checks have not passed');
    }
  }
  return notes.size ? [...notes] : pending;
}
