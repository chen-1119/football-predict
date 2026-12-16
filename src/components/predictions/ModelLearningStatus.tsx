import type { ModelLearningStatusView } from '../../context/AppContextCore';
import './model-learning-status.css';

type Props = { learning?: ModelLearningStatusView | null; language: 'zh' | 'en' };
const labels: Record<string, [string, string]> = {
  'learning-run-missing': ['尚无正式学习运行记录', 'No formal learning run has been recorded'],
  'learning-run-invalid': ['学习运行记录未通过核验', 'Learning run could not be verified'],
  'learning-registry-missing': ['尚无模型版本登记', 'No model version registry is available'],
  'learning-registry-invalid': ['模型版本登记未通过核验', 'Model registry could not be verified'],
  'learning-runtime-missing': ['尚无预测加载记录', 'No prediction runtime receipt is available'],
  'learning-runtime-invalid': ['预测加载记录未通过核验', 'Prediction runtime receipt could not be verified'],
  'learning-prospective-invalid': ['残差候选前瞻记录未通过绑定核验', 'Residual prospective records failed identity verification'],
  'learning-run-registry-mismatch': ['运行记录与当前版本登记尚未对齐', 'Run and current registry do not match'],
  'learning-runtime-registry-mismatch': ['最近预测使用记录与当前版本登记快照尚未对齐', 'The last prediction receipt and current registry snapshot differ'],
  'no-champion': ['尚无通过采用条件的模型', 'No model has passed adoption conditions'],
  'registry-champion-missing': ['尚无通过采用条件的模型', 'No model has passed adoption conditions'],
  'registered-champion-missing': ['尚无通过采用条件的模型', 'No model has passed adoption conditions'],
  'private-registry-missing': ['尚无正式模型版本登记', 'No formal model registry is available'],
  'private-registry-unreadable-or-invalid': ['正式模型版本登记无法核验', 'The formal model registry could not be verified'],
  'prediction-feature-coverage-ineligible': ['预测所需的特征覆盖尚未满足', 'Prediction feature coverage is insufficient'],
  'strict-historical-feature-unavailable': ['尚无符合时间要求的历史特征', 'Historical features with verified availability are missing'],
  'strict-market-provenance-required': ['赔率来源证据尚未满足', 'Verified market source evidence is required'],
  'existing-frozen-decision-preserved': ['已冻结的赛前记录保留原版本', 'Existing frozen predictions retain their recorded version'],
  'current-backtest-execution-not-bound': ['尚未取得与本轮回测绑定的拟合记录', 'No fit receipt is bound to this backtest execution'],
  'installed-formal-runtime-receipt-missing-or-stale': ['正式预测运行记录缺失或尚未更新', 'The formal prediction runtime receipt is missing or stale'],
  'backtest-runtime-contract-mismatch': ['回测与当前预测实现的版本不一致', 'The backtest and current prediction implementation do not match'],
  'private-evaluation-missing': ['尚无正式模型评估记录', 'No formal model evaluation is available'],
  'learning-cycle-failed': ['最近学习周期未完成', 'The last learning cycle did not complete'],
  'no-fit-completed': ['本轮未完成拟合', 'No fit completed this cycle'],
  'no-new-training-labels': ['没有新增合格训练样本', 'No new eligible training labels'],
  'model-did-not-converge': ['本次拟合尚未收敛', 'The fit did not converge'],
  'residual-nomination-paired-rows-below-500': ['残差候选的合格同场回测样本不足', 'The residual candidate has too few eligible paired backtest rows'],
  'residual-nomination-valid-folds-below-6': ['残差候选的有效回测窗口不足', 'The residual candidate has too few valid backtest folds'],
  'residual-nomination-improvement-not-positive': ['残差候选的回测评分尚未改善', 'The residual candidate has not improved backtest scores'],
  'residual-nomination-candidate-invalid': ['残差候选模型未通过完整性核验', 'The residual candidate failed integrity checks'],
  'residual-nomination-contract-mismatch': ['残差候选与当前预测实现不一致', 'The residual candidate does not match the current prediction implementation'],
  'residual-nomination-manifest-invalid': ['残差回测清单尚未通过核验', 'The residual backtest manifest could not be verified'],
  'residual-nomination-fold-evidence-invalid': ['残差回测窗口的证据不完整', 'Residual backtest fold evidence is incomplete'],
  'residual-nomination-input-audit-ineligible': ['残差回测输入尚未通过审计', 'Residual backtest inputs have not passed the audit'],
  'residual-nomination-model-not-yet-available': ['残差模型在该提名时点尚不可用', 'The residual model was not available at nomination time'],
  'residual-nomination-original-oos-rows-missing': ['缺少残差候选的原始时间外验证记录', 'Original out-of-sample residual records are missing'],
  'residual-nomination-oos-row-binding-invalid': ['残差时间外验证记录的绑定不一致', 'Residual out-of-sample records have inconsistent bindings'],
  'residual-nomination-oos-metrics-mismatch': ['残差验证指标与原始记录不一致', 'Residual validation metrics do not match the original records'],
  'residual-nomination-new-fitted-artifact-required': ['需要新的拟合候选后再开始试验', 'A new fitted candidate is required before another trial'],
  'residual-frozen-input-missing-or-invalid': ['残差预测所需的赛前冻结输入缺失或无效', 'Frozen pre-match residual inputs are missing or invalid'],
  'residual-prospective-clock-invalid': ['残差前瞻记录的时间顺序未通过核验', 'Residual prospective clocks failed verification'],
  'residual-prospective-implementation-mismatch': ['残差前瞻记录与冻结的预测实现不一致', 'The residual prospective record does not match the frozen prediction implementation'],
  'residual-forecast-frozen-candidate-mismatch': ['残差预测与冻结候选的版本不一致', 'The residual forecast does not match the frozen candidate'],
  'residual-forecast-prediction-replay-mismatch': ['残差预测未通过冻结输入重放核验', 'The residual forecast failed replay from frozen inputs'],
  'residual-nomination': ['残差候选尚未满足既定提名条件', 'Residual nomination conditions are not yet met'],
  'formal-activation-missing': ['尚未开始正式前瞻采样', 'Formal prospective sampling has not started'],
  'formal-settled': ['有效结算样本尚未达到门槛', 'Valid settled rows are below the threshold'],
  'formal-finalized': ['已终结记录尚未达到门槛', 'Finalized records are below the threshold'],
  'independent-calendar-windows': ['达到样本要求的独立窗口不足', 'Too few independent windows meet the sample requirement'],
  'winning-calendar-windows': ['评分改善的窗口不足', 'Too few windows show improved scores'],
  'preregistered-calendar-windows': ['预先登记的窗口数量不符合条件', 'The preregistered window count does not meet the condition'],
  'family-wise-adjusted-lower-bounds-not-positive': ['多候选校正后的改善下界尚未高于零', 'Improvement lower bounds after multiple-candidate correction are not positive'],
  'invalid-share-above-preregistered-limit': ['无效记录占比超过预先登记的上限', 'Invalid records exceed the preregistered share limit'],
  'single-attestor-share-above-preregistered-limit': ['仅单一采集证据的记录占比过高', 'Too many records rely on a single attestor'],
};

