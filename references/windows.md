# Midscene Computer

先按[桌面分配](desktop.md)确认独立 Windows 交互会话和[模型与运行时](../README.md#桌面接入)。用专属测试账号打开测试副本，核实应用、构建、临时文件和前台进程。仅在允许采集的专属屏幕上运行，关闭其他应用和敏感通知。

```powershell
python -B scripts/desktop.py check windows
node scripts/midscene.mjs windows case.json --pid $targetProcessId
```

由宿主或受信启动流程提供目标 PID。用例格式与[网页](web.md)相同。通过 `@midscene/computer` 连接来宾主显示器。每次截图前后和每个原子动作之前核对分配与系统前台进程。失焦、权限变化或跨进程对话框会中止本轮。先核对对话框及授权，再单独执行后续用例。不要自行提权或切换到宿主桌面。

PID 核对不能识别同一进程中的不同窗口。每次只保留一个目标实例，核对窗口标题和初始状态。剪贴板粘贴、直接按键、真实输入法组词与候选框分别记录。保存后检查文件并重开，取消后比对原值。报告只保存在本轮本地证据目录，复核后按[知识库流程](knowledge.md)提交脱敏结论。
