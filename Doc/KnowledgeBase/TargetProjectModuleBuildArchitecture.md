# 目标项目模块构建架构

## 1. 文档定位

本文定义目标项目使用 VisualBridge 时的模块构建与交付边界。目标项目包含使用 VisualBridge 的游戏工程、ActionEditor 或其它 Authoring Project。

本文补充以下文档中的模块与外部工程设计：

- [模块系统](ModuleSystem.md)
- [外部工程目录布局](ExternalProjectLayout.md)
- [模块平台契约](Contracts/Appendix-D-ModulePlatform.md)
- [ActionEditor 外部集成](ActionEditorExternalIntegration.md)

## 2. 目标

目标项目需要同时满足以下条件：

1. 内置 Graph、Entity、Structured 和 Table 模块也由目标项目的构建流程编译。
2. 目标项目可以在内置模块提供的公开扩展点上加入项目专属语义、操作、Catalog、校验或编辑器展示。
3. 内置模块源码、项目扩展源码和公共依赖在构建期形成目标项目自己的最终模块产物。
4. VS Code 与 MCP 使用同一份目标项目最终产物，保持解析、校验、操作、引用、生命周期和导出语义一致。
5. 运行时只装载已经生成并经过校验的模块 Bundle，不在 VS Code、MCP 或 Unity 运行时编译 TypeScript，也不从源码目录加载模块。
6. 构建输入、构建器版本、协议版本、模块 API 版本与最终产物 Hash 可以复现和审计。

## 3. 当前设计中的冲突

当前架构仍有一条以预构建 Bundle 为中心的交付路径：

- `Tools/ModulePackaging` 从 VisualBridge monorepo 的 `Source/Modules/*` 读取入口。
- 构建结果写入 `Products/Modules/*.vbmodule.js`，并可复制到测试工程。
- 外部工程通过 `externRoot` 和 `modules[].entry` 直接指向生成根下的 `*.vbmodule.js`。
- Release 清单把四个模块 Bundle 作为可以安装的产品资产。

这条路径适合 VisualBridge 仓库自身的测试和基线验证，不能作为目标项目的最终交付模型。它存在以下问题：

1. 目标项目无法在构建内置模块时加入自己的扩展源码。
2. 目标项目只能在 Bundle 之外提供配置，不能修改内置模块的语义实现。
3. 现有 ModuleLoader 对同一个 `editor` 只保留一个成功注册者。第二个 Bundle 不能以同一个 `editor` 追加能力。
4. 当前设计明确不做模块 overlay 或同分类替换，单独交付一个扩展 Bundle 不能解决内置模块扩展问题。
5. 当前构建器依赖仓库相对路径和私有 workspace，不能直接作为目标项目的独立构建工具。

因此，目标项目扩展内置模块必须发生在构建期。运行时继续保持一个模块 ID、一个 editor owner 和一个最终 Bundle。

## 4. 目标交付模型

VisualBridge 向目标项目交付源代码依赖和构建工具。目标项目自行生成最终模块 Bundle。

```text
VisualBridge Release
  ├─ Module SDK
  ├─ Module Builder
  ├─ Graph module source
  ├─ Entity module source
  ├─ Structured module source
  ├─ Table module source
  ├─ Shared UI / Form source
  ├─ Protocol / Contract packages
  ├─ VS Code extension
  ├─ CLI / MCP Host
  └─ Unity UPM package

Target Project
  ├─ module lockfile
  ├─ built-in module source dependencies
  ├─ project module extension source
  ├─ project build configuration
  └─ generated module Bundle
       ├─ modules.vbmodule.js
       ├─ modules.vbmodule.js
       ├─ modules.vbmodule.js
       └─ modules.vbmodule.js
```

目标项目生成的 Bundle 是运行时唯一的模块代码输入。VisualBridge Release 中的 Bundle 可以作为仓库测试基线或迁移辅助文件保留，但不再是目标项目的规范输入，也不能替代目标项目构建。

## 5. 各类交付物的边界

### 5.1 内置模块源码包

内置模块源码包提供目标项目构建所需的 TypeScript 源码、领域 Schema、公开扩展点、模块清单和构建所需资源。每个领域可以独立发布，也可以由一个内置模块源码包集合发布。

源码包必须遵守以下边界：

