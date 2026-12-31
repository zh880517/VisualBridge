# C# 模块元数据来源方案：总体架构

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

T15 已完成全链路门禁。C# Metadata CLI、四域 Provider、Module Builder、发布资产、Unity Compiler、VS Code Trusted/Restricted Host 和 MCP 消费验证均已执行。Generate/Check 的确定性、漂移和 stale 诊断、失败保留旧产物、Release Hash 交叉校验以及 Bundle 排除 metadata JSON 均有通过记录。完整命令和环境限制见 [`CSharpMetadataTasks/T15-EndToEndGates.md`](CSharpMetadataTasks/T15-EndToEndGates.md)。
