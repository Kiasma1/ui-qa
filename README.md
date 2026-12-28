# UI QA

**让 AI Agent 在自己的虚拟桌面上测试网页和 Windows 软件。**

[Browser Use CLI](references/web.md) 负责网页操作，[Windows-MCP](references/windows.md) 负责桌面交互。Agent 保存后会重开文件，取消操作后会比对原件，并把这些结果写进验收报告。

[快速开始](#快速开始) · [桌面接入](#桌面接入) · [知识库](#知识库) · [验收报告](#验收报告) · [常见问题](#常见问题)

例如，你刚修复了一个编辑器的保存问题。把下面这段发给支持 Agent Skills 的助手。

> 用 `$ui-qa` 验收这次保存修复。在你的专属桌面新建一份临时文稿，输入两段中文，保存后关闭并重开。再验证取消另存为不会改动原件。只用合成数据，先报告问题，保留复现步骤。

Agent 会核对重开后的正文、取消前后的文件摘要，并说明哪些环节没有实际验证。你可以继续使用自己的键盘和鼠标。

**使用前提**　交互测试需要运行平台为 Agent 分配隔离桌面。UI QA 负责核对分配、驱动界面和检查结果。没有可用桌面时，Agent 继续获准的非交互测试，把界面步骤列为受阻。安装技能不会自动创建虚拟机，也不会授予用户桌面的控制权。

## 快速开始

### 1. 安装技能

以 Codex 的用户级技能目录为例。在 PowerShell 或 Bash 运行以下命令。已有同名目录时先检查本地修改。

```sh
git clone https://github.com/Kiasma1/ui-qa.git "$HOME/.agents/skills/ui-qa"
cd "$HOME/.agents/skills/ui-qa"
```

打开一个新会话，输入 `$ui-qa`。其他支持 Agent Skills 的工具可将整个目录放到该工具的技能目录，入口是 [SKILL.md](SKILL.md)。下方终端命令默认在仓库根目录运行。

### 2. 先做一次本地自检

推荐使用 Python 3.12 和 Node.js 24。默认不打开浏览器、不接管桌面，也不需要 GitHub 账号。Linux 上如果解释器名为 `python3`，把示例中的 `python` 换成 `python3`。

```sh
python -B -X utf8 -m unittest discover -s tests -v
node --test scripts/knowledge.test.mjs
```

第一条检查桌面归属、网页动作和 Windows-MCP 通信，真实浏览器用例默认跳过。第二条在临时用户目录中演练检索、写入、重试和恢复。预期看到 Python 输出 `OK`，Node 输出 `fail 0`。

<details>
<summary>用真实浏览器试一次中文输入、点击与结果回读（可选）</summary>

安装 [Browser Use CLI](https://docs.browser-use.com/open-source/browser-use-cli) 和 Chromium、Chrome 或 Edge。下方安装命令需要 [uv](https://docs.astral.sh/uv/)。已有工具时先用 `browser-use --version` 确认版本。

```sh
uv tool install browser-use==1.0.12
```

先确认 `browser-use` 在 PATH 中。测试会查找 PATH 中的 Chromium、Chrome、Edge 以及 Windows 常见安装位置。非标准路径可在正式网页测试中用 `--browser` 指定。

```sh
python -B -X utf8 tests/test_web.py --smoke -v
```

页面只监听本机回环地址。测试创建临时浏览器配置，在无头窗口输入“中文”、点击按钮，并断言结果完全一致。该用例模拟桌面分配，只验证浏览器链路。正式任务仍需通过桌面检查。

</details>

### 3. 按任务选择工具

| 要验收什么 | 运行位置和依赖 | 具体操作 |
| --- | --- | --- |
| 网页、表单、浏览器应用 | Agent 的 Linux 或 Windows 桌面，Python 3.12、Browser Use CLI 1.0.12、Chromium 系浏览器 | [网页测试](references/web.md) |
| Windows 应用、文件对话框、快捷键 | 独立 Windows 10/11 来宾，`uvx` 使用 Python 3.14 启动 Windows-MCP 0.9.1 | [Windows 测试](references/windows.md) |
| 历史缺陷复测、自动回归 | 协调机上的 Node.js 24 和项目已有测试入口 | [回归与覆盖](references/regression.md) |
| 多 Agent 独立验收 | 每位验收者有独立上下文、测试副本和证据目录 | [两轮验收](references/independent-qa.md) |

## 桌面接入

```mermaid
flowchart LR
    C["协调 Agent"] -->|分派测试任务| S["桌面调度系统"]
    S --> A["Agent A · Browser Use CLI"]
    S --> B["Agent B · Windows-MCP"]
    A -->|页面状态、结果回读| R["核对构建和证据"]
    B -->|窗口状态、文件回读| R
    R --> H["验收报告"]
    R --> K[("本地 QA 知识库")]
    K -->|已复核的历史问题| C
```

**调度系统提供隔离，技能检查归属。** 一台机器上的两个聊天窗口或 Windows 任务视图里的两个桌面，不能证明键鼠和剪贴板已经隔离。若你只想先体验工具，请运行上面的本地自检。

1. 在分配给 Agent 的虚拟机或容器里部署技能和对应工具。协调者通过可信通道**在来宾内**运行 `python -B scripts/desktop.py identity`，核对来宾主机名、系统和显示号。Linux 正式测试即使用 `--headless` 也需要本地 X 显示。
2. 调度方可在**协调机**用 `desktop.py record` 生成已有分配的记录。通过可信通道向来宾提供只读分配文件，并传入 `QA_DESKTOP_FILE`、`QA_AGENT_ID`、`QA_RUN_ID`。文件格式、有效期和撤销方式见[桌面分配协议](references/desktop.md)。
3. 在来宾中执行对应的检查命令。缺少分配、分配过期或会话不符时，保留受阻原因，停止界面操作。

**网页示例**　假设测试应用在来宾的 8000 端口运行，操作前先观察页面。

```sh
python -B scripts/desktop.py check web
python -B -X utf8 scripts/web.py http://127.0.0.1:8000/ --interactive
```

若返回的页面包含唯一的 `#query`、`#submit`、`#result`，可以逐行输入以下动作。根据回读决定下一步，最后发送 EOF 退出。

```jsonl
["type","#query","测试订单"]
["read","#query"]
["click","#submit"]
["expect","#result","测试订单"]
```

**注意日志隐私**　终端会显示页面路径、部分正文、控件文本和完整的字段回读值。只用合成数据，分享前先检查并脱敏。

网页驱动使用本轮临时浏览器资料和专属调试地址。主页面同源检查无法限制页面发出的全部请求，需要离线时请在来宾侧限制网络。

**Windows 示例**　先运行 `python -B scripts/desktop.py check windows`。在来宾内将[启动器](references/windows.md)接入该 Agent 的 MCP 客户端。通过 `ControlStatus` 确认控制权，再用 `Snapshot` 查找窗口和控件。每次操作后重新观察，保存类任务要重开文件验证。用户接管、分配撤销或失联时停止操作。

## 知识库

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

在仓库根目录运行。Node 测试使用合成记录，Windows-MCP 测试用本地模拟服务检查握手和撤销行为。

```sh
node --test "scripts/*.test.mjs"
python -B -X utf8 -m unittest discover -s tests -v
```

若要同时验证真实浏览器，另跑快速开始中的 `--smoke` 命令。测试不会启动 Windows-MCP 真机服务。

## 验证边界

自动测试覆盖了桌面错配与撤销、网页动作、Windows-MCP 模拟通信、回归选择、知识库回执与中断恢复。真实浏览器自检覆盖无头 Chrome 的输入、点击和结果回读。部署后仍应在目标环境验证调度系统、可见窗口操作、Windows-MCP 的真实接管和断线行为。

工具来源见 [Browser Use](https://github.com/browser-use/browser-use) · [Windows-MCP](https://github.com/CursorTouch/Windows-MCP)
