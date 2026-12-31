# VisualBridge 文档目录

`Doc/KnowledgeBase` 保存已经确定并落地的正式设计、用户手册、接入运维说明和发布契约。新使用者从 [根 README](../../README.md) 与 [安装和快速开始](GettingStarted.md) 进入；路线图、提交说明和 `Doc/Temp` 临时记录不能替代正式资料。

## 安装、使用与接入

- [安装与快速开始](GettingStarted.md)：固定工具链、VSIX 构建、隔离安装验证、样例、Project 发现、激活和任意扩展名路由。
- [Authoring 使用手册](AuthoringUserGuide.md)：Graph、Entity、Structured、Table、Document Browser、Lifecycle、Reference/Refactor、Project Settings、Catalog Browser、冲突恢复和 Restricted Mode。
- [项目接入与运维手册](IntegrationGuide.md)：Catalog、Document Type、任意扩展名、Provider、MCP、锁与 Hash、日志、授权和故障恢复。
- [VS Code Extension README](../../Source/Hosts/VSCode/README.md)：生产 Command ID、4 个 Custom Editor viewType、4 个 View ID、安装和 Host 自动化。
- [Unity 接入手册](UnityIntegrationManual.md)：环境与兼容矩阵、Integration Profile 配置、三领域外置 metadata、MCP 模块导出、四领域 Compile、Runtime Bridge、日志、冲突恢复和 Editor Bridge 使用。
- [外部工程目录布局](ExternalProjectLayout.md)：工具源码/产物与项目配置分离、`externRoot` 配置和 CLI 的 Node.js 运行边界。
- [Unity Package README](../../Packages/com.kyle.visualbridge/README.md)：`com.kyle.visualbridge` 的程序集边界、metadata 标注、外置 metadata、MCP 模块导出与四领域 Compile、Editor Bridge 与 Runtime Bridge、菜单/Unity CLI 入口和边界说明。
- [ActionEditor 外部接入与本地联调方案](ActionEditorExternalIntegration.md)：Unity Package、TypeScript Core、VS Code 扩展、MCP、协议生成物的所有权边界，以及外部链接、本地联调和 Unity 导入边界。
- [Unity Authoring Project](../../UnityProject/README.md)：四类 Authoring 文档、四类 Catalog 和可选 Provider 的维护样例。

## 总体架构与共享平台

- [Architecture 破坏性重构目标架构](Architecture.md)：新实现的六边形分层、契约边界、目录布局、参数约束、测试与发布规则。
- [与现有架构对比](ArchitectureComparison.md)：旧目录职责、结构问题、变化和保留/重写边界。
- [契约与生成闭环](ArchitectureContracts.md)：Schema 唯一源、跨语言生成物、版本和边界校验。
- [宿主组合根](ArchitectureHosts.md)：VS Code、CLI、MCP 的组合根、会话、权限和 Application 接线。
- [Unity 契约适配](ArchitectureUnity.md)：UPM Runtime/Editor 分层、Bridge、Compiler 与生成契约消费。
- [发布目录与旧实现退场](ArchitectureRelease.md)：Products 输出、发布门禁和旧源码删除条件。
- [VisualBridge 架构设计](VisualBridgeArchitecture.md)：索引与总览；平台定位、模块边界、数据所有权、Authoring/Unity 分工和长期演进边界。
  - [核心领域模型与事务](VisualBridgeArchitectureCore.md)：产品定位、核心原则、总体架构、Authoring Project、Document System、Catalog 与 Reference System。
  - [Authoring、编辑器与扩展机制](VisualBridgeArchitectureAuthoring.md)：编辑器原语、VS Code 基础插件、Extension System 与安全边界。
  - [宿主集成与边界决策](VisualBridgeArchitectureIntegration.md)：Unity 集成与 Bridge 边界、AI/MCP、平台仓库结构、开发方案、关键风险与已确定决策。
