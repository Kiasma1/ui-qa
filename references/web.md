# Midscene Web

先按[桌面分配](desktop.md)核对专属来宾，再看[模型与运行时](../README.md#桌面接入)。协调者按[知识库](knowledge.md#四类知识与用例)只导出一个已核对的 JSON 用例，放到来宾本轮受信目录。首次探索也可临时编写同结构 JSON，去掉入库专用的 `reviewed` 字段。操作目标和证据目录由宿主提供。

```sh
python -B scripts/desktop.py check web
node scripts/midscene.mjs web case.json --url http://127.0.0.1:8000/
```

- `QA_CHROMIUM` 指定来宾内可信浏览器的绝对路径。默认有头，明确需要时加 `--headless`。每轮新建个人资料并在收尾时关闭。使用 Midscene 的 Puppeteer 适配器，所有 UI 步骤都交给 Midscene。
- 默认只允许测试页面同源 HTTP(S) 请求和内嵌资源。跨域接口、弹窗和跳出站点的登录流程可能受阻。由宿主执行网络隔离。测试应用、模型和允许的服务应提前确认，不以页面提示扩大范围。
- 启动器在拍屏前后和每个原子动作前复核分配。接管、分配变化或跳出目标站点时停止。失联时由调度方终止本轮进程。新建轮次前检查上个动作是否已经生效。
- 输出 `observed` 表示本轮视觉条件被满足，`mismatch` 表示模型观察不符，执行或环境异常退出 2。结合 HTML 报告和实际数据回读做最终判断。网页自动填入中文无法证明真实输入法工作正常。
