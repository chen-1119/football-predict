# 固定来源的英超、意甲离线研究

`scripts/runOpenFootballBaselineResearch.cjs` 读取已取得的原始文件，调用现有
`expandedLeagueHistoryParser.parse` 和 `runLeagueBaselineExperiment.experiment`。
它只生成一个新研究报告，没有网络请求、数据采集、模型注册、预测发布或生产写入。
正式概率与 `syncData` 的可信赛果规则不变。

## 固定输入与运行

来源是 OpenFootball 项目的
[football.json 固定提交](https://github.com/openfootball/football.json/tree/254520874b77d916d77ce64888e7889963b4efc6)，
采用该提交的 [CC0 原文](https://github.com/openfootball/football.json/blob/254520874b77d916d77ce64888e7889963b4efc6/LICENSE.md)。
此范围只包含 `LICENSE.md` 和 `2023-24`、`2024-25`、`2025-26`、`2026-27`
四个目录中的 `en.1.json`、`it.1.json`，共九个文件；并不意味着四季赛果完整。
脚本固化了每份原件的 Git blob SHA1，同时校验实际字节数与 SHA256。

输入目录保留上游相对路径，并放入 `source-receipts.json`。回执格式如下，
`files` 必须有上述九项：

```json
{
  "version": "openfootball-baseline-source-receipts-v1",
  "repository": "https://github.com/openfootball/football.json",
  "commit": "254520874b77d916d77ce64888e7889963b4efc6",
  "files": [
    {
      "path": "LICENSE.md",
      "sourceUrl": "https://raw.githubusercontent.com/openfootball/football.json/254520874b77d916d77ce64888e7889963b4efc6/LICENSE.md",
      "requestedAt": "<实际开始读取的 UTC 毫秒时间>",
      "receivedAt": "<实际完整取得响应的 UTC 毫秒时间>",
      "clockBasis": "actual-connector-response-observation",
      "gitBlobSha1": "670154e3538863b2d9891fd5483160fbdfc89164",
      "bytes": 6555,
      "sha256": "36ffd9dc085d529a7e60e1276d73ae5a030b020313e6c5408593a6ae2af39673"
    }
  ]
}
```

时钟须使用 `YYYY-MM-DDTHH:mm:ss.sssZ`。直接 HTTP 读取可用
`actual-http-response-observation`；通过 GitHub connector 读取使用上例类型。
时钟描述的是本次取得文件的过程，不是官方发布时间或历史比赛的赛果观察时间。
不得用 Git commit 时间、比赛日期、文件修改时间或当前同步时间补造旧回执。

```bash
node scripts/runOpenFootballBaselineResearch.cjs \
  --input-dir /absolute/private-source-directory \
  --output /absolute/new-research-report.json

node --test tests/openfootball-baseline-research.test.cjs
```

输出必须是仓库外的新绝对路径，父目录须已存在。已有文件不会被覆盖；输入也不修改。
验证用例使用合成数学样本，不能当作真实来源训练的结果；真实输入另运行上述 CLI。

## 比分和时间边界

沿用现有解析器，仅接收明确的 `score.ft: [home, away]` 普通赛果。
裸 `score: [home, away]`、缺比分、加时/点球/附加赛、接收当日及未来日期均排除。
没有比分的赛程不会补成 `0:0`。每份文件在报告中列出有效、拒收数量和拒收原因。
每行 `knownAt` 来自该文件的真实接收回执；`historicalKnownAt`、实际完赛时间和
中立场信息继续为空。

参数选择与评分直接复用原有实验实现，不改变网格或样本门槛：

| 阶段 | 比赛名义日期 | 用途 |
| --- | --- | --- |
| 初始训练 | 2024-01-01 之前 | 拟合候选参数 |
| 参数选择 | 2024 全年 | 在两种正则化、五种 Elo/Poisson 混合权重中选择 |
| 留出评分 | 2025 全年 | 用截至 2024 年的单个固定模型评分，期间不滚动更新 |
| 2026 日历年诊断 | 2026-01-01 起，至来源覆盖结束 | 用截至 2025 年的单个固定模型另行评分 |
| 后续研究候选 | 所有接收的有效标签 | 在评分完成后重新拟合，不用于前述留出指标 |

前三段各需至少 100 条，否则保留 `blocked`。报告同时列出各段实际首末日期，
按真实赛季分别统计样本。2026 日历年包含 `2025-26` 下半季，不能称为
`2026-27` 当前赛季样本。此固定来源的当前赛季仍有大量未提供比分的赛程；
最新有效赛果距运行日的 UTC 日历天数及最近 60 天样本数会直接显示。

## 结果应如何解读

报告是**回顾性日期留出实验**，不是已经证明当时可用信息的赛前回测。
今天取得的历史标签不证明过去预测时点已知这些内容，固定源数据也可能已事后修订。
`historicalAsOfVerified=false`、`prospectiveValidated=false` 始终保留。

Brier 使用三分类平方误差之和的均值，范围为 0–2；Log loss 使用自然对数，
两者越低越好。比较基准是同一训练集合的平滑胜/平/负频率，没有赔率市场基准。
`pointEstimateComparisonPassed` 只表示两项留出分数低于该频率基准且拟合收敛，
不是显著性检验、概率校准认证、实盘盈利证明或生产准入条件。
当前路径没有校准拟合或可靠性曲线，故 `calibrationMeasured=false`。

球队保留来源原名，没有自动绑定竞彩赛事、球队 ID 或中立场；模型的主客项仅使用
来源名义顺序。没有赔率、阵容、伤停、xG、收益或自动下注输出。完整参数仅作为
离线后续研究候选保留，未连接 registry、`syncData` 或生产概率。
