# VS Code Host

## 文档定位

本文记录 `Source/Hosts/VSCode` 当前已落地的宿主行为：激活、Project Registry、Custom Editor 路由、Webview 生命周期、保存/冲突、诊断、Workspace Trust，以及 Editor Bridge Server、Runtime Bridge 客户端与 `visualbridge-runtime` 调试注册在激活期的接线（协议语义与接入步骤由 Unity 侧文档承载）。领域格式与 Operation 仍由 Core 和 `Modules/**` 的领域模块拥有；本 Host 只把它们接入 VS Code API。

共享字段控件见 [`FormFieldEditor.md`](FormFieldEditor.md)，多文件写入与恢复见 [`ProjectTransaction.md`](ProjectTransaction.md)。

## 激活与公开入口

扩展在工作区包含 `Config/VisualBridge.vbproject` 时激活。激活过程创建 Project Registry、Project Provider Service、Workspace Document Index、Reference Service、Reference Refactor、Document Lifecycle、通用文本编辑器、多源 CustomDocument Provider、Project Settings Provider，以及 Documents、Catalogs、Problems / References、Unsaved Documents 四棵 Tree View；随后启动供 Unity Editor 连接的本地 Editor Bridge Server（Windows 命名管道与 loopback TCP，按窗口发布带 token 的发现记录并心跳，用 Project Registry 与文档索引应答 open/reveal 请求），创建连接 Runtime 实例的 Runtime Bridge 客户端服务，并为 manifest 的 `visualbridge-runtime` attach 型调试注册 configuration provider 与 inline 适配器工厂（只检查会话：单伪线程、文档快照变量树与漂移信息，不支持断点/单步/求值）。Runtime 实例发现、Runtime Bridge 协议与 Graph 执行过程可视化的冻结设计见 [`UnityIntegrationArchitecture.md`](UnityIntegrationArchitecture.md)，Editor Bridge / Runtime Bridge 的接入与验证步骤见 [`UnityIntegrationManual.md`](UnityIntegrationManual.md)；本文只记录它们在宿主激活期的接线。服务、provider、watcher、diagnostic collection、Bridge 服务端、调试注册和命令都进入扩展订阅统一释放。

manifest 当前公开 4 个 Custom Editor view type：

| View type | 载体与用途 |
| --- | --- |
| `visualbridge.projectSettingsEditor` | Project File 的 TextDocument 编辑器 |
| `visualbridge.documentEditor` | 默认 Graph/Entity/Structured 文本文档入口 |
| `visualbridge.documentEditor.option` | 项目自定义后缀使用的显式打开入口 |
| `visualbridge.tableEditor` | 多源 CustomDocument 入口，沿用 Table 的历史 ID |

`visualbridge.documentEditor` 与 `.option` 使用同一个 Provider。VS Code 根据静态文件关联打开入口，实际路由由所属工程的 `documentTypes[].editor` 和已装载模块的 `semantic.storage` 决定。`text` 使用 TextDocument，`sources` 使用 CustomDocument。一个逻辑文档可以拥有多个物理源，如多文件 CSV 或单个 XLSX。所有 view 都允许同一文档打开多个编辑器实例，并设置 `retainContextWhenHidden: false`。

四棵 Tree View 是 `visualbridge.documents`、`visualbridge.catalogs`、`visualbridge.documentDetails` 和 `visualbridge.unsavedDocuments`；Unsaved Documents 常驻列出全部已编辑未保存的 VisualBridge 文档（语义文档、Project 元数据/Catalog、Table 编辑器），标题实时显示未保存数量，点击条目按类型显式路由到 Custom Editor（语义文档走可选文档编辑器并按 Registry 进入领域会话或只读 Shell，Table 走表格编辑器，Project 标记与 Catalog 走 default 解析），标题栏提供全部保存与放弃所有改动按钮，并随文本编辑、保存、打开/关闭与 Table 编辑器状态自动刷新。Documents 中的文件是叶子节点，文件名后直接显示 Problems 与 References 图标和数量；选择文件会让同层级、可折叠的 `visualbridge.documentDetails` 显示该文件的两组扁平详情。文件行的两个内联图标可展开并聚焦对应分组，Problems 使用中文说明，问题项右键可复制中文详情。用户命令面由 `Source/Hosts/VSCode/package.json` 的 `contributes.commands` 决定（本文不重复计数，完整清单见 [`Source/Hosts/VSCode/README.md`](../../Source/Hosts/VSCode/README.md) 的 Command ID 表）：Project 刷新/打开、Project Settings、模块重载、四类文档创建、通用创建、元素安全删除、未保存文档管理（聚焦 Unsaved Documents 视图，另含该视图的刷新、全部保存、放弃所有改动三个按钮命令；Lifecycle 的 `lifecycle.workspaceDirty` 报错也可直接打开）；Document Browser 的刷新、搜索、全量校验、打开、创建、复制、重命名路径、移动、安全删除、显示 Problems、显示 References、复制问题详情、揭示引用和重命名引用目标；Catalog Browser 的刷新与打开。`visualbridge.test.*` 内部测试命令只在非 Production Extension Host 注册，不计入公开命令面；另有引用跳转命令 `visualbridge.revealReference` 由扩展激活代码在运行时注册、不进入 manifest，也不出现在命令面板，只供工作区引用服务、Document Browser 与 Editor Bridge Server 的跳转流程内部调用。

