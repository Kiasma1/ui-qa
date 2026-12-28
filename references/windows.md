# Windows 专属桌面

只在调度方分配给本轮 Agent 的 Windows 10 或 11 交互会话内运行客户端、启动器、服务和被测程序。用独立测试用户与合成资料，关闭共享剪贴板和宿主文件重定向。Windows 任务视图的多个桌面、Ubuntu 容器和 WSL 转调宿主均不满足条件。项目只允许离屏时沿用项目脚本。

## 绑定与启动

1. 在来宾系统中按[统一入口](../SKILL.md)核对分配信息。运行 `python -B scripts/desktop.py check windows`。无有效分配时保留未测项，继续可用的非交互回归。
2. 使用来宾的 Python 和可信 PATH 中的 `uvx`。启动器让 [uvx](https://docs.astral.sh/uv/guides/tools/#requesting-specific-versions) 使用 Python 3.14 和 [Windows-MCP 0.9.1](https://pypi.org/project/windows-mcp/0.9.1/)。首次可能下载运行时和依赖，在获准联网的来宾镜像中准备缓存。缺少依赖时仅报告该项受阻。不要执行 `windows-mcp install`，它会注册登录任务。
3. 将下例路径换成来宾内的可信绝对路径，仅向该 Agent 本轮的 MCP 客户端提供。由调度方传入 `QA_DESKTOP_FILE`、`QA_AGENT_ID`、`QA_RUN_ID`，不在配置中自填分配信息。若客户端默认过滤环境变量，需在本轮启动配置中显式透传这三项，否则即使终端检查成功，MCP 启动器仍会拒绝运行。首次启动可把客户端握手超时设为 120 秒。启动器通过标准输入输出通信，关闭匿名遥测，不监听网络端口。

```json
{
  "mcpServers": {
    "qa-windows": {
      "command": "C:\\Python314\\python.exe",
      "args": ["-I", "-B", "C:\\Agent\\ui-qa\\scripts\\windows_mcp_launcher.py"]
    }
  }
}
```

## 一轮操作

- 客户端完成 `initialize` 和 `notifications/initialized` 后核对 `tools/list` 与实时参数。预期仅有 `ControlStatus`、`Snapshot`、`Screenshot`、`Click`、`Type`、`Scroll`、`Move`、`Shortcut`、`Wait`、`WaitFor`。被测程序由来宾内的受信测试入口启动。
- 先读 `ControlStatus {}`，仅在 `enabled` 为真且状态为 `ready` 或本轮 `ai` 时继续。用 `Snapshot {"use_vision":false}` 核对活动窗口与合成样本。需要画面时使用 `Screenshot` 的 `region` 指定授权矩形。授权外内容可能可见时停止取景。
- 逐条发送动作。例如最新快照中输入框编号为 8，可用 `Type {"label":8,"text":"QA-01","clear":false,"press_enter":false}`。它会自行点击输入框。重新取快照确认结果，再用最新按钮编号执行 `Click`。每次动作前重核控制权和目标，等待上一条完成。对保存、取消或撤销，用重开后的内容验证。注入中文只计文本输入，原生输入法单独验收。
- 用户接管、失焦、状态异常或失联时停止输入，等待明确交还。等待和结束前调用 `ControlStatus {"release":true}`，断开本轮连接。启动器每次转发前复核分配，空闲时约每 250 毫秒再查一次。分配撤销、过期或更换后断开，已送达的操作可能完成，重试前先回读。调度方负责环境隔离、断开与急停，[服务的控制提示](https://github.com/CursorTouch/Windows-MCP#desktop-control)仅用于协助接管。

## 自检

从技能根运行 `python -I -B scripts/windows_mcp_launcher.py --help` 和 `python -B tests/test_windows_mcp.py -v`。后者使用临时协议模拟器，覆盖启动参数、未分配、工具缺失、会话更换、空闲撤销和标准输入输出。真实服务启动会安装本轮输入钩子并启动控制提示层，握手和实际点击只在已分配的 Windows 来宾中验证。
