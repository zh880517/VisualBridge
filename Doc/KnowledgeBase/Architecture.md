# VisualBridge Architecture

> 本文是破坏性重构的目标架构。它描述新实现的边界、依赖规则、目录布局、契约规则和发布规则。旧实现只作为行为与 UX 参考，不作为代码模板。

## 1. 重构目标

VisualBridge 重新实现现有功能，保留已确认的用户交互和协议行为，同时消除历史迁移形成的跨层依赖、重复模型和宿主逻辑泄漏。

必须满足以下目标：

- 领域规则可以在不启动 VS Code、Webview、Unity 或文件系统的情况下测试。
- 一个功能的业务规则只存在于一个领域或用例层，适配器不得复制规则。
- 每个公共接口显式表达必需参数、前置条件、返回值和失败结果。
- 底层不对违反接口契约的输入做静默兜底。输入校验在边界完成，领域层接收已解码且满足前置条件的值。
- Schema、生成契约、语义模型、宿主 DTO 和发布物有明确所有权，生成文件不反向成为源代码。
- Webview 保留现有交互语义，只接收视图模型并发出用户意图，不直接修改源文件。
- 测试代码不进入任何运行时或发布源码包。
- 旧实现可以并行作为迁移参考，迁移完成后整体删除，不保留兼容壳层。

## 2. 设计原则

### 2.1 依赖方向

依赖只能从外向内收敛：

```text
宿主组合根
  -> 宿主适配器 / UI 适配器
    -> 用例层
      -> 领域层
        -> 内核类型
          -> 契约类型
```

基础设施实现端口，但领域和用例不能引用基础设施实现。Unity、VS Code、MCP、CLI 都是外部驱动器或被驱动端口的适配器。

### 2.2 边界校验

每个边界负责一次解码和校验：

1. 传输边界把 JSON、Webview 消息、Unity wire bag 解码为输入 DTO。
2. DTO 映射器把输入 DTO 转换成带约束的值对象和命令。
3. 用例层检查可观察的业务前置条件并调用端口。
4. 领域对象只处理已满足构造条件的数据。

领域函数不会反复检查 `undefined`、空字符串、任意对象形状或宿主状态。违反前置条件属于调用方错误，使用显式的 `PreconditionViolation` 结果或抛出边界错误；预期业务拒绝使用命名的领域结果。

### 2.3 身份与显示信息分离

稳定 ID、路径、显示名称、文件名和宿主句柄使用不同的类型。路径和显示名称不能传入需要稳定 ID 的参数。所有跨进程 ID 由契约定义，禁止用数组索引或对象地址代替。

### 2.4 源文件所有权

源文档是唯一权威数据。Catalog、索引、缓存、Unity 产物、Webview 状态和调试状态均为派生数据。写入必须通过命令和事务端口，任何宿主不得直接拼接文本修改源文件。

## 3. 顶层目录

运行时源码根是 `Source/`，旧 `Src/` 根已删除。目录边界以模块、SDK、生成物和发布产品的消费关系为准。

