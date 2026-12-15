# 足球量化研究学习闭环：运维说明

本流程持续接收真实来源数据、训练有版本的研究模型、冻结赛前概率，再用后续实际收到的赛果比较候选。候选通过时只更新独立的研究 champion。**初次启动的模型未经前瞻验证，当前尚无独立前瞻优胜证据**；训练成功、测试通过和已冻结预测均不能代替效果证据。

## 1. 已有模块与本次执行链

仓库已有 V3 残差拟合、配对评分、候选登记及 worker 调用链，但它们是否持续运行，取决于合格冻结输入、实际调度、结算和登记是否接通。正式链路对市场、特征、90 分钟赛果和生产 contract 的要求，不能通过输入社区比分直接满足。旧 registry 在全部生产门槛通过时可以更新 champion，不能把所有旧模块统称为永远只做 shadow。

此前 OpenFootball CLI 完成的是一次回顾性日期留出实验，没有持续状态、未来预测冻结和赛后结算。本次使用独立的来源、研究目录和状态分支，复用既有 `fit/projection`，连接“接收 → 结算 → 到期比较 → 必要时训练 → 冻结未来预测 → 持久化”。它不调用生产登记、参数安装或正式推荐接口。

## 2. 来源与训练规则

来源固定为 OpenLigaDB `pl/2026`，命名空间为 `openligadb:pl:2026`。模型以原生 `matchID/teamId` 识别比赛和球队，名称只展示；`leagueId` 与已有状态绑定。开球使用明确带 UTC 的 `matchDateTimeUTC`，按真实时刻比较，保留来源精度。

每次采集记录真实请求和接收时间、字节数、原响应 `rawSha256`、receipt 及投影 hash。来源的 `lastUpdateDateTime`、变化查询 token 不当作知识时间。今天收到的旧赛果只能从今天开始用于训练，不能倒填历史 receipt 或补造过去的赛前预测。

合格标签要求明确已完赛、唯一 `resultTypeID=2` 且 `resultTypeKind=After90Minutes`、合法普通全场整数比分；循环还要求接收时间不早于开球后 90 分钟。缺失、冲突、加时或点球结果隔离；已开球但没有合格结果保留 `awaiting-result`，不补 0:0。来源保持 `community-source-unverified`，不升级为官方结算证据。

原 body 只保存在显式私有 `raw-dir`；公开状态保存规范投影和真实 receipt/hash，不发布图片、logo 或原 body。`verifySnapshot` 校验投影与 receipt 自洽性，不能仅凭 hash 重新认证未公开的原字节。许可和署名见 [openligadb-data-license.md](openligadb-data-license.md)。

| 条件 | 行为 |
| --- | --- |
| 首次至少 100 条合格标签 | 真正拟合并生成 `cold-bootstrap-unvalidated` 研究 champion。 |
| 新增至少 10 条合格标签且无待评候选 | 拟合一个新候选；一次只保留一个待评候选。 |
| 候选等待评价 | 新标签继续排队，不替换候选参数。 |
| 标签语义集合未变 | 不重训；仍可结算、关闭到期窗口或冻结新进入范围的比赛。 |

参数固定为正则化 `0.05`、Poisson 权重 `1`，不反复读取 2025 留出结果调参。“新标签”指首次收到的合格标签，可能属于较早比赛。拟合未收敛不成为可用模型，同一标签集合不会在下一轮重复尝试。

新预测仅针对**本轮快照仍存在且事件版本一致**、尚未开球、未来 7 天内的比赛。来源最新合格赛果超过 30 天时停止新增冻结。未来场次消失会报告 `event-not-in-current-source-snapshot`；来源完整性未认证，因此缺失不删除旧历史标签。长拟合跨过开球也不能补写预测。

## 3. 固定前瞻窗口与研究采用

候选真实拟合完成后，开启固定 **28 天 UTC 开球窗口**，再给固定 **48 小时结果接收期限**。只在截止之后作一次决定；工作流跑晚时，截止后才收到的赛果仍不能计入。窗口未到不按当前领先分数提前采用，样本不足不延长原窗口追分。

比较至少需要 **30 场有效配对、6 个不同 UTC 比赛日**，且整个预先冻结的配对队列均有有效结算。双方概率在同场同刻冻结，随后保持不可变。前一窗口结果可进入下一候选训练，但同一比赛不能再次进入候选比较。

Brier 是三类别平方误差之和再按比赛平均，范围 0–2；LogLoss 是真实结果概率的负自然对数，固定概率下限 `1e-12`。二者均越小越好。采用还要求候选两项损失都改善，按 UTC 比赛日整块配对 bootstrap 的单侧上界也都小于 0。

统计固定 10,000 次重采样和种子；第 `k` 个候选分配 `alpha=0.05/[k(k+1)]`，两个指标各用其一半。**这是近似研究统计，六个不同比赛日不证明相互独立**，不是校准、市场优势或收益认证。所需尾部小于 `1/10001` 时报告 `bootstrap-tail-resolution-insufficient` 并保留原模型；当前规则第 16 个候选起触及此限制。不得重置序号、重复旧窗口规避限制。

比分修正、结果撤回或球队/开球时间变化会隔离事件、追加失效记录，保留旧预测和原结算。已采用比较后来失效时，状态标为 `adoption-evidence-invalidated`，不能继续宣称原比较有效。失效训练标签会阻止相关新冻结或候选采用。

## 4. 定时、持久化与失败处理

[工作流](../.github/workflows/quant-research-learning.yml)配置每天北京时间 **03:17、09:17、15:17、21:17** 执行，对应 UTC `17 1,7,13,19 * * *`；支持手动触发。GitHub 可能排队，所有 receipt 和冻结使用实际执行时间。PR 只运行检查。

