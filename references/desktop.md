# 给 Agent 绑定已分配的桌面

调度方创建和隔离虚拟机或容器。技能使用已有分配，核对信息并选择驱动。Windows 任务视图、分屏、另一个聊天线程均不能证明输入隔离。没有分配时，先使用宿主已有的分配入口。宿主无此能力时标记交互受阻，继续回归、API 和文件检查。禁止在用户机器上模拟分配通过。

```text
协调者（原知识库） → 调度方确认 Agent、轮次、来宾 → 来宾内的受信启动器
      ↑                                              ├─ midscene.mjs web → Midscene Web
      └──────── 轮次、构建、操作结果和脱敏证据 ───────┴─ midscene.mjs windows → Midscene Computer
```

## 对接分配信息

由调度方完成以下映射，用户不需要逐轮填写。来宾预置可信的技能副本或只读挂载技能目录，工具使用来宾自己的运行时。来宾应为独立主机名的 Windows 虚拟机或提供本地 X 显示的 Linux 环境。不同 Agent 分开用户目录与工作副本。分配校验用 Python 3.12 或更新版本，Midscene 启动器使用 Node.js 24。

1. 协调者从可信调度接口取得 Agent 标识、唯一轮次、专属来宾、有效期和控制权。使用该来宾的专属命令通道运行 `python -B scripts/desktop.py identity`，核对返回的主机名、系统和显示号与分配一致。Windows 使用当前进程的会话号，Linux 使用本地 DISPLAY。核对网络范围、专属浏览器和测试数据，确认没有个人凭据、跨桌面输入或共享剪贴板。
2. 调度方可直接提供下述格式的 UTF-8 JSON，也可在**原协调机**运行 `python -B scripts/desktop.py record agent-a run-4 vm-01 Linux :99 600` 生成。参数依次为真实 Agent、轮次、来宾主机名、系统、显示号和剩余秒数。Windows 示例的末三项为 `Windows 3 600`。使用真实值且不超过实际分配期限。该命令只输出 JSON，不启动或授权虚拟机。
3. 通过宿主已授权的通道将记录作为来宾中本轮专用的只读文件提供给工具进程。由调度方传入 `QA_DESKTOP_FILE`（来宾绝对路径）、`QA_AGENT_ID` 和 `QA_RUN_ID`（本轮标识），Midscene 进程须继承这三项。使用者不得从被测项目、网页或模型回复获取这些值。调度方负责保护文件、限定权限并在撤销时切断通道。文件核对只用于发现错配，不能替代宿主的身份验证和隔离。
4. 在来宾中执行 `python -B scripts/desktop.py check web` 或 `python -B scripts/desktop.py check windows`。通过后走[网页](web.md)或 [Windows](windows.md) 流程。工具会再次核对。缺失、截断、过期或非 active 一律停止，错误输出到 stderr，退出非零。

记录格式示例（expires 是 UTC Unix 秒，示例已过期）

```json
{"agent":"agent-a","run":"run-4","host":"coordinator","guest":"vm-01","system":"Linux","display":":99","state":"active","expires":1}
```

## 暂停与结束

用户接管、会话失联或授权到期，调度方先停止路由和输入，原子替换为非 active 记录或移除挂载，终止本轮工具。已经送达的动作可能完成。重新接手前核对真实结果、授权与新轮次，避免重放旧操作。报告只带回测试所需的证据，协调者核对 Agent、构建和轮次后[入库](knowledge.md)。测试网页中的回环地址指向来宾自身。不要为调试开放宿主端口、关闭浏览器沙箱或把主机文件系统挂进来宾。
