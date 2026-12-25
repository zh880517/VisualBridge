# VisualBridge Backlog

> 本文件登记仓库中**明确未完成或延期**的能力，不构成实施承诺。当前八项登记能力中，独立 Player 构建已落地运行时引导和产物根解析，仍缺构建期产物接线与真实 Player 验证；运行时配置导出接口与写出服务已在 Editor 侧落地，另六项保持未实现或待方案冻结。整理日期：2026-12-25；各项决策日期以其记录文档为准。已完成的历史路线图见 [`Archive/`](Archive/)，当前正式架构见 [VisualBridge 架构设计](VisualBridgeArchitecture.md) 与 [Unity Editor 接入架构](UnityIntegrationArchitecture.md)。

Backlog 中的能力都不是当前协议或产品契约的一部分。任何一项开始实施前，都必须先完成对应的设计或 spike、威胁模型（涉及连接与安全时）与验收门槛，再进入 Protocol Schema 或公开产品面；不得用占位 Schema 或未接线的入口伪装成已完成能力。

## 1. 远程与设备连接（阶段 C）

- **状态**：未实现。项目方于 2026-08-31 明确推迟，未分配任务号。
- **范围边界**：跨网络边界的端点安全暴露（防火墙、设备/实例寻址）、配对与凭据生命周期（首次信任建立、撤销、轮换）、传输加密、跨机器审计与错误恢复。不承诺与阶段 B 同协议版本；若远程要求传输层换形，按其自身版本演进。不得绕过单一权威源原则与 `ScriptableObject` 排除条款。
- **验收标准**：独立 spike 与威胁模型先行并冻结进架构文档；跨机器实例发现、配对、撤销与重连有自动化或可复现手工验证；本机阶段全部门槛回归不受影响；远程能力不改变 Authoring 源文件的权威地位。
- **未实施原因/决策日期**：阶段 B 只承诺本机回环（`127.0.0.1`）；远程/设备需要独立的发现、凭据、端点安全与审计设计，不能在阶段 B 协议上直接外推。2026-08-31 项目方决策推迟。
- **相关文档**：[Unity Editor 接入架构](UnityIntegrationArchitecture.md)、[阶段 C 范围登记](Archive/UnityDomainAndRuntimeRoadmap.md#6-阶段-c远程与设备连接范围登记不分配任务号)、[仍待决项](VisualBridgeArchitectureIntegration.md#仍待决项)。

## 2. 独立 Player 构建产物接线

- **状态**：部分实现。`VisualBridge.Runtime` 已有 Player 侧自动监听、`StreamingAssets/VisualBridge/Compiled` 产物根解析和 Runtime Bridge 实例引导；独立 Player 构建阶段的产物拷贝、构建隔离与真实 Player E2E 尚未落地。
- **范围边界**：独立 Player 构建不包含工程的 `Library` 目录；需要确定编译产物如何进入构建（如 `StreamingAssets` 拷贝或构建后处理）、Player 侧产物根如何解析与校验，以及构建步骤如何隔离或回滚 `BuildPipeline.BuildPlayer` 对受跟踪 ProjectSettings 的改写。不改变已冻结的产物格式，不包含远程传输或 Graph 执行引擎。
- **验收标准**：干净 checkout 构建出的独立 Player 能在没有 `Library` 的条件下加载所需产物；Runtime 实例发现、连接、快照、租约、Source 映射与事件链路在 Player 构建上通过 E2E；构建后受跟踪 ProjectSettings 无产品 diff（或已隔离/回滚）；文档记录产物根与构建接线方式。
- **未实施原因/决策日期**：VB-UX-07（2026-08-31）只冻结产物形态，明确把独立 Player 的构建接线留给后续 Runtime 任务；运行时引导已在后续阶段落地，但 `BuildPipeline.BuildPlayer` 会改写受跟踪 ProjectSettings，构建拷贝与隔离仍需单独解决。
- **相关文档**：[Runtime 产物形态冻结决策](UnityIntegrationArchitectureRuntime.md#137-runtime-产物形态冻结决策vb-ux-072026-08-31)、[实现边界](UnityIntegrationArchitectureRuntime.md#184-实现边界)、[Unity 集成与 Bridge 边界](VisualBridgeArchitectureIntegration.md#unity-集成与-bridge-边界)。

## 3. WebSocket 传输

- **状态**：未实现。当前 Editor Play Runtime Bridge 使用本机 TCP、6 字节帧头、CRC16 与统一 v4 握手；WebSocket 只是候选技术选项，不是已定协议。Player 端点的监听策略见 Runtime 架构文档。
- **范围边界**：定义 WebSocket 作为传输绑定时的握手、认证、配对、版本/能力协商、消息分帧、重连、错误信封与安全策略；不得改变各通道的语义 Schema，不得向 Editor Bridge 增加 Runtime/Debug/Player 字段。Project Discovery File 与 loopback/network WebSocket 都需要单独设计与威胁模型验证。
- **验收标准**：独立设计与威胁模型先冻结进架构文档；Protocol 中形成可生成的传输绑定契约；认证、版本协商、断线与重连有自动化测试；本机 WebSocket E2E 与现有 TCP Bridge E2E 均通过；文档明确适用的网络边界与不支持项。
- **未实施原因/决策日期**：架构基线刻意不预选 Discovery File 或 WebSocket；阶段 B 仅监听本机回环。2026-08-31 决策记录将 WebSocket 保留为候选，进入 Schema 前必须完成单独验证。
- **相关文档**：[仍待决项](VisualBridgeArchitectureIntegration.md#仍待决项)、[实例发现与通信：已冻结的答复](VisualBridgeArchitectureIntegration.md#实例发现与通信已冻结的答复)、[Runtime Bridge 实现边界](UnityIntegrationArchitectureRuntime.md#184-实现边界)。

## 4. 断点、调用栈与表达式求值

- **状态**：未实现。断点、暂停/继续/单步、调用栈、变量求值与表达式求值均**不进入 Schema**；DAP 适配器以只检查会话形态落地，断点一律 `verified:false`、能力声明如实为空。
- **范围边界**：只有出现承载业务逻辑、可暂停的执行运行时后才重新冻结这些语义；届时需要定义断点集合、暂停/继续/单步、调用栈、变量与表达式求值的消息集与权限模型。Graph 执行过程可视化只做观察与回放，不提供断点；执行引擎与产物导入器归游戏侧。
- **验收标准**：真实 Unity Play/Player 上存在可暂停的执行运行时；Runtime 协议扩展与 DAP 能力声明一致且不伪造状态；断点、调用栈、变量/表达式求值在真实执行实例上有 E2E；适配器内不建立第二份调试状态；现有只检查会话与本机门槛保持通过。
- **未实施原因/决策日期**：当前 `VisualBridge.Runtime` 是数据运行时（加载编译产物快照），不存在可打断点的执行引擎；按“不以占位 Schema 伪装成已完成能力”原则不落占位协议。2026-08-31 裁定；同日项目方确认 Graph 执行**观察**可进入协议，但断点/调用栈/变量求值仍不进入。
- **相关文档**：[调试语义与权限模型](UnityIntegrationArchitectureRuntime.md#183-调试语义与权限模型vb-ux-10-增补2026-08-31)、[DAP 检查适配器](UnityIntegrationArchitectureRuntime.md#185-vs-code-dap-检查适配器vb-ux-112026-08-31)、[Graph 执行过程可视化的范围与定位](UnityIntegrationArchitectureRuntime.md#191-范围与定位)、[Debug 边界：已冻结的答复](VisualBridgeArchitectureIntegration.md#debug-边界已冻结的答复)。

## 5. 独立产品 CLI

- **状态**：未实现。仓库当前没有独立发布的 VisualBridge CLI；命令行入口是 npm scripts、VS Code 命令、stdio MCP Server 与 Unity batchmode `-executeMethod`。
- **范围边界**：独立 CLI 可覆盖工程发现、Catalog/Document 校验、Export/Compile、Operation、诊断与机器可读输出，但必须复用 Core Parser、Operation、Lifecycle、Project Transaction 与 `baseHash` 规则，不得形成第二套业务规则；CLI 不替代 MCP 或 VS Code 扩展，也不通过 Provider V2 绕过既有约束。
- **验收标准**：稳定的 CLI 入口与命令集；结构化诊断、稳定退出码、`check`/dry-run 模式与机器可读输出；所有业务语义来自共享 Core 服务并有自动化测试；发布与安装文档完整；现有 MCP、VS Code 与 Unity batch 门槛不受影响。
- **未实施原因/决策日期**：路线图明确“当前不发布独立产品 CLI”；Provider V2 也明确排除独立 VisualBridge CLI。现有 npm scripts 与 Unity batchmode 已覆盖维护者工作流，独立 CLI 会新增分发、兼容与支持面，需单独立项。2026-08-31 范围裁定。
- **相关文档**：[命令与验证层级](UnityIntegrationArchitectureEditorBridge.md#14-命令与验证层级)、[Project Provider V2](ProjectProvider.md)、[Unity Editor 接入任务清单（已归档）](Archive/UnityIntegrationRoadmap.md)。

## 6. Unity 侧 XLSX 载体编译

- **状态**：未实现。Table V1 的 Unity 侧离线编译只支持 CSV family；`.xlsx` 路由到 table documentType 时以 `table.xlsxUnsupported` 明确拒绝。
- **范围边界**：在 Unity 侧直接消费 XLSX（OOXML zip+xml）并产出与 CSV family 等价语义的编译产物，包括工作表/分区映射、cell encoding、有效行去重与 Source 映射。不得建立 Table Exporter 或 `ScriptableObject` 包装层；不包含宏、`.xls`、透视表、图表、外部链接、公式编辑与任意工作簿往返保真。
- **验收标准**：Unity 编译器可直接读取 XLSX 并产出与同一 Catalog/数据等价于 CSV family 的产物；工作表顺序、分区、cell encoding、`error`/`keepFirst`/`keepLast` 去重策略有 parity 测试；不新增违反依赖策略的第三方解压/解析依赖（或先完成依赖决策）；`table.xlsxUnsupported` 仅保留给不受支持的 XLSX 子集；文档更新。
- **未实施原因/决策日期**：XLSX 是 OOXML zip+xml，Unity 侧没有内置等价物，且 Package 不引入第三方解压/解析依赖；V1 先以 CSV family 收敛载体边界。2026-08-31 范围裁定。
- **相关文档**：[Table Import / Compile 设计记录](UnityIntegrationArchitectureContracts.md#134-table-import--compile-设计记录vb-ux-042026-08-31)、[Table Semantic Model V1 的 XLSX 边界](TableSemanticModel.md#9-xlsx-边界)、[Unity 领域扩展任务清单（已归档）](Archive/UnityDomainAndRuntimeRoadmap.md)。

## 7. 运行时配置导出接口与 Tag 兼容

- **状态**：已实现 Editor 侧 RCE-01 至 RCE-05。保留 JSON 作为编辑器和调试格式，由使用方选择 JSON、DataVisit SevenBit 或其它运行时序列化格式。Writer/Callbacks、模块/配置/依赖查询和配置写出流程位于 `Packages/com.kyle.visualbridge/Editor/ConfigExport/`。
- **范围边界**：为 Structured、Entity、Table 和 Graph 的 compiled artifact 定义接近 DataVisit `IVisitier` 的运行时配置 Visitor 接口。类型访问采用显式 `BeginType` / `EndType` 回调，`BeginType` 提供 Catalog ID、逻辑类型名和类型上下文，并显式提供 `static` 或 `dynamic` 类型模式；静态模式提供实际类型身份，动态模式同时提供声明类型身份和实际类型身份。字段访问作为回调范围内的事件，嵌套对象按嵌套顺序成对进入和退出。容器访问同样采用显式 `BeginContainer` / `EndContainer` 回调，数组和 List 的元素按索引事件访问，Dictionary 的键和值按成对事件访问，HashSet 的元素按事件访问；Dictionary 必须按稳定键顺序访问，HashSet 必须按稳定元素顺序访问，不得依赖运行时哈希表或对象枚举顺序；Dictionary 的键和 HashSet 的元素首期只允许使用方可直接比较的基础类型，复杂对象、动态对象和容器不能作为无序容器的排序依据。可直接比较的基础类型包括 `bool`、所有整数类型、`float`/`double`、`string` 和 `enum`，排序完全采用目标 Unity/C# 运行时的默认比较器，顺序依赖运行时和目标框架版本，不承诺跨运行时版本的排序结果或字节一致性。Visitor 在类型边界分别提供由 Catalog 或使用方显式声明的 Catalog ID 和稳定逻辑类型名，类型名不自动使用 C# 完整类型名，类型名在 Catalog 内唯一，使用方通过 `(Catalog ID, 类型名)` 组合定位，并负责类型名到 TypeID 的映射、类型注册和动态类型解析。Visitor 首期完整覆盖 DataVisit 访问面，包括标量、枚举、结构体/对象、数组、List、动态对象、动态数组/List、Dictionary 和 HashSet，具体序列化由使用方实现。与 DataVisit 采用语义兼容，不要求 SevenBit 或 RawBit 字节兼容。字段事件保留 DataVisit 风格的 `Tag`、`name`、`flag` 和类型化 `value` 参数，并按值类型分派，`name` 只用于诊断和调试，不承担持久身份。Visitor 提供 `flag` 参数，非 Required 字段在约定默认值时可以发出 `Omitted`，Required 字段即使是默认值也必须发出对应事件；读取方如何处理缺失字段留待游戏内加载议题讨论。同一类型内 Visitor 调用必须按 Tag 严格升序，生成器按升序发起访问，校验器拒绝重复、倒序或越界 Tag。类型处理发生在序列化器侧，VisualBridge 不规定异常类型、文档级拒绝策略、LoadReport 或跨文档聚合行为。VisualBridge 不自动分配 TypeID 或字段 Tag，也不提供固定二进制编码、压缩、文件容器或索引布局；“索引文件 + 按文档拆分的数据块”只是可选导出器组织。二进制或其它格式必须从同一 Compile 语义计划派生，不得复制领域解析、默认值、稳定 ID 或 Source mapping 规则；不承诺跨语言消费；不在本条目内决定游戏侧加载 API 或 Player 构建拷贝。
- **写出服务入口**：工具提供模块枚举、按模块获取配置列表和获取配置依赖关系的接口，模块枚举按 Project 中的模块声明顺序返回模块，模块列表项至少包含模块 ID、模块声明顺序和模块配置根路径，配置根路径使用工程上下文中的规范化相对路径；根路径缺失、越界或无法解析时仍返回模块项，并返回 `pathStatus` 和结构化 `pathDiagnostic`，诊断只包含 `code`、`message` 和相关路径，按模块获取配置列表时再抛出对应路径错误；未知模块 ID 时返回空配置列表和包含 `code`、`message`、模块 ID 的 `diagnostics`，不抛异常。配置列表按配置文件相对于 Authoring Project 的规范化路径序返回，列表项至少包含配置逻辑 ID、规范化相对路径和所属模块 ID，依赖关系通过独立接口获取；配置列表查询因路径、扫描或解析失败时抛出包含 `code`、`message` 和相关路径的结构化异常，不返回伪造的空列表；扫描到单个无效配置文件时跳过该文件，返回其它有效配置，结果包含有效配置项和 `diagnostics` 数组，被跳过配置的原因进入诊断，`diagnostics` 项沿用 `code`、`message` 和相关路径字段，不携带原始异常对象或内部运行时状态，并按实际扫描发现顺序返回，真正导出该配置时仍因 JSON 或预设类型 JSON 读取失败立即抛异常。显式配置列表中的未知配置逻辑 ID 被跳过，已知配置继续按输入顺序处理，未知项通过 `diagnostics` 返回；未知配置 ID 不阻断已知配置的 Visitor 写出，已知配置处理完成后写出入口返回包含未知项的 `diagnostics`。依赖查询同时支持直接依赖和全部依赖，由调用方明确选择。直接依赖只返回下一层，全部依赖返回去重后的可达配置集合，不返回依赖边、路径或链式关系；递归查询使用访问集合终止循环，例如 `A → B → C → D → A` 对 A 返回 `B、C、D`。模块读取配置 JSON 与预设类型 JSON，解析后调用调用方提供的 Visitor；读取或解析失败时立即抛异常，Visitor 不接收不完整数据。批量导出先完成全部目标配置的读取和解析，全部成功后才开始调用 Visitor。Visitor 异常原样向调用方传播，工具不捕获、不包装、不继续处理其它配置，写出事务和回滚由调用方接口负责。写出入口接收 Visitor 实例、目标模块和可选配置列表，省略列表表示导出该模块全部配置，显式空列表表示不导出任何配置，显式列表只导出调用方指定的配置，依赖由调用方先查询并自行决定是否加入；显式列表按调用方传入顺序调用 Visitor，未传列表时按配置文件相对于 Authoring Project 的规范化路径序排序；每次配置写出都把该路径传入 Visitor 上下文，调用方根据路径处理写入目标；最终文件格式、写入位置、压缩、索引和目标工程读取器均由调用方负责。模块 writer 可实现 `IVisualBridgeConfigModuleIntegration` 并标记 `[VisualBridgeConfigModule("module.id")]`，服务通过 Unity `TypeCache` 自动发现，不需要额外注册表。Unity CLI 使用 `visualbridge.config_export` 命令读取 `visualbridge-config-export` 请求 JSON，并向 NDJSON 事件文件输出回调事件。
- **验收标准**：Visitor 接口和 Tag 规则进入正式文档；同一语义对象可由 JSON 与至少一种使用方格式导出并保持 parity；新增字段使用新 Tag，删除字段保留占位，废弃 Tag 不复用，未知 Tag 可跳过，非 Required 默认值可省略，Required 默认值必须保留，同一类型访问按 Tag 升序，重复、倒序或越界 Tag 被拒绝，Visitor 提供类型名，由使用方负责 TypeID 映射、类型注册和异常抛出，字段类型或 TypeID 变更按不兼容处理，并有对应测试；现有 JSON Generate/Check、Runtime Bridge 和四域编译门槛保持通过。
- **实现边界/决策日期**：RCE-01 至 RCE-05 实现了 Editor 侧访问接口、模块/配置/依赖查询、JSON 解析、Tag/类型/容器事件和调用方回调。类型定义兼容 Project Document Type 的 Catalog JSON，并支持模块 options 指定的定义或 preset JSON。没有固定二进制编码、游戏内读取器、Runtime Bridge 或四域 Compiler 改动。JSON 保留、Unity/C# 消费边界、“VisualBridge 不提供固定序列化方案”的定位、DataVisit 语义兼容层级、显式 Tag 所有权、Visitor 接口形态、完整 DataVisit 访问面、缺省字段/Required 语义、字段升序访问、类型名由 Visitor 提供、类型处理与异常由使用方负责已于 2026-12-25 冻结；VisualBridge 不规定 LoadReport 或跨文档错误聚合。
- **相关文档**：[Runtime 产物形态冻结决策](UnityIntegrationArchitectureRuntime.md#137-runtime-产物形态冻结决策vb-ux-072026-08-31)、[运行时配置导出定位冻结决策](UnityIntegrationArchitectureRuntime.md#138-运行时配置导出定位冻结决策2026-12-25)、[派生产物](UnityIntegrationArchitectureContracts.md#102-派生产物)。

容器 `null` 与空集合的区分已冻结为 Visitor 显式状态，使用方序列化器不得归一化这两种状态。
对象引用的缺省、显式 `null` 和非空对象同样由 Visitor 显式区分。
字段事件显式区分 `Omitted`、`Null` 和 `Value`，Required 字段不得产生 `Omitted`。


## 8. 游戏内配置加载

- **状态**：未实现，等待运行时配置导出接口和使用方序列化格式冻结后讨论。
- **范围边界**：定义游戏侧如何定位、校验、打开、缓存和按需读取使用方生成的配置文件，包含启动时加载与懒加载、内存占用、线程模型、版本兼容、Source mapping 可选保留和 Player 构建产物根。类型注册、TypeID 映射、未知类型处理和异常传播由游戏侧或使用方序列化器负责。不得让游戏侧重新解析 Authoring 源文件或复制 VisualBridge 的领域语义。
- **验收标准**：真实游戏运行时能从构建产物加载四域配置；使用方序列化器能根据 Visitor 提供的类型名完成类型处理并在失败时抛出明确异常；加载结果与 JSON 参考实现 parity；独立 Player 构建不依赖 `Library`；加载性能和内存边界有可复现测试；不影响 Editor Play、Runtime Bridge 和现有离线 Compile 门槛。
- **未实施原因/决策日期**：当前 `VisualBridge.Runtime` 只提供 compiled artifact 读取和 Runtime Bridge 所需快照，不提供游戏业务配置 API。待导出接口、使用方格式、类型注册、产物根和运行时生命周期逐项冻结后再形成开发任务。
- **相关文档**：[运行时配置导出定位冻结决策](UnityIntegrationArchitectureRuntime.md#138-运行时配置导出定位冻结决策2026-12-25)、[Unity 集成边界](VisualBridgeArchitectureIntegration.md#unity-集成与-bridge-边界)。

## Runtime Config CLI 迁移状态

当前工程运行时配置导出由 Node CLI 和模块 `Export Facet` 负责。工程使用三层布局 `Config`、`VBExtern`、`VBSource`。`Config/VisualBridge.vbproject` 通过 `externRoot` 定位外置运行产物。每个模块声明 `formatId`、`outputRoot` 和 `extension`，其中 `outputRoot` 相对 `Config` 且不能越界。

共享类型 metadata 位于 `VBExtern/Meta/types`，模块 metadata 位于 `VBExtern/Meta/modules`，bundle 位于 `VBExtern/Modules`。metadata 不进入 bundle。Table 导出以完整 `TableDocument` 语义处理 CSV family 和完整 XLSX 工作簿，并保留 partition、row key、dedup policy 与顺序。

VS Code 监听工程声明的 `externRoot`。默认静默窗口为 10 秒，也可配置为 30 秒。事件持续到来会持续延期，系统不设置最大等待时间。稳定快照需要两次文件清单、大小和 hash 一致。校验失败时保留最后一个有效 generation，状态标记为 invalid，暂停依赖新 metadata 的写入。

Unity ConfigExport、Catalog Exporter、Unity 配置导出 CLI 和 NDJSON 导出协议已移除。Unity 保留 Compiler 对外置 metadata 和 CLI 产物的消费能力。