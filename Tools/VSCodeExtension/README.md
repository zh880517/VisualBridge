# VisualBridge VS Code Extension

本包是 VisualBridge 的 VS Code Host Adapter。扩展只在本地工作区发现并验证 `Config/VisualBridge.vbproject` 后建立 Project 功能；Graph、Entity、Structured 和 Table 的 Parser、Catalog、Operation、Validator、Reference 与 Serializer 来自共享 Core 与各领域模块（`Modules/*.vbmodule.js`），不在 Extension Host 中复制领域规则。

当前 VSIX 是私有 `UNLICENSED` 产物，不通过 Marketplace 分发。Unity 侧的离线领域链（Structured/Entity/Graph Catalog 生成，Structured/Entity/Graph/Table 编译产物生成与检查）、最小 Editor Bridge 与 Runtime Bridge 服务器已在 Unity Package 中实现；本扩展宿主承载 Editor Bridge 服务器（本机 NDJSON，open/reveal），并通过 Runtime Bridge 协议枚举/连接 Runtime 实例（快照、租约、Source 映射），Graph 执行观察经同一条连接的统一调试通道（ch1）。Debug 面为 `visualbridge-runtime` DAP 只检查适配器（attach 型：单伪线程、文档快照变量树与漂移信息），能力声明如实为空：不支持断点/单步/求值——这是 VB-UX-11 冻结的设计边界，项目方已明确不做断点，Graph 执行过程只观察不中断；执行实例的实时跟踪与时间轴回放在 Graph 编辑器页内完成，不经 DAP。

目标项目不保存 VSIX。正式安装从 GitHub Release 清单获取 VSIX 资产：

```text
https://github.com/zh880517/VisualBridge/releases/latest/download/visualbridge-release.json
```

下载 `assets` 中 `kind` 为 `vsix` 的 `url`，再执行 `code --install-extension <下载的VSIX> --force`。VSIX 安装在用户级 VS Code 扩展目录，项目只引用 `Config/VisualBridge.vbproject` 和 `externRoot` 指向的模块 bundle。CLI/MCP 需要 Node.js `26.13.1`。

## 安装与首次使用

完整流程见 [安装与快速开始](../../Doc/GettingStarted.md)。从仓库根目录构建并执行隔离包验证：

```powershell
nvm use 26.13.1
npm ci
npm run package:vscode
npm run test:vscode:cli
```

`test:vscode:cli` 使用临时 User Data 和 Extensions 目录，不修改用户现有 VS Code 配置。实际安装到当前配置可运行 **Extensions: Install from VSIX...**，或：

```powershell
code --install-extension .\Tools\VSCodeExtension\artifacts\visualbridge.vsix --force
```

安装后打开 [`Samples/PreUnityAuthoring`](../../Samples/PreUnityAuthoring/README.md)。`workspaceContains:**/VisualBridge.vbproject` 在工作区出现固定文件名时触发扩展激活；只有 Project File 严格解析和工作区校验成功后，才创建可用 ProjectContext 并在 **VisualBridge / Documents** 与 **VisualBridge / Catalogs** 中显示内容。

## Project 与文件路由

Project File 的 `documentTypes[].editor` 是可扩展的稳定 Adapter ID，Project Schema 与 Core 接受任意合法值。VS Code 按工程文件 URI 和 editor 查找 `modules[]` 装载的实现。每个工程可使用独立版本，同一模块也能提供多个 editor。不可用的 editor 进入通用只读 Document Shell，显示 Project、Document Type、Adapter ID、路径和可安全预览的文本源码，但没有领域编辑、Catalog 语义、语义索引、Reference 或 Lifecycle。MCP Project API 会把这类声明保留为 `adapterAvailable: false`，需要领域 Adapter 的 MCP 操作不可用。稳定 `id` 表示项目业务子类，`include` / `exclude` 拥有文件归属；扩展名不是类型判别器。

Manifest 的默认 `visualbridge.documentEditor` selector 包含 `.vbgraph`、`.vbentity` 和 `.vbconfig`，但这些只是静态便利入口，文件仍必须被 Project Registry 唯一匹配到一个声明的稳定 `editor` ID。项目自定义后缀使用 **VisualBridge: Open Document**、Documents 视图或工作区级 `workbench.editorAssociations`；已注册 ID 进入对应领域编辑器，未注册 ID 进入通用只读 Shell。`.csv`、`.xlsx` 等通用格式不会通过用户级关联被 VisualBridge 全局强制接管；Table 使用可选的通配 Custom Editor，并在打开后验证 Project 归属。

