# VisualBridge Unity Package

`com.kyle.visualbridge` 为 Unity 6000.7 及兼容版本提供 VisualBridge 的 C# Metadata、外置 Catalog 校验、离线 Compile、Editor Bridge 与 Play 模式 Runtime Bridge。开发宿主固定为 Unity 6000.7.1f1。工具链页面位于 `Project Settings / VisualBridge`。

## 快速入口

- 新工程接入请阅读 [GettingStarted.md](GettingStarted.md)
- 设置页面和路径规则请阅读 [ProjectSettings.md](ProjectSettings.md)
- SDK、模块和 VSIX 管理请阅读 [ToolchainManagement.md](ToolchainManagement.md)
- 升级失败恢复请阅读 [UpgradeAndRollback.md](UpgradeAndRollback.md)
- C# Metadata 约定请阅读 [CSharpMetadata.md](CSharpMetadata.md)
- Authoring Project 约定请阅读 [AuthoringProject.md](AuthoringProject.md)
- Editor Bridge 和 Runtime Bridge 请分别阅读 [EditorBridge.md](EditorBridge.md) 与 [RuntimeBridge.md](RuntimeBridge.md)
- 故障排查请阅读 [Troubleshooting.md](Troubleshooting.md)

当前支持 Structured、Entity、Graph、Table 的离线 Compile、VS Code Editor Bridge 的 open/reveal，以及 Play 模式 Runtime Bridge 的快照、事件、租约和 Source 映射。Catalog 由项目外部流程提供，Unity 只读取和校验。远程设备连接、Table XLSX Unity 编译和独立 Player 产物接线仍未纳入当前版本。
