# VisualBridge Unity Package

`com.kyle.visualbridge` 为 Unity 6000.7 及兼容版本提供 C# Metadata、外置 Catalog 校验、四域离线 Compile、Editor Bridge 与 Play 模式 Runtime Bridge。开发宿主固定为 Unity 6000.7.1f1。

- 版本：`0.1.0`（私有 `UNLICENSED`）
- Unity：`6000.7`，验证宿主为 `6000.7.1f1`
- 依赖：`com.unity.nuget.newtonsoft-json` `3.2.2`、`com.unity.pipeline` `1.0.1`

## 程序集边界

| 程序集 | 平台 | 职责 |
| --- | --- | --- |
| `VisualBridge.Runtime` | 全平台、noEngineReferences | Metadata Attribute、Runtime Bridge、编译产物只读加载和 Graph 执行采集门面。 |
| `VisualBridge.Editor` | Editor only | Integration Profile、外置 Catalog 校验、Structured / Entity / Table / Graph Compiler、Editor Bridge、Runtime Bridge Play 模式宿主和 Unity CLI 脚本入口。 |
| `VisualBridge.Debug` | 全平台、noEngineReferences | 调试契约、编码和查询模型。 |
| `VisualBridge.Debug.Bridge` | 全平台 | Runtime Bridge 与调试通道的连接实现。 |

EditMode 测试统一放在开发宿主的 [`UnityProject/Assets/VisualBridgePackageTests`](../../UnityProject/Assets/VisualBridgePackageTests) 中，不进入 UPM 包。自动化通过 Unity CLI Pipeline 命令运行，临时检查脚本写入系统临时目录，不进入 Unity `Assets`。

## Authoring Project 与 Catalog

Unity 工程通过 `ProjectSettings/VisualBridgeIntegration.json` 指向一个工程内的 `Config/VisualBridge.vbproject`。Project File 使用顶层 `externRoot` 指向外置工具根目录，模块的 `entry` 相对于 `externRoot`。

Catalog 是项目提供的外部输入。`catalogExports[]` 只登记 Catalog 路径、Catalog ID 和 Structured/Entity Compiler 所需的 assembly-qualified 类型名闭包。Unity 读取并验证这些文件，不生成、改写或修复 Catalog。Catalog 生产由 Authoring 工具和项目自己的流程负责。

## Compile

菜单入口只包括以下 Compiler 操作：

- **Tools / VisualBridge / Generate Structured Compiled Data**
- **Tools / VisualBridge / Check Structured Compiled Data**
- **Tools / VisualBridge / Generate Entity Compiled Data**
- **Tools / VisualBridge / Check Entity Compiled Data**
- **Tools / VisualBridge / Generate Table Compiled Data**
- **Tools / VisualBridge / Check Table Compiled Data**
- **Tools / VisualBridge / Generate Graph Compiled Data**
- **Tools / VisualBridge / Check Graph Compiled Data**

Compiler 读取 Project、Catalog 和 Authoring 文档，输出到 `Library/VisualBridge/Compiled`。Generate 写入确定性 JSON、Source Mapping 和 manifest。Check 只比较并报告 drift。失败不会破坏上一次有效产物。

Unity Compiler 不启动 Node CLI，也不执行模块 bundle。Node CLI 负责模块 `Export Facet` 的运行时配置导出，两条流程共享 Project File、Catalog 和 Authoring 输入，但输出目录和消费方由各自流程决定。

## Editor Bridge

VS Code 侧安装 VisualBridge VSIX 并打开包含 `Config/VisualBridge.vbproject` 的工作区。Unity 菜单 **Tools / VisualBridge / Editor Bridge / Open in VS Code…** 发送 open/reveal 请求。它不会写 Authoring、Catalog 或 Compile 产物。

## Runtime Bridge

Play 模式由 Editor 宿主启动 Runtime Bridge。服务提供编译产物快照、产物变更事件、调试租约和 Source 映射。Graph 执行观察通过统一调试通道发送。远程设备连接和断点式 Debug 不在当前范围。

## 验证

EditMode 测试位于 `UnityProject/Assets/VisualBridgePackageTests/Editor/`。完整验证命令见[仓库 README](../../README.md)与[Unity 接入手册](../../Doc/KnowledgeBase/UnityIntegrationManual.md)。

## 边界

Authoring Document 和项目提供的 Catalog 是权威输入。Unity Compiler 只写 `Library/VisualBridge/Compiled`。Catalog、编译产物、索引、缓存和映射都可以删除后重建。独立 Player 构建期产物拷贝、远程连接、Table XLSX 编译和独立产品 CLI 仍未纳入当前版本。