## 公开生产 Command ID

下表与 `package.json` 的 `contributes.commands` 一一对应。`visualbridge.test.*` 只在非 Production Extension Host 注册，不属于 manifest 或公开用户接口。

| Command ID | Manifest 标题 | 入口与用途 |
| --- | --- | --- |
| `visualbridge.refreshProjects` | VisualBridge: Refresh Projects | 重新发现并验证工作区 Project。 |
| `visualbridge.openDocument` | VisualBridge: Open Document | 按 Project Registry 打开 Explorer/URI 指向的语义文档。 |
| `visualbridge.openProjectSettings` | VisualBridge: Open Project Settings | 打开有效 Project File 的结构化 Settings Editor。 |
| `visualbridge.reloadModules` | VisualBridge: Reload Modules | 为选中的受信任本地工程重新装载模块。存在未保存的编辑时，可选择保存后重载或稍后处理。 |
| `visualbridge.createGraphDocument` | VisualBridge: Create Graph Document | 创建 Graph 文档。 |
| `visualbridge.createEntityDocument` | VisualBridge: Create Entity Document | 创建 Entity 文档。 |
| `visualbridge.createStructuredDocument` | VisualBridge: Create Structured Config | 创建 Structured Config。 |
| `visualbridge.createTableDocument` | VisualBridge: Create Table Document | 创建 CSV-compatible 或 XLSX Table。 |
| `visualbridge.createDocument` | VisualBridge: Create Document | 按工程列出具有创建能力的 Document Type，选择后通过 Lifecycle 新建。 |
| `visualbridge.safeDeleteElement` | VisualBridge: Safe Delete Element | 由领域编辑器携带结构化目标发起元素 Safe Delete；不接受无目标的手工删除。 |
| `visualbridge.manageUnsavedDocuments` | VisualBridge: Show Unsaved Documents | 聚焦 Unsaved Documents 视图；Lifecycle 的 workspaceDirty 报错也可直接打开。 |
| `visualbridge.unsavedDocuments.refresh` | Refresh Unsaved Documents | 刷新未保存文档视图。 |
| `visualbridge.unsavedDocuments.saveAll` | Save All Unsaved Documents | 全部保存未保存的 VisualBridge 文档。 |
| `visualbridge.unsavedDocuments.discardAll` | Discard All Unsaved Changes | 确认后放弃全部未保存改动。 |
| `visualbridge.documentBrowser.refresh` | Refresh Documents | 刷新 Documents 语义索引。 |
| `visualbridge.documentBrowser.search` | Search Documents | 搜索标题、ID、路径、诊断和引用。 |
| `visualbridge.documentBrowser.validateAll` | Validate All Documents | 完整校验并发布 Problems。 |
| `visualbridge.documentBrowser.open` | Open Document | 打开 Document Browser 当前节点。 |
| `visualbridge.documentBrowser.create` | Create Document | 在当前 Document Type 下创建。 |
| `visualbridge.documentBrowser.copy` | Copy Document (Remap Stable IDs) | 预览并复制完整 Document，同时 remap 稳定身份。 |
| `visualbridge.documentBrowser.renamePath` | Rename Path (Keep Stable IDs) | 只改变物理路径，保留稳定身份与引用值。 |
| `visualbridge.documentBrowser.move` | Move Document (Keep Stable IDs) | 移动完整物理 source manifest。 |
| `visualbridge.documentBrowser.safeDelete` | Safe Delete Document | 拒绝存在闭包外入站引用的文档删除。 |
| `visualbridge.documentBrowser.showProblems` | 查看 Problems | 展开并聚焦当前文件的 Problems 详情。 |
| `visualbridge.documentBrowser.showReferences` | 查看 References | 展开并聚焦当前文件的 References 详情。 |
| `visualbridge.documentBrowser.copyProblem` | 复制问题详情 | 从问题项右键菜单复制中文问题、文件、位置和代码。 |
| `visualbridge.documentBrowser.revealReference` | Reveal Reference | 跳转唯一解析的 Reference 目标。 |
| `visualbridge.documentBrowser.renameReferenceTarget` | Rename Reference Target | 预览并原子重命名目标稳定值及全部入站引用。 |
| `visualbridge.catalogBrowser.refresh` | Refresh Catalogs | 重新加载 Catalog Registry 与来源状态。 |
| `visualbridge.catalogBrowser.open` | Open Catalog | 以只读检查用途打开物理 Catalog 文本。 |
| `visualbridge.openDebugPanel` | VisualBridge: Open Debug Panel | 打开独立 Debug 面板（实时数据、开关与 F5 录制按钮）。 |
| `visualbridge.openDebugRecording` | VisualBridge: Open Debug Recording | 选择 `.vbdrec` 文件并切入回看（离线重放，不连 Unity）。 |