```text
VisualBridge/
├─ Doc/
│  ├─ README.md                 # 文档空间入口
│  ├─ KnowledgeBase/            # 正式知识库
│  └─ Temp/                     # 任务计划，完成后删除
├─ Source/
│  ├─ Contracts/
│  │  ├─ Schema/                # 平台级 Schema 唯一源
│  │  ├─ src/                   # 契约公共类型
│  │  ├─ scripts/               # 生成与校验入口
│  │  └─ contract-manifest.json
│  ├─ Kernel/
│  │  ├─ Identity/
│  │  ├─ Result/
│  │  ├─ Diagnostics/
│  │  ├─ Ordering/
│  │  └─ Serialization/
│  ├─ Domain/
│  │  ├─ Project/
│  │  ├─ Document/
│  │  ├─ Catalog/
│  │  ├─ Reference/
│  │  ├─ Lifecycle/
│  │  └─ Transaction/
│  ├─ Application/
│  │  ├─ Commands/
│  │  ├─ Queries/
│  │  ├─ Ports/
│  │  └─ Services/
│  ├─ Adapters/
│  │  ├─ FileSystem/
│  │  ├─ Persistence/
│  │  ├─ Transactions/
│  │  ├─ Providers/
│  │  └─ Modules/
│  ├─ Hosts/
│  │  ├─ VSCode/
│  │  ├─ CLI/
│  │  └─ MCP/
│  ├─ UI/
│  │  ├─ Shell/
│  │  ├─ Form/
│  │  └─ Editors/
│  └─ Modules/
│     ├─ Graph/schema/          # Graph 领域 Schema
│     ├─ Entity/schema/         # Entity 领域 Schema
│     ├─ Structured/schema/     # Structured 领域 Schema
│     ├─ Table/schema/          # Table 领域 Schema
│     └─ Shared/
│        ├─ Form/
│        └─ Ui/
├─ SDK/
│  ├─ Module/                   # @visualbridge/module-sdk 源码
│  └─ MCP/                      # @visualbridge/mcp-sdk 源码
├─ Packages/
│  └─ com.kyle.visualbridge/
├─ Tests/
│  ├─ Unit/
│  ├─ Contract/
│  ├─ Integration/
│  ├─ Host/
│  ├─ E2E/
│  └─ Fixtures/
├─ Products/
│  ├─ Generated/Protocol/
│  ├─ SDK/Module/
│  ├─ SDK/MCP/
│  ├─ Modules/
│  ├─ Packages/
│  ├─ VSCode/
│  ├─ .staging/
│  └─ Release/
└─ Tools/
   ├─ Architecture/
   ├─ Build/
   ├─ Documentation/
   ├─ ProtocolContract/
   ├─ TestSupport/
   └─ Release/
```

`Source/` 是唯一运行时源码根。`Source/Modules` 存领域扩展源码和 bundle 入口，`SDK/Module` 与 `SDK/MCP` 存独立 SDK 源码，`Products/SDK` 只存 SDK 发布产物。`Tests/` 只存测试，workspace 的 `files` 与发布打包规则不得包含它。`Products/`、各 workspace 的 `dist/`、VSIX、bundle、tgz 和 Unity 编译产物均由构建生成，不能作为源码依赖。

平台 Schema 的唯一源是 `Source/Contracts/Schema`，Entity、Graph、Structured、Table 领域 Schema 的唯一源分别是各模块的 `schema` 目录。所有根目录登记在 `Source/Contracts/contract-manifest.json`。`Tools/ProtocolContract` 同时读取平台和四个模块 Schema，并把 TypeScript、C# 和 schema index 生成到 `Products/Generated/Protocol`。Unity Runtime 程序集携带的 C# 文件是由同一结果复制的随包生成载荷。

## 4. 包与层职责

### 4.1 Contracts

`@visualbridge/contracts` 拥有 JSON Schema、消息表、版本、错误码和生成器。Schema 是唯一事实源，生成 TypeScript、C# wire/data bag、schema index 和校验元数据。生成产物只能由构建脚本写入 `Products/Generated` 或 workspace 的临时构建目录。

### 4.2 Kernel

`@visualbridge/kernel` 只提供宿主无关的值对象和基础结果类型。典型类型包括 `ProjectId`、`DocumentId`、`DocumentTypeId`、`SourcePath`、`ContentHash`、`Generation`、`Cursor`、`Diagnostic` 和 `PreconditionViolation`。Kernel 不知道文档、Catalog、文件、VS Code 或 Unity。

### 4.3 Domain

`@visualbridge/domain` 按业务上下文拆分 Project、Document、Catalog、Reference、Lifecycle 和 Transaction。领域层拥有实体、聚合、解析器接口、操作语义、引用闭包和状态机。领域对象不执行 I/O，不依赖具体序列化库和宿主 API。

### 4.4 Application

`@visualbridge/application` 暴露命令和查询用例。用例定义端口接口、输入契约、输出 DTO 和事务边界。一个命令只编排领域对象与端口，不在宿主层重复业务流程。

