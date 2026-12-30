# VisualBridge Unity Package 使用手册

这组文档面向安装了 `com.kyle.visualbridge` 的目标 Unity 工程。它们可以脱离 VisualBridge 源码仓库单独阅读。工具链页面位于 `Project Settings / VisualBridge`，Unity 菜单入口位于 `Tools / VisualBridge`。

## 快速入口

- 新工程接入请阅读 [GettingStarted.md](GettingStarted.md)
- 使用与扩展请阅读 [ExtensionGuide.md](ExtensionGuide.md)
- 设置页面和路径规则请阅读 [ProjectSettings.md](ProjectSettings.md)
- SDK、模块和 VSIX 管理请阅读 [ToolchainManagement.md](ToolchainManagement.md)
- 升级失败恢复请阅读 [UpgradeAndRollback.md](UpgradeAndRollback.md)
- C# Metadata 约定请阅读 [CSharpMetadata.md](CSharpMetadata.md)
- Authoring Project 约定请阅读 [AuthoringProject.md](AuthoringProject.md)
- Editor Bridge 和 Runtime Bridge 请分别阅读 [EditorBridge.md](EditorBridge.md) 与 [RuntimeBridge.md](RuntimeBridge.md)
- 故障排查请阅读 [Troubleshooting.md](Troubleshooting.md)

当前支持 Structured、Entity、Graph、Table 的离线 Compile、VS Code Editor Bridge 的 open/reveal，以及 Play 模式 Runtime Bridge 的快照、事件、租约和 Source 映射。Catalog 由项目外部流程提供，Unity 只读取和校验。远程设备连接、Table XLSX Unity 编译和独立 Player 产物接线仍未纳入当前版本。