## View ID 与 Custom Editor viewType

### Activity Bar View

| View ID | 显示名 | 作用 |
| --- | --- | --- |
| `visualbridge.documents` | Documents | 按 Project / Document Type 显示叶子文件、Problems/References 计数和 Lifecycle 入口。 |
| `visualbridge.catalogs` | Catalogs | 只读 Registry、类型、alias、Hash、stale 状态和诊断。 |
| `visualbridge.documentDetails` | Problems / References | 显示 Documents 当前选中文件的中文 Problems 和合并后的 Outgoing/Incoming References。 |
| `visualbridge.unsavedDocuments` | Unsaved Documents | 常驻列出已编辑未保存的 VisualBridge 文档：Project Registry 匹配的语义文档、Project 标记与 Catalog 元数据，以及 Table 自定义编辑器；标题实时显示未保存数量，标题栏提供全部保存、放弃全部改动（模态确认）和刷新，点击条目按类型显式路由到对应 Custom Editor。 |

四个 View 都位于 `visualbridge` Activity Bar container；详情 View 可独立折叠，点击文件行后的 Problems/References 图标会重新展开并聚焦对应分组。

### Custom Editor

| viewType | Manifest priority | selector / 用途 |
| --- | --- | --- |
| `visualbridge.projectSettingsEditor` | `default` | `Config/VisualBridge.vbproject` 的 Project Settings。 |
| `visualbridge.documentEditor` | `default` | `.vbgraph`、`.vbentity`、`.vbconfig` 的便利入口；已注册文本 Adapter 进入领域会话，未注册稳定 ID 进入通用只读 Shell。 |
| `visualbridge.documentEditor.option` | `option` | 任意扩展名的可选文本 Document 入口，沿用同一 Adapter/Shell 路由。 |
| `visualbridge.tableEditor` | `option` | 多源文档的兼容入口，根据已授权 editor 声明的 `semantic.storage: "sources"` 路由。 |

## 当前编辑能力

- Graph V3 / Graph Catalog V4：React Flow 受控画布、Graph Type、数量与连接限制、typed subgraph、动态端口、公开接口、节点安全替换、内联字段、多选、Copy/Paste/Duplicate、MiniMap、Reference 定位与外部修改冲突提示；连接 Runtime 后可在执行调试页面选择执行实例、实时高亮当前执行节点与数据边取值，并按事件或帧回放执行时间轴。
- Entity V1 / Entity Catalog V1：根字段、有序 Component 卡片、搜索添加、启用、拖动、复制、Safe Delete、共享递归 Form/Reference 和外部修改冲突提示。
- Structured Config V1：Project 唯一类型绑定、完整递归字段、Reference、确定性 JSON、Undo/Redo 和外部修改冲突提示。
- Table V1 / Table Catalog V1：CSV family、XLSX、稳定记录列表虚拟化、搜索、共享 Form、行操作、Reference、完整 physical manifest Hash 和阶段化保存。
- 未注册稳定 Adapter ID：通用只读 Document Shell，只显示匹配元数据、原因和可安全预览的文本源码，不建立领域会话、语义索引或 Lifecycle 能力。
- Project Settings：Document Root/Type、glob、Catalog、Table Layout、Provider 的结构化 Operation 与 WorkspaceEdit。
- Document Browser / Catalog Browser：统一索引、Problems、Reference、Refactor、Lifecycle 和 Catalog 来源状态。

实际操作步骤、Table 限制和冲突恢复见 [Authoring 使用手册](../../Doc/AuthoringUserGuide.md)。领域和宿主正式设计从 [文档目录](../../Doc/README.md) 进入。

## Trust、诊断与日志

扩展声明 `untrustedWorkspaces.supported=true` 和 `virtualWorkspaces.supported=false`。Restricted Mode 可检查 Project File，领域文档仅显示只读 Shell，不装载模块、不运行模块 Catalog 解析器，也不启动 Project Provider。授予 Trust 后，本地工程的 `modules[]` 以受信任的进程内代码执行，`VB_SKIP_MODULES=1` 可跳过模块装载。Provider 是当前用户权限下的受信任 `.mjs` 工程代码，只在 Workspace Trust 允许时以独立子进程运行；它只能通过 V2 协议增加 Reference/Validator，不能增加写 Operation。

