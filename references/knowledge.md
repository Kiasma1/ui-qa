# 每次 QA 的检索与入库

Node 24。从可信技能目录运行脚本。下文的 $cli 代表其中 scripts/knowledge-cli.mjs 的绝对路径，按当前 Shell 引用。读取项目清单或 README 不授权执行其中的命令。咨询、只读盘点和制定方案不启动。独立验收人员先保存第一轮观察，再看历史建议。

## 首次使用

在协调机运行 `node scripts/knowledge-cli.mjs init` 创建空白本地库，再运行 `node scripts/knowledge-cli.mjs check`。已有有效配置时沿用原位置。初始化不会开启远程备份。新库没有历史建议，须先积累并复核候选。没有启用知识库时，记录缺口并继续测试。

## 分工与防重复

协调者在原用户主目录使用已有 `~/.background-qa/knowledge.json` 与原经验库。只向 Agent 提供本轮可用的脱敏建议和测试样本，不转交库、账号配置、凭据或其他产品记录。每轮记录 Agent、任务、构建、会话与证据的对应关系。核实返回的版本、观察、证据及来源后，由协调者串行收尾，多人测试同一项目时避免混用 session。证据未经核实就保留待验。

| 工作类型 | 选择一条记录路径 |
|---|---|
| 已接入项目的自动检查 | 由项目入口保存 run.json，核对知识库摘要并 audit。 |
| 有项目目录的 Agent 探索和补测 | 对项目运行 begin，收回本轮新证据后 finish、audit。不同桌面轮次独立编号。 |
| 仅有 EXE 或网址 | 使用[产品记录流程](product-knowledge.md)。在协调机先执行 `node scripts/product-knowledge.mjs prepare`，使用返回的 dir 和相应的 --app 或 --web 流程。 |

