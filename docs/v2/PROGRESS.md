# football v2 迁移进度

## 2026-12-10 · M0 已实施，待审阅及线上验收

基线为 `origin/main@e4a426eb70d2f`，变更位于 `chore/m0-stop-bleeding`。实现和消费方清单已提交 [PR #222](https://github.com/chen-1119/football-predict/pull/222)。M1 等待 M0 达到完成标准。

### 本次交付

- Actions 从 `main` 运行代码。仅首次在远端确认 `data` 分支不存在时采用冻结种子，后续从上一份已发布数据恢复，再做增量同步、原有校验和发布。发布生成无父提交，通过精确的 `--force-with-lease` 更新 `refs/heads/data`。代码分支的工作索引和历史不参与数据提交。
- 预测快照按捕获月份分片，每卷上限 64 MiB。整份快照的行序、换行、决策、观测、证据与其余字段逐字节保留。上游沿用 365 天、5,000 行、每场 6 行的现有窗口。发布清单和分片只进数据分支。已有代码分支的单文件保留为首次启动种子。
- Worker 从 `data` 取同步状态，向 `main` 派发工作流。救援部署先取固定的数据提交，再恢复快照，校验两个 500 网信号文件后才进入后续步骤。离线审计或上传如需最新 Actions 产物，可在全新代码检出中执行 README 的还原命令。
- 单体服务和 read-api 都要求显式配置 `ACCESS_CODE_SECRET`。服务端保留异常日志，HTTP 错误使用稳定的状态、错误码和文本。经用户确认，无 PostgreSQL 的离线账户适配器固定拒绝研究写入。
- 删除本机根目录的零字节未跟踪文件 `-`；补充 `output/`、`outputs/`、`/*-vs-*/`、`*.zip` 忽略规则。

### 本地验证

| 命令或场景 | 结果 |
|---|---|
| `node --test tests/snapshot-transport.test.cjs tests/sync-data-branch.test.cjs tests/sync-worker-branches.test.cjs` | 10/10。覆盖真实 Git 发布与还原、并发写入冲突、损坏分片、远端不可达、Worker 的读取与派发。 |
| 用隔离 bare 仓库依次执行 `syncDataBranch.cjs restore / publish / restore`；数据源为基线的真实 Git 对象 | 共 20 个产物逐一核对 SHA-256。快照原件 104,839,283 字节、5,000 行，9、10、11 月加首尾元数据共 5 卷。恢复后的 SHA-256 为 `eadd0d12a4cf44504d9320cd785f3fbc967dd7056a92445ac6d50f73f7ef266a`，与 Git 原件相同；另验 Windows CRLF 工作树副本。 |
| 在上述还原目录运行 `node scripts/validateData.cjs --public-distribution` | 通过，2,961 场、33 条赔率历史、零发布告警。该模式只验公开产物。 |
| 在隔离目录运行 `node scripts/verifyDataValidationScopes.cjs` | 70/70，覆盖公开和完整服务两种校验模式，私有归档使用隔离测试输入。 |
| bounded-prediction-snapshots、rows-object-semantic-streaming、streamed-public-reference-archive、native-snapshot-copy-proof；`node scripts/verifyChunkedJsonFoundation.cjs` | 57 项测试及 9 项检查通过。 |
| `node scripts/verifyDecisionSnapshots.cjs` | 通过，验证 4,964 条 v2 决策。原基线正例的赔率和概率已触发当前历史风控；本次校正测试输入，保留原有断言。历史风控检查 7/7。 |
| `node scripts/verifyAccessCodeConcurrency.cjs` | 三种运行模式缺密钥均启动失败。真实无 PG 服务完成 180 次并发校验，撤销后再试 30 次均被拒；研究写入返回 403，写盘故障返回 500，历史错误消息已脱敏。 |
| 部署配置、研究网关、快速赛果观察、SQLite 发布标识、服务分离、研究 HTTP 校验 | 分别通过 122、18、45、11、15、20 项。同步事件桥、Cloudflare 既有校验及改动的 Bash 脚本语法检查通过。 |

GitHub 首轮的 `data-transport` 已通过。原有发布校验发现四个受源码指纹保护的函数因错误脱敏而改变。对照基线已核实 Worker 初始化、13 个命令调用和底层启动包装一致；后续提交只替换这四个函数各自的已审阅指纹。

### 合并前与切换后

1. 配置负责人核对线上显式签名密钥与原生效值一致。此次未接触生产密钥。更换签名值会影响已有访问码和会话。
2. PR 审阅后合并，观察 Actions 首轮生成 `data`。核对数据提交没有父提交、还原哈希和同步时间，再单独部署 Worker。仓外原先直读 raw/main 数据的调用方需改用 raw/data。救援脚本依赖首份有效的 `data`。
3. 再观察一轮自然调度，核实增量读取上一轮 `data`、更新仍写入 `data`、`main` 无新的 auto sync 提交，并独立读回 Worker 状态。达到此标准后记录 M0 完成。
4. 当前开发目录直接运行完整 `node scripts/validateData.cjs` 会报告四项本地状态差异。12 月 3 日的同步元数据声明未结归档 9 条，本机 8 月 21 日的归档含 21 条，触发两项计数断言。另外两项来自既有 `dist/data/team-index.json`、`dist/data/sync-meta.json`。完整服务校验需使用同轮生成的私有归档和正确的构建目录。工作流继续执行原有完整校验。
