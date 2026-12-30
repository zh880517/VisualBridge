# VisualBridge Backlog

> 本文登记仍未完成或已延期的能力。现行实现见 [VisualBridge 架构设计](VisualBridgeArchitecture.md) 与 [Unity Editor 接入架构](UnityIntegrationArchitecture.md)，历史路线图见 [Archive](Archive/)。

已实现的部分按下文所述范围使用。新增公开接口前需明确设计、验收门槛，以及连接与安全相关的威胁模型。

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

## 5. 统一 CLI/MCP 产品入口

仓库的私有工作区 [@visualbridge/cli](../../Source/Hosts/CLI/README.md) 已提供 Node 命令 `visualbridge export`，用于执行模块定义的配置导出。其输入和输出见 [Node CLI 与 Unity 编译产物](UnityIntegrationArchitectureRuntime.md#138-node-cli-与-unity-编译产物)。

待定范围是统一 `visualbridge` 产品入口的完整命令面，包括工程发现、校验、诊断、预演与操作命令。当前 `visualbridge export` 和独立 MCP stdio Server 已落地，但入口仍分属两个 workspace。后续应复用 Core、Lifecycle、Project Transaction 和 NodeHost 服务，CLI 负责 argv/退出码/JSON 输出，MCP 负责 JSON-RPC Tool Schema，并合并为 `visualbridge export` 与 `visualbridge mcp` 两个子命令。不得维护两套业务实现。

## 6. Unity 侧 XLSX 载体编译

- **状态**：未实现。Table V1 的 Unity 侧离线编译只支持 CSV family；`.xlsx` 路由到 table documentType 时以 `table.xlsxUnsupported` 明确拒绝。
- **范围边界**：在 Unity 侧直接消费 XLSX（OOXML zip+xml）并产出与 CSV family 等价语义的编译产物，包括工作表/分区映射、cell encoding、有效行去重与 Source 映射。不得在 Unity 侧建立 Table Catalog 生成器或 `ScriptableObject` 包装层；不包含宏、`.xls`、透视表、图表、外部链接、公式编辑与任意工作簿往返保真。
- **验收标准**：Unity 编译器可直接读取 XLSX 并产出与同一 Catalog/数据等价于 CSV family 的产物；工作表顺序、分区、cell encoding、`error`/`keepFirst`/`keepLast` 去重策略有 parity 测试；不新增违反依赖策略的第三方解压/解析依赖（或先完成依赖决策）；`table.xlsxUnsupported` 仅保留给不受支持的 XLSX 子集；文档更新。
- **未实施原因/决策日期**：XLSX 是 OOXML zip+xml，Unity 侧没有内置等价物，且 Package 不引入第三方解压/解析依赖；V1 先以 CSV family 收敛载体边界。2026-08-31 范围裁定。
- **相关文档**：[Table Import / Compile 设计记录](UnityIntegrationArchitectureContracts.md#134-table-import--compile-设计记录vb-ux-042026-08-31)、[Table Semantic Model V1 的 XLSX 边界](TableSemanticModel.md#9-xlsx-边界)、[Unity 领域扩展任务清单（已归档）](Archive/UnityDomainAndRuntimeRoadmap.md)。

## 7. 游戏内配置加载

`VisualBridge.Runtime` 提供编译产物快照和 Runtime Bridge 服务。模块导出的游戏配置仍由项目侧读取。通用游戏内加载接口尚未实现。

后续需按目标格式确定文件定位和校验方式、类型注册、版本策略、线程模型、缓存、按需加载与 Source Mapping 保留策略。验收需在独立 Player 上脱离工程 `Library` 加载四域配置，核对与参考数据的语义一致性，验证错误处理、性能和内存边界，同时回归 Editor Play、Runtime Bridge 与离线编译。

参见 [Node CLI 与 Unity 编译产物](UnityIntegrationArchitectureRuntime.md#138-node-cli-与-unity-编译产物)与 [Unity 集成边界](VisualBridgeArchitectureIntegration.md#unity-集成与-bridge-边界)。

## MCP Host 入口更新

模块导出工具由 MCP Bundle 提供，平台不再维护独立 visualbridge export 产品入口。