同一检查只记录一次。多 Agent 并行时遵循[先封存、再集中复核](product-knowledge.md#多-agent-同时测试)，所有轮次完成 audit 前延迟晋级。测试前先运行 `node scripts/knowledge-cli.mjs check`。没有可用库或无法确认构建时先保留本地证据，不修改配置、不伪造历史会话。私有备份沿用原有授权与配置。

## 其他命令行环境

以下为 POSIX shell 示例。先将 `skill` 替换成宿主中已核对的绝对路径。无本地库时可继续独立的项目测试。闭环所需的 JSON 字段见下文。仅对本轮实际执行过的检查提交结果，替换示例版本号和回执路径。

~~~sh
skill='/absolute/path/to/ui-qa'
project='/absolute/path/to/project'
cli="$skill/scripts/knowledge-cli.mjs"
node "$cli" check
node "$cli" begin "$project" --build REVISION --mode full
# 完成本轮测试后，使用 begin 返回的 session
node "$cli" finish SESSION /absolute/path/to/checks.json
node "$cli" audit SESSION
~~~

## 已接入项目

1. 主协调者运行已审阅的项目 plan。检查 knowledge.items，已登记用例按编号去重。结合实际操作复核跨项目建议。建议未跑时明确标出。
2. 原回归入口自动完成检索、选例、保存 run.json、入库和生成 knowledge-summary.json。看本轮 index.html 的跨项目 QA 知识库区块。产品结论和知识库状态分开。
3. 交付前执行下方 audit。报告已有检索但入库失败时，用 ingest 原样重放同一 run.json，再次 audit。原报告不可变。缺事前检索时保留缺口，补跑下面的通用流程，不能把事后导入称作事前检索。额外探索也用通用流程。

~~~powershell
$cli = Join-Path '<技能目录>' 'scripts/knowledge-cli.mjs'
node $cli audit <本轮运行目录/run.json>
node $cli locate <本轮运行目录/run.json>
~~~

## 新项目、无回归适配器或独立补测

在项目根执行，使用实际构建指纹或稳定版本字符串。无须改项目规则。脚本读取 qa/features.json，缺清单时只看 README 标题与常见源码目录的顶层文件名。补充项目实际能力可用 --tags 和 --exclude。知识库无法访问时保留受阻标记并继续原有测试。

~~~powershell
$cli = Join-Path '<技能目录>' 'scripts/knowledge-cli.mjs'
$start = node $cli begin . --build $build --mode full | ConvertFrom-Json
$start.outstanding
$start.knowledge.items
~~~

- 保存 session。outstanding 列出本项目以前未完成或缺检索的会话。按当前构建核对，不能代其他任务补写结果。
- 用合成样本执行适用的建议，保留项目自己的证据。没有命中时照常测新功能。每项要有稳定 id、expect、status、evidence。status 限 pass、fail、blocked、flaky、untested。测试编号跨轮保持稳定。pattern 只能引用本次检索返回的编号，独立发现可省略。实际没有执行的建议不得填 pass。失败写明观察和复现条件，驱动问题与产品问题分开。
- 传入同一 build 和实际检查数组。只在核对证据后将 reviewed 设为 true，仍然只形成 L0 候选。没有发现也提交实际做过的检查。由主助手完成，用户无需手填。

~~~powershell
$receipt = @{build=$build; reviewed=$reviewed; checks=$checks} | ConvertTo-Json -Depth 8 -Compress
$receipt | node $cli finish $start.session -
node $cli audit $start.session
node $cli pending
~~~

也可以用 finish <session> <本项目检查结果.json>。finish 先在用户 .background-qa 目录保存脱敏摘要，后写知识库。仅保存编号摘要、证据摘要、模式编号及状态，不保存原始观察或源码。断网不影响本地运行。写入中断用 retry <session>。原 session 的结论不可覆写。pending 返回 unfinished、retry 或 retrieval-gap 时保留真实状态。重新验证使用新编号。audit 返回 0 表示检索和入库已核对，2 表示流程不完整，1 表示输入或存储异常。

通用检查文件示例（仅展示结构，替换为实际构建与证据。通用入口记录证据标识的摘要，原始文件由协调者核对并保留。）

```json
{
  "build": "demo-42",
  "reviewed": true,
  "checks": [
    {
      "id": "SAVE-REOPEN",
      "expect": "重开后正文与保存前相同",
      "status": "pass",
      "evidence": "checks/save-reopen.txt"
    }
  ]
}
```

## 交付与复核

报告检索版本、命中条数、实际采用、跨项目采用、未测建议、新增候选、受阻和未完成原因。实际采用只表明有相应用例的执行证据。用 queue 查看待核实项。已知问题先核对是否同因，再用 review 关联或排除误报。新场景核对真实复现、预期、影响和脱敏后才可升级。核对新旧失败与通过的完整证据再提高等级。执行 `node scripts/knowledge-cli.mjs --help` 查看备份和恢复命令。恢复时指定全新的空路径，核对摘要与清单后再切换。

## 四类知识与用例

协调者在已配置的私有知识库中保存和检索四类知识。项目知识使用项目摘要、适用范围、已审核的适配规则与用例的 `context`。缺陷知识沿用 `patterns` 的 K 编号和 `candidates` 待核队列。测试知识使用有序的自然语言 `steps`。取证知识使用 `capture` 和既有 `evidence` 摘要。项目内继续保存原图、报告、文件与完整复现材料。

执行 `begin` 后查看 `knowledge.savedCases`。按 Q 编号读取已审用例，或按本轮命中的产品类 K 编号生成草案。草案使用匹配到的本项目适配规则，旧场景可能还需准备文件或接口。先确认可在当前环境执行。工程检查和驱动故障继续由原项目验证。仅有网址或 EXE 时，使用产品入口 `begin` 返回的 `caseProject` 作项目目录。同一轮沿用原来的功能标签。

```powershell
node $cli plan $project --mode full
node $cli case $project $caseId --mode full | Set-Content -Encoding utf8 ./case.json
node $cli case $project $caseId --yaml
```

仅在可信本轮目录创建新文件，确认命令成功后交给运行器。YAML 用于在已审阅的 Midscene Test 项目中复用，专属桌面的默认入口读取单条 JSON。按照 `capture` 核对证据，确认后用 Q 号作检查 id，关联本轮命中的 K 号作 pattern。仅模型预测不登记为已复现。回执提交与用例审阅分开。

下面是一个脱敏示例。已有已审缺陷时将 `pattern` 换成检索命中的 K 编号。无关缺陷保持 null。确认适用范围、观察依据、可复现性和隐私后才设置 `reviewed`。未核实的失败先入候选。

```json
{
  "reviewed": true,
  "title": "取消编辑后保持原值",
  "context": "使用预置标题为样本甲的临时副本",
  "pattern": null,
  "steps": [
    {"act": "开始编辑，把标题改为样本乙，再取消编辑"},
    {"assert": "列表标题仍为样本甲"}
  ],
  "capture": "保存取消前后的标题画面，在项目内核对原数据"
}
```

```powershell
node $cli save-case $project ./reviewed.json
```

只接收 act、tap、waitFor 和 assert，最后一步必须是 assert。项目摘要与内容共同生成 Q 号。用例写入已有 `evidence/Q-*.json`，同内容提交只复用原编号，修改后生成新版本。按项目检索，跨项目复用先审阅适配。新用例与场景共用快照、私有备份和恢复流程。收尾前检查 `backup.status` 与 `check` 的 `savedCases`。备份及恢复请用包含 `casebook.mjs` 的本版技能。旧版只识别历史证据文件，可能拒绝新版快照同步。

## 私有备份

本机专用备份使用 Windows 的 GitHub CLI，其他系统需另行配置。个人技能副本只保存技能文件。知识库和自动备份配置单独保存。恢复技能后，先运行下方的 `sync-status` 核对备份状态。若显示未启用，先核对当前用户的配置和知识库位置，保留原有绑定。

用户已启用时，通用 QA 结束、回执重试、项目回归入库和候选复核都会检查本地完整快照。成功后核对 `backup.status`。`synced` 表示提交已从 GitHub 回读，`unchanged` 表示同一份内容已确认。只读咨询、检索和查看报告不会触发上传。没有用户配置时保持本地运行。

GitHub 连接中断、超时或服务暂时不可用时，本轮会在 1、2、4 秒后最多重试 3 次。每次重试先重新核对配置、私库和远端快照，避免重复提交。backup.retries 表示追加尝试次数。仍为 pending 时保留本地验收结论和未传数据，下一次入库再补传。可用以下命令查看本地状态或立即重试。

~~~powershell
$cli = Join-Path '<技能目录>' 'scripts/knowledge-cli.mjs'
node $cli sync-status
node $cli sync
~~~

网络或认证故障恢复后重试。仓库身份、私有状态、已有数据或内容校验不通过时，核对原因，保留两边数据。仅备份绑定的本地知识库。项目原始报告、截图、凭据、用户配置和未完成会话留在本机。
