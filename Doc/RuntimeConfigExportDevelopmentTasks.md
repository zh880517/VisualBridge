# 运行时配置写出开发任务

RCE-01 至 RCE-05 已完成。实现位于 `Packages/com.kyle.visualbridge/Editor/ConfigExport/`，测试位于 `Packages/com.kyle.visualbridge/Tests/Editor/VisualBridgeConfigExportTests.cs`。Writer/Callbacks 由调用方提供，本文范围外的固定二进制格式、Runtime 读取器、Runtime Bridge 和四域 Compiler 保持不变。

本文把 [运行时配置导出定位决策](UnityIntegrationArchitectureRuntime.md#138-运行时配置导出定位冻结决策2026-12-25) 和 [写出服务定位](UnityIntegrationArchitectureRuntime.md#139-运行时配置写出服务定位2026-12-25) 转成最小开发任务。本文只覆盖 VisualBridge 的配置写出侧。

## 范围边界

本轮实现以下链路：

```text
模块枚举
  → 配置列表查询
  → 依赖查询
  → 读取配置 JSON 与预设类型 JSON
  → Writer/Callbacks 事件
  → 调用方写出
```

本轮不实现：

- 固定二进制格式、压缩格式、文件容器或索引格式；
- 游戏内配置读取器；
- 自动把依赖加入导出集合；
- WebSocket、Runtime Bridge 协议扩展或公共 Protocol Schema；
- 调用方 Writer 的事务和回滚实现。

## Unity 侧实现设计（草案）

实现沿用现有 Package 程序集边界：

```text
VisualBridge.Editor
└─ ConfigExport
   ├─ IVisualBridgeConfigWriter
   ├─ IVisualBridgeConfigExportCallbacks
   ├─ ExportContext / TypeContext
   ├─ ValueContext / ContainerContext
   ├─ VisualBridgeConfigExportService
   ├─ ModuleCatalog
   ├─ ConfigCatalog
   ├─ DependencyService
   ├─ ModuleConfigReader
   └─ ExportResult / Diagnostic
```

- `VisualBridge.Editor` 独占这套接口、上下文、结果结构和写出服务。`VisualBridge.Runtime` 不增加配置写出接口。
- `VisualBridge.Editor` 复用现有 `VisualBridgeAuthoringProjectParser`、`VisualBridgeIntegrationProfileLoader` 和路径校验逻辑，负责模块枚举、配置扫描、JSON 解析和 Writer/Callbacks 调用。
- 调用方在自己的 Unity Editor 程序集里实现 `IVisualBridgeConfigWriter` 和 `IVisualBridgeConfigExportCallbacks`。Writer 负责配置字节，Callbacks 负责过程通知以及文件分类、创建、删除和回滚。
- 现有四域 Compiler 和 Runtime Bridge 保持原职责，不把配置写出做成 Compiler 的隐式分支。
- `VisualBridge.Runtime` 不增加这条写出链路，也不提供游戏内读取器；目标工程自行加载 Writer 写出的文件。

## 任务清单

## 接口数据格式（草案）

以下接口全部位于 `VisualBridge.Editor.ConfigExport`，不进入 `VisualBridge.Runtime`：

```csharp
public sealed record ModuleQueryResult(
    IReadOnlyList<ModuleInfo> Modules,
    IReadOnlyList<Diagnostic> Diagnostics);

public sealed record ModuleInfo(
    string Id,
    int DeclarationOrder,
    string ConfigRootPath,
    PathStatus PathStatus,
    Diagnostic? PathDiagnostic);

public sealed record ConfigQueryResult(
    IReadOnlyList<ConfigInfo> Configs,
    IReadOnlyList<Diagnostic> Diagnostics);

public sealed record ConfigInfo(
    string ModuleId,
    string ConfigId,
    string RelativePath);

public sealed record DependencyQueryResult(
    IReadOnlyList<ConfigInfo> Dependencies,
    IReadOnlyList<Diagnostic> Diagnostics);

public sealed record ExportRequest(
    IVisualBridgeConfigWriter Writer,
    IVisualBridgeConfigExportCallbacks Callbacks,
    string ModuleId,
    IReadOnlyList<string>? ConfigIds);

public sealed record ExportResult(
    IReadOnlyList<ConfigInfo> Exported,
    IReadOnlyList<Diagnostic> Diagnostics);

public sealed record Diagnostic(string Code, string Message, string? Path);
```

`ConfigIds == null` 表示导出模块全部配置，空列表表示不导出，非空列表只选择指定配置。Writer 异常原样传播，不转换为 `Diagnostic`。

```csharp
public enum VisualBridgeFieldState { Omitted, Null, Value }
public enum VisualBridgeTypeMode { Static, Dynamic }
public enum VisualBridgeContainerKind { Array, List, Dictionary, HashSet }
public enum VisualBridgeContainerEntryKind { Element, Key, Value }

public sealed record VisualBridgeValueContext(
    uint Tag,
    string Name,
    uint Flag,
    VisualBridgeFieldState State,
    VisualBridgeContainerEntryKind EntryKind = VisualBridgeContainerEntryKind.Element,
    int? Index = null);

public sealed record VisualBridgeTypeContext(
    VisualBridgeTypeMode Mode,
    string DeclaredCatalogId,
    string DeclaredTypeName,
    string ActualCatalogId,
    string ActualTypeName);

public sealed record VisualBridgeContainerContext(
    VisualBridgeContainerKind Kind,
    VisualBridgeValueContext Field);

public sealed record VisualBridgeEnumValue(
    string TypeName,
    ulong RawValue,
    bool IsSigned);

public interface IVisualBridgeConfigWriter
{
    void BeginConfig(VisualBridgeExportContext context);
    void BeginType(VisualBridgeTypeContext context);
    void WriteBool(VisualBridgeValueContext field, bool value);
    void WriteByte(VisualBridgeValueContext field, byte value);
    void WriteSByte(VisualBridgeValueContext field, sbyte value);
    void WriteInt16(VisualBridgeValueContext field, short value);
    void WriteUInt16(VisualBridgeValueContext field, ushort value);
    void WriteInt32(VisualBridgeValueContext field, int value);
    void WriteUInt32(VisualBridgeValueContext field, uint value);
    void WriteInt64(VisualBridgeValueContext field, long value);
    void WriteUInt64(VisualBridgeValueContext field, ulong value);
    void WriteFloat(VisualBridgeValueContext field, float value);
    void WriteDouble(VisualBridgeValueContext field, double value);
    void WriteString(VisualBridgeValueContext field, string value);
    void WriteEnum(VisualBridgeValueContext field, VisualBridgeEnumValue value);
    void WriteNull(VisualBridgeValueContext field);
    void BeginContainer(VisualBridgeContainerContext context);
    void EndContainer();
    void EndType();
    void EndConfig();
    byte[] ToBytes();
}

public interface IVisualBridgeConfigExportCallbacks
{
    void OnExportBegin(ExportRequest request);
    void OnModuleBegin(ModuleInfo module);
    void OnConfigBegin(ConfigInfo config);
    void OnConfigWritten(ConfigInfo config, byte[] bytes);
    void OnConfigSkipped(ConfigInfo config, Diagnostic diagnostic);
    void OnConfigEnd(ConfigInfo config);
    void OnModuleEnd(ModuleInfo module);
    void OnExportEnd(ExportResult result);
}
```

`IVisualBridgeConfigWriter` 负责一个配置的基础类型、容器和类型边界写入，`ToBytes()` 在 `EndConfig()` 后返回完整字节。Callbacks 接收配置开始、写出、跳过和结束通知，调用方据此处理分类、文件创建、替换、删除和回滚。

调用方示例：

```csharp
var writer = new GameConfigWriter(outputRoot);
var callbacks = new GameConfigExportCallbacks(outputRoot);
var service = new VisualBridgeConfigExportService(unityProjectRoot);
var result = service.Export(new VisualBridgeExportRequest(
    writer,
    callbacks,
    moduleId: "gameplay",
    configIds: null));
```

`configIds: null` 表示导出该模块全部配置。调用方 Writer 根据 `ExportContext.RelativePath` 决定输出位置，并按 `FieldState` 处理 `Omitted`、`Null` 和 `Value`。Writer 异常直接传播。

最小调用方组合如下：

```csharp
var writer = new GameConfigWriter(outputRoot);
var callbacks = new GameConfigExportCallbacks(outputRoot);
var service = new VisualBridgeConfigExportService(unityProjectRoot);

var result = service.Export(new VisualBridgeExportRequest(
    writer,
    callbacks,
    moduleId: "gameplay",
    configIds: null));
```

`OnConfigWritten` 可以根据 `ConfigInfo.RelativePath` 创建目录并写入 `byte[]`。`OnConfigSkipped` 只处理诊断，不会收到不完整配置。

## 导出流程

```mermaid
flowchart TD
    A[调用方创建 Writer 和 Callbacks] --> B[查询模块]
    B --> C{模块存在且根路径有效?}
    C -- 否 --> C1[返回空结果和 diagnostics]
    C -- 是 --> D[选择配置列表]
    D --> E[未知配置 ID 记入 diagnostics]
    E --> F[读取模块定义和预设类型 JSON]
    F --> G{模块级解析成功?}
    G -- 否 --> G1[模块不可写出，返回 diagnostics]
    G -- 是 --> H[逐个读取配置 JSON]
    H --> I{单个配置解析成功?}
    I -- 否 --> I1[跳过该配置，记录 diagnostics]
    I -- 是 --> J[BeginConfig]
    J --> K[BeginType / 字段事件 / BeginContainer]
    K --> L[Writer EndContainer / EndType / EndConfig + ToBytes]
    L --> M{还有配置?}
    M -- 是 --> H
    M -- 否 --> N[Callbacks OnConfigWritten / 返回 ExportResult]
    K -. Writer 异常 .-> X[原样传播给调用方]
```

### RCE-01 定义写出接口与结果结构

在 `VisualBridge.Editor` 定义调用方可实现的写出接口、结果结构和调用入口。接口至少覆盖：

- 模块枚举结果，包含模块 ID、声明顺序、配置根路径、`pathStatus` 和可选 `pathDiagnostic`；
- 配置列表结果，包含有效配置项和 `diagnostics`；配置项包含配置逻辑 ID、规范化相对路径和所属模块 ID；
- 依赖查询结果，支持直接依赖和全部去重依赖；
- 写出结果，包含实际处理的配置和 `diagnostics`；
- Writer 的 `BeginType` / `EndType`、`BeginContainer` / `EndContainer` 和字段事件；
- Visitor 上下文中的模块 ID、配置逻辑 ID 和规范化相对路径。

验收要求是接口不依赖具体 JSON、DataVisit 或二进制实现，调用方可以实现自己的写出器。

### RCE-02 实现模块和配置发现

实现模块枚举和按模块配置列表查询。

- 模块按 Project 声明顺序枚举；
- 模块配置根路径使用工程上下文中的规范化相对路径；
- 根路径缺失、越界或无法解析时保留模块项，并返回 `pathStatus` 与 `pathDiagnostic`；
- 未知模块 ID 返回空配置列表和诊断；
- 配置列表按规范化相对路径发现；
- 单个配置文件无效时跳过该文件，保留其它有效配置，并把原因写入 `diagnostics`；
- 列表扫描本身失败时返回结构化异常。

### RCE-03 实现依赖查询

实现配置的直接依赖和全部依赖查询。

- 直接依赖只返回下一层配置；
- 全部依赖返回去重后的可达配置集合；
- 不返回依赖边、路径或链式关系；
- 使用访问集合终止循环；
- 依赖结果中的配置项使用统一的配置 ID、模块 ID 和规范化路径结构。

### RCE-04 实现 Writer 写出流程

实现写出入口，参数包括 Writer 和 Callbacks 实例、目标模块和可选配置列表。

- 未传配置列表表示导出该模块全部配置；
- 显式空列表表示不导出配置；
- 显式列表只处理调用方指定的配置；
- 未知配置 ID 跳过并进入 `diagnostics`，已知配置继续写出；
- 不自动加入依赖，调用方自行查询并决定配置列表；
- 模块级定义或预设类型解析失败时，该模块配置不进入 Visitor；
- 单个配置 JSON 解析失败只影响该配置；
- 有效配置解析完成后调用 Visitor，并传入模块、配置 ID 和规范化路径；
- Writer 异常原样传播，工具不捕获、不包装、不继续处理其它配置。

### RCE-05 补齐测试和文档

测试覆盖最小行为边界：

- 模块列表正常返回和路径错误标记；
- 未知模块返回空列表和诊断；
- 单个无效配置被跳过，其它配置保留；
- 直接依赖、全部依赖、去重和循环；
- 未传配置列表、空列表、显式列表和未知配置 ID；
- 模块级解析失败与单配置解析失败的不同影响范围；
- Writer 收到规范化相对路径；
- Writer 异常原样传播；
- Writer/Callbacks 事件的类型边界、容器边界、字段 Tag、存在状态和路径上下文。

同步更新正式架构文档、Backlog 和文档目录。测试不要求引入固定二进制样例，也不要求实现游戏侧读取。

### Unity CLI 调用约定

Unity CLI 调用使用 `visualbridge.config_export` Pipeline 命令。调用方把统一请求写入 JSON 文件，并通过 `--request-path` 传入；命令把 Writer/Callbacks 事件写入 `--events-path` 指定的 NDJSON 文件。请求支持整个模块、配置 ID 列表和配置相对路径列表。

模块侧 writer 不使用注册表。实现 `IVisualBridgeConfigModuleIntegration` 的 Editor 类型在类型上标记 `[VisualBridgeConfigModule("module.id")]`，导出服务通过 Unity `TypeCache` 按模块 ID 查找并实例化该类型。没有精确模块集成时，CLI 使用内部传输 writer 产生事件载荷，该载荷不是游戏运行时固定二进制格式。

## 完成标准

- 调用方可以通过模块、配置和依赖接口选择导出范围；
- 调用方可以注入 Visitor 并根据路径写出自己的格式；
- 模块级错误和单配置错误影响范围符合本文定义；
- Writer 的异常和写出事务责任保持在调用方；
- 现有 Authoring、Unity offline Compile、Runtime Bridge 和既有测试门槛不被改变；
- `git diff --check`、受影响 workspace 的类型检查和测试通过。


## Runtime Config CLI 迁移状态

当前工程运行时配置导出由 Node CLI 和模块 `Export Facet` 负责。工程使用三层布局 `Config`、`VBExtern`、`VBSource`。`Config/VisualBridge.vbproject` 通过 `externRoot` 定位外置运行产物。每个模块声明 `formatId`、`outputRoot` 和 `extension`，其中 `outputRoot` 相对 `Config` 且不能越界。

共享类型 metadata 位于 `VBExtern/Meta/types`，模块 metadata 位于 `VBExtern/Meta/modules`，bundle 位于 `VBExtern/Modules`。metadata 不进入 bundle。Table 导出以完整 `TableDocument` 语义处理 CSV family 和完整 XLSX 工作簿，并保留 partition、row key、dedup policy 与顺序。

VS Code 监听工程声明的 `externRoot`。默认静默窗口为 10 秒，也可配置为 30 秒。事件持续到来会持续延期，系统不设置最大等待时间。稳定快照需要两次文件清单、大小和 hash 一致。校验失败时保留最后一个有效 generation，状态标记为 invalid，暂停依赖新 metadata 的写入。

Unity ConfigExport、Catalog Exporter、Unity 配置导出 CLI 和 NDJSON 导出协议已移除。Unity 保留 Compiler 对外置 metadata 和 CLI 产物的消费能力。