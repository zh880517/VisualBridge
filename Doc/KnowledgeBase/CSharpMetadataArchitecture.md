# C# Metadata 架构与交付

本页是 C# Metadata 外部生成链路的正式架构文档。它把 C# Attribute、metadata-only 扫描、统一类型模型、四域 Provider、确定性输出、Module Builder、宿主消费和发布安装放在同一条可追踪链路中。实现已完成的验证结果见 [C# Metadata 全链路验证记录](CSharpMetadataValidation.md)。

## 文档导航

- [C# Metadata 全链路验证记录](CSharpMetadataValidation.md)：T15 的命令、结果、Hash 与环境限制。
- [模块系统](ModuleSystem.md)：Project File、三份 Bundle 和 sidecar 的宿主装载契约。
- [目标项目模块编译架构](TargetProjectModuleBuildArchitecture.md)：目标项目 Builder、源码包和最终 Bundle 的职责。
- [外部工程目录布局](ExternalProjectLayout.md)：Config、externRoot、Generated 与 metadata sidecar 的物理布局。
- [Unity 接入架构契约](UnityIntegrationArchitectureContracts.md)：Unity Compiler 对外部 Catalog 和 metadata 的消费边界。
- [Unity 接入手册](UnityIntegrationManual.md)：目标 Unity 工程的配置、Compile 和故障恢复操作。
- [发布质量](ReleaseQuality.md)：Node、VSIX、Unity E2E 和发布门禁。

以下章节整合了原 Doc/Temp 中已经完成的设计文档。任务拆分本身不作为正式契约维护。

## 1. 设计总览与冻结边界


## 文档状态

- 状态：已落地，正式架构契约
- 范围：记录已实现的架构边界、交付契约与维护规则
- 目标：把 C# 程序集作为模块元数据和四域 Catalog 的唯一语义来源
- 适用对象：Unity Package、外部 Metadata CLI、Module Builder、VS Code、MCP 和目标项目构建流程

## 1. 设计总览

VisualBridge 的 C# Attribute 是领域元数据的唯一语义来源。生成过程放在 Unity Package 之外，由独立的 C# Metadata CLI 或 Module Builder 调用该 CLI 完成。

Unity Package 不恢复 Catalog Export 菜单、Unity `TypeCache` 导出入口或 Unity 内部写 Catalog 的流程。Unity Compiler 只消费已经生成的 Catalog、模块 metadata 和编译输入。

```text
C# 程序集 + Metadata Source Manifest
                ↓
       C# Metadata CLI
                ↓
  ┌─────────────┼──────────────────┐
  ↓             ↓                  ↓
Meta/types   Meta/modules       Config/Catalog
.vbtypes     模块 sidecar        四域 .vb*catalog
  └─────────────┬──────────────────┘
                ↓
   VS Code / MCP / Unity Compiler / Module Builder
```

## 2. 方案拆分

本页将原设计拆分合并为以下章节，目录链接从本页顶部导航进入。

- 设计总览与冻结边界
- 元数据层次、输入与宿主边界
- 程序集扫描与统一类型模型
- 四域 Catalog 生成规则
- Module Metadata Provider 扩展
- 确定性输出与工具职责
- 工具发布与目标工程接入

## 3. 已冻结的方向

### 3.1 输入和解析

- 语义输入是编译后的 C# DLL。
- 工程文件只提供构建配置、程序集路径和扫描范围。
- 解析器本身是独立的 .NET C# CLI。
- 首选 `System.Reflection.MetadataLoadContext` 和 `PathAssemblyResolver`。
- 不启动 Unity Editor，不使用 Unity `TypeCache`，不执行业务构造函数。

### 3.2 输出

- `Meta/types` 保存共享类型 metadata。
- `Generated/Meta/modules/<moduleId>` 保存模块 sidecar，Project File 使用相对 `externRoot` 的 `Meta/modules/<moduleId>/...` 路径。
- `Config/Catalog` 保存四域 Catalog。
- 生成结果有独立的 sourceHash、文件 Hash、Generate/Check 和 stale 检查。

### 3.3 扩展

- 四个内置领域使用平台维护的固定 Builder。
- 通用模块直接复用 `.vbtypes` 生成器。
- 自定义 C# Attribute 模块通过 Module Metadata Provider 扩展。
- 新模块通常只增加 Provider、Schema、Manifest 和测试，不修改 Core Scanner 或 Unity Package。

## 4. 迁移阶段

1. 冻结 Metadata Source Manifest、输出目录、providerId、Hash 规则和错误模型。
2. 从历史 Exporter 抽取共享字段模型、类型映射、canonical JSON、Schema Validator、sourceHash 和原子写入逻辑。
3. 按 Structured、Entity、Graph、Table 的顺序迁移四域 Builder。
4. 接入 `Meta/types`、`Meta/modules` 和 `modules[].typeMetadata`。
5. 让 Unity Compiler 只消费外部生成物，并逐步移除重复的 C# 语义解析。
6. 将 `metadata generate/check` 接入目标项目构建门禁和发布清单。

## 5. 验收摘要

- C# Attribute 变化可以确定性更新受影响的 metadata 和 Catalog。
- 相同输入连续生成时文件清单和字节完全一致。
- Check 能发现漂移、缺失和 stale 输出。
- 四域 Catalog 通过对应 Schema 和 Compiler Validator。
- 模块 sidecar 能被 Project File 引用并参与模块 metadata 校验。
- 新增自定义模块不需要修改核心扫描器。
- Unity Compile、VS Code、MCP 和 Module Builder 消费同一组生成文件。

## 6. 待沟通事项

以下事项仍需要在实现前达成共识：

1. Metadata Source Manifest 的最终路径和 Schema 名称。
2. Catalog 是提交到工程仓库，还是由构建过程生成后作为派生产物保存。
3. C# 程序集扫描采用 Attribute 自动发现，还是保留显式类型 allowlist。
4. `providerId` 是否从 `unity.csharp` 迁移为 `csharp`。
5. Module metadata 与四域 Catalog 是否由同一个 CLI 命令生成。
6. Unity Compiler 过渡期是否继续做 Structured 和 Entity 的 C# 绑定检查。
7. Metadata CLI 由 Module Builder 内置，还是作为独立可发布工具分发。
8. Unity 程序集依赖闭包由用户配置，还是由 Unity 构建产物 manifest 自动发现。
9. 生成的 Catalog 是否允许手工修改。建议默认禁止，并由 Check 报告 drift。
10. `FlowGraphMigration.md`、`VisualBridgeArchitectureCore.md` 和 Package 文档中关于 Catalog 所有权的表述需要统一。


## 2. 元数据层次、输入与宿主边界


> T01 已完成。Provider 共享契约位于 `Tools/Metadata/Abstractions/`，Metadata Source Manifest 与 Provider 注册分别由 `visualbridge-metadata-source.schema.json` 和 `visualbridge-metadata-provider.schema.json` 约束。首版 `metadataApiVersion` 固定为 `1.0.0`。

## 1. 设计结论

VisualBridge 的 C# Attribute 是领域元数据的唯一语义来源。生成过程放在 Unity Package 之外，由独立的 C# Metadata CLI 或 Module Builder 调用该 CLI 完成。

Unity Package 不恢复 Catalog Export 菜单、Unity `TypeCache` 导出入口或 Unity 内部写 Catalog 的流程。Unity Compiler 只消费已经生成的 Catalog、模块 metadata 和编译输入。

生成链路如下：

```text
C# 程序集 + Metadata Source Manifest
                ↓
       C# Metadata CLI
                ↓
  ┌─────────────┼──────────────────┐
  ↓             ↓                  ↓
Meta/types   Meta/modules       Config/Catalog
.vbtypes     模块 sidecar        四域 .vb*catalog
  └─────────────┬──────────────────┘
                ↓
   VS Code / MCP / Unity Compiler / Module Builder
```

当前唯一保留的通用生成器是 [`Tools/RuntimeTypeMetadata/Program.cs`](../../Tools/RuntimeTypeMetadata/Program.cs)。它只生成 `.vbtypes.json`，不能承担四域 Catalog 生成和模块 metadata 编排。四域 Exporter 曾经存在，后在提交 `25ad986 Remove Unity runtime export pipeline` 中被整体删除。历史实现可以作为属性映射和确定性输出的恢复基线。

## 2. 目标与非目标

### 2.1 目标

1. 从已编译 C# 程序集中读取完整 Attribute 语义。
2. 生成共享类型 metadata、模块 metadata 和四域 Catalog。
3. 让生成结果具有稳定排序、稳定 Hash、Generate/Check 和原子写入能力。
4. 让 VS Code、MCP、Unity Compiler 和 Module Builder 消费同一组生成结果。
5. 让 `Meta/modules` 从空目录变成可校验的模块 sidecar 输出。
6. 保留 C# 全名作为来源追踪信息，不把 C# 全名用作持久身份。

### 2.2 非目标

1. 不在 Unity Package 内重新建立 Catalog Export 菜单。
2. 不通过 `ScriptableObject` 保存 Catalog 或运行时模块状态。
3. 不让 TypeScript 模块直接读取 C# 程序集或原始 metadata 文件。
4. 不把 Debug Contract Generator 合并进领域 Catalog 生成器。
5. 不让生成器执行业务构造函数、`OnCreate()` 或其他有副作用的运行时代码。

## 3. 元数据层次

### 3.1 共享类型 metadata

共享类型 metadata 输出到 `VisualBridge/Meta/types`，使用现有 `visualbridge-type-metadata.schema.json` 约束。它描述普通 C# 类型、字段、默认值、编辑器提示和引用目标。

该层继续服务于 Unity Asset Reference 和 Reference Provider。现有消费链位于 [`Source/Hosts/Composition/src/unity-asset-provider.ts`](../../Source/Hosts/Composition/src/unity-asset-provider.ts)。

### 3.2 模块 metadata

模块 metadata 实际输出到 `VisualBridge/Generated/Meta/modules/<moduleId>`，Project File 中的 `modules[].typeMetadata[].path` 使用相对 `externRoot` 的 `Meta/modules/<moduleId>/...`。sidecar 仍以 `.vbtypes.json` 为基本载体，宿主在装载模块时校验 namespace、文件 Hash 和 metadata Schema。

模块 metadata 只描述模块依赖的 C# 类型和字段。模块的 Editor、Operation、Webview、MCP Provider 和 serializer 仍由 Module SDK 与 TypeScript Bundle 提供。

当前 [`VisualBridgeProjectSettingsProvider.cs`](../../Packages/com.kyle.visualbridge/Editor/Toolchain/VisualBridgeProjectSettingsProvider.cs) 创建自定义模块时只写入空的 `typeMetadata` 数组。后续设计需要让模块脚手架生成稳定的 metadata 引用位置，并由 Metadata CLI 填充对应 sidecar。

T05 已将共享 `.vbtypes.json` 与模块 sidecar 统一建立在 `MetadataModelScanner` 和 `MetadataOutputPlanner` 之上。模块输出配置中的项目相对路径被约束在 `VisualBridge/Generated/Meta/modules/<moduleId>`，规划器使用 `Generated` 作为输出根，因此 Project File 只登记 `Meta/modules/<moduleId>/...`。全局 C# namespace 保留空字符串和 `global.vbtypes.json` 约定，Project、Schema 与宿主解析均接受该值。

### 3.3 四域 Catalog

四域 Catalog 是 Authoring 和 Compiler 的语义输入，输出仍使用现有扩展名和 Schema。

| 领域 | 输出 | 主要 C# 来源 |
| --- | --- | --- |
| Structured | `.vbstructuredcatalog` | `StructuredCatalog`、`StructuredConfig`、`Field` |
| Entity | `.vbentitycatalog` | `EntityCatalog`、`EntityComponentGroup`、`EntityType`、`EntityComponent`、`Field` |
| Graph | `.vbgraphcatalog` | `GraphCatalog`、`GraphDataType`、`GraphType`、`NodeType`、`Port`、`DynamicPortGroup`、约束和初始节点 |
| Table | `.vbtablecatalog` | `TableCatalog`、`TableType`、`TableColumn`、`Field` |

Catalog 继续写入目标工程的 `Config/Catalog`，由 Project 的 Document Type 引用。Catalog 内容不进入 `modules.vbmodule.js`。

## 4. 输入配置

外部 Metadata Source Manifest 固定为 `Config/VisualBridge.metadata.json`，由 `visualbridge-metadata-source.schema.json` 校验。Provider 注册清单固定使用 `metadata-provider.json`，由 `visualbridge-metadata-provider.schema.json` 校验。

Manifest 至少描述以下内容：

| 配置组 | 内容 |
| --- | --- |
| assemblies | C# 程序集路径、依赖搜索目录和可选的包含/排除范围 |
| catalogs | Catalog ID、领域、显示标题和输出路径 |
| modules | 模块 ID、模块 metadata 输出根目录和类型范围 |
| compatibility | 迁移期间的旧类型 allowlist、旧 providerId 和兼容输出规则 |

C# Attribute 负责声明稳定 ID、字段语义和 Catalog 归属。Manifest 负责程序集、输出路径、模块边界和构建参数。

现有 `ProjectSettings/VisualBridgeIntegration.json` 中的 `catalogExports[].types` 只作为旧工程的兼容登记，不再由 Unity Compiler 读取或解析。Metadata CLI 生成的 Catalog、共享 metadata 和模块 sidecar 是宿主消费的唯一语义输入，`Config/VisualBridge.vbproject` 的 `documentTypes[].catalogs` 负责 Catalog 路由。Graph、Table、Structured 和 Entity 都不通过 Unity Editor 的 C# 反射完成语义生成，Structured/Entity 迁移期只保留 Catalog source 状态检查。

### 3.4 宿主消费迁移

VS Code 和 MCP 通过 Project File 的 `externRoot` 装载 `shared.js`、`modules.vbmodule.js`、`mcp.js` 以及模块 `typeMetadata` sidecar。顶层 `typeMetadata` 以 Project 根为基准，模块 sidecar 以 `externRoot` 为基准，生成路径固定为 `Generated/Meta/modules/<moduleId>`。缺失、越界、namespace 不匹配、Schema 无效或 sourceHash 无效时，宿主拒绝建立依赖新 metadata 的索引，并保留最后一个有效 generation。Unity Asset Provider 使用同一解析规则。

## 4. T15 状态

T15 已完成全链路门禁。C# Metadata CLI、四域 Provider、Module Builder、发布资产、Unity Compiler、VS Code Trusted/Restricted Host 和 MCP 消费验证均已执行。Generate/Check 的确定性、漂移和 stale 诊断、失败保留旧产物、Release Hash 交叉校验以及 Bundle 排除 metadata JSON 均有通过记录。完整命令和环境限制见 [`CSharpMetadataValidation.md`](CSharpMetadataValidation.md)。

## 3. 程序集扫描与统一类型模型


## 5. C# 扫描核心

Metadata CLI 需要提供一个独立的扫描核心，所有领域和 `.vbtypes` 生成器共享它。

### 5.1 程序集加载

- 支持多个根程序集和依赖搜索目录。
- 使用隔离的加载上下文，避免污染 CLI 进程。
- 对 Unity 程序集支持依赖闭包解析。
- 不启动 Unity Editor，不使用 Unity `TypeCache`。
- 不执行业务静态构造函数和实例构造函数。
- 使用 `CustomAttributeData` 读取 Attribute 参数和命名参数。

T02 前 `RuntimeTypeMetadata` 使用单程序集 `Assembly.LoadFrom`，无法承担隔离的依赖闭包扫描。T02 已将兼容生成器接入 metadata-only 加载器。

### 5.1.1 设计原因

Assembly Loader 的复杂度来自 C# 元数据生成的运行环境约束。

#### 程序集依赖闭包

`Assembly-CSharp.dll` 通常依赖 UnityEngine、VisualBridge Runtime、其他游戏程序集和插件程序集。只加载一个根程序集时，`GetTypes()` 可能触发 `ReflectionTypeLoadException`，字段类型、Attribute 参数或基类也可能无法解析。Loader 需要根据搜索目录解析依赖闭包，并把缺失程序集报告为带路径的生成错误。

#### 加载上下文隔离

Metadata CLI 可能连续处理多个 Unity 项目、多个 Unity 版本或多份 `VisualBridge.Runtime`。隔离加载上下文用于避免不同版本程序集互相污染，也避免一次生成残留的程序集影响下一次生成。它还为后续批量构建后的释放和重载保留边界。

#### 只读读取 Attribute

`GetCustomAttributes()` 会实例化 Attribute。业务程序集中的 Attribute 构造函数可能包含复杂逻辑或副作用。生成器应使用 `CustomAttributeData` 读取构造参数和命名参数，不执行业务 Attribute 构造函数，不触发游戏初始化，并把读取结果转换为统一的只读元数据模型。

#### 不依赖 Unity TypeCache

`TypeCache` 属于 Unity Editor 运行时，依赖当前 Editor 的程序集加载状态和 Domain Reload。外部 CLI 如果依赖它，就必须启动 Unity Editor，无法在普通构建机或 CI 中独立运行，扫描结果也会受当前 Editor 状态影响。直接读取程序集文件可以让 Node CLI、Module Builder 和 Unity Compiler 消费同一份生成结果。

#### 确定性和安全边界

程序集文件、依赖搜索目录和 Metadata Source Manifest 可以作为明确输入。Unity Editor 的当前状态不应成为生成输入。固定依赖解析、Attribute 读取、类型排序和失败诊断后，同一组输入可以稳定生成相同字节，并在依赖缺失或元数据非法时 fail-closed。

#### Unity 类型的迁移处理

历史 Exporter 依赖 Unity 类型判断，例如排除不适合进入 Catalog 的 `UnityEngine.Object` 类型。外部 CLI 不应依赖 Unity Editor API。迁移后使用程序集名和完整类型名规则，或使用 Manifest 声明的允许类型集合完成这类判断，不调用 AssetDatabase，也不启动 Unity Editor。

#### 具体工具选型

首选 `.NET` 官方的 `System.Reflection.MetadataLoadContext`，配合 `PathAssemblyResolver` 建立一个由程序集文件组成的封闭 metadata universe。扫描器在这个上下文中使用 `Assembly`、`Type`、`FieldInfo` 和 `CustomAttributeData`，不把目标程序集加载进 CLI 的默认执行上下文。

`System.Reflection.Metadata` 的 `PEReader` 和 `MetadataReader` 可以用于预扫描程序集引用、读取 MVID 或计算输入摘要，但首版不直接用它们重写全部类型、泛型和 Attribute 解码逻辑。那会把大量 CLR 类型语义重新实现一遍。

首版不引入 Roslyn 或 Mono.Cecil。Roslyn 面向源码语法和编译过程，当前需求以已编译程序集为输入。Mono.Cecil 能够完成更底层的程序集读取，但会增加额外依赖和另一套类型语义。只有出现 MetadataLoadContext 无法覆盖的 Unity 特殊程序集或源码位置需求时，再单独评估替代方案。

`PathAssemblyResolver` 需要收到所有可能被解析的程序集路径，因此 Metadata Source Manifest 的搜索目录必须先展开为确定性的文件集合。相同简单程序集名对应多个文件时，Loader 应报告歧义，不应依赖操作系统目录枚举顺序。

### 5.1.2 程序集发现

领域语义以编译后的 DLL 为准，工程文件只提供生成配置、扫描范围和输出绑定。Metadata CLI 不直接解析 `.cs`、`.csproj` 或 `.sln` 来推导 Attribute 语义。

程序集发现采用以下优先级：

1. Metadata Source Manifest 显式列出的根程序集。适用于发布构建、CI 和非 Unity C# 工程。
2. Unity 项目的 `Library/ScriptAssemblies`。当 Manifest 只声明 Unity Project 根目录时，按确定性文件名顺序枚举其中的 DLL，并用 metadata 预扫描找出包含 VisualBridge Attribute 引用的候选程序集。
3. 从根程序集的 Assembly Reference 递归解析依赖闭包。依赖解析使用程序集简单名、版本和公钥信息，并在出现同名多文件时报告歧义。

Unity 侧的默认根候选包括 `Assembly-CSharp.dll`、自定义 asmdef 生成的业务程序集以及包含 VisualBridge Runtime Metadata 的程序集。Editor、Tests 和第三方程序集只有在被根程序集引用或被 Manifest 显式声明时才进入扫描闭包。不能把 `Library` 下所有 DLL 无差别地当作业务元数据来源。

扫描必须发生在 Unity 编译成功之后。生成器记录每个根程序集的规范路径、程序集名、MVID 和文件 SHA-256，下一次运行可以判断输入是否变化。Unity `.csproj` 是开发环境生成文件，不能作为程序集完整性或业务类型发现的权威来源。

非 Unity C# 工程也采用相同规则。工程先完成 `dotnet build`，Metadata CLI 接收 `bin/<configuration>/<target-framework>` 下的显式程序集或构建输出 manifest。CLI 不负责替代项目构建系统。

### 5.1.3 接入现有 RuntimeTypeMetadata

现有 `Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj` 需要引入 `System.Reflection.MetadataLoadContext` NuGet 包。版本应与仓库使用的 .NET SDK 主版本对齐，并固定到项目依赖中。该包提供 `MetadataLoadContext` 和 `PathAssemblyResolver`，用于在不执行目标程序集的情况下进行只读反射。

现有 `MetadataGenerator.Generate(string assemblyPath, string outputDirectory, string? namespaceFilter)` 的单程序集参数需要演进为一次扫描计划。计划至少包含根程序集、依赖搜索目录、输出目录和 namespace 过滤器。概念上的调用形态如下：

```text
收集根 DLL、搜索目录和 CLI 运行时核心程序集
    → 建立 PathAssemblyResolver
    → 创建 MetadataLoadContext
    → LoadFromAssemblyPath(rootAssembly)
    → 在同一 context 中扫描 Type、Field 和 CustomAttributeData
    → 输出统一 C# 元数据模型
    → Dispose MetadataLoadContext
```

`MetadataLoadContext` 中的 `Type` 对象属于该 context。现有代码中的 `type == typeof(string)`、`type == typeof(bool)`、`ArgumentType == typeof(Type)` 等比较不能直接跨 context 保留。应统一改成在同一 context 中加载基准类型，或使用完整类型名、程序集身份和泛型定义名称进行比较。Attribute 识别可以继续使用 `AttributeType.FullName`，但不能把不同加载上下文中的 `Type` 对象直接相等比较。

命令行层面建议保留 `--assembly` 兼容参数，同时允许重复传入，并增加 `--search-path` 和 `--manifest`。Unity 项目通常由 `--unity-project` 推导 `Library/ScriptAssemblies`，正式 CI 和非 Unity 工程则优先使用 Manifest 中的显式 DLL 列表。

因此 Assembly Loader 的职责只到以下边界为止：

```text
程序集路径
  → 依赖闭包解析
  → 隔离或 metadata-only 加载
  → CustomAttributeData 读取
  → 统一 C# 元数据模型
```

Structured、Entity、Graph、Table 和 `.vbtypes` Builder 只消费统一模型，不各自直接加载程序集。这个边界增加了依赖搜索配置和加载诊断的工作量，但可以保证外部 CLI、CI、Module Builder 和不同 Unity 项目之间使用一致的生成行为。

### 5.1.4 Attribute Model Scanner

T03 在 `Tools/RuntimeTypeMetadata/MetadataModelScanner.cs` 实现统一扫描器。它只接收 T02 返回的 `MetadataAssemblyLoadResult`，从根程序集的同一 `MetadataLoadContext` 读取类型、字段和 `CustomAttributeData`。兼容 `.vbtypes` 生成器在写旧输出前先运行该扫描器，避免不同入口各自解释 Attribute。

扫描器保留类型和字段上的全部 Attribute。构造参数与命名参数映射为 `MetadataValue`，覆盖字符串、布尔、数值、枚举、`typeof`、数组和 null。未知 Attribute 保留原始 Attribute 类型名和参数，后续 Provider 可以按自己的契约解释它们。

`CSharpTypeModel` 与 `CSharpFieldModel` 记录规范相对 `SourcePath`，字段同时记录程序集名。自定义字段 Attribute 的显式 ID 是字段模型的持久 ID，没有显式 ID 时使用字段声明的稳定哈希。类型 ID 和 Attribute 中的 `typeId` 使用程序集简单名、metadata token 与递归泛型签名计算 SHA-256，不使用绝对路径，也不比较不同加载上下文中的 `Type` 对象。

类型引用会展开数组、指针、嵌套类型和泛型参数，因此 List、Dictionary 的元素、键和值参与统一身份和循环检查。枚举成员字段不参与字段模型和循环检查。重复字段 ID、类型循环、不可枚举的 Attribute、非法参数或无法解析的类型都会产生结构化错误并停止扫描。

### 5.2 统一类型模型

扫描核心需要统一解析以下内容：

- class、struct、enum 和字段的来源信息
- 稳定 ID、标题、描述和 alias
- scalar、enum、object、array、List、Dictionary 等类型引用
- 字段默认值和编辑器配置
- `VisualBridgeReferenceAttribute`
- 可派生类型和集合元素类型规则
- 类型循环、字段重复和身份冲突
- 稳定的 assembly、type 和 field source 记录

字段解析不能由四个领域分别实现。`VisualBridgeFieldAttribute` 的完整语义应只有一份解析逻辑。

### 5.3 身份规则

- `catalogId`、`id` 和 alias 是持久身份来源。
- C# 全名只写入 `source`。
- 不使用字段顺序、程序集加载顺序或绝对路径生成稳定 ID。
- 同一 Catalog 内的规范 ID 和 alias 必须全局无歧义。
- 跨 Catalog 引用必须通过显式 ID 解析。


T02 已将这条边界落实到 Tools/RuntimeTypeMetadata/MetadataAssemblyLoader.cs 和 AssemblyDiscovery.cs。MetadataAssemblyLoader 把运行时可信平台程序集和输入闭包交给 PathAssemblyResolver，目标程序集只通过独立 MetadataLoadContext 读取。RuntimeTypeMetadata 的兼容生成器也改为消费该 context，并通过完整类型名判断基元、集合和 System.Type，避免与 CLI 默认 context 中的 typeof 对象比较。

程序集发现阶段会把显式根、Manifest 中的程序集、搜索目录和 Unity Library/ScriptAssemblies 归一化为确定性路径集合。Unity fallback 预扫描 TypeRef，只把引用 VisualBridge Attribute 的 DLL 作为根候选。依赖闭包按 Assembly Reference 的简单名、版本和公钥令牌选择文件，同名候选或身份不匹配时 fail-closed。

加载结果提供 CSharpAssemblySnapshot 列表。每项记录规范相对路径、AssemblyName、MVID、sha256: 文件摘要和排序后的引用身份。加载或发现失败通过 MetadataDiagnostic 形成结构化 JSON，CLI 以 stderr 输出诊断并返回非零退出码。

## 4. 四域 Catalog 生成规则


## 6. 四域生成规则

### 6.1 Structured

Structured Builder 读取程序集级 `VisualBridgeStructuredCatalogAttribute`、类型级 `VisualBridgeStructuredConfigAttribute` 和字段级 `VisualBridgeFieldAttribute`。

输出需要覆盖：

- Config Type 的 ID、标题、描述和 alias
- 递归 object、List、array、Dictionary 和 enum
- 字段默认值、编辑器、范围、整数标记和只读标记
- 字段引用和引用目标
- Catalog source 追踪
- 类型循环、默认值和字段类型校验

历史 Structured Exporter 已经包含这部分映射和校验，应作为迁移基线。

T07 已将该映射迁移到 `StructuredMetadataProvider`。Provider 使用统一模型中的程序集 Attribute、枚举成员和字段类型形状生成 V1 Catalog，字段默认值和嵌套定义在 metadata-only 环境中递归校验，输出 source 记录 Provider 与 C# 类型来源。Catalog 绑定通过 Provider options 传入的 Structured Document Type 快照执行唯一性检查，写入和漂移检查统一交给 Output Planner。

### 6.2 Entity

Entity Builder 读取程序集级 Catalog 和 Component Group，再读取类型级 Entity Type、Component 和字段定义。

输出需要覆盖：

- Component Group
- Entity Type
- Component Type
- 允许的 Component Group
- 类型和字段的完整定义
- 类型和字段的 source 追踪
- Catalog 内 ID、alias 和引用冲突

当前 Entity Compiler 只校验类型存在、类型属性唯一和 `catalogId`。这不足以作为 C# 来源方案的最终校验。

T08 已将这部分语义迁移到 `EntityMetadataProvider`。Provider 从程序集快照读取 Catalog 和 Component Group，从统一类型模型读取 Entity Type、Component Type 与 Field。组别、类型和字段按稳定 ID 排序，允许组引用规范 ID 或 alias，并为 Component Type 保留 C# 类型 source。字段递归、类型形状、默认值、编辑器、引用、循环和字段身份复用 Structured Provider 的共享构建入口。`EntityCatalogValidator` 在写盘前校验 Entity Catalog 的结构、递归字段、组引用和各类别 ID/alias 冲突。Provider options 支持 `catalogs[]` 与单 Catalog 形式，并在显式提供 Entity/Component Type 绑定时拒绝未知或多重 Document Type 绑定。输出统一交给 Output Planner 处理 canonical JSON、sourceHash、Generate/Check、drift 和失败保留旧产物。

### 6.3 Graph

Graph Builder 使用两遍扫描。

第一遍收集：

- Graph Catalog
- Graph Data Type
- Graph Type
- Node Type

第二遍解析：

- 静态 Port
- Dynamic Port Group
- 节点属性字段
- Graph Node Constraint
- Graph Initial Node
- 子图目标类型
- 端口数据类型推导和显式覆盖

Graph Catalog V4 的 `dataTypes`、`graphTypes` 和 odeTypes` 必须由同一份 C# 扫描模型生成。端口和字段不能分别使用两套 CLR 类型映射。

T09 已将 Graph 语义迁移到 `GraphMetadataProvider`。Provider 使用两遍扫描收集程序集级 Catalog/Data Type 和类型级 Graph/Node Type，再通过共享字段 Builder 解析属性、端口和动态端口组。数据端口和动态端口模板统一从 `CSharpTypeReferenceModel` 推导 CLR DataTypeId，显式 `DataTypeId` 覆盖推导结果。输出前由 `GraphCatalogValidator` 做 Data Type、Graph Type、Node Type、约束、初始节点和子图目标的结构与引用校验，数组按稳定 ID 排序并由 Output Planner 负责 canonical JSON、sourceHash、Generate/Check 和失败保留旧产物。

### 6.4 Table

Table Builder 读取 Table Catalog、Table Type、Field 和 Table Column。

输出需要覆盖：

- Table Type
- Sheet ID、Sheet 名称和名称 alias
- Column 的字段定义和 name key
- scalar、JSON、delimited cell encoding
- Dictionary column
- key column
- row display name pattern
- partition、deduplication column 和 duplicate policy

Table 的列语义应复用 Structured 的字段模型，再叠加 Table Column 的编码和分区规则。

T10 已将该映射迁移到 `TableMetadataProvider`。Provider 从程序集快照读取 Table Catalog 和 Table Type，从类型字段读取共享 Field 与 Table Column，生成单一 Sheet 的列定义、name key、标量/JSON/delimited 编码和 Dictionary entry 形状。Sheet 默认值、key column、row display name、分区名称模板、去重列和 duplicate policy 均在 metadata-only 阶段解析，`TableCatalogValidator` 在输出计划前校验列身份、编码兼容性、字典结构和跨字段引用。输出继续由 Output Planner 负责 canonical JSON、sourceHash、Generate/Check、drift 和失败保留旧产物。Table Provider 不读取或解析 CSV/XLSX 数据文件。

## 5. Module Metadata Provider 扩展


## 8.5 模块扩展机制

新增模块不应默认修改核心 C# 扫描器。核心扫描器负责程序集加载、类型模型、字段模型、引用模型、通用 Attribute 数据和 source 追踪。模块自己的 provider 负责把统一模型转换为模块 metadata。

模块扩展分为三种情况：

1. **通用类型模块**。模块只需要字段、类型和引用信息时，直接复用 `.vbtypes.json` 生成器，不增加新的 C# Attribute。
2. **复用内置领域模块**。模块使用 Graph、Entity、Structured 或 Table 语义时，复用对应 Builder，通过 Module Manifest 声明领域、Catalog ID 和输出绑定。
3. **自定义 C# 元数据模块**。模块拥有自己的 Attribute、Schema 和输出格式时，提供一个独立的 Metadata Provider。Provider 接收统一 C# 类型模型和通用 Attribute 数据，生成自己的模块 sidecar 或 Catalog。

Metadata Provider 的逻辑契约需要包含以下内容：

- `moduleId`
- `metadataApiVersion`
- `metadataFormatVersion`
- 负责识别的 Attribute 全名集合
- 输入类型和字段范围
- 输出文件类型和相对路径规则
- 输出 Schema 或 Schema ID
- Generate/Check 所需的确定性和 Hash 规则
- 诊断代码和错误路径格式

统一扫描模型需要保留未被内置领域消费的 Attribute 原始信息，包括 Attribute 全名、构造参数、命名参数、目标类型和目标字段。这样自定义模块可以注册自己的 Attribute 映射，核心扫描器不需要为每个新模块增加条件分支。

Provider 应由模块源码包或 Module Builder 的受信任工具目录提供。项目业务程序集只作为被扫描的 DLL，不作为可执行 Provider 加载。Provider 的执行环境优先使用独立进程或明确的构建期信任边界，避免把任意业务程序集代码带入宿主进程。

T07 将 `visualbridge.structured` 注册为可执行内置 Provider，格式为 `visualbridge.structured.catalog` V1，Schema 为 `visualbridge-structured-catalog.schema.json`。Registry 仍负责 Descriptor、版本和输出绑定校验，Provider 只返回 Artifact Plan 和诊断，不直接写文件。

T08 同样将 `visualbridge.entity` 注册为可执行内置 Provider，格式为 `visualbridge.entity.catalog` V1，Schema 为 `visualbridge-entity-catalog.schema.json`。Entity Provider 读取 Catalog、Component Group、Entity Type、Component Type、Field 和 Reference Attribute，复用 Structured 的共享字段构建入口，并由 Entity Catalog Validator 校验组引用、递归字段与身份冲突。

T09 将 `visualbridge.graph` 注册为可执行内置 Provider，格式为 `visualbridge.graph.catalog` V4，Schema 为 `visualbridge-graph-catalog.schema.json`。Graph Provider 读取 Graph Catalog、Graph Data Type、Graph Type、Node Type、Port、Dynamic Port Group、Field、Constraint 和 Initial Node Attribute，复用 Structured 的字段与值定义 Builder。Provider 只返回 Artifact Plan，`GraphCatalogValidator` 在写盘前校验 V4 结构和跨类型引用，输出继续由 Output Planner 统一处理 sourceHash、Generate/Check、drift 和失败保留旧产物。

模块生成链路如下：

```text
C# DLL
  → Core Assembly Loader
  → Unified C# Type Model
  → Built-in Builder 或 Module Metadata Provider
  → Generated/Meta/modules/<moduleId> 或模块 Catalog
  → Project modules[].typeMetadata / Module Artifact
```

每个自定义模块需要同时提供：

- C# Attribute 和使用说明
- Metadata Provider
- metadata Schema
- sourceHash 和 Check 规则
- 最小程序集 fixture
- 正常、冲突、缺失和漂移测试

因此，四个内置领域继续由平台维护固定 Builder。新增自定义模块通过 Provider Registry 扩展，不修改四域 Builder，也不要求 Unity Package 增加新的 Catalog 菜单。

### 8.5.1 Provider 接口

Provider 使用独立的 Metadata Abstractions 契约编译，不直接引用 Metadata CLI 的内部实现。建议接口分为描述、构建上下文和输出计划三部分：

```text
IVisualBridgeMetadataProvider
  Descriptor
  Build(MetadataProviderContext) → MetadataProviderPlan
```

T01 已将上述逻辑契约固定为独立的 `VisualBridge.Metadata.Abstractions` 程序集，源码位于 `Tools/Metadata/Abstractions/`。以下签名是首版公开契约，`metadataApiVersion` 固定为 `1.0.0`：

```csharp
using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;

namespace VisualBridge.Metadata.Abstractions;

public interface IVisualBridgeMetadataProvider
{
    MetadataProviderDescriptor Descriptor { get; }

    MetadataProviderPlan Build(MetadataProviderContext context);
}

public readonly record struct MetadataVersion(int Major, int Minor, int Patch);

public sealed record MetadataProviderDescriptor(
    string ProviderId,
    string ModuleId,
    MetadataVersion MetadataApiVersion,
    MetadataVersion ProviderVersion,
    IReadOnlyList<MetadataFormatDescriptor> Formats,
    IReadOnlySet<string> AttributeTypeNames);

public sealed record MetadataFormatDescriptor(
    string FormatId,
    int FormatVersion,
    string SchemaId);

public sealed record MetadataProviderContext(
    MetadataSourceSnapshot Source,
    IReadOnlyList<CSharpAssemblySnapshot> Assemblies,
    IReadOnlyList<CSharpTypeModel> Types,
    IReadOnlyDictionary<string, JsonElement> Options,
    string OutputRoot,
    CancellationToken CancellationToken);

public sealed record MetadataProviderPlan(
    IReadOnlyList<MetadataArtifactPlan> Artifacts,
    IReadOnlyList<MetadataDiagnostic> Diagnostics);

public sealed record MetadataArtifactPlan(
    string RelativePath,
    MetadataFormatDescriptor Format,
    MetadataArtifactPayload Payload,
    IReadOnlyList<string> SourceIds);

public abstract record MetadataArtifactPayload;

public sealed record JsonArtifactPayload(
    System.Text.Json.Nodes.JsonNode Document) : MetadataArtifactPayload;

public sealed record BinaryArtifactPayload(
    string ContentType,
    ReadOnlyMemory<byte> Bytes) : MetadataArtifactPayload;

public enum MetadataDiagnosticSeverity
{
    Info,
    Warning,
    Error,
}

public sealed record MetadataDiagnostic(
    MetadataDiagnosticSeverity Severity,
    string Code,
    string Path,
    string Message);
```

`MetadataProviderContext.Options` 使用 `JsonElement` 表示只读 JSON 值。Core 负责保持其所属 `JsonDocument` 生命周期，Provider 不得修改或持有超出本次 Build 的引用。

以下 Core Model 类型需要作为同一 Abstractions 契约的一部分定义。这里只列出 Provider 需要看到的最小形状：

```csharp
public sealed record MetadataSourceSnapshot(
    string ManifestPath,
    string ProjectId,
    string SourceHash,
    IReadOnlyDictionary<string, string> NormalizedOptions);

public sealed record CSharpAssemblySnapshot(
    string RelativePath,
    string AssemblyName,
    Guid ModuleVersionId,
    string Sha256,
    IReadOnlyList<string> AssemblyReferences);

public sealed record CSharpTypeModel(
    string TypeId,
    string FullName,
    string AssemblyName,
    CSharpTypeKind Kind,
    IReadOnlyList<CSharpFieldModel> Fields,
    IReadOnlyList<CSharpAttributeData> Attributes);

public sealed record CSharpFieldModel(
    string Id,
    string Name,
    string DeclaringTypeId,
    string TypeId,
    IReadOnlyList<CSharpAttributeData> Attributes);

public sealed record CSharpAttributeData(
    string AttributeTypeName,
    IReadOnlyList<MetadataValue> ConstructorArguments,
    IReadOnlyDictionary<string, MetadataValue> NamedArguments,
    string TargetPath);

public enum CSharpTypeKind
{
    Class,
    Struct,
    Enum,
}

public abstract record MetadataValue;
```

`MetadataValue` 的具体子类型固定覆盖字符串、数值、布尔值、枚举、Type、数组和 null。Provider 只能读取这些规范化值，不能获得可执行的 `Assembly`、`Type` 或 `FieldInfo` 对象。`MetadataSourceSnapshot` 和 `CSharpAssemblySnapshot` 只保存规范化路径、程序集身份、MVID、输入 Hash 和来源关系。

Provider 的注册描述使用 `metadata-provider.json`，其字段和未知字段拒绝规则由 `Source/Contracts/Schema/visualbridge-metadata-provider.schema.json` 固定。项目级 `Config/VisualBridge.metadata.json` 使用 `visualbridge-metadata-source.schema.json`，两个 Schema 都登记在 `Source/Contracts/contract-manifest.json`，并进入 Protocol Contract 的生成与校验闭包。

Provider 只返回 `MetadataProviderPlan`。JSON payload 由 Core Output Planner canonicalize 后写入，二进制 payload 由 Provider 保证字节确定性，Core 负责路径、Hash、原子写入和 drift 检查。

一个自定义 Provider 的实现形态如下：

```csharp
public sealed class DialogueMetadataProvider : IVisualBridgeMetadataProvider
{
    public MetadataProviderDescriptor Descriptor => new(
        ProviderId: "game.dialogue",
        ModuleId: "game.dialogue",
        MetadataApiVersion: new MetadataVersion(1, 0, 0),
        ProviderVersion: new MetadataVersion(1, 0, 0),
        Formats: new[]
        {
            new MetadataFormatDescriptor(
                "game.dialogue.catalog",
                1,
                "https://example.invalid/schema/game-dialogue-catalog.v1.json"),
        },
        AttributeTypeNames: new HashSet<string>(StringComparer.Ordinal)
        {
            "Game.Dialogue.DialogueCatalogAttribute",
            "Game.Dialogue.DialogueTypeAttribute",
            "Game.Dialogue.DialogueLineAttribute",
        });

    public MetadataProviderPlan Build(MetadataProviderContext context)
    {
        // 只读取 context.Types 和 context.Options，返回逻辑输出计划。
        throw new NotImplementedException();
    }
}
```

`Descriptor` 至少包含：

- `providerId`
- `moduleId`
- `metadataApiVersion`
- `providerVersion`
- 支持的 `formatId` 和 `formatVersion`
- 支持识别的 Attribute 全名
- 需要的扫描范围和能力标记

`MetadataProviderContext` 只提供只读数据：

- Metadata Source Manifest 的规范化配置
- 程序集 source snapshot
- 统一 C# 类型模型
- 通用 Attribute 原始数据
- 模块 options
- 受限的输出根目录

`MetadataProviderPlan` 返回逻辑输出，不直接写文件。每个输出至少包含：

- 相对输出路径
- `formatId`
- `formatVersion`
- `schemaId`
- JSON document 或受支持的二进制 payload
- 参与生成的 source scope
- 诊断集合

Canonical JSON、sourceHash、输出文件 Hash、原子写入、Check drift 和 stale 清理由 Core Output Planner 统一完成。Provider 不调用 `Assembly.LoadFrom`，不重新扫描程序集，不直接访问 Unity API，也不直接写入项目文件。

### 8.5.2 Provider 注册

Provider 注册分为内置注册和外部注册。

内置 Provider 由 Metadata CLI 静态注册，包含：

- shared type metadata
- Structured
- Entity
- Graph
- Table

自定义 Provider 由模块源码包或 Module Builder 工具包提供一个 `metadata-provider.json` 描述文件和一个受信任的 Provider 程序集。注册描述至少包含：

- `providerId`
- `moduleId`
- `entryAssembly`
- `entryType`
- `assemblySha256`
- `metadataApiVersion`
- `providerVersion`
- `formats`
- `attributeTypeNames`

Project Metadata Source Manifest 只引用 `providerId`、模块 ID、格式和输出绑定，不直接执行项目 DLL 中的类型。Builder 按受信任工具根目录解析 Provider，校验程序集路径、Hash、入口类型和版本后再加载。

同一 `providerId`、`moduleId + formatId` 或输出路径出现重复注册时，构建直接失败。Provider 的加载和执行属于构建期信任边界。目标项目的业务 C# DLL 只被 metadata-only 扫描，不会因为包含 Attribute 而变成可执行 Provider。

注册清单和 Provider 实例的 `Descriptor` 是同一份注册信息的两种表示。Builder 必须逐字段比较 `providerId`、`moduleId`、`metadataApiVersion`、`providerVersion`、Attribute 全名集合和 formats。任一字段不一致时，Provider 不得执行。`assemblySha256` 只来自注册清单并与实际程序集字节比较，不能由 Provider 自己覆盖。

注册清单建议命名为 `metadata-provider.json`。它位于受信任的 Provider 工具根目录中，`entryAssembly` 和 `entryType` 只允许指向该根目录内的文件和类型。示例使用 `text` 围栏表达，不代表最终 Schema 字节：

```text
{
  "formatVersion": 1,
  "providerId": "game.dialogue",
  "moduleId": "game.dialogue",
  "entryAssembly": "providers/Game.Dialogue.Metadata.dll",
  "entryType": "Game.Dialogue.DialogueMetadataProvider, Game.Dialogue.Metadata",
  "assemblySha256": "sha256:<64 lowercase hex>",
  "metadataApiVersion": "1.0.0",
  "providerVersion": "1.0.0",
  "attributeTypeNames": [
    "Game.Dialogue.DialogueCatalogAttribute",
    "Game.Dialogue.DialogueTypeAttribute",
    "Game.Dialogue.DialogueLineAttribute"
  ],
  "formats": [
    {
      "formatId": "game.dialogue.catalog",
      "formatVersion": 1,
      "schemaId": "https://example.invalid/schema/game-dialogue-catalog.v1.json"
    }
  ]
}
```

注册顺序固定按 `providerId` 排序。`Tools/Metadata/Registry/MetadataProviderRegistry` 先严格读取并拒绝未知字段，再校验 Provider ID、模块 ID、程序集路径、程序集 Hash、入口类型、Metadata API 版本、Descriptor 一致性和输出格式。入口程序集必须位于受信任工具根目录，符号链接解析后的目标也必须留在该根目录内。程序集 Hash 和入口类型通过后才实例化 Provider，注册阶段不会调用 `Build`。项目 Metadata Source Manifest 只引用 `providerId` 和格式，不重复写入 Provider 程序集路径。

Registry 的内置表固定包含 `csharp` shared type、`visualbridge.structured`、`visualbridge.entity`、`visualbridge.graph` 和 `visualbridge.table`。内置四域在 T06 只注册 Descriptor，具体领域 Provider 仍由 T07 至 T10 实现。输出绑定由 Registry 统一检查 `moduleId + formatId`、schemaId、旧格式版本和规范化输出路径，格式不兼容时保留原有文件并在执行 Provider 前失败。

### 8.5.3 版本兼容规则

Provider 相关版本分为五层，不能互相替代。

| 版本 | 作用 | 兼容规则 |
| --- | --- | --- |
| `metadataApiVersion` | Provider 与 Core Context 的接口版本 | 主版本必须一致。Provider 的次版本不能高于 CLI 支持版本。补丁版本可兼容 |
| `providerVersion` | Provider 实现版本 | 用于构建记录和诊断。实现语义变化时必须更新，不单独决定运行时读取兼容性 |
| `formatId` | 输出语义的稳定身份 | 不兼容的语义不能复用同一个 `formatId` |
| `formatVersion` | 单个输出格式版本 | 当前四域 Schema 使用精确版本匹配，版本变化需要同步更新 Schema、Provider 和消费者 |
| `schemaId` | 输出 JSON Schema 身份 | 生成时必须能解析并通过对应 Schema，Schema 身份变化需要显式登记 |

Module Bundle 自身的 `apiVersion` 继续由 Module SDK 管理，与 `metadataApiVersion` 独立。模块 API 升级不自动表示 C# metadata 格式升级。

兼容处理规则如下：

1. 发现 `metadataApiVersion` 主版本不一致时，在执行 Provider 前失败。
2. Provider 声明的次版本高于当前 CLI 时，在执行 Provider 前失败。
3. `formatId` 不变但 `formatVersion` 不匹配时，保留旧产物并报告 incompatibility。
4. `sourceHash` 变化只表示需要重新生成，不表示格式不兼容。
5. Provider 程序集 Hash 变化时重新执行 Generate，Check 记录 Provider 版本和输入摘要。
6. 生成的旧格式没有对应兼容读取器时，不自动迁移或覆盖，必须由迁移步骤显式处理。

### 8.5.4 Provider 运行边界

首版可以在受信任的 Module Builder 进程内执行 Provider，但 Provider 只能使用 `MetadataProviderContext` 提供的数据和受限输出计划。后续需要处理不受信任模块时，保持同一逻辑接口并把 Provider 放入独立子进程，通过确定性的 JSON 请求和响应通信。

Provider 不应依赖：

- Unity Editor、AssetDatabase 或 TypeCache
- VS Code、Webview 或 MCP Host
- 项目源文件的绝对路径
- 其他 Provider 的内部类
- Metadata CLI 的内部加载上下文

Provider 可以依赖：

- `VisualBridge.Metadata.Abstractions`
- 自己声明的 Schema 和格式模型
- Core 提供的统一 C# 类型模型
- 规范化的模块 options

### 8.5.5 模块绑定

模块 Manifest 需要声明其 metadata provider 和可消费格式。生成后的 sidecar 继续由 `modules[].typeMetadata` 引用，其他模块 Catalog 或自定义 metadata 则通过模块自己的输出声明绑定。

建议在 Metadata Source Manifest 的 `modules[]` 中使用以下逻辑结构：

```text
modules:
  - id: game.dialogue
    providerId: game.dialogue
    typeMetadata:
      - namespace: Game.Dialogue
        output: Generated/Meta/modules/game.dialogue/Game.Dialogue.vbtypes.json
    outputs:
      - formatId: game.dialogue.catalog
        formatVersion: 1
        output: Config/Catalog/Dialogue.vbdialoguecatalog
```

Project File 继续保存宿主需要的 `modules[].typeMetadata` 引用。自定义 Catalog 的路径由 Document Type 或 Metadata Source Manifest 的 output binding 关联，不在 Module Bundle 内重复登记。若后续宿主需要直接读取自定义格式，再为 Project Schema 增加明确的 `modules[].metadata` 字段，不使用未声明的扩展字段。

模块加载时至少检查：

- `moduleId` 与 Provider Descriptor 一致
- Provider API 版本满足 CLI
- `formatId` 和 `formatVersion` 满足模块声明
- metadata 文件 Hash 与 Project 引用一致
- metadata namespace 与模块声明一致
- 同一模块没有重复 Provider 或重复输出

这样新增模块时，扩展面集中在 Provider、Schema、Manifest 和测试。Core Scanner、四个内置 Builder 和 Unity Package 不需要增加针对新模块的条件分支。

T10 将 `visualbridge.table` 注册为可执行内置 Provider，格式为 `visualbridge.table.catalog` V1，Schema 为 `visualbridge-table-catalog.schema.json`。Table Provider 复用 Structured 的字段和类型 Builder，并在 Table Catalog Validator 中补充 name key、cell encoding、Dictionary、key column 与 partition 规则。Table Column Attribute 只描述物理列映射和编码，CSV/XLSX 载体仍由 Table Compiler 负责。

## 6. 确定性输出与工具职责


## 7. 输出、Hash 和写入

所有领域使用 `Tools/Metadata/Output/` 中的统一 Output Planner。Planner 接收 Provider 返回的 `MetadataArtifactPlan`，Provider 不直接访问文件系统。

### 7.1 Canonical Snapshot

先构建不包含 `sourceHash` 的 canonical semantic snapshot。对象键按序排列，数组按领域 comparator 排序，文本使用 UTF-8 无 BOM、LF 和固定缩进。Planner 复制 JSON payload 后再写入 `sourceHash`，不会修改 Provider 持有的节点。

### 7.2 sourceHash

`sourceHash` 只覆盖 C# 语义和生成配置，不覆盖机器绝对路径。当前快照包含：

- providerId
- catalogId
- title
- 规范化的 Catalog 内容
- 稳定的 assembly 和 type source 信息
- 参与生成的 metadata manifest 摘要
- 稳定化的程序集相对路径、AssemblyName、MVID、程序集 SHA-256 和引用集合
- Provider 版本、Metadata API 版本、format 和 schemaId

输出文件本身另计算 SHA-256，用于文件漂移和 Project 引用校验。每个输出的 `sourceHash` 和 `outputHash` 独立记录。

### 7.3 Generate 和 Check

- `Generate` 只写发生变化的输出。
- `Check` 只读比较，不创建临时文件和状态文件。
- 生成使用临时文件、flush 和原子替换。
- 发现输出在规划后被修改时，拒绝覆盖并报告冲突。
- 生成清单默认为输出根目录下的 `.visualbridge.metadata.manifest.json`。清单记录输出相对路径、sourceHash、outputHash 和 staleOutputs。
- 旧生成文件通过 manifest 识别并报告 stale。默认 Generate 保留 stale 文件，`CleanStaleOutputs` 只删除仍匹配清单 Hash 的旧文件，已经被手工修改的 stale 文件保留并报告。

### 7.4 providerId

建议新生成物使用 `csharp` 作为 canonical providerId。旧的 `unity.csharp` 只作为迁移期兼容读取值。最终值需要在 Schema、Catalog fixture 和发布兼容矩阵中统一。

## 8. 工具入口和职责

建议提供以下外部入口，具体命令前缀可以与现有 CLI 统一：

```text
visualbridge metadata generate
visualbridge metadata check
visualbridge metadata inspect
```

### 8.1 Metadata CLI

负责 C# 程序集扫描、四域 Catalog、共享 metadata、模块 metadata、Hash、校验和原子写入。

T11 已将入口固定为 `visualbridge metadata generate|check|inspect --manifest <path>`。CLI 以 Manifest 所在 `Config` 目录的父目录作为目标工程根，规范化程序集、搜索目录、共享 metadata、模块 sidecar 和 Catalog 的项目相对路径，并拒绝越过工程根的输出。它先完成 Loader、统一 Scanner、Provider Registry 和所有 Provider 的规划，再执行 Output Planner 的原子应用，因此 Manifest、DLL、Provider 兼容性或 Provider 诊断失败时不会提前改写旧产物。

三个命令共用结构化 JSON 结果。`generate` 成功返回 `generated`，`check` 在输出当前时返回 `current`，发现 drift 或 stale 输出时返回 `drift` 和退出码 2，`inspect` 返回程序集闭包、输入 Hash、Provider 顺序、输出计划和诊断。输入、Provider 或生成失败返回退出码 1，诊断代码、路径和消息按稳定顺序输出。没有模块 `typeMetadata` 绑定时不创建共享/sidecar 计划，领域 Catalog 仍按 Manifest 的 `catalogs[]` 执行。

### 8.2 Module Builder

负责在三份 Bundle 之前调用外部 Metadata CLI，确认 metadata 产物与模块源码、Module SDK、三份 Bundle Artifact 使用同一版本和输入摘要。当前 Builder 通过 `scripts/metadata.mjs` 支持 `--metadata-manifest` 与 `--metadata-cli`，把 CLI 的程序集 Hash、Provider、Schema 和输出 Hash 写入 `module-build-manifest.json`。Check 模式先执行 metadata check，发现 drift 时不进入 Bundle 检查或写入阶段。sidecar 继续位于 `Generated/Meta/modules/<moduleId>`，Project File 只登记相对 `externRoot` 的 `Meta/modules/<moduleId>/...` 路径。

### 8.3 Unity Package

负责读取 Project File 绑定的外部 Catalog、编译 Authoring 文档、生成 `Library/VisualBridge/Compiled` 产物和 Asset Index。四个 Compiler 不读取 `catalogExports[].types`，也不通过 `Type.GetType`、`TypeCache` 或字段反射生成 Catalog。Structured/Entity 仅在迁移期检查 Catalog source 状态，Graph/Table 直接使用 Catalog JSON。

### 8.4 Debug Generator

`VisualBridgeDebugGenerator` 保持独立。它继续负责 C# 调试接口到 Debug Contract、C# writer 和 TypeScript 声明的生成，不并入领域 Catalog 模型。

### 8.5 VS Code、MCP 和 Unity Asset Provider

VS Code 与 MCP 以 `Config/VisualBridge.vbproject` 为入口。三份 Bundle 从 `externRoot` 解析，顶层 `.vbtypes.json` 以 Project 根解析，模块 sidecar 以 `externRoot` 解析。读取前校验路径、namespace、Schema、sourceHash 和文件 Hash，任何缺失或过期输入都 fail-closed。Unity Asset Provider 复用同一模块 sidecar 解析，并在 AssetDatabase manifest 存在时校验 metadata 文件 Hash。

## 9. 迁移路径

### 阶段一

冻结 Metadata Source Manifest、输出目录、providerId、Hash 规则和错误模型。

### 阶段二

从历史 Exporter 抽取共享字段模型、类型映射、canonical JSON、Schema Validator、sourceHash 和原子写入逻辑。

### 阶段三

按 Structured、Entity、Graph、Table 的顺序迁移四域 Builder，并以当前手写 Catalog fixture 做字节和语义 parity。

### 阶段四

接入 `Meta/types`、`Meta/modules` 和 `modules[].typeMetadata`。让自定义模块脚手架创建稳定的 metadata 引用模板。

### 阶段五

让 Unity Compiler 只消费外部生成物。过渡阶段可以保留 Structured 和 Entity 的最小绑定检查，用于发现旧 Catalog 与 C# 来源不一致。最终以 metadata manifest 和 sourceHash 校验取代重复的 C# 语义解析。

### 阶段六

将 `metadata generate/check` 接入目标项目构建门禁和发布清单，补齐正式文档并删除历史上关于 Unity 内部 Catalog Export 的过时表述。

## 10. 验收标准

1. 修改任一 C# Attribute 后，所有受影响的 `.vbtypes`、模块 sidecar 和四域 Catalog 都能确定性更新。
2. 同一程序集、同一 manifest 连续生成两次时，文件清单和字节完全一致。
3. `Check` 能发现输出漂移、缺失输出和 stale 输出。
4. 四域 Catalog 都能通过对应 Schema 和现有 Compiler Validator。
5. Graph 的 Data Type、Port、Dynamic Port、Graph Type 和 Node Type 具有一致的 CLR 类型映射。
6. Table 的 Column、Sheet、Cell Encoding、Partition 和 Dedup Policy 都能从 C# 来源恢复。
7. `Meta/modules` 的 sidecar 能被 Project File 引用并参与模块 metadata 校验。
8. 生成器不启动 Unity Editor，不使用 Unity `TypeCache`，不执行业务构造函数。
9. Unity Compile、VS Code、MCP 和 Module Builder 消费同一组生成文件。
10. 现有 Debug Contract 生成链保持独立且行为不变。

## 11. T15 验证状态

T15 已完成。Windows 环境中的 Metadata Abstractions、Registry、RuntimeTypeMetadata 和测试 fixture 编译通过，T02 至 T11 自测通过。目标工程临时安装、Metadata Generate/Check、四域 Provider、Module Builder、三 RID Release CLI、Provider canonical Abstractions、SHA256SUMS、Unity Compiler、VS Code Trusted/Restricted Host 和 MCP 路由均已验证。T15 还验证了漂移、stale、缺失依赖、输出越界、Provider Hash 冲突与失败保留旧生成物。

T15 会话中的文档门禁曾被已完成的 `Doc/Temp` 临时文档目录阻断。本次清理后 `check:docs` 已通过。Bridge E2E 受当前 UnityProject Editor 持有的 UnityLockfile 限制，Runtime E2E 在当前已运行 Editor 环境中未能启动。上述限制不属于 C# Metadata 功能失败，命令和退出状态详见 [`CSharpMetadataValidation.md`](CSharpMetadataValidation.md)。

## 7. 工具发布与目标工程接入


## 1. 发布资产

C# Metadata 工具不作为 Unity Package 内的 Editor 菜单发布。建议由 VisualBridge Release Manifest 统一发布以下资产：

| 资产 | 内容 | 目标用途 |
| --- | --- | --- |
| Metadata CLI | 独立 .NET CLI 或 self-contained executable | 扫描 C# DLL，生成共享 metadata、模块 metadata 和 Catalog |
| Metadata Abstractions | Provider 编译所需的稳定 C# 契约程序集 | 自定义 Module Metadata Provider 编译依赖 |
| Built-in Providers | Structured、Entity、Graph、Table 和 shared type provider | 内置领域生成 |
| Module Builder | Node 入口、目标工程编排和 Artifact 构建 | 调用 Metadata CLI 并生成三份 Bundle |
| Metadata Schemas | `.vbtypes`、四域 Catalog 和 Provider 输出 Schema | 生成时校验和目标工程消费 |
| Build Manifest | 工具、Provider、Schema、Module SDK 的版本和 Hash | 目标工程锁定兼容闭包 |

发布资产应带版本、入口、依赖版本和 SHA-256。目标工程不应依赖仓库相对路径、开发机全局工具或 Unity Editor 安装目录中的临时文件。

### 1.1 Release 包结构

现有 Release 资产已经包含 Module Builder、Module Sources、Module SDK、MCP SDK、VSIX、Unity Package、目标项目文档、`visualbridge-release.json` 和 `SHA256SUMS`。C# Metadata 方案在同一 Release 中增加以下资产：

```text
Products/Release/<releaseVersion>/
├─ visualbridge-release.json
├─ SHA256SUMS
├─ visualbridge-module-builder-<sdkVersion>.tgz
├─ visualbridge-module-sources-<sdkVersion>.tgz
├─ visualbridge-module-sdk-<sdkVersion>.tgz
├─ visualbridge-mcp-sdk-<sdkVersion>.tgz
├─ visualbridge-metadata-cli-<toolVersion>-<rid>.zip
├─ visualbridge-metadata-providers-<toolVersion>.zip
├─ VisualBridge-TargetProjectDocs-<releaseVersion>.zip
├─ VisualBridge-UnityPackage-<releaseVersion>.zip
└─ VisualBridge-<releaseVersion>.vsix
```

Metadata CLI 的每个运行平台使用独立 RID 资产。Provider 包包含 `metadata-provider.json`、Provider 程序集、Metadata Abstractions 程序集和 Provider Schema。Release Manifest 记录每个资产的 kind、版本、入口、依赖和 SHA-256，目标工程先校验 Manifest，再解包任何工具。

## 2. 目标工程的推荐布局

目标工程可以采用以下布局。路径可以由 Project Settings 调整，但必须保持每个根目录位于工程根内。

```text
TargetProject/
├─ Config/
│  ├─ VisualBridge.vbproject
│  ├─ VisualBridge.metadata.json
│  └─ Catalog/
├─ VisualBridge/
│  ├─ Meta/
│  │  ├─ types/
│  │  └─ modules/
│  ├─ MetadataProviders/
│  ├─ Tools/
│  │  └─ Metadata/
│  ├─ Modules/
│  └─ Generated/
└─ Library/
   └─ VisualBridge/
      └─ Compiled/
```

目录职责如下：

- `Config/VisualBridge.metadata.json` 保存程序集、Provider、Catalog 输出和模块 metadata 配置。
- `Config/Catalog` 保存四域 Catalog 生成物。
- `VisualBridge/Meta/types` 保存共享 `.vbtypes.json`。
- `VisualBridge/Generated/Meta/modules` 保存模块 sidecar。Project File 使用相对 `externRoot` 的 `Meta/modules` 路径。
- `VisualBridge/MetadataProviders` 保存目标项目自定义 Provider 的受信任工具包或其引用。
- `VisualBridge/Tools/Metadata` 保存目标工程实际使用的 CLI、Module Builder 和锁定清单。
- `VisualBridge/Generated` 保存 `shared.js`、`modules.vbmodule.js` 和 `mcp.js`。
- `Library/VisualBridge/Compiled` 保存 Unity Compiler 的派生产物，不进入模块发布 Bundle。

## 3. 工具放入目标工程的方式

### 3.1 开发和 CI 模式

目标工程从发布包解出 Metadata CLI、Module Builder、Metadata Abstractions、内置 Provider 和 Schema，放入 `VisualBridge/Tools/Metadata`。工程提交工具版本清单和 SHA-256，不提交运行时缓存。

这种模式适合团队协作和 CI，因为所有开发者使用同一组工具，不依赖本机安装的 .NET 全局工具或 Unity 路径。

### 3.2 源码包模式

目标工程可以使用 VisualBridge 源码包、Module SDK 和 Module Builder 源码自行构建工具。构建过程需要把工具版本、Provider 版本、Schema Hash 和 Module SDK 版本写入 Build Manifest。

源码包模式适合需要调试 Provider 或维护自定义模块的项目。最终发布仍应锁定构建后的 CLI 和 Builder 版本，避免运行时依赖源码目录。

### 3.3 Provider 供应方式

自定义 Provider 作为模块工具资产的一部分分发。目标工程的 Provider 注册清单只引用受信任工具根目录内的 Provider 描述文件，并校验 Provider 程序集 Hash。

业务 C# DLL 位于 Unity 编译输出目录，属于被扫描输入。它不放入 Provider 工具目录，也不承担 Provider 执行职责。

### 3.4 首次安装流程

目标工程的首次安装由项目工具维护者或 CI 执行，步骤固定如下：

1. 获取目标 VisualBridge Release 的 `visualbridge-release.json` 和 `SHA256SUMS`。
2. 校验 Release 版本、平台 RID 和所有下载资产的 SHA-256。
3. 将 `visualbridge-module-sources-<sdkVersion>.tgz` 解包到 `VisualBridge/Source`。
4. 将 Module Builder tgz 安装到目标工程的工具工作区，并固定 `package-lock.json`。
5. 将 Metadata CLI 解包到 `VisualBridge/Tools/Metadata/bin/<rid>`。
6. 将 Provider 包解包到 `VisualBridge/Tools/Metadata/providers`，校验每个 Provider 的程序集 Hash。
7. 将 Module SDK、MCP SDK 和 Provider Abstractions 安装到对应的 Node 或 .NET 工具依赖目录。
8. 创建 `VisualBridge/entries`、目标项目的 `Source/Project/Serialization` 和需要的模块扩展目录。
9. 写入或校验 `Config/VisualBridge.metadata.json`、`Config/VisualBridge.vbproject` 和工具锁定清单。
10. 执行一次 Metadata Generate、Module Builder Generate 和 Unity Compiler Check。

安装过程不修改业务 C# 源码，不把 Unity `Library` 目录复制进工具目录，也不把 Metadata CLI 放入 Unity Package。

### 3.5 目标工程工具布局

建议安装后的工具区域如下：

```text
VisualBridge/
├─ Source/                         # Module Sources 解包内容
├─ Modules/                        # 目标项目模块扩展
├─ entries/                        # Module Builder 的目标项目入口
├─ Tools/
│  └─ Metadata/
│     ├─ bin/<rid>/
│     │  └─ visualbridge-metadata-cli
│     ├─ providers/
│     │  ├─ metadata-provider.json
│     │  ├─ *.Metadata.dll
│     │  └─ schemas/
│     ├─ visualbridge-module-builder.tgz
│     ├─ visualbridge-metadata-tools-manifest.json
│     └─ package-lock.json
├─ Meta/
│  ├─ types/
│  └─ modules/
└─ Generated/
```

Module Builder 的 `sourceRoot` 必须能看到 `Source/`、目标项目的 `Source/Project/Serialization` 和 `entries/`。目标项目的 `Modules/` 内容通过入口文件或项目扩展映射进入 Builder 输入，不直接复制到发布 Bundle。

### 3.6 首次生成和日常更新

首次安装完成后，目标工程运行以下逻辑命令：

```text
visualbridge-module-builder --source-root VisualBridge --entry-root VisualBridge/entries --output VisualBridge/Generated \
  --metadata-manifest ../Config/VisualBridge.metadata.json --metadata-cli Tools/Metadata/bin/visualbridge-metadata-cli
visualbridge-module-builder --source-root VisualBridge --entry-root VisualBridge/entries --output VisualBridge/Generated --check \
  --metadata-manifest ../Config/VisualBridge.metadata.json --metadata-cli Tools/Metadata/bin/visualbridge-metadata-cli
```

Builder 内置的 Node wrapper 负责选择外部 CLI、传入 manifest 和收集结构化日志。`--metadata-cli` 可以指向 CLI 可执行文件、已构建的 .NET DLL 或 .csproj，CLI 不打包进 Builder。未提供 manifest 时 Builder 保持只构建三份 Bundle 的兼容行为。

日常更新只重新执行 Builder Generate 和 Check。Builder 在 Bundle 前依次执行 metadata generate/check，metadata 失败时停止 Bundle 阶段。构建摘要记录 manifest、CLI、输入程序集 SHA-256、Provider、Schema、metadata 输出 Hash 和三份 Bundle Hash。生成失败时保留上一组有效 metadata、Catalog 和 Bundle。

### 3.7 工具锁定清单

`visualbridge-metadata-tools-manifest.json` 需要记录：

- Release version
- Metadata CLI version、RID 和 SHA-256
- Module Builder version 和 SHA-256
- Module Sources version 和 SHA-256
- Module SDK、MCP SDK 和 Protocol version
- Provider ID、Provider version、程序集 SHA-256
- Schema ID、Schema version 和 Schema SHA-256
- 生成命令版本和输入 manifest SHA-256

CI 在执行 Generate 前先校验锁定清单。锁定清单与 Release Manifest 不一致时，先完成工具升级，再生成业务 metadata。

## 4. 目标工程的生成流程

推荐生成顺序如下：

```text
1. 编译 Unity C# 或 dotnet C# 工程
2. 等待所有根程序集生成完成
3. Module Builder wrapper 调用 Metadata CLI，生成 Meta/types、Generated/Meta/modules 和四域 Catalog
4. Module Builder wrapper 调用 Metadata Check，校验输出和 sourceHash
5. Metadata Check 成功后，Module Builder 生成 shared.js、modules.vbmodule.js、mcp.js
6. 更新 Project File 的 Artifact Hash 和 metadata 引用
7. Unity Compiler Generate 或 Check
8. VS Code / MCP 消费 Project File、Catalog、metadata 和 Bundle
```

Metadata CLI 不替代 Unity 或 dotnet 构建。它必须在 C# 编译成功后运行。程序集缺失、依赖闭包不完整或编译输出过期时，生成失败并保留上一组有效派生产物。

## 5. 目标工程如何使用生成结果

### 5.1 Unity Compiler

Unity Compiler 读取 `Config/Catalog` 中由 Metadata CLI 生成、并由 Project File `documentTypes[].catalogs` 绑定的外部 Catalog。它生成 `Library/VisualBridge/Compiled` 下的领域编译产物和 Source Mapping，不读取 C# 程序集，不重新生成 Catalog。Structured/Entity 在迁移期只拒绝 `source.status = stale` 的 Catalog。

### 5.2 VS Code 和 MCP

VS Code 和 MCP 通过 `Config/VisualBridge.vbproject` 找到：

- `externRoot`
- `modules[].typeMetadata`
- 四域 Catalog 路径
- 三份 Bundle Artifact

宿主读取 `.vbtypes.json` 和模块 sidecar 时校验 namespace、文件路径、Hash 和 Schema。顶层 metadata 以 Project 根解析，模块 sidecar 以 `externRoot` 解析，Project File 只登记 `Meta/modules/<moduleId>/...`。模块 Bundle 不直接读取这些文件，metadata 由宿主或 Module Runtime registry 提供。Restricted workspace 不执行 Bundle，Trusted workspace 在 sidecar 或 Bundle 缺失、过期时保持 fail-closed。

### 5.3 Module Builder

Module Builder 读取 Metadata Source Manifest、Provider Registry、模块源码、Module SDK 和 Protocol 版本。提供 `--metadata-manifest` 后，`scripts/metadata.mjs` 先调用外部 Metadata CLI，再构建三份 Bundle 和 `module-build-manifest.json`。Project File 继续把 `externRoot` 指向 `VisualBridge/Generated`，`modules[].typeMetadata[].path` 只写 `Meta/modules/<moduleId>/...`。构建摘要的 metadata 区域记录 CLI、Provider、Schema 和输入 DLL Hash。Metadata JSON 保持在 sidecar 目录，不会被打入任何 JS Bundle。

## 6. 版本和升级

目标工程应提交一份工具闭包清单，至少锁定：

- Metadata CLI 版本和 Hash
- Metadata Abstractions 版本
- Module Builder 版本和 Hash
- Module SDK 版本
- 每个 Provider 的 `providerId`、版本和程序集 Hash
- Metadata Schema ID 和版本
- Protocol Contract 版本

升级任一工具时，先运行 Metadata Check 和 Module Builder Check，再运行四域 Compiler Check。Provider API、Module API 或输出格式不兼容时，构建必须在生成前失败。

生成物更新采用以下策略：

1. 先在临时目录完成所有输出规划和 Schema 校验。
2. 所有输出成功后再执行原子替换。
3. 失败时保留上一组可用的 Catalog、metadata 和 Bundle。
4. 生成清单记录输入 DLL、Provider、Schema 和输出 Hash。

## 7. 发布边界

正式发布包包含工具、Provider、Schema、Module SDK 和 Build Manifest。以下内容属于目标工程缓存或派生产物，不进入 VisualBridge 工具发布包：

- Unity `Library/ScriptAssemblies`
- `Library/VisualBridge/Compiled`
- 项目业务 C# DLL
- 目标项目的 `Meta/types` 和 `Generated/Meta/modules` 具体文件
- 目标项目的四域 Catalog
- 目标项目的 `Generated` Bundle

目标工程可以提交这些生成结果，也可以在 CI 中生成。两种模式都必须使用同一套工具版本和 Hash 校验规则。

## 8. 首次接入验收

目标工程首次安装工具后，应验证以下流程：

1. C# 编译输出可以被 Metadata CLI 找到。
2. 依赖程序集闭包可以完整解析。
3. `.vbtypes.json`、模块 sidecar 和四域 Catalog 均通过 Schema。
4. Provider 注册清单的程序集 Hash 正确。
5. `modules[].typeMetadata` 能定位生成的 sidecar。
6. Module Builder 能生成三份 Bundle 并更新 Artifact Hash。
7. Unity Compiler 能消费 Catalog 并生成 Compiled Data。
8. VS Code 和 MCP 能在同一 Project File 下读取模块和 metadata。
9. 删除或修改任意输入后，Metadata Check 能报告 drift。
10. 生成失败时上一组有效产物仍然可用。

## 9. 发布平台待决项

正式发布前需要冻结以下平台矩阵：

| 项目 | 需要确定的内容 |
| --- | --- |
| 操作系统 | Windows、macOS、Linux 的支持范围 |
| CPU 架构 | x64、arm64 是否都提供原生工具 |
| .NET 运行时 | framework-dependent 还是 self-contained |
| Unity 版本 | Unity 6000.7 及后续版本的程序集兼容范围 |
| Node 入口 | Module Builder 是否统一通过 Node 调用 CLI |
| Provider 执行 | 同进程受信任执行，还是默认独立子进程 |
| 工具更新 | 工具包是否由项目锁文件或 Release Manifest 固定 |

默认建议是发布 Windows、macOS 和 Linux 的 self-contained CLI，Module Builder 通过统一 Node 入口调用。Provider 先放在受信任构建进程中执行，出现不受信任模块场景后再切换到独立子进程协议。

## 10. T13 已冻结的发布与安装实现

T13 将平台矩阵冻结为 `win-x64`、`osx-x64` 和 `linux-x64`，Metadata CLI 的目标框架为 et10.0`。每个 CLI zip 包含 `bin/<rid>/metadata-cli.runtime.json`，明确 RID、目标框架和 `selfContained: true`，并把唯一的 `VisualBridge.Metadata.Abstractions.dll` 放在同一工具根的 CLI 目录中。CLI 自包含 .NET 运行时，Provider 仍按包中的兼容清单声明 target framework、支持 RID 和 framework-dependent 约束。

Provider 包保留 Registry 可读取的 `metadata-provider.json`，并在 `providers/<providerId>/` 下保存每个内置 Provider 的清单。Provider 程序集只保留一份，包内的 Abstractions 位于 `abstractions/VisualBridge.Metadata.Abstractions.dll`。安装时先和 CLI 目录中的 canonical copy 比较程序集身份所对应的字节 Hash，再把 Provider 文件复制到 `VisualBridge/Tools/Metadata/providers`，不会把第二份 Abstractions 放入可加载目录。Provider Schema、Metadata Source Schema 和 Type Metadata Schema 一起进入 zip。

`Tools/Release/generate-manifest.mjs` 收集这些资产并把 `rid`、`targetFramework`、`selfContained` 或支持 RID 写入 `visualbridge-release.json`。三份 RID CLI 和一个 Provider 包是必需资产。`SHA256SUMS` 与清单逐条交叉校验，目标工程只接受同一清单中的文件。

`Tools/Release/install-metadata-tools.mjs` 只从本地 Release 目录安装。它先校验 Release Manifest、SHA-256、RID 和 target framework，再在目标工程外的临时目录解包 Module Sources、Module Builder、SDK、CLI 和 Provider。目标路径固定为 `VisualBridge/Tools/Metadata/bin/<rid>`、`VisualBridge/Tools/Metadata/providers`、`VisualBridge/Source`、`VisualBridge/entries`、`VisualBridge/Meta/types` 和 `VisualBridge/Generated/Meta/modules`。所有准备成功后才通过目录替换提交，失败时保留原有工具与生成物。安装完成写入 `visualbridge-metadata-tools-manifest.json`，记录 Release、CLI、Builder、Sources、SDK、Provider、Schema 和输入清单 Hash。

## 11. T15 发布与接入门禁状态

T15 已完成。真实 self-contained Metadata CLI 已按 `win-x64`、`osx-x64` 和 `linux-x64` 生成，Provider 包、Release Manifest 和 `SHA256SUMS` 通过重复生成与逐项 Hash 校验。离线目标工程安装测试确认 staging 回滚、唯一 Abstractions copy、Module Sources 和 Builder 资产安装路径都符合本文件的布局约定。

目标工程集成测试进一步确认 Metadata CLI 先于三份 Bundle 运行，metadata JSON 留在 sidecar 目录，Bundle 不包含 metadata JSON，Project File 使用相对于 `externRoot` 的 sidecar 路径。完整 T15 命令和限制见 [`CSharpMetadataValidation.md`](CSharpMetadataValidation.md)。


## 8. T00-T14 实施结果摘要

以下摘要保留任务包中的稳定实施结论。任务拆分、依赖顺序和逐项临时验证记录已完成，不再作为 Doc/Temp 文档维护。命令级最终验证见 [C# Metadata 全链路验证记录](CSharpMetadataValidation.md)。

| 阶段 | 已落地结论 |
| --- | --- |
| T00 | 固定 Config/VisualBridge.metadata.json、Meta/types、Generated/Meta/modules/<moduleId>、四域 Catalog 和 externRoot 的相对路径规则。 |
| T01 | 交付 VisualBridge.Metadata.Abstractions，并登记 Metadata Source 与 Provider 注册 Schema。 |
| T02-T03 | 使用 MetadataLoadContext 与 PathAssemblyResolver 做隔离、metadata-only 程序集闭包解析，产出稳定的 C# 类型、字段、Attribute 和来源模型。 |
| T04-T05 | Core 统一 canonical JSON、sourceHash、输出 Hash、原子写入、drift/stale 检查和失败保留旧产物，并生成共享类型与模块 sidecar。 |
| T06-T10 | Provider Registry 固定版本兼容、受信任 Provider 注册和四域输出。Structured、Entity、Graph、Table 分别复用共享字段构建并执行各自 Catalog Validator。 |
| T11 | Metadata CLI 提供 generate、check、inspect，统一退出码、结构化结果和 fail-closed 路径校验。 |
| T12 | Module Builder 在三份 Bundle 前先生成并校验 metadata，记录 CLI、Provider、Schema、程序集 Hash 和输出摘要，且不把 metadata JSON 打入 Bundle。 |
| T13 | Release Manifest 纳入三 RID self-contained CLI、Provider zip、Module Builder、SDK、Schema 和 SHA256SUMS，安装器使用 staging 与失败回滚并只保留 canonical Abstractions。 |
| T14 | Unity Compiler、VS Code、MCP 和 Unity Asset Provider 只消费外部 Catalog、metadata sidecar 与三份 Bundle，缺失、越界、namespace、Schema、Hash 或 stale 输入均 fail-closed。 |

## 9. 维护与变更边界

- C# Attribute 是领域元数据的语义来源。Unity Package 不恢复 Unity TypeCache 导出或在 Editor 内写 Catalog 的流程。
- 业务程序集只做 metadata-only 扫描，不作为可执行 Provider 加载。Provider 由受信任工具根目录提供，Provider 只返回输出计划，不直接写项目文件。
- 新增自定义模块应扩展 Provider、Schema、Manifest 和测试，不在 Core Scanner 或四域 Builder 中增加按模块分支。
- 修改 Schema、Provider API、输出路径或宿主消费边界时，应同步更新本页、DocumentationCompleteness.md、对应包内手册和验证记录。


\n