## Project Registry 与编辑器路由

```mermaid
flowchart TD
    Activate["workspaceContains Config/VisualBridge.vbproject"] --> Discover["find Config/VisualBridge.vbproject"]
    Discover --> Parse["UTF-8 decode and parse"]
    Parse --> Validate["validate root, ids, globs, catalogs, providers and paths"]
    Validate --> Registry["ordered Project Registry"]
    Registry --> Match["normalize project-relative path"]
    Match --> Unique{"exactly one Document Type?"}
    Unique -->|no| Reject["diagnostic / no editor route"]
    Unique -->|yes| Resolve["按工程文件 URI 和 editor 查找模块"]
    Resolve --> Storage{"semantic.storage"}
    Storage -->|text| Text["TextDocument 和独立面板会话"]
    Storage -->|sources| Multi["CustomDocument 和多源事务"]
    Resolve -->|不可用| Unknown["只读 Shell"]
```

Registry 使用文件 watcher 监听 Project File 的创建、修改和删除，并合并短时间内的重复事件。每次刷新重新发现并解析工程，拒绝无效 UTF-8、无效 Project、重复 `projectId`、Document Type 归属歧义、Catalog 编辑器冲突、越界/不可用路径和逃出根目录的 canonical path。多个 Project 嵌套时按根路径从具体到宽泛排序，使最近工程边界优先。

Host 根据规范相对路径、`documentRoots`、`include` 和 `exclude` 查找唯一匹配的 Document Type。会话、Catalog、引用服务、索引和重构共用该工程的注册表。同名 editor 可以在各工程使用不同 bundle，同一模块也可以在同一工程贡献多个 editor。业务 `projectId` 只负责从跨进程请求定位到工程。注册表以 Project File 的 URI 区分工程。

**VisualBridge: Create Document** 逐工程列出具有 `create` 能力的 Document Type。历史命令预选模块，仍需保留工程和类型。`presentation.displayName`、`presentation.icon` 与 `presentation.createTitle` 分别控制显示名、主题图标与保存对话框标题。未提供时，Host 使用已有 Webview 标题或 editor ID、通用文件图标与默认创建标题。选择过程中如注册表已替换，须重新选择。生命周期预览提交前还会检查工程代次和源文件基线。

### 模块更新和未保存的编辑

扩展监听工程声明的三份 Artifact 创建、修改和删除。实际字节变化后先提示，确认之前继续使用原有会话和语义。选择稍后时，可用 **VisualBridge: Reload Modules**（`visualbridge.reloadModules`）对指定的受信任本地工程重新装载。未更新的其他工程保持原会话。重载采用以下规则。

- 该工程有未保存的文本文档或多源编辑时，可保存后重载或稍后处理。多个面板共享同一个文档，只需保存一次。取消、保存失败、保存期间再次编辑或仍有写入在途时，保留当前模块和草稿。多份文档依次保存，各自遵守原有冲突检查和事务边界。
- 新注册表发布后，文本面板用原 TextDocument 重新建立会话，重新握手。干净的多源面板按原分栏重新打开，从磁盘构造新 CustomDocument。旧会话的待投递定位、异步状态和引用不能写回新一代。
- 若强制失效（例如撤回授权）发生时仍有多源草稿，保留面板和内存草稿，暂停旧模块的编辑。请勿直接关闭未保存的面板。未授权时不能继续调用该模块序列化源文件。恢复相同的工程声明和模块字节后可再次保存，宿主在新会话中核对原始源文件清单与每份基线 Hash，再通过 Project Transaction 写入。

## Webview ready、token 与 epoch

Webview 的 `ready` 不是可跨生命周期复用的布尔值。每个 panel 使用 Host 生成的 token 和单调递增 epoch：