- [Unity Editor 接入架构](UnityIntegrationArchitecture.md)：索引与总览；UPM Package、C# wire/data bags、外置 metadata、MCP 模块导出、派生编译、Editor Bridge 与 Runtime Bridge 的冻结设计与落地记录（阶段 A/B/D 已关闭）。
  - [C# 契约与离线 Catalog/Compile](UnityIntegrationArchitectureContracts.md)：首期范围、冻结交接面、Package 边界、C# contract、Profile、Field 映射、三域外置 metadata、MCP 模块导出、四域 Compile 与领域扩展记录。
- [C# Metadata 架构与交付](CSharpMetadataArchitecture.md)：C# Attribute 来源、metadata-only 扫描、统一类型模型、四域 Provider、确定性输出、Module Builder、目标工程布局和发布安装。
  - [Editor Bridge 与冻结决策](UnityIntegrationArchitectureEditorBridge.md)：Editor Bridge spike/冻结设计、Unity Adapter API 决策、命令与验证层级、已冻结与待关闭决策。
  - [Runtime Bridge 与 Graph 执行观察](UnityIntegrationArchitectureRuntime.md)：Runtime 产物形态、实例发现、Runtime Bridge 协议、DAP 检查适配器与 Graph 执行过程可视化。
- [VS Code Host](VSCodeHost.md)：激活、Project Registry、Custom Editor 路由、Webview epoch、保存/冲突、诊断、Trust，以及 Bridge 与调试注册的激活期接线。
- [工程模块隔离验收](ProjectModuleIsolation.md) 记录了双工程、跨宿主、版本切换与独立领域的回归结果和限制。
- [模块系统](ModuleSystem.md)：领域模块的 bundle 形态、Project 声明、授权与装载、构建与 SDK 升级、故障定位与 `module.*` 错误码表。
- [目标项目模块编译架构](TargetProjectModuleBuildArchitecture.md)：内置模块源码、Module SDK、可交付 Builder、构建期项目扩展、最终 Bundle，以及 VS Code/MCP/Unity 的交付边界。
- [调试架构](DebugArchitecture.md)：接口式调试契约、生成器、消息格式、宿主消费层、录制与回看边界、扩展方式，以及累积的已知限制与取舍。
- [Form Field Editor](FormFieldEditor.md)：跨 Graph、Entity、Structured、Table 的共享字段语义、React 控件、Reference Bridge 和提交边界。
- [Authoring 编辑器共享 UI](AuthoringEditorUi.md)：内置 Webview 的主题 Token、公共 Shell/布局/图标、属性密度、Graph 与属性面板视觉边界。
- [Project Settings 与 Catalog Browser](ProjectCatalogManagement.md)：Project File、文件归属、Project Operation、Catalog 来源 Hash/过期状态和只读 Browser。
- [Document Browser V1](DocumentBrowser.md)：统一语义树、搜索、创建、全量校验、物理来源、引用和错误入口。
- [Workspace Index 与大工程编辑性能](WorkspaceIndexPerformance.md)：不可变增量快照、刷新取消、Reference/Provider 缓存、稳定分页和 Table 虚拟化。

## 领域文档与编辑器

- [Graph Semantic Model](GraphSemanticModel.md)：Graph V3 的稳定身份、Graph Type、连接、typed subgraph、Catalog 和安全替换。
- [VS Code Graph Editor](VSCodeGraphEditor.md)：当前 Graph V3 Webview、画布交互、字段、Clipboard、Undo/Redo 和保存行为。
- [Entity / Component 编辑模型](EntityComponentModel.md)：Entity V1、Component、共享字段、项目自定义后缀和 VS Code/MCP 契约。
- [Structured Config V1](StructuredConfigModel.md)：Project 唯一类型绑定、共享字段、确定性 JSON 和 VS Code/MCP 原子编辑。
- [Table Semantic Model V1](TableSemanticModel.md)：Table Catalog、CSV/XLSX Codec、分表、去重、保存、回滚和表格能力限制。
- [ActionEditor FlowGraph 迁移设计](FlowGraphMigration.md)：旧节点声明到 Graph Catalog V4 的功能对照、Unity 导出约束与迁移边界。

## Reference、Lifecycle 与事务

- [Reference System](ReferenceSystem.md)：四个内置 Reference Provider、自定义 Provider、选择/解析/诊断和精确跳转。
- [Project Refactoring](ProjectRefactoring.md)：稳定 Reference Value 重命名、影响预览、四领域适配和多文件事务。
- [Document Lifecycle](DocumentLifecycle.md)：Create/Copy/Move/Safe Delete 的 strict preview/apply、引用闭包和物理 mutation。
- [Project Transaction](ProjectTransaction.md)：Project 锁、SHA-256 前置条件、journal、阶段化提交、条件回滚和人工恢复。

## Provider、MCP 与协议

- [Project Provider](ProjectProvider.md)：stdio JSON-RPC、Reference/Validator、分页快照、Trust、MCP allowlist、进程生命周期和故障处理。
- [VisualBridge MCP Server](VisualBridgeMcp.md)：八个稳定工具、发现、查询、Operation、Lifecycle、Refactor、Runtime 检查、并发控制和原子写入。
- [工具与扩展目录迁移方案](ToolingAndExtensionMigrationPlan.md)：已完成的 `Src`、`Extensions`、统一 MCP Host 和独立 SDK、模块产品目录迁移方案。
- [VisualBridge 协议契约](ProtocolContracts.md)：17 份平台与扩展 Schema/manifest 单一事实源、TypeScript/C# 四个生成产物、版本、Hash、Cursor、状态、错误和生成一致性。

## 附录（契约与决策记录）

五份附录中，**附录 A–D 是规范性契约**（协议、调试、消费、模块平台），**附录 E 是决策记录**；章节编号（A.1–E.5）被代码注释直接引用，不得改号。附录与实现冲突时，以**修订后的契约**与 `Source/Contracts/Schema` 为准并修正对应文档；决策记录只解释“为什么这样设计”，不单独作为实现依据。

- [附录 A · 线上协议契约](Contracts/Appendix-A-Protocol.md)：6 字节帧头与 CRC16、通道与消息表、握手字段与拒绝层级、二进制载荷与 type 码表、语义消息与 `dropped` 计数、错误码、发现记录、配置默认值、队列与筛选。
- [附录 B · Unity 调试契约](Contracts/Appendix-B-DebugContract.md)：特性、枚举与宏边界、`VisualBridgeDebug` 静态 API、实例与槽位、编码器接口、生成器产物、查询运行期与错误码。
- [附录 C · VS Code 消费契约](Contracts/Appendix-C-Consumption.md)：数据源与传输接口、归一化记录、实例与包络不变式、容量淘汰与游标、路由与消费者、`.vbdrec` 容器、面板规范、契约解析。
- [附录 D · 模块平台契约](Contracts/Appendix-D-ModulePlatform.md)：Project File、bundle 形态与装载、注册契约与 facet 职责、调试 facet、会话控制器与 effect、授权与工程布局。
- [附录 E · 决策记录](Contracts/Appendix-E-Decisions.md)：工程与模块、调试契约、传输与连接、展示与消费的决策依据，以及已否决/延后的备选。

## 验证、发布与路线图

- [Release Quality](ReleaseQuality.md)：Node/npm/依赖锁定、GitHub Release 工作流、真实 VSIX 激活、空缓存复现、依赖本机 Unity Editor 的两个端到端门槛、私有分发边界和正式样例。
- [测试工程目录与门禁](TestingArchitecture.md)：测试代码、共享夹具、Unity EditMode、Extension Host、E2E 与人工诊断工具的目录职责和整理规则。
- [大工程确定性验证与性能报告](LargeProjectValidation.md)：确定性语料生成、correctness/benchmark profile 和报告解释。
- [Unity 接入前文档完整性矩阵](DocumentationCompleteness.md)：功能、设计、流程图、使用手册、Schema/Manifest 和自动验证的最终审计入口。
- [C# Metadata 全链路验证记录](CSharpMetadataValidation.md)：T15 的验证矩阵、命令结果、发布 Hash、Unity Editor 环境限制和文档清理复核。
- [Backlog](Backlog.md)：八项未完成、待方案冻结或延期能力的当前状态、范围边界、验收标准、未实施原因与决策日期。
- [Unity Graph 执行过程调试接入指南](UnityGraphExecutionDebug.md)：游戏侧引擎事件转发、稳定 ID 映射规则、采集门面 API 与适配器示例。

## 历史归档

以下路线图已完成并归档。知识库根目录保留简短入口页，完整历史内容位于 `Doc/KnowledgeBase/Archive/`。

- [Unity 接入前开发任务清单](PreUnityDevelopmentRoadmap.md)：原路径入口；完整内容见 [Archive/PreUnityDevelopmentRoadmap.md](Archive/PreUnityDevelopmentRoadmap.md)。
- [Unity Editor 接入任务清单](UnityIntegrationRoadmap.md)：原路径入口；完整内容见 [Archive/UnityIntegrationRoadmap.md](Archive/UnityIntegrationRoadmap.md)。
- [Unity 领域扩展与 Runtime 接入任务清单](UnityDomainAndRuntimeRoadmap.md)：原路径入口；完整内容见 [Archive/UnityDomainAndRuntimeRoadmap.md](Archive/UnityDomainAndRuntimeRoadmap.md)。

开发过程中的设计草稿、实施计划和任务文档统一放在 `Doc/Temp`。任务完成后必须删除对应临时文档；需要长期保留的结论应整理进本知识库。文档目录新增或删除文件时，文档门禁会要求本索引同步更新。

## Runtime Config CLI 迁移状态

当前工程运行时配置导出由 MCP Host、目标项目 `mcp.js` 中的 export 工具和 `ModuleExportSerializer` 负责。工程使用 `Config` 与 `VisualBridge` 两层布局。`Config/VisualBridge.vbproject` 通过 `externRoot` 定位三份 Artifact。每个模块声明 `formatId`、`outputRoot` 和 `extension`，其中 `outputRoot` 相对 `Config` 且不能越界。

共享类型 metadata 位于 `VisualBridge/Meta/types`，模块 metadata 位于 `VisualBridge/Generated/Meta/modules/<moduleId>`，bundle 位于 `VisualBridge/Generated`。顶层 `typeMetadata` 以工程根为基准，`modules[].typeMetadata[].path` 相对于 `externRoot` 解析。metadata 不进入 bundle。Table 导出以完整 `TableDocument` 语义处理 CSV family 和完整 XLSX 工作簿，并保留 partition、row key、dedup policy 与顺序。

VS Code 监听工程声明的 `externRoot`。默认静默窗口为 10 秒，也可配置为 30 秒。事件持续到来会持续延期，系统不设置最大等待时间。稳定快照需要两次文件清单、大小和 hash 一致。校验失败时保留最后一个有效 generation，状态标记为 invalid，暂停依赖新 metadata 的写入。

Unity Compiler 只消费项目提供的 Catalog、外置 metadata 和 CLI 产物。

## 三产物发布

模块系统的正式契约使用三产物结构和 MCP Host 动态工具注册。

\n