- 只能依赖 Module SDK、公开 Contracts、Kernel、Domain 和共享 UI/Form 包。
- 不得依赖 VS Code API、Webview Host 消息、Unity API、MCP Transport 或目标项目的私有路径。
- 不得要求目标项目复制 VisualBridge monorepo 的 workspace、测试目录或开发缓存。
- 测试夹具和开发脚本与可交付源码分离，不进入运行时 Bundle。
- 领域 Schema 仍以模块源码包为事实来源，生成物由目标项目构建流程产生。

### 5.2 Module SDK

Module SDK 是模块源码和项目扩展源码的公共开发接口。它提供模块注册类型、Contracts、Kernel、Domain、Catalog、Document、Reference、Operation、Lifecycle、Webview 和公开扩展点所需的类型与运行时函数。

目标项目在构建内置模块或编写项目扩展时使用 Module SDK。Module SDK 不负责 MCP stdio Transport，也不负责 VS Code 生命周期。

Module SDK 需要明确区分以下接口：

- 内置模块可以实现的基础模块接口。
- 目标项目扩展可以调用的稳定扩展接口。
- 仅供 VisualBridge 内部维护的实现细节。

当前已冻结的最小项目扩展接口是 `DomainModuleExtension` 和 `composeDomainModule`。目标项目可以在自己的 `entries/*.ts` 中调用 `createGraphModule`、`createEntityModule`、`createStructuredModule` 或 `createTableModule`，将扩展按稳定 ID 合入单一模块 owner。更细粒度的 Catalog、Webview、MCP facet 扩展仍必须继续遵守本节公开接口边界。

内置模块的内部文件结构、未声明的函数和内部状态不属于扩展 API。目标项目扩展不能通过路径导入内置模块内部实现来绕过扩展边界。

### 5.3 Module Builder

Module Builder 是可在目标项目独立运行的确定性构建工具。当前仓库内的 `Tools/ModulePackaging` 已提供可安装的 Builder 归档和 `visualbridge-module-builder` 入口。

Builder 至少负责以下工作：

1. 解析目标项目的模块锁文件和构建配置。
2. 解析内置模块源码包、Shared UI/Form 包和项目扩展源码。
3. 校验 SDK、Protocol、Module API 和扩展点版本。
4. 在构建期合成内置模块与项目扩展。
5. 打包 Webview 资源和宿主入口。
6. 校验 Bundle 可求值、Manifest 形状、`apiVersion`、`editor` 归属和依赖闭包。
7. 输出确定性 `.vbmodule.js` 和构建摘要。
8. 计算最终 Bundle 的 SHA-256，并提供给 Project File 或发布流水线。

Builder 不能在运行时由 ModuleLoader 隐式启动。构建失败必须阻止目标项目使用新的模块代次，并保留上一个有效产物。

### 5.4 MCP SDK

MCP SDK 继续面向 MCP Host 和自定义 MCP Transport。它提供固定 MCP 工具的请求、响应、错误和 Router 类型。

目标项目的模块扩展不需要依赖 MCP SDK。扩展模块通过 Module SDK 提供 `mcp` facet 或其它模块能力，内置 MCP Host 在运行时读取最终 Bundle 并路由到这些能力。只有目标项目需要自行实现 MCP Host、替换 Transport 或增加独立 MCP 工具时，才使用 MCP SDK。

## 6. 扩展在构建期合成

### 6.1 单一最终 owner

每个内置 `editor` 在最终 Bundle 中保持一个 owner。目标项目扩展不作为第二个同 ID 模块在运行时抢占已有 owner。

Builder 在构建期将扩展合成到对应的内置模块中，并生成一个新的目标项目模块版本。最终 Bundle 的 Manifest 仍然声明一个稳定模块 ID 和一组稳定 editor ID。

### 6.2 扩展点

内置模块需要为项目扩展显式提供扩展点。当前已实现的最小扩展点是模块级包装和 `createDocumentType` 工厂组合：

- `DomainModuleExtension` 通过稳定 `id` 和目标 `editor` 绑定到一个内置模块。
- `composeDomainModule` 按扩展 ID 排序、拒绝重复 ID、editor 冲突和 manifest 改写。
- 目标项目在源码包根的 `entries/*.ts` 提供最终入口。Builder 优先使用该目录，缺失时使用源码包内置入口。

以下类别仍属于后续可扩展的细粒度接口：