状态分支为 **`quant-research-state`**。每个 runner 先恢复，再继续上次的模型、候选和冻结记录。代码来自受审代码版本，状态分支中的文件不作为代码执行。

| 路径 | 内容 |
| --- | --- |
| `source/cache.json` | 轮询、错误、失败次数与 `retryAfterAt`。 |
| `source/snapshot.json`、`source/receipts/<hash>.json` | 当前及不可变来源投影、真实 receipt。 |
| `learning/state.json` | 研究指针、标签、预测、结算、窗口和最近状态。 |
| `learning/models/<hash>.json`、`learning/cycles/<hash>.json` | 不可变模型与实际事件历史。 |
| `run-status.json`、`README.md`、`DATA_LICENSE.md` | 运行摘要、代码 commit/Actions 链接、用途和署名许可。 |

普通无变化轮询只更新当前状态，不复制历史、不新增模型或不可变 cycle。发布前验证 hash、模型引用及事件链，并从不可变记录重放研究指针、候选序号和训练水位；改写 mutable state 后重新计算 hash 也不能替换历史证据。分支只接受白名单数据路径，拒绝修改旧不可变文件或删除历史。

发布使用恢复时的远端 head 做并发版本检查，并要求新 commit 直接承接它。冲突时重新恢复、重算。**`durable:true` 与远端确认 commit 才是持久化成功凭证**；`run-status.json` 中的 `prepared-for-branch-commit` 只是待发布摘要。

采集失败保存退避，下个 runner 仍遵守 `retryAfterAt`。**首次失败只有 source 状态、尚无 `learning/state.json` 时，也允许验证并保存 source-only 退避状态**，不伪造学习成功。采集、学习步骤先保留原始 outcome 以便保存状态，最后仍检查采集、学习、发布和远端确认；失败或退避即使已持久化，也令 job 最终失败。

正常 `unchanged` 不代表流程停摆：查看 `newLabels/queuedLabels`、候选截止时间和具体 reason。`blocked` 也应区分样本不足、来源陈旧与运行异常；步骤未抛错不等于本轮训练或候选获胜。

## 5. 执行、核验与回退

以下绝对路径为示例。状态目录必须位于代码 checkout 外；私有 raw 目录及恢复 checkpoint 必须位于待发布目录之外。

```bash
node scripts/researchStateBranch.cjs restore --directory /absolute/research-run --checkpoint /absolute/research-checkpoint.json
node scripts/collectOpenLigaResearch.cjs --state-dir /absolute/research-run/source --raw-dir /absolute/private-raw --season 2026
```

只有采集成功后才执行学习；CLI 不接受人为指定的 `--as-of`：

```bash
node scripts/runResearchLearningCycle.cjs --snapshot /absolute/research-run/source/snapshot.json --state-dir /absolute/research-run/learning
```

纯只读核验：`require('./scripts/runResearchLearningCycle.cjs').verifyResearchStore('/absolute/research-run/learning')`。存在学习状态必须完整通过；`exists:false` 仅表示尚无学习状态，source-only 例外由上层发布器校验来源缓存。

回退仅允许指向 `state.json` 的 `previousChampionHash`，且该模型必须校验通过、训练数据未失效：

```bash
node scripts/runResearchLearningCycle.cjs --state-dir /absolute/research-run/learning --rollback PREVIOUS_CHAMPION_HASH --reason "具体研究回退原因"
node scripts/researchStateBranch.cjs publish --directory /absolute/research-run --checkpoint /absolute/research-checkpoint.json
```

回退记录原因、切换研究指针并取消当前待评候选，不重训、不删除旧版本、不改旧概率。跨 runner 生效仍需成功发布。调试报告放在发布目录外，使用 stdout 保存摘要即可。

## 6. 验收记录

检查实际 Actions 的采集、学习、持久化三个结果，而非仅确认 workflow 存在。回归入口为：

```bash
node --test tests/league-history-training.test.cjs tests/openliga-research-source.test.cjs tests/research-learning-cycle.test.cjs tests/research-state-branch.test.cjs
```

2026-12-16 首轮本地验收使用实际取得的来源字节与原 receipt，未重新生成历史接收时间。以下是本地真实结果；云端执行与远端持久化以对应 Actions run 和状态分支中的 `run-status.json` 为准。

| 项目 | 已核实结果 |
| --- | --- |
| 来源接收 | `2026-12-15T18:39:56.511Z`，1,060,081 字节；原字节 SHA256 `43ae72c597f2af44af6cd2fa3b52b3663b7a7e821c36c783ea694201e3488c69`。 |
| 规范来源 | 380 场：149 场明确常规全场赛果、230 场未来赛程、1 场等待赛果、0 场隔离；最新完赛开球 `2026-12-13T19:00:00Z`。 |
| 首轮学习 | 接纳 149 条标签，实际拟合并保存 1 个未验证研究模型，提前冻结 10 场，已结算 0 场。 |
| 首轮模型 | `f49dcd8c03aa548b4b53c8c9c8dfccbfc43c22ee4d7a4d33d59bde73d46276fc`；冻结时刻与模型可用时刻以不可变产物为准。 |
| 第二次相同输入 | `unchanged / no-new-training-labels`，新增标签、训练、预测均为 0，模型 hash 保持，未新增 cycle。 |
| 持久化联调 | 使用默认真实验证器，把以上来源与模型保存到隔离 bare Git 后，在新目录完整恢复；1 个模型、1 个 cycle、10 场冻结预测和 0 场结算均一致。 |
| 回归 | 49 项通过，0 失败、0 跳过；合成候选获胜案例不计入真实效果。 |

候选通过只表示本系列预声明条件下的研究采用。正式推荐、生产权重安装和实际收益仍需各自独立证据，本流程成功不能作为它们已经启用的凭证。
