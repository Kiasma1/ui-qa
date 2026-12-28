# UI QA

**让 AI Agent 在自己的虚拟桌面上测试网页和 Windows 软件。**

用 [Midscene.js](https://www.midscenejs.com/zh/) 执行自然语言用例，用文件、页面数据和重开结果复核。支持 ChatGPT 订阅登录。审核过的步骤可以存入自己的私有知识库，下一次按编号重跑。

[快速开始](#快速开始) · [桌面接入](#桌面接入) · [订阅登录](#用-chatgpt-订阅登录) · [知识库](#知识库) · [验收报告](#验收报告) · [常见问题](#常见问题)

例如，你刚修复了一个编辑器的保存问题。把下面这段发给支持 Agent Skills 的助手。

> 用 `$ui-qa` 验收这次保存修复。在你的专属桌面新建一份临时文稿，输入两段中文，保存后关闭并重开。再验证取消另存为不会改动原件。只用合成数据，先报告问题，保留复现步骤。

Agent 会核对重开后的正文、取消前后的文件摘要，并说明哪些环节没有实际验证。你可以继续使用自己的键盘和鼠标。

**使用前提**　交互测试需要运行平台为 Agent 分配隔离桌面。UI QA 负责核对分配、驱动界面和检查结果。没有可用桌面时，Agent 继续获准的非交互测试，把界面步骤列为受阻。安装技能不会自动创建虚拟机，也不会授予用户桌面的控制权。

| 你要做什么 | 从哪里开始 |
|---|---|
| 先确认技能能运行 | [本地自检](#2-先做一次本地自检)，无需模型或虚拟机 |
| 用自己的订阅做视觉判断 | [登录和续期](#用-chatgpt-订阅登录)，首次授权由用户完成 |
| 检查真实应用 | [桌面接入](#桌面接入) → [运行用例](#运行一条用例) → [复核证据](#验收报告) |
| 了解验证范围 | [Windows 沙箱实测](#验证边界)，区分模型判断和驱动验证 |

## 快速开始

### 1. 安装技能

在技能目录没有同名项目时执行以下命令。已安装的用户请先核对本地改动，再从原仓库更新。新版只使用 Midscene.js 操作界面，无需安装旧驱动。需要回退时可单独检出[上一个公开版本](https://github.com/Kiasma1/ui-qa/tree/d8acf4dd7bcf4346fe90d46c920020073fa2af76)。

```sh
git clone https://github.com/Kiasma1/ui-qa.git "$HOME/.agents/skills/ui-qa"
cd "$HOME/.agents/skills/ui-qa"
```

打开一个新会话，输入 `$ui-qa`。其他支持 Agent Skills 的工具可将整个目录放到该工具的技能目录，入口是 [SKILL.md](SKILL.md)。下方终端命令默认在仓库根目录运行。

### 2. 先做一次本地自检

推荐使用 Python 3.12 和 Node.js 24。默认不打开浏览器、不接管桌面，也不需要 GitHub 账号。Linux 上如果解释器名为 `python3`，把示例中的 `python` 换成 `python3`。

```sh
python -B -X utf8 -m unittest discover -s tests -p test_desktop.py -v
node --test scripts/knowledge.test.mjs scripts/siwc.test.mjs
```

第一条检查桌面归属及撤销，第二条用合成数据验证知识库和订阅续期。预期 Python 输出 `OK`，Node 输出 `fail 0`。

### 3. 选择目标

| 目标 | 入口 |
|---|---|
| 网页和浏览器应用 | [Midscene Web](references/web.md) |
| Windows 应用、文件对话框和快捷键 | [Midscene Computer](references/windows.md) |
| 项目已有的非交互检查 | [回归与覆盖](references/regression.md) |
| 独立复核 | [两轮验收](references/independent-qa.md) |

## 桌面接入

```mermaid
flowchart LR
    K[(私有知识库)] -->|本轮用例| C[协调 Agent]
    C -->|分配和核对| G[专属来宾]
    G --> M[Midscene.js]
    M -->|网页或 Windows| R[本地报告与结果回读]
    R -->|脱敏复核| C
    C -->|已审核用例与摘要| K
```

调度方按[桌面分配协议](references/desktop.md)给每轮分配独立的来宾系统，提供 `QA_DESKTOP_FILE`、`QA_AGENT_ID` 和 `QA_RUN_ID`。Windows 任务视图里的另一个桌面仍可能共享输入。没有专属来宾时，先运行本地自检和项目自带的离线回归。

在 Windows 来宾中由受信启动器运行以下命令。分配、进程或控制权发生变化时，停止本轮操作并重新核对。

```powershell
python -B scripts/desktop.py check windows
```

### 用 ChatGPT 订阅登录

标准入口在已分配、获准使用模型服务的来宾内运行。使用 Node.js 24、Python 3.12 和 Midscene CLI。以下 PowerShell 示例对应 CLI 1.21.2。已安装同版 CLI 时跳过第一条。技能从 CLI 的包目录加载 Web 和 Computer，浏览器由来宾单独提供。

```powershell
npm install --global --ignore-scripts @midscene/cli@1.21.2
$env:QA_MIDSCENE_HOME = Join-Path (npm root --global) '@midscene/cli'
$env:MIDSCENE_MODEL_AUTH_MODE = 'siwc'
$env:MIDSCENE_MODEL_NAME = 'gpt-6-sol'
$env:MIDSCENE_MODEL_FAMILY = 'gpt-6'
```

示例模型需在当前账户可用。先检查当前进程和工作目录，避免其他服务的密钥、模型覆盖项或 `.env` 改变请求去向。使用受信的空目录完成以下操作。已授权时直接执行验证。首次登录时由用户亲自完成浏览器授权，期间暂停录屏和输入。

```powershell
midscene model siwc login 1>$null
if ($LASTEXITCODE -ne 0) { throw '订阅授权未完成' }
midscene model verify *> $null
if ($LASTEXITCODE -ne 0) { throw '模型验证未通过，请检查账户和配置' }
```

登录命令会把访问令牌写入标准输出，保留上面的重定向。授权文件留在来宾自己的用户目录中，禁止从另一台机器复制或提交到仓库。四项模型检查通过后再使用合成样本。测试指令和画面会发送给模型服务，先确认数据范围。这个流程无需启动本地模型。

**订阅和续期**　[官方说明](https://www.midscenejs.com/zh/chatgpt-subscription)给出的访问令牌有效期约为 1 小时。启动器在打开设备前和每个用例步骤前检查授权文件的修改时间。达到 50 分钟时调用官方 CLI 续期，丢弃命令输出，再次核对桌面归属。文件修改时间只是估计值。单个长步骤内发生错误时，先确认上一个动作的实际结果，再决定是否重跑。

**遇到 HTTP 400**　先核对订阅模式、可用模型和配置冲突。只有在怀疑授权失效时才尝试下面的命令。普通 400 也可能来自参数错误。CLI 更新失败时由用户重新授权。登录和验证会受到当前账户权限与套餐限额约束。

```powershell
midscene model siwc refresh *> $null
if ($LASTEXITCODE -ne 0) { throw '订阅续期失败' }
midscene model verify *> $null
if ($LASTEXITCODE -ne 0) { throw '模型验证未通过，请检查账户和配置' }
```

订阅模式下请清除混用的 Midscene API 密钥、模型服务地址和客户端覆盖配置。自行管理运行时时，`QA_MIDSCENE_HOME` 可指向受信的 CLI 包根目录，或包含对应 CLI、Web、Computer 和 Puppeteer 依赖的 npm 前缀。只使用 API 密钥的配置会跳过订阅预检。

### 运行一条用例

协调者按[四类知识与用例](references/knowledge.md#四类知识与用例)导出经审核的 `case.json`。只将本次脱敏用例送入来宾。将 `QA_EVIDENCE_DIR` 指向本轮已存在的私有证据目录，保存在仓库外。回到技能根目录，按目标选一条命令。

```powershell
# Windows 由宿主提供前台目标进程号，开始前核对窗口和构建
node scripts/midscene.mjs windows case.json --pid $targetProcessId

# 网页先将 QA_CHROMIUM 设为浏览器程序的绝对路径
node scripts/midscene.mjs web case.json --url http://127.0.0.1:8000/
```

| 退出码 | 如何判断 |
|---|---|
| 0 | 模型观察与用例相符。继续检查实际数据，例如保存后重开原文件。 |
| 1 | 视觉断言未满足。保留报告，先核对前置状态和失败步骤。 |
| 2 | 本轮未完成。检查分配、焦点、用例、运行时和授权。不要将环境受阻记为产品缺陷。 |

## 知识库

可以在自己的私有库中保存四类知识。原始截图、HTML 和完整复现资料留在本轮私有证据目录。

| 类别 | 保存内容 |
|---|---|
| 项目知识 | 适用的项目、功能、操作前提和测试数据要求 |
| 缺陷知识 | 已审核的问题模式、触发条件与正常对照 |
| 测试知识 | 可复用的自然语言步骤、最终断言和用例编号 |
| 取证知识 | 截图时机、必要的回读和脱敏证据摘要 |

例如，保存功能的用例可以写成下方的 JSON。运行器只接收用例数据。入库时按[用例审核流程](references/knowledge.md#四类知识与用例)单独确认，再用 Q 编号检索。

```json
{
  "title": "保存后保留两段文字",
  "context": "编辑器中已打开一份有两段合成文字的临时文稿副本，已有保存路径",
  "pattern": null,
  "steps": [
    {"act": "在第二段末尾输入蓝色气球四个字"},
    {"act": "保存当前文稿，保持编辑器打开"},
    {"assert": "文稿仍有两段，第二段以蓝色气球结尾"}
  ],
  "capture": "记录保存后的正文，回读文件核对第一段未变且第二段仅追加一次"
}
```

上面的断言只检查当前画面。协调者还要回读文件，再另起一步重开文稿并复核正文。重开导致进程变化时，先重新绑定前台进程。

知识库可选。**首次安装从空库开始**，仓库只提供工具和合成测试。需要跨轮复用经验时，由协调者在持有知识库的机器上执行以下命令。

```sh
node scripts/knowledge-cli.mjs init
node scripts/knowledge-cli.mjs check
```

新库会显示 `patterns: 0`、`runs: 0`。已有有效库时沿用原配置。只把本轮需要的脱敏建议发给执行 Agent，保留原始证据用于本地复查。

| 阶段 | 需要核对的事实 |
| --- | --- |
| 检索 | 用 `begin` 绑定项目、构建和本轮编号。独立验收先封存首轮黑盒观察，再看历史建议。 |
| 记录 | 用 `finish` 提交真正检查过的项目，保留失败、受阻和未测状态。 |
| 核对 | 用 `audit` 验证回执。多个 Agent 并行时先封存本批回执，再统一复核候选。 |
| 复用 | 通过复现和正常对照确认的缺陷，才作为后续测试建议。 |

执行 `begin` 时传入**被测项目的绝对目录**。如果使用 `begin .`，先切换到被测项目目录，避免把结果记在技能仓库名下。详见[按项目记录](references/knowledge.md)和[只有网址或可执行文件时的记录方式](references/product-knowledge.md)。知识库配置保存在 `~/.background-qa/`，网址和 EXE 的本地测试证据使用 `~/.ui-qa/`。新安装默认关闭远程备份。已有用户如果配置过私有同步，入库时会沿用该配置。

## 可选的界面评审交接

只做功能验收时跳过。需要 [app-ui-review](https://github.com/Kiasma1/app-ui-review) 时，协调者核对本轮构建、重开结果和允许分享的附件。在现有 `checks.json` 中填写本轮身份和脱敏观察。下例只展示字段，实际核对后才设 `reviewed`。

```json
{
  "project":"Notes", "build":"v2", "runId":"R2", "reviewed":true,
  "checks":[{"id":"SAVE","frameId":"s0","title":"保存后重开","status":"pass",
    "expect":"两段均保留","actual":"重开后读回两段","evidence":"readback.txt"}]
}
```

```sh
node scripts/export-review.mjs /path/to/checks.json
```

把成功输出的 UTF-8 JSON 保存为同目录的新文件 `handoff.json`，交给评审的 `publish --ui-qa /path/to/handoff.json`。只交接获准的文件，保留相对路径。项目回归可追加同目录的 `run.json`，脚本核对项目、构建、轮次、用例状态与原始尝试。只在有对应画面时填 `frameId`。视觉模型的 observed 或 mismatch 留作观察，未回读填 pending，flaky 转待核并在 detail 中写明原因。

通过和失败都需本轮实际观察和有效的本地附件。脚本在交接时读取附件并记录 SHA-256，若采集时已有摘要，请传入 `sha256` 以核对交接前的变化。评审端再次核对原字节与格式。附件限 16 MiB 以内的静态 PNG、JPEG、WebP、普通文本、日志、Markdown、CSV、JSON 或 JSONL。脱敏后再选用，勿将绝对路径、用户内容或凭据写进可见字段。此命令不启动模型或读写知识库。

## 验收报告

下面是一份**虚构示例**，用来说明怎样区分产品缺陷和测试环境限制。

> **建议暂缓发布。** 在示例构建 `demo-42` 中，取消另存为会清空未保存的第二段正文。
>
> 1. 打开一份临时副本，追加第二段中文，打开“另存为”并取消。
> 2. 预期两段正文仍在编辑区，原文件保持不变。
> 3. 实际第二段消失，磁盘原件摘要不变。两份全新样本均复现，直接保存的对照组通过。
>
> - **证据**　保留取消前后的正文回读、原文件摘要和构建号。
> - **未测**　中文由脚本输入，尚未验证实体键盘和输入法候选窗。

## 常见问题

**可以让多个 Agent 同时测一个版本吗？**

可以。给每个 Agent 分配独立的桌面、工作副本和轮次。先用同一构建核对每份证据，全部回执封存后再统一复核候选。详见[多 Agent 同时测试](references/product-knowledge.md#多-agent-同时测试)。

**没有虚拟机，能先用哪些能力？**

可以运行本地自检、接入现有自动测试、复查报告和检索历史经验。独立桌面不可用时，Agent 会把相关操作列为受阻。

**为什么网页能测，Windows 软件却不能测？**

Linux 来宾可以运行浏览器。Windows 原生窗口、文件选择器和系统快捷键需要 Windows 交互会话。请分别给出两部分的验收结论。

**怎样确认是独立验收？**

验收 Agent 使用独立上下文和新的测试样本，在看到实现与开发结论之前交回第一轮观察。若无法隔离上下文，报告标明自测。

**可以复现失败，但知识库不可用怎么办？**

先保留本轮构建、操作和证据。写入中断时使用同一会话的 `audit`、`retry` 核对，避免重复计数。产品结果与知识库状态分别报告。

## 运行测试套件

```sh
node --test "scripts/*.test.mjs"
python -B -X utf8 -m unittest discover -s tests -p test_desktop.py -v
```

默认套件不调用模型。旧的可选冒烟测试只接受回环地址，使用订阅时保持 `QA_MIDSCENE_SMOKE` 未设置。用 `midscene model verify` 验证订阅连接，再在已分配的来宾内运行一条真实用例。模型连通、离线回归和 Windows 交互分别记录。

## 验证边界

离线测试覆盖项目隔离、用例去重、快照恢复、数据校验、续期异常和接管时停止输入。下面的 Windows 11 沙箱测试使用合成数据，订阅模型为 `gpt-6-sol`，具体模型以账户支持范围为准。

| 样本 | 核对内容 | 视觉判断 |
|---|---|---|
| 原生编辑器 | 保存两行中文、关闭重开、识别不存在的标记、窄窗口设置搜索 | 4/4 |
| Electron 工作台 | 深色、浅色、中文搜索词、重开后的主题、排除虚构弹窗 | 5/5 |

本轮对 7 张应用窗口截图做了 7 次正向和 2 次反向判断。另行核对了保存文件、前台窗口进程和退出码。订阅模型参与视觉判断，界面动作由限定步骤执行。

**运行方式有区别。** 上表使用协调机上的 Midscene.js 和专用沙箱适配器，来宾断网，授权留在协调机。仓库提供的标准 Windows 入口使用来宾内的 Midscene Computer。专用适配器、沙箱镜像、应用包、真实截图与个人知识库均不随仓库分发。标准入口的端到端调度、真实输入法候选、文件对话框、人工接管和全自主规划需要在目标环境另验。步骤报告也不能保证完整回溯最近十秒。
