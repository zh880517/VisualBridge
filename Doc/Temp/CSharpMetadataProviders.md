# C# 模块元数据来源方案：Module Metadata Provider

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