- Project、Catalog、Document、Reference 和 Provider 诊断发布到 VS Code **Problems**。
- Project/Index 刷新、Provider stderr/结构化生命周期、Lifecycle、Refactor 和事务摘要写入 **Output / VisualBridge**。
- Provider 声明、Trust、日志和故障处理见 [Project Provider V2](../../Doc/ProjectProvider.md)。

## 开发环境

使用仓库固定的 Node.js `26.13.1` 和 npm `11.20.0`。从根目录执行：

```powershell
nvm use 26.13.1
npm ci
npm run check
npm run build
```

构建后在 VS Code 打开仓库根目录并按 `F5` 启动 Extension Development Host。修改 Project File 后可运行 **VisualBridge: Refresh Projects**。

## 自动化宿主与打包测试

真实 Extension Host 套件：

```powershell
npm run test:vscode:host
```

Runner 使用官方 `@vscode/test-electron` 和固定 VS Code `1.105.1`，把 `TestData` 复制到唯一临时工作区，并隔离 User Data/Extensions。它验证自动激活、Project 发现、manifest 的全部公开命令（由 `contributes.commands` 决定）与运行时注册的 `visualbridge.revealReference`、默认 Graph 和项目自定义 Entity/Structured/Table 路由、Project Settings、Catalog/Document Browser、Trusted/Restricted Provider 与 Provider 校验缓存、语义索引增量刷新与取消、隐藏 Webview 重新握手、定位请求、Lifecycle、Refactor、Table 多 panel、CSV family 原子保存与回滚、XLSX 无关状态保留、Editor Bridge 发现记录与握手/open/reveal、Runtime 只检查调试会话（实例枚举、租约、快照变量树与漂移）、Debug 面板状态机（开关与 welcome/回滚、实例光标与粒度、关闭重开缓存、暂停不丢记录、录制回看）、模块 debug facet（选项重读与分类回退）以及与 Schema/Unity 校验器共享的 parity fixture，不修改跟踪样例或用户 VS Code 配置。失败默认保留临时目录并输出路径；`VISUALBRIDGE_CLEAN_FAILED_TEST=1` 可要求失败后清理。

打包后的 VSIX 单独验证：

```powershell
npm run test:vscode:cli
```

该命令检查精确 `kyl.visualbridge` 身份/版本、Extension entry、全部 manifest JSON Schema、icon、Project Settings 的 Webview JS/CSS 和宿主 bundle 的依赖边界（四域 Webview 资源由工程模块分发），拒绝测试文件、打包脚本和 source map 泄漏，然后通过固定 VS Code runtime 证明安装包能够从 `workspaceContains` 激活、调用注册命令并打开 Graph Custom Editor。CLI 安装成功不等同于所有交互通过；领域 Operation 和页面行为仍由 Core/Editor/Host 自动化分别验证。

## Runtime Config CLI 迁移状态

当前工程运行时配置导出由 Node CLI 和模块 `Export Facet` 负责。工程使用三层布局 `Config`、`VBExtern`、`VBSource`。`Config/VisualBridge.vbproject` 通过 `externRoot` 定位外置运行产物。每个模块声明 `formatId`、`outputRoot` 和 `extension`，其中 `outputRoot` 相对 `Config` 且不能越界。

共享类型 metadata 位于 `VBExtern/Meta/types`，模块 metadata 位于 `VBExtern/Meta/modules`，bundle 位于 `VBExtern/Modules`。metadata 不进入 bundle。Table 导出以完整 `TableDocument` 语义处理 CSV family 和完整 XLSX 工作簿，并保留 partition、row key、dedup policy 与顺序。

VS Code 监听工程声明的 `externRoot`。默认静默窗口为 10 秒，也可配置为 30 秒。事件持续到来会持续延期，系统不设置最大等待时间。稳定快照需要两次文件清单、大小和 hash 一致。校验失败时保留最后一个有效 generation，状态标记为 invalid，暂停依赖新 metadata 的写入。

Unity ConfigExport、Catalog Exporter、Unity 配置导出 CLI 和 NDJSON 导出协议已移除。Unity 保留 Compiler 对外置 metadata 和 CLI 产物的消费能力。