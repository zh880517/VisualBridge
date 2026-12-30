# 与现有架构对比

关键词：`Source/Domain`、`Source/Adapters`、`Source/Hosts/VSCode`、`Source/Hosts/CLI`、`Source/Contracts`、`Source/Modules`、`Packages/com.kyle.visualbridge`、`Source/Domain`、`Source/Application`、`Source/Adapters`。

## 1. 现有结构观察

现有仓库已经形成可运行的功能闭环，文档和协议边界较完整。主要结构问题集中在实现组织，而不是功能定义：

| 现有位置 | 现有职责 | 结构问题 |
| --- | --- | --- |
| `Source/Domain` | Project、Document、Catalog、Reference、Transaction、领域模块接口 | 领域模型、校验、宿主可复用协调逻辑和历史兼容路径在同一 workspace 中演进，无法从目录直接判断端口与实现的所有权 |
| `Source/Hosts/Composition`、`Source/Adapters` | 文本编辑、文件、锁、journal、Provider、模块加载 | 事务与基础设施边界存在，但部分调用由 CLI/VS Code 直接组合，业务流程容易在宿主重复 |
| `Source/Hosts/CLI`、`Source/Hosts/VSCode` | CLI、MCP、Extension Host、Custom Editor、UX 会话 | 宿主组合、协议映射、缓存、模块 facet 和部分业务选择集中在宿主 workspace，替换宿主时影响面大 |
| `Source/Contracts/Schema`、`Generated` | Schema 与生成契约 | 生成物紧邻源码，插件同步副本和 Unity C# 产物存在多处发布接线，生成边界需要额外门禁维护 |
| `Source/Modules/<domain>` | 领域 bundle、Webview、测试和 dist | 领域实现、宿主适配、测试和 bundle 产物同层，模块内部无法清楚表达 domain/application/codec/editor/export 的依赖方向 |
| `Packages/com.kyle.visualbridge` | Unity Runtime、Editor、Compiler、Bridge | Unity 侧边界较清晰，但跨语言消费由现有 Protocol 路径直接接线，发布产物与源码所有权需要在 统一 |
| 各 workspace `test`、`dist`、`artifacts` | 测试和构建产物 | 测试与运行时源并置，发布打包依赖多个 workspace 自己排除文件，存在把测试或旧生成副本带入产物的风险 |

## 2. 结构变化

| 关注点 | 现有架构 | 架构 |
| --- | --- | --- |
| 领域规则 | `Core` 和宿主协调代码交错 | `Source/Domain` 只放领域规则，模块在 `Source/Modules` 独立成纵向切片 |
| 用例编排 | CLI、VS Code、NodeHost 各自组合 | `Source/Application` 定义命令、查询和端口，宿主只做输入映射 |
| 基础设施 | NodeHost、Project、CLI 之间共享实现 | `Source/Adapters` 统一实现文件、Hash、事务、Provider 和模块加载端口 |
| 契约来源 | `Source/Contracts/Schema` 与 Generated 相邻 | `Source/Contracts/Schema` 是唯一源，生成物写入 Products 或构建临时目录 |
| UI | `Source/UI` 与宿主/模块 bundle 多点接线 | `Source/UI` 只接收 ViewModel 和发出用户意图，不直接访问文件或领域对象 |
| 测试 | 分散在 workspace 的 `test` 目录 | 顶层 `Tests/Unit`、`Contract`、`Integration`、`Host`、`E2E`，发布源码不含测试 |
| 发布 | SDK、bundle、VSIX、UPM 各自维护产物目录 | 所有发布物进入 `Products`，`Products/Release` 只接收门禁通过的产物 |
| 迁移 | 旧实现继续作为内部依赖 | 只允许行为对照，禁止导入旧 `Src`，迁移结束一次性删除旧实现 |

## 3. 保留与重写边界

保留的内容是用户可观察行为和冻结契约，包括四域编辑器交互、Project File 语义、Document Lifecycle、Reference/Transaction、MCP 工具、VS Code 路由和 Unity Bridge wire contract。

重写的内容是源码组织、领域对象、用例服务、端口适配器、模块注册、宿主会话和生成/发布流程。旧实现的函数、类层次和防御性分支不作为 的设计依据。

## 4. 对比验证

每个迁移切片必须把现有文档中的行为条目转换成回归用例，并同时验证：

- 的公开入口和参数前置条件是否清晰。
- VS Code、MCP、CLI 是否走同一个 Application 用例。
- 领域层是否能在无宿主环境下测试。
- 生成物和发布包是否不含测试、旧源码和未声明依赖。
- CodeGraph 是否能从关键词定位到文档入口、公开符号和测试门禁。

## 三产物与 Host 边界

目标工程生成 `shared.js`、`modules.vbmodule.js` 和 `mcp.js`。VS Code 与 MCP Host 消费同一组产物，MCP Host 负责工具运行时，模块源码只提供宿主无关的领域能力和工具描述。