export function ModelLearningStatus({ learning, language }: Props) {
  const zh = language === 'zh', text = (cn: string, en: string) => zh ? cn : en;
  const data = learning?.version === 'public-model-learning-status-v1' ? learning : null;
  const run = data?.lastRun, registry = data?.registry, inference = data?.inference, prospective = data?.prospective;
  const unavailable = text('未取得', 'Unavailable');
  const time = (value?: string | null) => value && Number.isFinite(Date.parse(value))
    ? new Intl.DateTimeFormat(zh ? 'zh-CN' : 'en-GB', { timeZone: 'Asia/Shanghai',
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(value))
    : unavailable;
  const fingerprint = (value?: string | null) => value ? <code title={value}>{value.slice(0, 12)}</code> : unavailable;
  const reason = (value: string) => {
    if (labels[value]) return labels[value][zh ? 0 : 1];
    const separator = value.indexOf(':'), label = labels[value.slice(0, separator)];
    return separator > 0 && label ? `${label[zh ? 0 : 1]} (${value.slice(separator + 1)})` : value;
  };
  const prospectiveState = prospective?.status === 'prospective-confirmed'
    ? text('独立前瞻确认已通过；采用和实际使用情况见上方', 'Independent prospective confirmation passed; adoption and prediction use are shown above')
    : prospective?.status === 'collecting' ? text('正在积累该冻结候选的未来比赛记录', 'Collecting future-match records for this frozen candidate')
      : prospective?.status === 'waiting-for-retrospective-evidence' ? text('等待回测提名条件，尚未开始独立前瞻试验', 'Waiting for retrospective nomination conditions before starting an independent trial')
        : text('尚未取得独立残差候选的前瞻记录', 'No independent residual prospective record is available');
  const runStatus = !run ? text('尚无运行记录', 'No run recorded')
    : ['failed', 'error'].includes(run.status) ? text('最近运行失败', 'Last run failed')
      : run.status === 'running' ? text('正在运行', 'Running')
        : run.status === 'blocked' ? text('等待学习条件', 'Waiting for learning conditions')
          : run.status === 'skipped' ? text('本轮跳过训练', 'Training skipped this cycle')
            : run.status === 'shadow-blocked' ? text('候选尚未通过采用条件', 'Candidate is awaiting adoption conditions')
              : run.status === 'promoted' ? text('登记版本已通过采用条件', 'The registered version passed adoption conditions')
                : text('最近运行已完成', 'Last run completed');
  const training = run?.trained === true ? text('本轮确实完成拟合', 'A fit completed this cycle')
    : run?.trained === false ? text('本轮未生成新拟合结果', 'No new fit this cycle') : text('拟合结果未核实', 'Fit result unverified');
  const used = Boolean(inference?.artifactHash && typeof inference.appliedMatches === 'number' && inference.appliedMatches > 0);
  const useState = inference?.status === 'applied' ? text('已有预测应用记录', 'Prediction use is recorded')
    : inference?.status === 'awaiting-use' ? inference.matchesRegisteredChampion === true
      ? text('已使用登记版本，等待确认最新登记记录', 'The registered version was used; the latest registry record awaits confirmation')
      : text('等待后续预测使用登记版本', 'Waiting for predictions to use the registered version')
      : inference?.status === 'blocked' ? text('预测加载条件未满足', 'Prediction loading is blocked')
        : text('尚无可核实的应用记录', 'No verified prediction use');
  const blockers = [...new Set([...(data?.blockers || []), ...(run?.reasonCodes || []), ...(inference?.blockers || [])])];
  const decision = (status: string) => status === 'promoted' ? text('采用', 'Adopted')
    : status === 'rollback' ? text('回退', 'Rolled back') : text('候选保留观察', 'Candidate retained for review');
  return <details className="model-learning-status" data-testid="model-learning-status" data-learning-availability={data?.availability || 'unavailable'}>
    <summary><strong>{text('模型学习记录', 'Model learning records')}</strong><span>{data?.availability === 'invalid' ? text('记录待核验', 'Records need verification') : runStatus}</span></summary>
    <p>{text('查看正式主模型的实际训练、版本登记和预测使用情况。时间为北京时间。', 'Actual training, version registration and prediction use for the formal model. Times are shown in Beijing time.')}</p>
    <div className="model-learning-status__grid">
      <section><h3>{text('最近一次运行', 'Last run')}</h3><dl>
        <div><dt>{text('开始 / 完成', 'Started / finished')}</dt><dd>{time(run?.startedAt)}<br/>{time(run?.finishedAt)}</dd></div>
        <div><dt>{text('真实拟合', 'Actual fit')}</dt><dd data-learning-training={run?.trained === true ? 'trained' : run?.trained === false ? 'not-trained' : 'unknown'}>{training}</dd></div>
        <div><dt>{text('训练样本 / 新增样本', 'Training / new labels')}</dt><dd>{run?.trainingRows ?? unavailable} / {run?.newLabels ?? unavailable}</dd></div>
      </dl></section>
      <section><h3>{text('版本与实际使用', 'Versions and actual use')}</h3><dl>
        <div><dt>{text('当前登记版本', 'Registered version')}</dt><dd data-learning-registered={registry?.championArtifactHash ? 'verified' : 'unavailable'}>{fingerprint(registry?.championArtifactHash)}</dd></div>
        <div><dt>{text('最近预测使用版本', 'Last prediction version')}</dt><dd data-learning-applied={used ? 'verified' : 'unavailable'}>{used ? fingerprint(inference?.artifactHash) : unavailable}</dd></div>
        <div><dt>{text('应用状态', 'Prediction use')}</dt><dd>{useState}</dd></div>
        <div><dt>{text('应用时间 / 场次', 'Used at / matches')}</dt><dd>{used ? time(inference?.observedAt) : unavailable} / {inference?.appliedMatches ?? unavailable}</dd></div>
      </dl></section>
    </div>
    <p className="model-learning-status__boundary">{text('登记采用只证明版本已入册；后续预测实际使用后，才显示应用记录。', 'Registration records adoption; prediction use is shown only after the model was actually applied.')}</p>
    <p className="model-learning-status__boundary">{text('状态核验时间：', 'Status checked: ')}{time(data?.checkedAt)}</p>
    <section className="model-learning-status__reasons" data-learning-prospective={prospective?.status || 'unavailable'}>
      <h3>{text('当前残差候选前瞻验证', 'Current residual candidate prospective validation')}</h3>
      <p>{prospectiveState}</p>
      {prospective && <>
        <dl>
          <div><dt>{text('冻结时间 / 候选版本', 'Frozen at / candidate version')}</dt><dd>{time(prospective.frozenAt)} / {fingerprint(prospective.artifactHash)}</dd></div>
          <div><dt>{text('有效结算 / 已终结 / 待结果', 'Valid settled / finalized / pending')}</dt><dd>{prospective.cohort?.settled ?? unavailable} / {prospective.cohort?.finalized ?? unavailable} / {prospective.cohort?.pending ?? unavailable}</dd></div>
          <div><dt>{text('已登记 / 达样本数 / 获胜窗口', 'Registered / sufficiently sampled / winning windows')}</dt><dd>{prospective.windows?.registered ?? unavailable} / {prospective.windows?.eligible ?? unavailable} / {prospective.windows?.winning ?? unavailable}</dd></div>
          <div><dt>{text('本试验门槛', 'This trial’s thresholds')}</dt><dd>{text('有效结算', 'Valid settled')} {prospective.thresholds?.minimumFormalSettled ?? unavailable} · {text('窗口数 / 每窗天数 / 每窗样本 / 获胜窗口', 'Windows / days per window / rows per window / winning windows')}: {prospective.thresholds?.windows ?? unavailable} / {prospective.thresholds?.windowDays ?? unavailable} / {prospective.thresholds?.minimumRowsPerWindow ?? unavailable} / {prospective.thresholds?.requiredWinningWindows ?? unavailable}</dd></div>
        </dl>
        <p className="model-learning-status__boundary">{text('此处仅统计该残差候选的独立试验。有效结算计入样本门槛；已终结记录还包含排除及无效记录。', 'These counts belong only to this residual candidate’s independent trial. Valid settlements count toward the sample threshold; finalized records also include exclusions and invalid results.')}</p>
        {prospective.blockers.length > 0 && <ul>{prospective.blockers.map(value => <li key={value}>{reason(value)}</li>)}</ul>}
      </>}
    </section>
    {blockers.length > 0 && <section className="model-learning-status__reasons"><h3>{text('当前等待或未完成的原因', 'Pending or incomplete conditions')}</h3><ul>{blockers.map(value => <li key={value}>{reason(value)}</li>)}</ul></section>}
    <section className="model-learning-status__history"><h3>{text('最近版本决定', 'Recent version decisions')}</h3>
      {registry?.recentDecisions.length ? <ul>{registry.recentDecisions.map((row, index) => <li key={`${row.at}:${row.artifactHash}:${index}`}>
        <strong>{decision(row.status)}</strong> · {time(row.at)} · {fingerprint(row.artifactHash)}
        {row.blockers.length > 0 && <p>{row.blockers.map(reason).join('；')}</p>}
      </li>)}</ul> : <p>{text('尚无可核实的采用、候选或回退记录。', 'No verified adoption, candidate or rollback records yet.')}</p>}
    </section>
  </details>;
}