### 4.5 Adapters

`@visualbridge/adapters` 实现文件系统、Hash、锁、journal、Provider 进程、模块加载和时间等端口。适配器在入口处完成外部数据解码，得到严格的端口参数后再调用用例。适配器不得把 `undefined` 传播到内部接口。

### 4.6 Hosts

`Source/Hosts/VSCode`、`CLI`、`MCP` 是组合根。它们负责生命周期、权限、协议映射、会话和 UX 连接。VS Code Host 管理 Custom Editor、Webview epoch、冲突交互和诊断呈现。MCP 和 CLI 只把工具输入映射成同一组 Application 命令与查询。

### 4.7 UI

UI 包只包含 Shell、主题、布局、表单和编辑器渲染。组件接收不可变 ViewModel，通过事件发出用户意图。ViewModel 由 Host 或领域模块适配器生成，UI 不直接读取文件、调用 Node API 或实例化领域对象。

## 5. 领域模块结构

每个领域模块拥有独立边界，使用同一模板：

```text
Source/Modules/Graph/
├─ Contract/       # 领域 Catalog/Document Schema 片段和生成绑定
├─ Domain/         # Graph 实体、连接规则、稳定操作
├─ Application/    # Graph 命令、查询、端口组合
├─ Codec/          # JSON/CSV/XLSX 等权威载体编解码
├─ Editor/         # Webview ViewModel 与交互映射
├─ Export/         # Unity/外部工具派生产物导出
└─ package.json
```

领域模块只能通过 `@visualbridge/contracts`、`@visualbridge/kernel`、`@visualbridge/domain` 和公开 Application 端口接入平台。模块不能引用 VS Code、Unity、Node 文件系统或另一个领域的内部目录。跨领域能力只能通过 Reference、Form、Lifecycle 等平台端口完成。

## 6. 接口和参数规则

- 公共函数使用命名输入对象，参数名称表达语义，禁止位置参数承载多个相同基础类型。
- 必填参数使用非可空类型和 branded value object。可选值只能在业务语义确实允许缺省时出现。
- 构造器只接受已经通过边界解析的输入。`create`、`parse`、`decode` 是唯一允许返回校验失败的入口。
- 领域内部使用不可变对象和穷举联合类型。状态转换通过命名方法完成，禁止任意字段写入。
- 预期业务拒绝返回领域结果，例如 `OperationRejected`、`ConflictDetected`、`CatalogStale`。编程错误和违反调用约定使用 `PreconditionViolation`，不在底层静默修复。
- 文件、进程、网络、Unity 和 VS Code 错误只在对应适配器转换为稳定的端口错误，不能把原始宿主异常泄漏到领域。
- 禁止 `catch {}`、`|| default`、可疑的空数组回退和“找不到就新建”作为跨层默认行为。默认值必须写入契约或用例规范。

## 7. UX 保留契约

迁移必须保持以下外部行为：

- 四类文档的打开、创建、保存、复制、移动、删除、冲突恢复和撤销/重做交互。
- Graph、Entity、Structured、Table 的字段、引用选择器、诊断和 Document Browser 交互。
- VS Code Custom Editor 路由、Webview epoch、Workspace Trust、Restricted Mode、命令 ID 和状态呈现。
- MCP 的工具名称、查询/操作语义、`baseHash`、事务结果和错误码。
- Unity Profile、Catalog、Compile、Editor Bridge 和 Runtime Bridge 的已冻结 wire contract。

UX 保留只意味着用户可观察行为和契约稳定，不允许把旧 Host 或 Webview 内部实现复制到。

## 8. 测试与发布

测试按照依赖方向分层：

- `Tests/Unit` 验证 Kernel、Domain 和纯模块规则。
- `Tests/Contract` 验证 Schema、生成物、版本和跨语言字节一致性。
- `Tests/Integration` 验证 Application 与 Adapters 的端口组合。
- `Tests/Host` 验证 VS Code、CLI 和 MCP 生命周期及 UX 连接。
- `Tests/E2E` 验证真实 VS Code Extension Host、Unity Editor/Player Bridge 和打包资产。

