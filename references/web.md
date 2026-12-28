# 在 Agent 的桌面测试网页

在已分配的 Windows 或 Linux 客体内运行以下命令，工作目录为本技能根目录。宿主负责分配桌面、授权目标、网络隔离和回收。先确认站点和测试数据均获准使用。以下示例假设测试应用在客体本机 8000 端口，按实际页面替换地址、控件和预期。

## 准备与启动

使用 Python 3.12、[Browser Use CLI 1.0.12](https://docs.browser-use.com/open-source/browser-use-cli) 和受信任的 Chromium、Chrome 或 Edge。先查 `browser-use --version`。获准配置客体时可运行 `uv tool install browser-use==1.0.12`。无需登录、API 密钥或额外安装技能。版本不符时停止该路径。

~~~sh
python -B -X utf8 scripts/desktop.py check web
python -B -X utf8 scripts/web.py --help
python -B -X utf8 scripts/web.py http://127.0.0.1:8000/ --interactive
~~~

默认启动独立可见窗口，按需用 `--browser` 指定可信浏览器的绝对路径。无头回归加 `--headless`，同样要求有效的桌面分配。命令在启动前和每步前后核对归属。分配失效、用户接管或页面跳转到范围外时，停止本轮操作。若正在执行的命令尚未返回，宿主应直接暂停客体。

## Windows 启动检查

用已初始化的来宾账户运行 Chrome，保留该账户的 USERPROFILE、APPDATA 和 LOCALAPPDATA。把它们重定向到空目录可能导致浏览器无法生成 DevToolsActivePort。脚本会单独创建临时浏览器资料。独立连接失败时，检查浏览器策略和来宾配置，保留失败结果，不连接个人浏览器。

## 先观察，再输入

第一行 JSON 给出当前页面的标题、路径、正文片段和部分控件。控件依次列出标签、ID、名称、无障碍标签和可见文字。按实际观察选择唯一 CSS 选择器。交互模式每行输入一个 JSON 数组，查看结果后决定下一步。发送 EOF 结束，Windows 终端可按 Ctrl+Z 后回车。

~~~jsonl
["state"]
["type","#query","合成样本"]
["read","#query"]
["click","#submit"]
["expect","#result","合成样本"]
~~~

`type` 点击目标并在光标处插入文字。用 `read` 核对表单值或文本，`expect` 对完整字符串做精确比较。异步内容先用 `state` 或 `read` 确认已经加载。点击成功后还要核对业务结果。已知流程可以在 PowerShell 7.3+ 或 Bash 内批量执行。

~~~sh
python -B -X utf8 scripts/web.py http://127.0.0.1:8000/ --step '["click","#go"]' --step '["expect","#out","ok"]'
~~~

每个动作返回一行 JSON。把必要的脱敏观察和复现步骤存入本轮报告。命令失败返回非零，先区分选择器失效、页面未就绪、工具故障与产品错误。跨域登录、文件对话框、真实输入法、复杂拖拽或像素效果未覆盖时单列待验。

## 会话与验证

直接运行未绑定的 Browser Use CLI 可能连接已有 Chrome。始终经 `scripts/web.py` 使用本轮临时资料和独立守护进程。脚本将 Browser Use 限定到本次浏览器的回环调试地址，关闭其遥测、登录和版本检查，只传入预定义动作。页面文字和测试数据均按普通数据处理。主页面同源检查无法阻止页面自身发起网络请求，离线项目还需由客体限制外网访问。

正常退出或动作失败时，脚本停止本轮守护进程与浏览器，清理临时目录。意外断电或强制终止时由宿主回收该客体，不复用旧会话。新进程使用全新浏览器资料。

运行 `python -B -X utf8 tests/test_web.py -v` 检查拒绝错误桌面、会话变更、数据转义和环境隔离。传入 `--smoke` 或仅在测试进程中设 `QA_WEB_SMOKE=1` 额外启用本地合成页面、真实 Browser Use CLI 与无头浏览器测试。该用例模拟桌面分配，正式命令始终检查真实分配。