- Catalog 定义和 Catalog 绑定。
- Document Type 约束和项目业务子类。
- 字段、默认值和共享表单展示。
- 只读校验、Operation 守卫和状态转换校验。
- Reference kind、候选解析和定位信息。
- MCP 语义查询和模块 Export Facet。
- Webview 的公开渲染区域、工具栏动作或 ViewModel 转换。

具体扩展点的形状、调用顺序、错误映射、异步行为和版本策略必须进入 Module SDK。未声明为扩展点的内部实现不能被目标项目依赖。

### 6.3 合成规则

构建期合成必须具备以下规则：

- 扩展目标必须指向明确的内置模块 ID、editor ID 和扩展点 ID。
- 扩展顺序来自锁文件或构建配置，不能依赖文件系统枚举顺序。
- 同一个扩展点出现多个互斥实现时，Builder 报错并停止构建。
- 扩展 API 或 Module API 不兼容时，Builder 报错并停止构建。
- 生成的 Bundle 需要保留内置模块版本、扩展版本、SDK 版本和协议 Hash 的构建摘要。
- 合成过程不能改变 ModuleLoader 的运行时授权、路径检查、Hash 检查和释放语义。

当前不采用运行时 overlay、动态补丁或按加载顺序替换同一个 editor。这样可以继续保持 VS Code 与 MCP 的注册表行为一致。

## 7. VS Code 与 MCP 的共用关系

目标项目构建完成后，VS Code 和 MCP 都读取 Project File 的 `externRoot` 与 `modules[].entry`，并装载同一份生成 Bundle。

```text
Target Project Source
        │
        ▼
Module Builder
        │
        ▼
Project Final Bundle
        ├─ VS Code ModuleLoader
        └─ MCP / NodeHost ModuleLoader
```

两类宿主分别维护自己的工程注册表和生命周期，但不分别编译模块，也不维护两套领域语义。MCP 继续负责工具路由、Host 事务和协议错误映射。领域语义由最终 Bundle 的 Module facet 提供。

## 8. Project File、externRoot 与 Hash

### 8.1 Project File

Project File 继续只声明运行时需要的最终模块入口：

- `externRoot` 指向目标项目生成模块产物所在的工具根目录。
- `modules[].entry` 指向生成的 `.vbmodule.js`。
- `modules[].id` 必须与最终 Bundle 的 Manifest 一致。
- `modules[].hash` 记录最终 Bundle 的 SHA-256。开发期可以沿用当前可选语义，发布和 CI 应要求存在并匹配。

源码包版本、Builder 版本、Node 版本、扩展列表和源码 Hash 放在目标项目的模块锁文件或构建摘要中，不塞入运行时模块 Manifest 的未定义字段。

### 8.2 目录与路径

目标项目可以把源码和生成物分开：

```text
TargetProject/
├─ Config/
│  └─ VisualBridge.vbproject
└─ VisualBridge/
   ├─ Modules/                  # 源码依赖和项目扩展
   ├─ Tools/                    # SDK、Builder 和 lockfile
   ├─ MCP/                      # MCP 工具
   ├─ Generated/                # 模块与单文件 MCP 生成产物
   └─ Meta/{types,modules}/     # metadata
```

`externRoot` 指向 `VisualBridge/Generated` 或等价的生成目录。源码包、Builder、MCP 工具、临时 `node_modules` 和生成产物都必须留在目标项目声明的工作区边界内，不能通过符号链接、junction 或路径别名逃逸。

### 8.3 Trust 与授权

构建期执行 TypeScript、Node 依赖和项目扩展代码属于目标项目的构建行为，应由目标项目自己的构建权限和 CI 策略控制。

运行时规则保持不变：

- VS Code 只有在 Workspace Trust 和本地 `file` Project Root 满足要求时才装载模块。
- Restricted Mode 下不求值模块入口。
- MCP 仍通过 `VISUALBRIDGE_MODULES_ENABLED=1` 显式启用模块。
- MCP 在请求开始时重新校验入口真实路径和最终 Bundle 字节。
- Bundle Hash 不匹配时停用当前模块，不回退到其它工程的同名模块。

构建期可信不能替代运行时授权，运行时授权也不能替代源码构建审查。

## 9. Unity 接入边界

Unity UPM 包继续只包含 Unity C# Runtime、Editor、协议生成载荷和 Unity 所需资源。它不在 Unity C# 程序集中编译 TypeScript，也不把 `@visualbridge/mcp-sdk` 放入 UPM 包。

目标项目可以通过以下方式触发 Module Builder：