```mermaid
sequenceDiagram
    participant View as Webview
    participant Host as Extension Host
    View->>Host: ready proposal without token
    Host->>Host: begin token and increment epoch
    Host-->>View: requestReady(token)
    View->>Host: ready(token)
    Host->>Host: verify token and captured epoch
    Host-->>View: authoritative state
    Host->>Host: mark ready only after delivery
    View->>Host: operation(token)
    Host->>Host: verify token, epoch and document version
```

除首次 ready proposal 外，所有 Webview 上行消息都必须携带当前 token。Host 在任何异步工作前捕获 epoch/文档版本，并在准备写入前再次复核；旧页面、旧 picker、旧 Operation 或已释放 panel 的消息不能落到新会话。`postMessage` 通过安全包装处理已释放 Webview，并把投递失败当作未送达，而不是未捕获异常。

panel 隐藏时 Host 使当前 epoch/token 失效并把 reveal mailbox 标为不可用；再次可见时建立新 token 并重新握手。由于 `retainContextWhenHidden` 为 false，Host 同时支持页面仍存活和页面已重建两种情况，不依赖 Webview 私有内存恢复权威状态。

引用跳转先校验工程、相对路径和 Document Type 归属。仅含文档身份的目标直接打开。元素目标完整交给该工程 editor 的 `reveal.readTarget`，不支持或无效的目标会返回错误。未加载时只显示只读 Shell。宿主根据 `semantic.storage` 选择接收面板，通过 `reveal.createMailbox` 暂存请求，用模块登记的消息类型投递并等待 Webview ACK。隐藏期间等待握手，多源文档在多个 panel 间只保留最新请求，在接收者关闭时由其他 panel 接手。

## 文本文档：Undo/Redo、保存和外部冲突

Graph、Entity 和 Structured 使用 `CustomTextEditorProvider` 连接 `vscode.TextDocument`。一次 Webview Operation 经 Core 应用和序列化后，以单次 `WorkspaceEdit.replace` 写回完整文本。由此 dirty 状态、Save、Undo 和 Redo 都属于 VS Code 文本文档模型；会话监听 `onDidChangeTextDocument`，在 Undo/Redo 后重新解析并向 Webview 发送带 `historyAction` 的权威状态。

每个会话记录磁盘基线 Hash。Operation 真正应用前会读取当前磁盘并处理外部变化：文档未脏时可以重新载入新基线；文档已脏时必须由用户选择覆盖外部内容、放弃本地内容并重新载入，或取消。未选择时不写入，不静默覆盖，也不在 stale token/version 后自动重复 Operation。

同一 URI 的多个 panel 各自拥有 token/epoch 和诊断快照，但共享 VS Code TextDocument。任何 panel 产生的 WorkspaceEdit 都会通过 TextDocument change 事件刷新其他 panel。诊断按 owner 聚合：释放一个 panel 只移除该 owner 的快照，最后一个 owner 释放时才清理 URI 的编辑器诊断，避免 split editor 互相清空 Problems。

Project Settings 同样建立在 TextDocument/WorkspaceEdit 上，并使用相同的 ready/token/epoch 原则；它的合法字段、路径归属和冲突行为由 [`ProjectCatalogManagement.md`](ProjectCatalogManagement.md) 定义。

## Table CustomDocument：编辑、保存、备份和冲突

Table 使用 `CustomEditorProvider<TableCustomDocument>`，内存语义模型是 VS Code dirty 状态的当前内容。每个成功的 Table Operation 发出 `onDidChangeCustomDocument` edit event，并携带以 before/after 快照实现的 `undo` 与 `redo` 回调。多个 panel 共享同一 CustomDocument 和编辑历史。

保存时 Host 从当前模型确定性渲染全部物理 source，复核每个 source 的基线 Hash/存在性，再通过 Project Transaction 一次提交。CSV family 的多个分表必须作为一个逻辑保存单元；XLSX 以原始 workbook bytes 为 carrier 修改目标 worksheet，保留不属于目标表格语义的 workbook 内容。任一冲突都不允许先写一部分 source。

`saveCustomDocumentAs`、`revertCustomDocument` 和 `backupCustomDocument` 均由 Provider 实现。backup 是 Host 私有恢复载体，记录逻辑文档所需的物理 source bytes；从 `backupId` 打开时恢复未保存状态。backup 不是 Authoring 格式，也不能替代保存时对当前磁盘基线的检查。

检测到外部 source 改变时，Table Operation 会被拒绝，保存事务也会以“未写入任何 source”的冲突失败；用户必须通过 Revert/重新打开从磁盘恢复后再编辑。当前 Table 保存没有静默合并或强制覆盖分支。已提交但后续索引刷新失败与提交前失败是不同结果：前者不得声称“未应用”，也不得自动重复物理写入，只能报告内容已提交而刷新失败并允许安全刷新。

## Diagnostics、Problems 与 Output

