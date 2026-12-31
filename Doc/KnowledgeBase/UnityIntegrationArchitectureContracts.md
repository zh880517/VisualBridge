# Unity Editor 接入架构：C# 契约与离线 Catalog/Compile

本文是 [VisualBridge Unity Editor 接入架构](UnityIntegrationArchitecture.md) 的子文档，说明 Unity 如何读取工程声明、外置 Catalog 与文档，验证类型绑定并生成可重建的编译产物。

## 1. 文档定位

Project、Catalog、Document、Field、稳定 ID、哈希和诊断语义以 `Source/Contracts/Schema`、`Source/Modules/*/schema` 与 `Source/Contracts/contract-manifest.json` 和各领域契约为准。本页补充 Unity 的实现边界。相关文档包括 [VisualBridge 架构](VisualBridgeArchitecture.md)、[协议契约](ProtocolContracts.md)与 [Structured 模型](StructuredConfigModel.md)。

## 2. 首期范围

最初的 Structured 离线编译已扩展到 Entity、Table 和 Graph。四域 Compiler 可在 VS Code 和 Bridge 均未启动时运行。Unity 的命令行入口和菜单共用同一套编译服务。

项目方事先提供 Catalog。运行时配置导出由 [MCP Host 与模块](UnityIntegrationArchitectureRuntime.md#138-mcp-host-与-unity-编译产物)负责。Unity 的 Generate 和 Check 分别用于生成和比对本地编译产物。

## 3. 权威数据与冻结交接面

Catalog 描述可以创建和校验的内容，Authoring Document 保存项目实际创建的实例。Unity 只读这些输入。编译结果、索引、缓存和映射可以删除后重建。

```mermaid
flowchart LR
    Profile["Unity Integration Profile V1"]
    Types["Structured 和 Entity C# 类型"]
    Catalog["项目提供的 Catalog"]
    Project["VisualBridge.vbproject"]
    Document["Authoring 文档"]
    Compiler["Unity 四域 Compiler"]
    Artifact["编译产物、源映射和清单"]

    Profile --> Compiler
    Types --> Compiler
    Project --> Compiler
    Catalog --> Compiler
    Document --> Compiler
    Compiler --> Artifact
```

当前跨语言交接面固定为：

- `Source/Contracts/Schema` 和 `Source/Contracts/contract-manifest.json`；
- VisualBridge Project、Catalog 和 Authoring Document；
- 稳定 ID、alias、规范路径、Hash、版本和结构化诊断；
- Catalog 顶层 `source` 状态以及类型级来源追踪。

以下内容不是现有 Authoring 契约的一部分：

- Unity 内部对象引用、Asset GUID、Local File ID、实例地址或数组索引；
- Unity Importer、Compiler 或 Bridge 的内部服务接口；
- Editor/Player discovery、transport、authentication 或 session message；
- Debug mapping 和 Runtime identity。

新增跨语言字段必须先进入正式 Schema/manifest、生成物和正反例，不允许在 C# 与 TypeScript 两侧分别手写同名 DTO。

## 4. 分层依赖

- Protocol 从 Schema 和 manifest 生成 C# 契约，Editor 侧加载 Profile 并解析工程文件。
- 各域 Compiler 读取 Project、Catalog 和文档，校验领域语义，生成编译产物和映射。
- Editor Bridge 使用独立的消息契约和 VS Code Host，只处理打开和定位请求。Unity 离线编译无须建立连接。
- Runtime Bridge 通过只读存储访问已编译的数据。调试、Player 和网络服务不参与离线编译。
- 四域 Compiler 共用内部路径、哈希和事务处理逻辑。公开注册接口的决策见[第 13.3 节](UnityIntegrationArchitectureEditorBridge.md#133-unity-adapter-api-复核决策vb-ux-032026-08-31)。

## 5. Unity Package 边界

Unity Package 源码位于 `Packages/com.kyle.visualbridge/`，开发宿主位于 `UnityProject/`。

UPM package ID 固定为 `com.kyle.visualbridge`。`kyle` 只属于 Package publisher 标识，不进入 C# namespace 或 assembly 名；C# surface 统一以 `VisualBridge` 为前缀并跟随模块名，例如 `VisualBridge.Runtime`、`VisualBridge.Editor` 和 `VisualBridge.Protocol.Generated`。

- **Runtime metadata marker**：`Runtime/Metadata/` 是 player-visible、`noEngineReferences: true` 的 Attribute/enum metadata surface，供游戏程序集声明 Catalog、Config 与 Field；它没有 Unity API，也不执行玩法初始化方法。
- **Runtime Bridge**：`Runtime/Bridge/` 承载本机回环的 Runtime Bridge 服务器、发现记录、严格校验器、编译产物只读存储与 Graph 执行采集门面（第 17、18、19 章）。它同样 `noEngineReferences: true`、`references: []`、全平台可见，只预编译引用 `Newtonsoft.Json.dll`；产物根路径由调用方解析（Editor Play 模式传 `Library/VisualBridge/Compiled`，Player 传 `<StreamingAssets>/VisualBridge/Compiled`），因此程序集本身不含 Unity API 也不含路径策略。
- **Generated contracts**：C# wire/data bags 位于 Editor assembly，只承载同源协议数据形状与 Schema hash，不引用 VS Code、Node 或 Webview，也不充当严格语义 validator。
- **Editor Integration** 在 Editor 中读取 Profile、Project File 与外部生成 metadata，验证外置 Catalog，执行四域离线编译，提供 Editor Bridge 客户端与 Runtime Bridge 的 Play 模式宿主。Unity Editor 不加载业务程序集生成 Catalog。
- **Debug** 提供调试会话、编码和查询，`VisualBridge.Debug.Bridge` 负责联通运行时和调试系统。

EditMode 测试和共用的协议样例放在开发宿主 `UnityProject/Assets/VisualBridgePackageTests/` 下，随宿主运行，不进入 UPM 包。

`VisualBridge.Runtime` 已不只是 metadata marker：它按 §13.7 决策 B 升级为可进 Player 构建的运行时库，承担 Runtime Bridge 与编译产物只读加载。仍不提供的是 Unity Player 构建的产物接线（StreamingAssets 拷贝等，登记为遗留项）、远程/设备连接，以及断点式调试。

Package 不加载 VS Code 扩展源码或 TypeScript Core。Authoring Host 也不加载 Unity 程序集。两侧对同一输入得出一致结论，依靠冻结 Schema、生成 contract、共享固定样例和跨实现 parity 测试，而不是进程内共享实现。

## 6. C# contract generation

### 6.1 单一事实来源

C# generator 只读取现有 JSON Schema 与 contract manifest。当前四个生成产物 `Products/Generated/Protocol/schema-index.json`、`contracts.d.ts`、`contracts.g.cs` 和 `Packages/com.kyle.visualbridge/Editor/Generated/VisualBridgeProtocolContracts.g.cs` 都来自同一输入；任何生成物都不得手改。两份 C# 输出 byte-identical。

manifest 的 `csharpGeneration.schemas` 和 `outputs` 登记 C# 输出范围，包括 Project、Catalog Source、四域 Catalog、Structured Document、Integration Profile、Editor Bridge、Runtime Bridge 和共享类型的引用闭包。MCP 与 Provider 等未进入 C# 输出闭包的契约仍参与全局 Schema 一致性检查。

### 6.2 确定性

生成器必须固定：

- UTF-8、LF、末尾换行和生成文件布局；
- namespace、类型、union branch 和成员的稳定命名；
- UTF-16 code-unit ordinal 顺序，不使用当前区域设置；
- 输入 Schema `$id`、原始 bytes Hash、manifest 版本和 generator 版本登记；
- clean checkout 中的 generate/check 行为。

连续两次生成必须产生完全相同的文件清单和 bytes。Schema、manifest 或生成物任一方发生漂移时，检查必须失败。

### 6.3 严格语义

生成 C# 类型不等于完成协议消费。生成类型是 wire/data bags；JSON Schema 的 `oneOf`、递归 Field、条件关系和 unknown-field 约束不会因为反序列化为 DTO 就自动成立。当前 Unity consumer 先读取 `JObject`，由 Profile loader、Authoring Project parser、Structured Catalog validator 和 Compiler 严格验证：

- `additionalProperties: false` 和 union/discriminator；
- Stable ID、normalized path、SHA-256、版本和长度上限；
- 只允许有限 number 的 JSON value；
- object、array、select、Reference 和共享 Field 递归约束；
- alias 冲突和 Catalog Registry 无歧义；
- unknown field、unknown version 和未解析 `$ref` 的拒绝行为。

序列化库必须通过固定 Unity 版本中的正反例验证后才能冻结。Unity `JsonUtility` 不能被默认当作可满足 Dictionary、union、opaque JSON 和严格 unknown-field 行为的实现。

## 7. Unity Integration Profile

### 7.1 所有权

Unity Project 使用受版本控制的 `ProjectSettings/VisualBridgeIntegration.json` 描述编译输入和输出范围。连接、会话和工具链设置由其它文件管理。

Profile V1 仅允许以下四个字段。

| 字段 | 约束 |
| --- | --- |
| `formatVersion` | 整数 `1` |
| `authoringProject` | Unity 工程内的 `VisualBridge.vbproject` 相对路径 |
| `catalogExports` | 迁移期兼容数组。每项包含 `catalogId`、`title`、`output` 和非空的 `types` 数组。Profile loader 仍校验其格式，但 Unity Compiler 不再读取类型名或执行反射绑定。Catalog 的权威路由来自 Project File 的 `documentTypes[].catalogs` |
| `compileOutputRoot` | 四域 Compiler 限定为 `Library/VisualBridge/Compiled` |

`catalogExports[].output` 登记项目已经提供的 Catalog 文件路径。允许的扩展名为 `.vbstructuredcatalog`、`.vbentitycatalog`、`.vbgraphcatalog` 和 `.vbtablecatalog`。Profile 路径以 Unity Project 为根，拒绝绝对路径、反斜杠、空路径段、`.`、`..`、符号链接和重解析点。Catalog ID 和规范路径都要唯一，已有文件也要避免重复指向同一物理文件。

### 7.2 路由

Profile V1 每次从指定的 Unity 工程内读取一个 Authoring Project。Project File 的 `documentTypes[].catalogs` 以该文件所在目录为根，解析后应与 Profile 的登记指向同一个文件。Structured、Entity 和 Graph 要求登记并核对 Catalog ID。Table 在存在 Table 登记时执行相同检查，具体见[第 13.4 节](#134-table-import--compile-设计记录vb-ux-042026-08-31)。

Structured Document 自身不保存 `configTypeId`。Unity Compiler 必须：

1. 从 Project File 建立 Project 边界；
2. 按 `documentRoots`、`include` 和 `exclude` 唯一解析 Document Type；
3. 确认 `editor: "structured"`；
4. 使用 Document Type 的稳定 `id` 在其 Catalog Registry 中解析规范 Config Type 或 alias；
5. 再校验并编译 Document。

文件后缀、C# 类型名或 Catalog 加载顺序都不能替代上述路由。

## 8. 普通 C# 类型与共享 Field 映射

Structured 和 Entity 编译器按 Profile 的 `types` 解析 CLR 类型，使用显式 Attribute 读取稳定 ID 与别名。Graph 和 Table 编译器直接解析 Catalog，Profile 加载时仍会检查类型名列表的格式。各域的 Catalog 都由工程提供。

Structured 使用 `VisualBridgeStructuredConfig` 标注配置类型，用 `VisualBridgeField` 标注可写实例字段。编译器按字段 ID 核对 Catalog 定义，处理对象和列表，并拒绝递归类型、缺失的字段定义以及只读字段。缺省值来自 Catalog 的 `defaultValue`。物化配置对象时跳过业务构造函数。

## 9. Structured Catalog 输入校验

1. 读取 Structured Document Type 声明的 Catalog 文件，确认路径在工程内，并在 Profile 中登记。
2. 通过 `VisualBridgeStructuredCatalogValidator` 校验 JSON，核对 `catalogId`，记录文件字节的 SHA-256。
3. 在所声明的 Catalog 中以文档类型 ID 或别名唯一解析配置类型，核对 `source.typeName` 与 Profile 中的 CLR 注册名。
4. 核对字段定义和路由。每个已登记配置类型都必须恰好对应一个 Structured Document Type。

缺少文件触发 `compile.catalogNotFound`，未登记的路径触发 `compile.catalogUntrusted`。修复应从项目提供的 Catalog、Profile 和类型声明入手。Compiler 不会补写或更新 Catalog。

## 10. Structured Import / Compile

### 10.1 离线服务

编译器解析 Project 与目标 Document Type，建立 Catalog 注册表，按规范路径顺序读取文档。输入快照包含 Profile、Project File、所引用的 Catalog 和源文档。

编译前应排除路由缺失或歧义、Catalog 结构错误、类型或字段无法解析、字段值不符合类型、输出路径越界等问题。写入前会再次验证输入快照。

### 10.2 派生产物

Structured 编译器在 `Library/VisualBridge/Compiled` 写入 JSON 编译产物、独立的源映射文件和顶层 `manifest.json`。这些数据供编辑器检查、Runtime Bridge 快照和调试诊断使用。模块的运行时配置导出见 [MCP Host 与 Unity 编译产物](UnityIntegrationArchitectureRuntime.md#138-mcp-host-与-unity-编译产物)。

源映射包括以下数据。

- Project ID、Document Type ID、Document ID 和规范 Config Type ID。
- Profile 和 Project 文件哈希、Catalog ID、路径和文件哈希。
- 源文档和编译产物的路径与内容哈希。
- 字段的来源路径、目标路径和取值来源。

Mapping 不能写回 Authoring Document，也不能使用 Unity Object 地址或数组索引作为跨进程身份。它不是 Runtime Instance mapping。

Compiler 先在内存中构建完整 artifact plan 和 diagnostics，再写临时文件并原子替换。失败不改变上次有效输出。孤儿清理只允许根据同一 compiler 维护的 manifest 删除已知派生产物，不能扫描和删除未知文件。

### 10.3 确定性与并发

相同 Project、Catalog、Document 和 compatibility version 必须产生 byte-identical artifact 与 mapping。Compiler 读取 Authoring/Catalog bytes 时记录 Hash，并在提交前复核；外部修改返回冲突，不能自动覆盖或用旧计划重试。

Unity Compiler 只读 Project File、Catalog 与 Authoring Document。Check 在内存中生成计划，比较目标文件和上次清单，报告缺失、变化和应清理的托管产物。只有 Generate 会提交计划。

**产物公开化决策（2026-08-31）**：离线编译产物保持内部格式（`formatVersion`/`kind`），不构成公开跨语言契约；外部消费若需稳定接口，升级为正式 Protocol Schema 并走生成/校验流程。VB-UX-09 已关闭，公开化未采用。



## 11. 信任与安全边界

```mermaid
flowchart LR
    Authoring["Authoring roots\ntrusted source bytes"]
    Profile["Unity Integration Profile\nsource-controlled declaration"]
    Unity["Unity Editor process\nproject code privileges"]
    Catalog["External Catalog inputs"]
    Derived["declared derived root"]
    FutureBridge["local Editor Bridge\nseparate trust boundary"]
    VSCode["VS Code Extension Host"]

    Profile --> Unity
    Authoring --> Unity
    Catalog --> Unity
    Unity --> Derived
    Unity -. authenticated .-> FutureBridge
    FutureBridge -. open or reveal only .-> VSCode
```

- Unity Editor 和项目程序集以当前用户权限运行，不是沙箱。显式 metadata、Profile 和目录 allowlist 只能限制 VisualBridge 的受支持行为，不能阻止恶意项目代码自行访问文件。
- 未信任的 Authoring bytes、Catalog 和 Profile 在反序列化后仍必须经过严格验证；C# 类型加载不能触发业务初始化方法。
- Compiler 只写声明的派生根。Bridge 不写 Authoring 或 Catalog。
- 临时文件、日志、test results、discovery records 和 token 不得落入 Authoring 源或被当成可提交产品数据。
- 未知目标文件和未知外部 bytes 必须保留并报告，不得为“恢复一致性”而覆盖。

## 13. 领域扩展边界

各域 Compiler 分别处理文档路由和领域约束，共用输入快照、哈希、提交和回滚逻辑。开发历史见[归档路线图](Archive/UnityDomainAndRuntimeRoadmap.md)。

### 13.1 Entity Catalog 输入校验

Entity 编译器从 Profile 读取 `.vbentitycatalog` 登记。每个已登记的 CLR 类型必须恰好声明一个 `VisualBridgeEntityType` 或 `VisualBridgeEntityComponent`，且归属的 Catalog ID 必须一致。

`VisualBridgeEntityCatalogValidator` 校验项目提供的 Catalog。编译器按 Document Type 合并所引用的实体类型、组件组和组件类型，拒绝 ID 或 alias 冲突。组件可用范围、字段定义和缺省值由 Catalog 决定。

### 13.2 Entity Import / Compile 落地记录（VB-UX-02，2026-08-31）

Entity 编译镜像 Structured Compiler 的生命周期与事务语义，由 `VisualBridgeEntityCompiler` 承载：

- **输入与前置** 编译器校验 Profile 和输出根，严格解析工程声明与 Entity Catalog。提交前由 `VerifyInputs` 复核 Profile、Project、Catalog 和文档的 SHA-256，输入发生变化时报 `compile.inputChanged`。

- **路由**：`.vbentity` 文档按 `editor == "entity"` 的 DocumentType include/exclude 唯一路由（`compile.ambiguousRoute`/`compile.documentOutsideRoot`）；DocumentType id 必须在其声明的 entity catalog 中按 id/alias 唯一解析到 entityType（`compile.entityTypeUnknown`/`compile.entityTypeAmbiguous`），文档的 `entityTypeId` 与之不符报 `compile.entityTypeMismatch`。文档校验为纯 JSON 级、对照 Catalog 字段定义执行——不实例化业务类型；未知字段 `compile.unknownField`、类型不符 `compile.typeMismatch`、别名 canonical 化、缺失字段以 Catalog `defaultValue` 物化（mapping 记 `origin: metadataDefault`）。组件校验含局部 id 唯一、`componentTypeId` 解析与组白名单（空白名单即全不允许，与 VS Code 侧 `isEntityComponentTypeAllowed` 语义一致，`compile.componentGroupNotAllowed`）。
- **产物结构**：`documents/{projectId}/{documentTypeId}/{documentId}.vbcompiled.json`（kind `visualbridge.entity.compiled`，`data` 含 `properties` 与按文档顺序的 `components[]`，字段按 canonical ID 排序）、`mappings/.../​*.vbsource.json`（kind `visualbridge.entity.sourceMapping`，逐字段 `{sourcePath, artifactPath, origin}`）、`manifest.entity.json`（kind `visualbridge.entity.compileManifest`，托管 outputs 清单）——与 Structured 产物共用 `documents/`、`mappings/` 子树但 manifest 分文件，互不接管对方托管集。
- **原子性与恢复**：复用 Structured Compiler 的事务实现（tmp → VerifyInputs → 基线复核 `compile.outputChangedBeforeReplace` → 备份 → Replace/Move → 失败逆序回滚，残留 bak 供人工恢复）；stale 输出按旧 manifest 托管集计算，Generate 删除、Check 报 drift；Check 模式不写盘。
- **验证基线** EditMode 覆盖确定性、默认值物化、别名归一化、路由歧义、失败保留上次产物、Check 不写盘和跨域共存。

> 13.3 的 Adapter API 复核决策记录已迁移至 [Editor Bridge 与冻结决策](UnityIntegrationArchitectureEditorBridge.md#133-unity-adapter-api-复核决策vb-ux-032026-08-31)。

### 13.4 Table Import / Compile 设计记录（VB-UX-04，2026-08-31）

Table 编译器读取项目提供的 `.vbtablecatalog` 和 CSV family。遇到路由至 Table 的 `.xlsx` 时报告 `table.xlsxUnsupported`。Node 导出所支持的工作簿格式由模块实现决定。

- **消费语义**：完整复刻权威链路——nameKeyRow/dataStartRow（来自 `visualbridge.table` 模块的 `options.tableLayout`，缺失报 `compile.tableLayoutMissing`、形状非法报 `compile.projectInvalidTableLayout`）、nameKey（含 aliases、trim 精确匹配）列映射、cell encoding（scalar/json/delimited 递归、空串→defaultValue）、key column 校验（空值 `table.emptyKey`、单 sheet 内重复 `table.duplicateKey`）、rowId 生成（有 key 时 `${definitionId}:${physicalName}:key-${stableValueKey}`）、跨分区去重（`error` 失败、keepFirst 跳过、keepLast 原位替换）。
- **编译单元与聚合**：Table 没有虚构的 Document ID；产物按 documentType 聚合。documentType.id 必须在其声明 catalog 中按 id/alias 唯一解析到 tableType（`compile.tableTypeUnknown`/`compile.tableTypeAmbiguous`，与 Entity 的 entityType 路由同构）。该 documentType 路由到的全部匹配文件（按路径 UTF-16 序排序）各自成为一个物理 sheet（`${definitionId}:${fileBaseName}`），按 sheet definition 拼接后做全局有效行去重。与 VS Code 侧"同目录 family"作用域的差异：编译器把整个 documentType 视为一个编译单元、去重跨全部文件——单 family 场景（样例与绝大多数用法）两者等价，多目录分布同一分区键时以声明 duplicatePolicy 全局裁决。
- **产物结构**：`documents/{projectId}/{documentTypeId}/{tableTypeId}.vbcompiled.json`（kind `visualbridge.table.compiled`，`data` 为 `{sheets:[{definitionId, rows:[{rowId, cells}]}]}`，行按有效顺序、cells 按 canonical 列 ID 排序、值为解码后 JSON 值）、`mappings/{projectId}/{documentTypeId}/{tableTypeId}.vbsource.json`（kind `visualbridge.table.sourceMapping`，逐 cell 记 `{sourcePath, artifactPath, origin}`——空/缺 cell 物化默认值记 `metadataDefault`）、`manifest.table.json`（kind `visualbridge.table.compileManifest`）。事务、输入快照、stale 清算复用共享实现。
- **Catalog 信任** `VisualBridgeTableCatalogValidator` 校验 Table Catalog。Profile 中只要登记了任意 `.vbtablecatalog`，编译器就会对每个引用执行路径和 Catalog ID 校验。没有 Table 登记时，编译器仍会读取和校验 Project File 显式引用的 Table Catalog。

开发宿主用 `Gameplay.vbtablecatalog` 和 `Tables/Skills_Main.csv` 编译出 `sample.unity.skills`。修改 Project File 会改变 `projectSha256`，需重新生成受影响的编译产物。已知实现差异是 Unity 的 `keepLast` 在原位替换，TypeScript 侧先删除再追加，两者在中间插入其它行时可能产生不同顺序。

### 13.5 Graph Catalog V4 输入校验

Graph 编译器以 `.vbgraphcatalog` 登记和文件中的 `catalogId` 确认来源，使用 `VisualBridgeGraphCatalogValidator` 校验 Graph Catalog V4。端口、动态端口组、节点选择器、子图和实例约束由 Catalog 描述。编译器直接使用这些定义，不从 C# 类型重新推导。

在每个 Document Type 的 Catalog 集合内，编译器分别建立 `nodeTypes`、`graphTypes`、`dataTypes` 身份索引。不同定义的 ID 或别名冲突会触发 `compile.identityConflict`。

### 13.6 Graph Import / Compile 设计记录（VB-UX-06，2026-08-31）

Graph 编译镜像既有 Compiler 生命周期，由 `VisualBridgeGraphCompiler` 承载；产物形态设计（任务前置结论）：

- **路由**：`.vbflow` 等 graph 文档按 `editor == "graph"` 的 DocumentType include/exclude 唯一路由。**与 Entity/Table 不同，不要求 documentType.id 解析到 graphType**——VS Code 侧创建文档时 root graphType 由作者从 catalog 选择，documentType.id 仅作显示；编译器改为校验每个文档 root graph 的 `graphTypeId` 在声明 catalog 中解析为非 subgraph graphType（`compile.graphTypeUnknown`，usage 校验 `compile.invalidGraphTypeUsage`）。
- **fail-closed 边界**：VS Code 文档诊断中 warning 级的「未知类型」在编译器为错误（无法物化与校验）——`compile.nodeTypeUnknown`/`compile.graphTypeUnknown`；error 级语义全部复刻：身份唯一（graphId/nodeId/edgeId/interfacePortId/dynamicPortId 全文档唯一、duplicateSemanticConnection/Property）、边校验（方向、kind、dataType 可赋值性、有效连接上限=min(graphType 规则, 端口 maxConnections)）、节点允许性（selector 匹配、subgraph 白名单与调用类型匹配、接口端口冲突）、实例约束、动态端口（组解析、上限、身份冲突）、接口端口（data/flow 规则、根图禁 dynamic）、属性值校验。
- **canonical 化与默认值**：nodeType/graphType/port 引用经别名解析为 canonical id 进产物；节点与图的缺失属性以 Catalog defaultValue 物化（mapping 记 `origin: metadataDefault`），未知属性报 `compile.unknownField`（对齐 Entity）。
- **产物结构**：`documents/{projectId}/{documentTypeId}/{documentId}.vbcompiled.json`（kind `visualbridge.graph.compiled`；`data` 为 `{graphs:[{id, graphTypeId, title, properties, interfacePorts, nodes, edges}]}`——保留 position（文档 required 字段、无权威分类将其排除在业务数据外）、节点/边按 id 排序、properties 键按 canonical ID 排序）；`mappings/.../{documentId}.vbsource.json`（逐属性 `{sourcePath, artifactPath, origin}`）；`manifest.graph.json`（kind `visualbridge.graph.compileManifest`）。
- **Registry**：复用 `VisualBridgeGraphCatalogValidator` 校验单 catalog，另做跨 catalog 的 nodeType/graphType/dataType 身份合并与冲突检测（对应 VS Code `buildGraphCatalogRegistry` 语义）。

Graph 编译产物保留节点的 `subgraphId`。EditMode 验证别名归一化、默认值、子图约束、失败后保留旧产物和 Check 不写盘。

> 13.7 的 Runtime 产物形态冻结决策已迁移至 [Runtime Bridge 与 Graph 执行观察](UnityIntegrationArchitectureRuntime.md#137-runtime-产物形态冻结决策vb-ux-072026-08-31)。

## 三产物模块运行时

Authoring Project 的 Unity 读取契约包含三份 Artifact 入口与 SHA-256。