- Unity Editor 菜单或 Project Settings 调用外部 Node Builder。
- Unity CLI 在 CI 中控制 Editor 并调用 Builder。
- 目标项目自己的 Node 构建任务先生成 Bundle，再运行 Unity Compile 或导出任务。

Unity Editor 可以负责检查 Builder 是否成功、最终 Bundle Hash、模块 API 版本、Catalog 输入和导出目录。Unity Compiler 与 Runtime 只消费最终 Bundle 通过 CLI/NodeHost 产生的受校验产物，不直接读取 TypeScript 源码。

目标项目需要 Node 时，Release 可以提供固定 Node 版本要求或包含 Node Runtime 的独立 Builder。这个选择不改变 Unity Package 的程序集边界。

## 10. 迁移原则

迁移按以下顺序进行：

1. 从 `Tools/ModulePackaging` 抽出不依赖 VisualBridge monorepo 相对路径的 Module Builder API。
2. 为 Graph、Entity、Structured、Table 和 Shared UI/Form 建立可独立安装的源码包。
3. 把 Module SDK 中的模块注册、扩展点、合成结果和构建摘要类型冻结成公开契约。
4. 为内置模块增加项目扩展的构建期合成入口，并保留未扩展时的默认行为。
5. 更新 Builder，使其可以在临时目标项目中使用独立 lockfile 完成全量构建。
6. 将测试工程改成“源码安装 → 目标工程构建 → VS Code/MCP 加载生成 Bundle”的门禁。
7. 将 `ExternalProjectLayout` 从直接安装内置 Bundle 改为安装源码包与 Builder，并将 Project File 改为引用生成目录。
8. Release 清单默认发布 SDK、源码包和 Builder。四域 Bundle 变成目标项目构建输出，仓库内保留的 Bundle 只作为测试或迁移基线。
9. 增加以下验证：确定性字节重建、扩展点冲突、API 版本不兼容、Bundle Hash 漂移、VS Code/MCP 注册表 parity、Restricted Mode、MCP 授权和 Unity 导出链路。
10. 完成迁移后，删除只支持仓库相对路径的外部构建假设和仅安装预构建 Bundle 的文档路径。

迁移过程中保持最终 `.vbmodule.js` 的 ModuleLoader 运行时形状，避免同时改变构建契约与宿主装载契约。

## 11. 明确非目标

本方案不包含以下内容：

- 在 VS Code、MCP 或 Unity 运行时即时编译 TypeScript。
- 在运行时读取目标项目的模块源码并自行打包。
- 通过第二个同 editor Bundle 覆盖或叠加内置模块。
- 运行时热替换、远程下载或模块市场。
- 把 MCP Transport、stdio Router 和 MCP Host 生命周期混入 Module SDK。
- 把 TypeScript Module 源码、Node `node_modules` 或 Module Builder 放进 Unity UPM Runtime 程序集。
- 通过 Project Provider 绕过模块扩展契约来提供自定义 Webview、写入 Operation 或新的模块 owner。

## 12. 待决项

以下事项需要在实现阶段单独冻结：

1. 内置模块源码的发布粒度，是按四个领域发布，还是提供一个可拆分的源码集合。
2. Module Builder 的交付形式，是 npm 包、独立 MCP Host，还是包含 Node Runtime 的可执行文件。
3. 目标项目扩展点的最小集合、生命周期和版本兼容策略。
4. 构建期合成配置和扩展排序的锁文件格式。
5. 目标项目源码包的许可证、第三方依赖和离线镜像策略。
6. 生成 Bundle 的默认目录、是否提交版本控制，以及 CI 缺失产物时的门禁行为。
7. 发布构建是否要求 `modules[].hash`，以及是否引入签名或仅保留 SHA-256。
8. Unity Project Settings 与 Node Builder 的调用协议、日志格式和错误码映射。
9. 源码包中的 Catalog Schema、Webview 资源和 Shared UI/Form 是否与 Module SDK 分包。

## 三产物与目标工程序列化器

目标工程构建输入必须包含内置模块源码、`@visualbridge/module-runtime` facade 和 `Source/Project/Serialization/` 下每个声明模块的 `ModuleExportSerializer`。Builder 输出 shared、modules 和 mcp 三份 CommonJS 产物。MCP 产物显式注入目标工程序列化器，平台不会推测游戏项目的导出格式。

Project File 的 `artifacts` 是唯一产物入口。运行时不接受旧的按 editor Bundle 字段。