激活时建立四个 Diagnostic Collection：

- `visualbridge-project`：Project File、工程边界与声明错误。
- `visualbridge-document`：当前编辑文档和 Table 诊断。
- `visualbridge-workspace`：Workspace Index、跨文档引用与全量校验。
- `visualbridge-catalog`：Catalog 解析、冲突和来源状态。

所有 collection 直接进入 VS Code Problems。刷新或 owner 变化必须以当前完整快照替换对应 URI 的诊断；项目移除、文档关闭或最后 owner 释放时清理其诊断，不能让旧问题长期残留。Document Browser 的 Validate All 会刷新 Workspace Index，并可引导用户打开 Problems；Catalog Browser 和 Project Registry 分别维护自己的 collection。

名为 `VisualBridge` 的 log Output Channel 记录激活、Project、Provider、Index、编辑器、事务和恢复信息。日志用于解释行为和保留错误上下文；可操作错误仍应通过诊断或 VS Code notification 呈现，不能要求用户只查日志。

## Workspace Trust 与运行边界

Restricted Mode 允许发现和检查 Project File。领域模块仅在 Workspace Trust 已授予、根目录为本地 `file` URI 且未设置 `VB_SKIP_MODULES=1` 时装载。缺失、未授权或装载失败的 editor 退到禁用脚本的只读 Shell，只显示静态元数据、原因和可确认是纯文本的源码。无法确认的二进制源不作文本预览。授予 Trust 后重新解析工程与模块，已打开的只读 Shell 可切回真实编辑器。

模块是受信任的进程内代码，工程隔离限定实现的归属，无法隔离系统权限。Project Provider 使用独立的授权和生命周期，只在受信任的本地工程用独立 Node 子进程执行声明的 `.mjs`，通过 Provider 扩展校验与引用能力。两类授权互不替代。更多说明见[模块系统](ModuleSystem.md)和[项目 Provider](ProjectProvider.md)。

扩展明确不支持 virtual workspace。Lifecycle、Table 多来源写入、Project Transaction 和 provider 都以本地文件系统语义为前提；Remote/Web 场景不能从单文件读取成功推断为受支持。

## 验证边界

Host 自动化使用固定 VS Code `1.105.1` 的隔离 Extension Development Host，工作区由 `Tools/TestSupport/fixtures` 复制，不能修改仓库样例或用户配置。VSIX 验收还需在隔离的 User Data 与 Extensions 目录安装并确认实际激活；仅打包成功或 CLI 报告安装成功，不证明 Webview、资源或命令路由有效。

当前仓库固定 Node.js `26.13.1` 和 npm `11.20.0`。开发、Host 测试和 provider/MCP 运行应使用该基线，不能把更宽松的本机 Node 范围当成发布契约。

## Runtime Config CLI 迁移状态

当前工程运行时配置导出由 MCP Host、目标项目 `mcp.js` 中的 export 工具和 `ModuleExportSerializer` 负责。工程使用 `Config` 与 `VisualBridge` 两层布局。`Config/VisualBridge.vbproject` 通过 `externRoot` 定位三份 Artifact。每个模块声明 `formatId`、`outputRoot` 和 `extension`，其中 `outputRoot` 相对 `Config` 且不能越界。

共享类型 metadata 位于 `VisualBridge/Meta/types`，模块 metadata 位于 `VisualBridge/Generated/Meta/modules/<moduleId>`，bundle 位于 `VisualBridge/Generated`。顶层 `typeMetadata` 以工程根为基准，`modules[].typeMetadata[].path` 相对于 `externRoot` 解析。metadata 不进入 bundle。Table 导出从模块对应的 Catalog metadata 解析 TableType、Sheet、Column 和 cellEncoding，以完整 `TableDocument` 语义处理 CSV family 和完整 XLSX 工作簿，并保留 partition、row key、dedup policy 与顺序。四个模块的 JSON 产物都使用 canonical `domain`、`formatId`、`source`、`hash`、`value` envelope。

VS Code 监听工程声明的 `externRoot`。默认静默窗口为 10 秒，也可配置为 30 秒。事件持续到来会持续延期，系统不设置最大等待时间。稳定快照需要两次文件清单、大小和 hash 一致。校验失败时保留最后一个有效 generation，状态标记为 invalid，暂停依赖新 metadata 的写入。

Unity Compiler 只消费项目提供的 Catalog、外置 metadata 和 CLI 产物。

## 三产物模块加载

VS Code 侧的 Project Runtime 只从 Project File 的 `artifacts` 解析 shared、modules 和 mcp 入口。所有 editor 从同一个 combined module Bundle 注册，不按 editor 重新加载独立文件。