测试夹具放在 `Tests/Fixtures` 或 `Tools/TestSupport/fixtures`，禁止从源码包导入测试文件。

发布流水线只从以下源生成产物：

```text
Source/Contracts/Schema -> Products/Generated
SDK/Module + SDK/MCP + Source -> Products/SDK/Module/*.tgz and Products/SDK/MCP/*.tgz
Source/Modules + Module SDK + Module Builder -> Products/ModuleSources/*.tgz, Products/ModuleBuilder/*.tgz and Products/Modules/{shared.js,modules.vbmodule.js,mcp.js}
Source/Hosts/VSCode + Source/UI -> Products/VSCode/*.vsix
Packages/com.kyle.visualbridge -> UPM package archive
```

`Products/Release` 只接收经过契约、类型、单元、宿主和 E2E 门禁的产物。发布包不包含 `Tests`、源码地图以外的开发脚本、旧 `Src`、临时文档或未声明的依赖。

## 9. 迁移和删除规则

迁移采用纵向切片，每个切片同时交付领域、用例、适配器、Host 接线和测试。旧实现只允许通过行为对照工具访问，不允许被 import。

完成一个切片需要满足：

1. 新目录中的功能通过契约测试和行为回归。
2. VS Code/MCP/Unity 的用户可见交互保持一致。
3. 依赖检查证明没有向旧 `Src` 反向依赖。
4. 发布包只引用 构建产物。
5. 文档补充关键词、入口、调用关系和验证命令。

所有切片完成后，删除旧源码、旧 workspace、旧生成副本和只为兼容旧结构保留的脚本。删除动作必须在一次独立迁移任务中进行，并通过全量构建、测试、打包和文档门禁。

## 10. 搜索关键词与文档关系

每份领域文档必须在开头声明 `关键词`、`入口`、`依赖`、`产物` 和 `验证`。关键词使用稳定代码标识符、Schema 名称、命令 ID、目录名和错误码。跨文档关系使用 Markdown 链接，不使用只存在于聊天记录中的隐式约定。

文档索引由 `Doc/KnowledgeBase/README.md` 维护，文档门禁检查链接、锚点、Schema 示例和命令。CodeGraph 以 `Source/` 为索引根，文档中的入口符号必须与实际公开导出保持同名。

## 11. 当前 实现状态

当前分支已经建立以下可独立构建的 包：

- `@visualbridge/contracts`：契约架构版本、Schema 来源模型和 JSON 类型。Schema 源与生成入口已完成阶段 B 的第一步，宿主兼容副本仍待删除。
- `@visualbridge/kernel`：branded identity、SourcePath、ContentHash、Result、Diagnostic 和前置条件结果。
- `@visualbridge/domain`：ProjectDefinition、DocumentCodec、DocumentType、DocumentSession、DocumentTypeRegistry。
- `@visualbridge/application`：打开/保存 Document command 和文件读写端口。
- `@visualbridge/adapters`：Project File codec、文件文档存储和 SHA-256 前置校验。
- `@visualbridge/graph-module`、`@visualbridge/entity-module`、`@visualbridge/structured-module`、`@visualbridge/table-module`：四域核心语义与 codec 的第一版纵向切片。
- `@visualbridge/form-module`、`@visualbridge/ui`、`@visualbridge/vscode-host`、`@visualbridge/mcp-host`、`@visualbridge/mcp-host`：共享字段校验、UX Interaction Contract 和宿主组合根骨架。

这些包已经接入 `npm run build`、`npm run check`、`npm run test`。它们尚未替换现有 VS Code、MCP、Unity 和发布入口，后续阶段必须继续完成宿主接线、契约迁移、UX 回归和旧实现删除。

## Runtime facade

模块源码和 MCP 入口通过 `@visualbridge/module-runtime` 取得公共 Contracts、Kernel、Domain、Form 与 MCP 契约。构建器将 facade 解析为同目录 `shared.js`，模块和 MCP 产物不重复内联公共运行时。
