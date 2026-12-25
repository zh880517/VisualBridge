# Unity Editor 接入架构：Runtime Bridge 与 Graph 执行观察

本文是 [VisualBridge Unity Editor 接入架构](UnityIntegrationArchitecture.md) 的子文档，覆盖 Runtime 产物形态冻结决策、Runtime 实例发现、Runtime Bridge 协议与 Graph 执行过程可视化。

### 13.7 Runtime 产物形态冻结决策（VB-UX-07，2026-08-31）

本节是 Runtime 产物形态 spike 的正式决策记录（阶段 B 首个任务，输入为四领域产物设计留档 §13.1/13.2/13.4/13.6）。

**实测负载**（Unity 包同款 Newtonsoft.Json 3.2.2，.NET harness）：

| 负载 | 大小 | 解析耗时 |
| --- | --- | --- |
| Structured 单文档产物 | 1,154 B | 0.084 ms |
| Entity 单文档产物 | 1,378 B | 0.035 ms |
| Table 单文档产物（2 行） | 1,128 B | 0.028 ms |
| Graph 单文档产物 | 2,210 B | 0.049 ms |
| 合成 10k 行 Table 产物 | 835,831 B | 32-36 ms（冷/热一致） |

规模化外推约 3.5 μs/行：10 万行 ≈ 350 ms 一次性加载成本，属加载屏可接受量级；内存由 JObject 分配主导，未来可用 typed reader 优化而不改格式。

**备选方案**：A（Editor 侧物化为 Unity 原生资产，Player 走常规加载）vs B（`VisualBridge.Runtime` 升级为 Player 运行时库直读编译产物）。

**决策：B，分两步走。**

- V1（阶段 B 内）：`VisualBridge.Runtime` 从纯 metadata marker 升级为 Player 可见的加载库，直接读取 `Library/VisualBridge/Compiled` 下带 `formatVersion`/`kind` 判别的编译产物；Newtonsoft 3.2.2 既是包既有依赖又提供 AOT 程序集，Player 兼容。
- 产物格式**保持内部但版本化**，不声明公开跨语言 Schema：公开化决策已于 2026-08-31 随 VB-UX-09 关闭，保持内部格式、公开化未采用（见 [`UnityIntegrationArchitectureContracts.md`](UnityIntegrationArchitectureContracts.md) 产物公开化决策）。内部格式演进边界：结构性变更必须递增 `formatVersion` 或新增 `kind` 值；`inputs`/`mappings` 可增字段，既有字段语义永不改变。

拒绝 A 的理由：物化会在编译产物之外制造第二份派生数据（新的 drift 面与同步问题）；每域需要第二套 Unity 资产 schema；`ScriptableObject` 载体已被排除（§13），物化只能走代码生成或反射序列化，成本高于收益；调试映射（VB-UX-10 的稳定身份回溯）在物化资产中会丢失或需要重复携带。B 不排斥未来的物化导出——若出现 Addressables 等具体需求，物化器可作为消费同一产物的下游步骤叠加。

**边界与遗留项**：独立 Player 构建不含工程的 `Library` 目录，产物进入构建（如 StreamingAssets 拷贝或构建后处理）属独立 Player 产物接线的工程工作，已登记在 [`Backlog.md`](Backlog.md)；此项不影响本格式决策。

### 13.8 运行时配置导出定位冻结决策（2026-12-25）

本节冻结二进制产物的定位，不冻结具体编码格式、文件布局或游戏侧加载 API；这些内容继续逐项讨论，方案确定后再补充正式设计和开发任务。

**决策：保留 JSON，新增运行时配置导出接口。**

- 现有 UTF-8 JSON compiled artifact 继续作为编辑器检查、Runtime Bridge 快照、调试诊断和人工排障使用的格式，不因二进制产物而移除或改写。
- VisualBridge 不提供固定的二进制序列化方案。它提供面向运行时配置导出的访问接口、类型/字段 Tag 和兼容约束，由 VS Code、CLI、Unity 或项目方自己的导出器选择 JSON、DataVisit SevenBit 或其它序列化格式。
- 导出接口采用接近 DataVisit `IVisitier` 的 Visitor 形态。访问器按 Tag 访问标量、枚举、结构体、对象和容器，具体访问调用由生成代码或领域适配器发起，实际写入 JSON、二进制或其它载体由使用方提供的 Visitor 实现负责。
- 类型访问采用显式 `BeginType` / `EndType` 回调。`BeginType` 提供 Catalog ID、逻辑类型名和类型上下文，字段访问作为该回调范围内的事件，`EndType` 标记类型结束；嵌套对象和容器按嵌套顺序成对进入和退出。
- `BeginType` 显式提供 `static` 或 `dynamic` 类型模式。静态模式提供实际类型身份；动态模式同时提供声明类型身份和实际类型身份，使用方不需要从外层字段声明推断动态类型。
- 容器访问同样采用显式 `BeginContainer` / `EndContainer` 回调。数组和 List 的元素按索引事件访问，Dictionary 的键和值按成对事件访问，HashSet 的元素按事件访问；容器事件嵌套在所属字段和类型事件内。
- 容器的 `null` 和空集合必须保持区分。Visitor 显式传递容器状态，使用方序列化器不得把 `null` 归一化为空集合；非 Required 的默认值省略规则仍由 `flag` 和使用方格式共同决定。
- 对象引用同样区分缺省、显式 `null` 和非空对象。Visitor 显式传递对象引用状态，使用方序列化器不得把显式 `null` 当成字段缺省或空对象。
- 字段事件显式区分 `Omitted`、`Null` 和 `Value` 三种存在状态。`Omitted` 不携带值，`Null` 携带显式空状态，`Value` 携带类型化值；Required 字段不得产生 `Omitted`。

- Dictionary 必须按稳定键顺序访问，HashSet 必须按稳定元素顺序访问；不得依赖运行时哈希表或对象枚举顺序，以保证同一语义输入的导出结果可复现。
- Dictionary 的键和 HashSet 的元素首期只允许使用方可直接比较的基础类型；复杂对象、动态对象和容器不能作为无序容器的排序依据，不提供自动结构化比较器。
- 可直接比较的基础类型包括 `bool`、所有整数类型、`float`/`double`、`string` 和 `enum`；排序完全采用目标 Unity/C# 运行时的默认比较器。该顺序依赖运行时和目标框架版本，VisualBridge 不承诺跨运行时版本的排序结果或字节一致性。
- 字段事件保留 DataVisit 风格的 `Tag`、`name`、`flag` 和类型化 `value` 参数，并按值类型分派；`name` 用于诊断和调试，不承担持久身份。
- Visitor 首期完整覆盖 DataVisit 访问面，包括标量、枚举、结构体/对象、数组、List、动态对象、动态数组/List、Dictionary 和 HashSet。VisualBridge 仍不规定具体序列化字节布局，但这些访问形态都必须有稳定 Tag、缺省字段和未知 Tag 处理语义。
- 二进制格式的消费边界限定为 Unity/C# 游戏运行时。它是 VisualBridge 内部版本化格式，不承诺供其它语言、外部工具或公共 Protocol 直接消费；未来若出现跨语言需求，必须另行设计公开契约和兼容策略。
- DataVisit 兼容限定为语义兼容，不要求与 SevenBit 或 RawBit 的字节布局一致。Visitor 在类型边界分别提供由 Catalog 或使用方显式声明的 Catalog ID 和稳定逻辑类型名，类型名不自动取 C# 完整类型名；类型名在 Catalog 内唯一，使用方通过 `(Catalog ID, 类型名)` 组合定位，并负责类型名到 TypeID 的映射、类型注册和动态类型解析。兼容接口必须保持类型名、类型内唯一的 FieldIndex/Tag、缺省字段语义和未知 Tag 跳过能力。VisualBridge 不依赖 DataVisit 程序集，也不强制使用它的访问器或线协议。
- 每次进入结构体、对象或动态类型时都必须提供 Catalog ID 和逻辑类型名，静态类型与动态实际类型都不依赖外层隐含上下文；动态访问额外由使用方完成类型注册和 TypeID 映射。
- 缺省字段沿用 DataVisit 语义。Visitor 提供 `flag` 参数，非 Required 字段在值为约定默认值时可以发出 `Omitted`，Required 字段即使是默认值也必须发出对应事件；读取方如何处理缺失字段留待游戏内加载议题讨论。
- 同一类型内的 Visitor 调用必须按 FieldIndex/Tag 严格升序。生成器必须按升序发起访问，校验器必须拒绝重复、倒序或越界 Tag；容器内部的元素访问遵循对应容器的顺序语义。
- 类型处理发生在序列化器侧。使用方根据 Visitor 提供的类型名执行注册、TypeID 映射和动态类型解析，遇到未知类型或不兼容数据时由使用方自行抛出异常；VisualBridge 不规定异常类型、文档级拒绝策略、LoadReport 或跨文档聚合行为。
- TypeID 映射和字段 FieldIndex/Tag 由使用方或 Catalog 显式声明，VisualBridge 不根据字段排列、名称或 Hash 自动分配。VisualBridge 负责字段 Tag 的范围、同一类型内唯一性、升序和跨版本不可复用约束；类型名到 TypeID 的映射由使用方负责。
- 已发布字段不得修改既有 Tag 或复用已废弃 Tag；新增字段使用新 Tag；删除字段保留占位。字段类型变更按不兼容处理，必须分配新 Tag 或提升对应的格式/导出版本。多态类型的 TypeID 变更同样按不兼容处理。
- 字段 Tag 必须稳定、同一类型内唯一、废弃后不可复用；类型 Tag 必须稳定，新增字段和类型不能改变既有身份。可选字段应允许缺省，读取方应能跳过未知 Tag，以支持前后版本兼容和序列化优化。
- “索引文件 + 按文档拆分的数据块”保留为一种可选导出组织，适合按文档加载和增量更新，但不属于 VisualBridge 强制文件布局。
- JSON 与运行时导出之间的关系、是否由同一次 Generate 同时产出，以及 Runtime Bridge 是否继续只读取 JSON，留待后续设计议题决定。
- 游戏内加载不是本决策的隐含结果。加载入口、启动时机、产物根、内存模型、错误处理和 Player 构建接线仍是独立待处理项。

本决策不把运行时导出接口或二进制格式写入 Protocol Schema，也不承诺跨语言公开格式。若未来需要让非 Unity 进程稳定消费某一种格式，必须由对应导出器另行完成公开契约、生成闭包和兼容性设计。

### 13.9 运行时配置写出服务定位（2026-12-25）

本服务只负责从 Authoring 配置产生调用方要求的写出事件，目标工程负责读取和解释最终文件。该服务、Writer/Callbacks 接口和结果结构全部位于 `VisualBridge.Editor`，不进入 `VisualBridge.Runtime`。

RCE-01 至 RCE-05 已在 `VisualBridge.Editor.ConfigExport` 落地。实现复用 Authoring Project 与 Integration Profile 的路径校验，使用 Document Type Catalog JSON 作为默认类型定义，并允许模块 options 指定模块定义或 preset JSON。Writer 和 Callbacks 仍由调用方实现。对于模块侧集成，可以让实现 `IVisualBridgeConfigModuleIntegration` 的 Editor 类型标记 `[VisualBridgeConfigModule("module.id")]`，服务通过 Unity `TypeCache` 自动发现 writer，不需要额外注册表。输出文件事务、回滚、固定二进制编码和游戏内读取均不属于 VisualBridge。

- 工具提供模块枚举接口、按模块获取配置列表的接口，以及获取配置依赖关系的接口。
- 模块枚举接口按 Project 中的模块声明顺序返回模块，不按模块 ID 或物理路径重新排序。
- 模块列表项至少包含模块 ID、模块声明顺序和模块配置根路径；配置根路径使用工程上下文中的规范化相对路径，不传机器绝对路径。
- 模块配置根路径缺失、越界或无法解析时，模块枚举仍返回该模块，并在模块项中返回 `pathStatus` 和结构化 `pathDiagnostic`；诊断只包含 `code`、`message` 和相关路径；按模块获取配置列表时再抛出对应路径错误。
- 按模块查询配置列表时传入未知模块 ID，返回空配置列表和包含 `code`、`message`、模块 ID 的 `diagnostics`，不抛异常。
- 配置列表查询因路径、扫描或解析失败时抛出结构化异常，异常包含 `code`、`message` 和相关路径，不返回伪造的空列表。
- 配置列表扫描到单个无效配置文件时跳过该文件，返回其它有效配置和附带诊断；真正导出该配置时仍按配置 JSON 或预设类型 JSON 读取失败立即抛异常。
- 配置列表结果由有效配置项和 `diagnostics` 数组组成；被跳过的配置不进入有效配置项，相关原因进入 `diagnostics`。
- 配置列表 `diagnostics` 项沿用 `code`、`message` 和相关路径字段，不携带原始异常对象或额外运行时内部状态。
- 配置列表 `diagnostics` 按实际扫描发现顺序返回，不额外按路径或 `code` 重排。
- 按模块获取配置列表的接口按配置文件相对于 Authoring Project 的规范化路径序返回配置，不按文件系统枚举顺序返回。
- 配置列表项至少包含配置逻辑 ID、规范化相对路径和所属模块 ID；依赖关系通过独立依赖查询接口获取，不嵌入列表项摘要。
- 模块自身读取配置 JSON 和预设类型 JSON，完成解析后把类型、字段、容器和存在状态传递给调用方提供的 Writer/Callbacks 接口；VisualBridge 不在模块内固定选择 JSON、DataVisit 或其它输出格式。
- 模块级定义或预设类型 JSON 解析失败时，模块结果记录诊断且不进入 Visitor；单个配置 JSON 解析失败时只跳过该配置并记录诊断。
- 写出入口接收调用方实现的 Writer/Callbacks 接口实例、目标模块和可选配置列表。省略配置列表表示导出该模块的全部配置，显式列表表示只导出指定配置。
- 写出入口区分未传配置列表和显式空列表。未传列表表示导出目标模块的全部配置，显式空列表表示不导出任何配置。
- 显式配置列表只决定本次直接写出的配置，工具不自动把依赖加入导出集合；调用方应先查询依赖，再自行决定要传入哪些配置。
- 显式配置列表中的未知配置逻辑 ID 被跳过，已知配置继续按输入顺序处理，未知项通过 `diagnostics` 返回。
- 未知配置 ID 不阻断已知配置的 Visitor 写出；已知配置处理完成后，写出入口返回包含未知项的 `diagnostics`。
- Visitor 调用顺序保持输入语义。显式配置列表按调用方传入顺序调用，未传列表时按工具定义的稳定顺序枚举配置。
- 未传配置列表时，工具按配置文件相对于 Authoring Project 的规范化路径序排序；排序不使用绝对机器路径、文件时间或文件系统枚举顺序。
- 每次配置写出都把该配置相对于 Authoring Project 的规范化路径传入 Visitor 上下文；调用方可以在写入时根据该路径决定目标文件或其它输出组织，不传绝对机器路径。
- Writer/Callbacks 接口的实现、最终文件布局、写入位置、压缩、索引和异常处理均由调用方负责。工具不提供游戏内读取器，也不对写出结果执行运行时加载。
- Visitor 在写出过程中抛出的异常原样传播给调用方；工具不捕获、不包装异常，也不继续处理其它配置。写出事务、回滚和已写结果清理由调用方实现的接口负责。
- 依赖查询接口同时支持直接依赖和全部依赖查询，由调用方明确选择。直接依赖只返回下一层配置，全部依赖返回去重后的可达配置集合，不返回依赖边、路径或链式关系。递归查询使用访问集合终止循环，例如 `A → B → C → D → A` 对 A 返回 `B、C、D`，不重复返回 A。

#### 13.9.1 写出接口数据格式（草案）

以下类型属于 `VisualBridge.Editor.ConfigExport`，仅描述查询、写出和 Visitor 的调用边界：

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

public sealed record Diagnostic(
    string Code,
    string Message,
    string? Path);
```

`ExportRequest.ConfigIds == null` 表示导出模块全部配置，空列表表示不导出，非空列表只选择指定配置。Writer 异常不转换为 `Diagnostic`，直接传播给调用方。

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
```

`IVisualBridgeConfigWriter` 只负责一个配置的写入状态。基础类型直接写入，结构体、对象和动态类型使用 `BeginType` / `EndType`，数组、List、Dictionary 和 HashSet 使用 `BeginContainer` / `EndContainer`。`ToBytes()` 在 `EndConfig()` 之后返回该配置的完整字节。

调用方实现示例：

```csharp
var writer = new GameConfigWriter(outputRoot);
var service = new VisualBridgeConfigExportService(unityProjectRoot);

var result = service.Export(new VisualBridgeExportRequest(
    writer,
    callbacks,
    moduleId: "gameplay",
    configIds: null)); // null 表示导出 gameplay 模块全部配置
```

`GameConfigWriter` 只负责把基础类型、容器和类型边界写成调用方自己的字节格式。文件分类、创建、替换和删除由 `IVisualBridgeConfigExportCallbacks` 接收过程通知后处理。Writer 抛出的异常直接传播给调用方。

一个最小的回调实现可以按配置路径写文件：

```csharp
public sealed class GameConfigExportCallbacks : IVisualBridgeConfigExportCallbacks
{
    private readonly string outputRoot;

    public GameConfigExportCallbacks(string outputRoot) => this.outputRoot = outputRoot;

    public void OnExportBegin(ExportRequest request) { }
    public void OnModuleBegin(ModuleInfo module) { }
    public void OnConfigBegin(ConfigInfo config) { }

    public void OnConfigWritten(ConfigInfo config, byte[] bytes)
    {
        var outputPath = Path.Combine(outputRoot, config.RelativePath + ".bin");
        Directory.CreateDirectory(Path.GetDirectoryName(outputPath)!);
        File.WriteAllBytes(outputPath, bytes);
    }

    public void OnConfigSkipped(ConfigInfo config, Diagnostic diagnostic) { }
    public void OnConfigEnd(ConfigInfo config) { }
    public void OnModuleEnd(ModuleInfo module) { }
    public void OnExportEnd(ExportResult result) { }
}
```

```csharp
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

### 13.10 写出流程与错误边界收敛（2026-12-25）

前述写出服务以分层结果结构承载正常结果和诊断，文件路径是配置的主要身份与调用上下文。模块、配置和依赖接口不再把枚举顺序作为核心产品契约。

概念结构如下：

```text
ModuleQueryResult {
  modules: ModuleInfo[]
  diagnostics: Diagnostic[]
}

ConfigQueryResult {
  configs: ConfigInfo[]
  diagnostics: Diagnostic[]
}

DependencyQueryResult {
  dependencies: ConfigInfo[]
  diagnostics: Diagnostic[]
}

ExportResult {
  exported: ConfigInfo[]
  diagnostics: Diagnostic[]
}

Diagnostic {
  code: string
  message: string
  path?: string
}
```

导出流程如下：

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
    I -- 是 --> J[Callbacks OnConfigBegin + Writer BeginConfig]
    J --> K[Writer BeginType / 基础类型 / BeginContainer]
    K --> L[Writer EndContainer / EndType / EndConfig + ToBytes]
    L --> M{还有配置?}
    M -- 是 --> H
    M -- 否 --> N[Callbacks OnConfigWritten / 返回 ExportResult]
    K -. Writer 异常 .-> X[原样传播给调用方]
```

- 模块定义、预设类型 JSON 或模块级入口解析失败，模块结果保留模块身份并记录诊断，该模块下的配置不进入 Visitor。
- 单个配置 JSON 解析失败只记录该配置诊断并跳过该配置，不能影响同一模块的其它有效配置。
- 依赖查询返回扁平的直接依赖或全部去重依赖，异常进入结果的 `diagnostics`，不返回链式关系。
- 写出阶段只向 Visitor 发送已经完成模块级和配置级解析的有效配置。调用方 Visitor 的写出异常仍原样传播，写出事务由调用方负责。
- 具体输出格式、文件组织和目标工程读取器仍完全属于调用方实现。

## 17. Runtime 实例发现（冻结设计，VB-UX-08，2026-08-31）

本节由 spike 实测冻结，是阶段 B 各任务（含已关闭的 VB-UX-09）实现 Runtime 通道的发现层契约；实测证据为本机 Windows 10 + Unity 6000.3.10f1 batchmode 驱动。

### 17.1 注册记录

- 位置：`<系统临时目录>/visualbridge-runtime/<instanceId>.json`（与 Editor Bridge 的 `visualbridge-bridge` 目录分离，互不读写对方记录）。
- instanceId：Play 模式实例 `editor-<Editor进程pid>`，Player 实例 `player-<Player进程pid>`——同一 Editor 的多次 Play 会话复用同一 instanceId。
- 字段：`kind`（`"editor-play"` | `"player"`）、`protocolVersion`、`capabilities`、`tcpPort`（Editor Play 监听 `127.0.0.1`，Player 端点按 Player 监听策略）、`token`（Editor Play 为至少 192 位十六进制，Player 无认证时为空串）、`pid`、`generation`、`startedAt`。
- 心跳：每秒 touch 记录 mtime；陈旧判定 = **心跳 >5 秒或 pid 已死双信号**——mid-play domain reload 窗口内 pid 仍活而心跳冻结（实测 Run A：泄漏记录冻结 2 分 17 秒仍可检测），此时只有心跳超时可用。

### 17.2 生命周期语义（实测冻结）

- **Play 实例**：进入 Play（含其触发的 domain reload）后 `RuntimeInitializeOnLoadMethod` 每次执行——注册或恢复磁盘记录（同 instanceId 下 `generation` 递增；实测 Run D：gen 1→2 且旧端口重绑成功，证明退出 Play 的 reload 已释放 socket）；正常退出 Play 时回收线程并删除记录。
- **关键否定事实**：mid-play domain reload（如 play 中脚本重编译）**不会**重跑 `RuntimeInitializeOnLoadMethod`——监听与心跳线程随 `ThreadAbortException` 全灭，记录泄漏且 pid 仍活。冻结对策：实现（VB-UX-09，已完成）由编辑器侧 `[InitializeOnLoad]` 兜底——reload 后检测「记录存在但监听已死」并标记失效或重新拉起；V1 允许的最坏行为是记录短暂泄漏、由心跳超时判定陈旧。
- **禁 Domain Reload 场景**：statics 跨 Play 周期存活且 `RuntimeInitializeOnLoadMethod` 仍每次执行（实测 Run B）——实现必须带 static 守卫防双重初始化，且每次 init 重置生命周期标志（否则心跳/accept 线程立即退出、记录泄漏——实测直接复现）。
- **generation 必须持久在磁盘记录中**，不能只存 static（mid-play reload 清空 statics；跨会话恢复靠磁盘，同 Editor Bridge 的 server generation 模式）。
- **Player 实例**：进程启动约 1 秒内注册；干净退出（`Application.quitting`）回收并删记录；强杀由 pid 死 + 心跳冻结双信号检测（实测 `taskkill /F` 后 mtime 冻结于死亡时刻）。Windows x64 Player 构建实测 97.5 MB / 36.7 秒（空场景），注册、TCP 监听、心跳与定时退出在 `-batchmode -nographics` 下全部正常。
- **多实例**：Play 与 Player 实例并发注册实测并存（instanceId/kind/端口互不冲突，心跳独立），VS Code 侧枚举后由调用方显式指定 `instanceId`（不设全局「当前实例」、不弹选择 UI），沿用 Editor Bridge 的「无全局当前实例」原则。

### 17.3 威胁模型（本机信任边界）

- **信任域**：本机同用户进程视为同一信任域（与 Editor Bridge 一致）。token 首条消息握手防「无意连接与陈旧会话」，不防同用户恶意进程（其本可直接读写磁盘与内存）。
- **攻击面与处置**：(a) 临时目录记录被同用户进程伪造/篡改/覆盖——接受（同信任域）；记录写入用原子替换，读取方校验 token 格式与代际。(b) Editor Play 的恶意进程抢占端口诱导连接——连接后 token 握手失败即断开（对齐 Editor Bridge `bridge.invalidToken` 语义）。Player 端点按已冻结的 Player 策略绑定全部网卡且不认证，启动时显式警告，该风险不等同于阶段 C 远程能力。(c) 记录残留——心跳/pid 双信号陈旧判定，绝不连接陈旧记录。(d) 远程场景属阶段 C，另行威胁模型。
- **与 Editor Bridge 威胁模型的分界**：Editor Bridge 记录由 VS Code 写、Unity 读；Runtime 记录由 Unity/Player 写、VS Code 读。两套目录、token、代际与能力集完全独立，互不通用——Editor Bridge 保持 open/reveal 只读语义，Runtime 通道的写语义（调试控制）只存在于本模型的 token 握手之后。

### 17.4 工程告示

`BuildPipeline.BuildPlayer` 会改写被跟踪的 ProjectSettings（Standalone batching、Graphics、URP、UnityConnect 等，实测确认）——将来把「构建带 VisualBridge Runtime 的 Player」接入工具链时（关联 §13.7 的 StreamingAssets 遗留项），构建步骤必须隔离或回滚这些脏文件，不进入产品 diff。


## 18. Runtime Bridge 协议（冻结设计，VB-UX-09，2026-08-31）

本节冻结本机 Runtime 通道的协议设计；Schema 见 `visualbridge-runtime-bridge.schema.json`（`runtimeBridge` 领域版本 1，连接层 `protocolVersion 4`），发现层遵循第 17 章。

### 18.1 共享协议核的实现方式

Editor Bridge Schema 字节冻结不改。共享核落地为：Runtime Bridge Schema 中与 Editor Bridge 语义一致的 core 形状（hello/welcome/error 消息结构、6 字节帧头与 CRC16、≥192 位 hex token 首条消息认证、统一 `protocolVersion 4`、实例 generation）+ 发现记录保留 `coreVersion: 1`。握手消息不再携带 `coreVersion` 或能力协商字段，完整能力集由协议版本隐含。新通道必须复用 core 形状，这是本仓库的协议规范，不是可选建议。

### 18.2 消息集

- `hello`（client→instance）：`protocolVersion(4)`、`role: vscode`、`clientEndpointId`、可选 token、`contractHash`、`payloads`，可选 `resumeSessionId`。
- `welcome`（instance→client）：`endpointId`、`sessionId`、`resumed`、`connectType`、`generation`、`bootId`、`contractHash`、`payloads`、`debugEnabled`、`startedAt`。
- `request`/`response`（requestId 配对）：动作 `getSnapshot`（可选 `documentTypeIds` 过滤）与调试语义动作 `acquireLease`/`releaseLease`/`getDocumentSources`（见 18.3）；ok 响应携带 `documents[]`（`{documentTypeId, documentId, kind, data}`——data 为解析后的编译产物）或 `sources[]`（互斥），error 响应携带 `runtime.*` 错误码。
- `event`（instance→client）：V1 仅 `artifactsChanged`——Play 模式下监听编译产物目录变化并向已订阅客户端推送新快照。
- `error`（连接级）：`runtime.invalidToken/invalidJson/invalidMessage/unknownMessageType/protocolVersionMismatch/unknownRequest/internalError`；首条消息必须 hello，token 不符即断开（对齐 Editor Bridge）。
- 传输：TCP 连接使用 6 字节帧头、CRC16 和通道位。Editor Play 仅监听 `127.0.0.1`，Player 端点使用 Player 监听策略；客户端控制面保持单线程同步请求/响应模型（Mono 管道死锁教训，见 §12）。

### 18.3 调试语义与权限模型（VB-UX-10 增补，2026-08-31）

**范围裁定**：当前 `VisualBridge.Runtime` 是数据运行时（加载编译产物快照），不存在可打断点的执行引擎。按「不以占位 Schema 伪装成已完成能力」原则，断点/调用栈/变量/求值消息**不进入 Schema**——它们在真实执行运行时出现时再冻结（重开条件：出现承载业务逻辑的执行运行时，或阶段 C 远程设备调试需要）。V1 落地的真实调试面：

2026-08-31 增补：项目方确认游戏侧 Graph 执行引擎（执行过程观察需求），触发上述重开条件的前一半——执行**观察**语义曾以第 19 章的形式作为 Runtime Bridge 纯增量进入协议；**G1b 已删除该订阅通道**，现行链路改为统一调试数据面（ch1，见 [`DebugArchitecture.md`](DebugArchitecture.md)），断点/调用栈/变量求值仍不进入 Schema（项目方明确不做断点）。

- **单控制者租约模型**（「后续 Unity 连接与 Debug 设计入口」多客户端权限待决项的裁决）：同一 Runtime 实例同一时刻至多一个**连接**持有调试租约（绑定连接对象而非 clientInstanceId——同客户端重连视为新连接）；`acquireLease` 幂等、他人持有时 `runtime.leaseDenied`（detail 含持有者）；`releaseLease` 三态（ok/`leaseNotHeld`/`leaseDenied`）；连接断开自动释放；`getDocumentSources` 要求持有租约（无租约 `runtime.leaseRequired`）；`getSnapshot` 与事件订阅为观察者语义、不要求租约。抢占不静默——后来者得到明确拒绝，控制权转移只能经持有者主动释放或断线。
- **文档级 Source 映射与漂移防护**：`getDocumentSources` 返回每个运行中文档的 Authoring 源路径与 SHA-256——structured/entity/graph 取产物 `inputs.document`（严格必填），table 取其 sourceMapping 的 `sources[]`（每源文件一条）。VS Code 侧对照工作区当前文档字节计算漂移；漂移必须在调用方显式呈现（当前 Hash 与运行时 Hash 并列），阻止把新 Authoring 身份静默映射到旧 Runtime 数据。会话状态绝不写回 Authoring 源。
- 消息集增量为 Schema 内扩展（`protocolVersion` 维持 4）：request action 包含 `getSnapshot`、`acquireLease`、`releaseLease`、`getDocumentSources`（`documentTypeIds` 仅 `getSnapshot` 允许，allOf 条件约束）；ok 响应 `documents`/`sources` 互斥（oneOf）；错误码包含 `runtime.leaseRequired`、`runtime.leaseDenied`、`runtime.leaseNotHeld`。

### 18.4 实现边界

- Unity 侧：`VisualBridge.Runtime` 按第 13.7 节决策 B 升级——asmdef 增加 Newtonsoft 预编译引用，新增 `VisualBridgeRuntimeArtifactStore`（Editor Play 读取 `Library/VisualBridge/Compiled`，Player 读取 `StreamingAssets/VisualBridge/Compiled`）与 `VisualBridgeRuntimeBridgeServer`（监听/注册记录/心跳，遵循第 17 章生命周期语义）；Player 自动监听引导已落地，但构建期产物拷贝和构建隔离仍在 Backlog。`VisualBridge.Editor` 以 `[InitializeOnLoad]` 兜底 mid-play reload 窗口。调试语义（断点/调用栈）不进入本版本——属 VB-UX-10。
- VS Code 侧：`RuntimeBridgeService` 枚举 `visualbridge-runtime` 发现目录、按调用方给定的 `instanceId` 连接与订阅（含租约控制与 Source 映射查询），并以测试命令暴露状态供自动化。DAP 只读检查适配器与 Graph 执行调试 UI 已落地（见 [`VSCodeGraphEditor.md`](VSCodeGraphEditor.md) 与 [`UnityGraphExecutionDebug.md`](UnityGraphExecutionDebug.md)）；仍不支持断点、单步与表达式求值。
- 三方 parity fixture：`visualbridge-runtime-bridge-cases.json` 由 AJV（generate.mjs）、Unity 严格校验器（EditMode）与扩展宿主测试共同消费；用例数随协议增量扩展（VB-UX-10 为 36 例，VB-UX-13 起为 56 例），以 fixture 文件为准。

### 18.5 VS Code DAP 检查适配器（VB-UX-11，2026-08-31）

DAP 适配器以**只检查会话**形态落地（范围裁定与 18.3 一致——无执行引擎即无断点/单步/暂停语义）：debug type `visualbridge-runtime`、仅 attach；会话生命周期映射为连接实例 + `acquireLease`（断开即 releaseLease）；单伪线程/单帧/单 scope 仅满足 DAP 结构要求，变量树即 getSnapshot 的真实运行时数据（惰性展开、单层 500 上限、`__sourcePath`/`__sourceDrifted` 信息变量来自 getDocumentSources 与工作区字节比对）；断点一律 `verified:false`、能力声明如实为空——不伪造执行状态。适配器是纯翻译层：全部状态来自 Runtime Bridge 协议（单一事实源），断开释放租约后其他客户端可立即接管（E2E 有断言）。E2E 覆盖：真实 Unity Play 实例 attach→变量树/漂移全零断言→断开；host 测试以假实例验证租约抢占/释放语义。

## 19. Graph 执行过程可视化（现行实现：统一调试数据面）

### 19.1 范围与定位

项目方期望（2026-08-31 逐项确认）：从运行时获取 Graph 的执行过程，在 VS Code Graph 页面中显示（调试指定图），获取浅快照状态；**不做断点**。这触发了 18.3 记录的重开条件的一半——「执行运行时出现」：Graph 的执行发生在**游戏侧引擎**（项目方参考实现：ActionEditor `FlowGraph` Runtime——节点 Start/Output/DataNode/边值变化四类事件、`IFlowDebugerProvider` 插桩缝、`NodeUIDs` 稳定 ID 表）。VisualBridge 的职责因此是**采集、传输、订阅与可视化**，不是执行引擎：`VisualBridge.Runtime` 保持数据运行时定位（13.7 决策 B）不变，不引入节点调度或求值语义。

边界裁决：

- **创作权在 VisualBridge（方案 A）**：`.vbflow` 文档是唯一创作源；编译导出游戏执行数据时 VisualBridge 节点稳定 ID 一路带入游戏侧 UID 表（`NodeUIDs` 的等价物），调试事件回传时携带 VisualBridge 稳定 ID，页面直接点亮对应节点。
- **导入器归游戏侧**：`.vbflow` 编译产物 → 游戏执行数据的转换（含稳定 ID 进 UID 表）是游戏工程职责，不进 VisualBridge 仓库；VisualBridge 保证图编译产物节点稳定 ID 完整保留（现有产物已满足），并以文档写清映射规则（游戏侧接入指南，随 VB-UX-14 落地）。
- 与 18.3 的关系：执行**观察**语义曾以 Runtime Bridge 纯增量扩展的形式进入协议（VB-UX-13~16）；**G1b 已把这条订阅通道整体删除**（`graphExecution` 能力、`getGraphExecution*` 动作与批量事件都不再存在，Schema 里只剩拒绝旧名称的负向守卫）。现行链路是接口式调试契约 + 调试通道 ch1，见 [`DebugArchitecture.md`](DebugArchitecture.md) 与 [`UnityGraphExecutionDebug.md`](UnityGraphExecutionDebug.md)；断点/调用栈/变量求值仍不进入 Schema——项目方明确不做。

### 19.2 事件与实例模型

- **执行实例**：游戏侧上报 `(graphId, graphName, debugKey)`（debugKey 为游戏侧执行者标识，如角色）→ VisualBridge 分配 `instanceId`；实例停止上报 `instanceId`。同一张图可被多个执行者并发执行，每个 Start 一个实例。
- **事件类型**：`instanceStarted` / `instanceStopped` / `nodeStart` / `nodeOutput` / `dataNode` / `edgeValueChanged`。
- **字段**：每条事件携带 `executionId`（执行实例 ID，区别于 Runtime 实例的 `instanceId`）、`frameIndex`（逐条携带，非整批一个）、`nodeId`（VisualBridge 文档稳定节点 ID）；端口类事件含 `outputIndex`；值变化事件含值字符串。回放支持**事件级与帧级**两种步进粒度，同帧事件保持原始顺序。
- **单实例跟踪**：页面一次只跟一个执行实例，实例列表可切换；事件按 `instanceId` 分流，不聚合混显。

### 19.3 现行数据通道（G1b 之后）

- **不在 Runtime Bridge 协议里**：`getGraphExecutionInstances` / `subscribeGraphExecution` / `unsubscribeGraphExecution` / `getGraphExecutionSnapshot`、`graphExecution` 能力与 `graphExecution` 批量事件都已删除；运行时 Schema 保留负向守卫用例，旧能力值/旧事件名会被判 `runtime.invalidMessage`。
- **走统一调试通道**：Unity 侧的 `VisualBridgeGraphDebugEmitter` 把采集事实写成 `category = "graph"` 的契约事件，经生成的 writer 进入 `VisualBridgeDebug` 会话，再由 debug wire 发到 Runtime Bridge 连接的 **ch1**。协议形态、`debugCreate`/`debugFinish`、二进制/JSON 编码与槽位语义见 [`DebugArchitecture.md`](DebugArchitecture.md)。
- **权限语义**：调试通道与 DAP 租约、MCP 工具共用 Runtime Bridge 连接，但**不占租约**；一条连接一次只服务一个活动调试消费者，连接栈与重放语义见 [`DebugArchitecture.md`](DebugArchitecture.md) §4、§8.8。

### 19.4 Unity 侧采集缝

- `VisualBridge.Runtime` 提供静态门面 `VisualBridgeGraphExecutionCapture`：`OnInstanceStarted(documentTypeId, documentId, graphName, debugKey, out executionId)` / `OnInstanceStopped(executionId)` / `OnNodeStart` / `OnNodeOutput` / `OnDataNode` / `OnEdgeValueChanged`（均含 executionId + frameIndex，节点参数用 VisualBridge 稳定节点 ID）。**执行实例 ID（`exec-<n>`）由 VisualBridge 分配**，游戏侧不自造 ID 体系。
- **零观察者零开销**：`static bool` 快速路径，没有注入观察者时全部节点级方法直接返回；不采用参考实现的 `[Conditional]` 编译宏——无需重编译即可开关。
- 采集与传输解耦：门面只收集事实并回调注入的观察者（`IVisualBridgeGraphExecutionObserver`）。工程侧的 `VisualBridgeGraphDebugEmitter` 是观察者实现，把它转成调试契约事件；Runtime 程序集不引用调试程序集。
- **游戏侧职责**：写一个小适配器实现其引擎自身的 debug provider 接口，把事件转发到上述门面；引擎与 VisualBridge 互不引用。接入步骤与稳定 ID 映射见 [`UnityGraphExecutionDebug.md`](UnityGraphExecutionDebug.md)。

### 19.5 VS Code 页面交互

- **调试入口在 Graph 编辑器页内**：工具栏「执行调试」按钮打开面板；面板数据来自 Graph 模块的 `debug` facet（`Modules/Graph/src/graphDebugFacet.ts`），不再向 Runtime Bridge 订阅。面板的「刷新」发 `debugFacetResync` 让宿主按当前 store/关键帧重建增量。
- **实时态**：当前执行节点持续高亮（描边/呼吸），刚经过的边短暂流光，数据边旁显示最近值；时间轴默认跟随最新。
- **回放态**：扩展宿主留存本会话渲染增量（内存，每分类最多 5000 条，不落盘）；拖动时间轴或步进（事件级/帧级）暂停实时进入回放，可「回到实时」；实例停止时自动停在记录末尾，可从实例列表切换新实例。会话录制与 `.vbdrec` 回看见 [`DebugArchitecture.md`](DebugArchitecture.md) §6。
- **断开语义**：面板关闭不断开连接（只收 UI、保留模型与缓存）；连接收尾归扩展停用与 DAP。
- 单一事实源不变：执行流与 DAP 检查、MCP 工具同源（同一调试会话/实例表），可并行使用。

## Runtime Config CLI 迁移状态

当前工程运行时配置导出由 Node CLI 和模块 `Export Facet` 负责。工程使用三层布局 `Config`、`VBExtern`、`VBSource`。`Config/VisualBridge.vbproject` 通过 `externRoot` 定位外置运行产物。每个模块声明 `formatId`、`outputRoot` 和 `extension`，其中 `outputRoot` 相对 `Config` 且不能越界。

共享类型 metadata 位于 `VBExtern/Meta/types`，模块 metadata 位于 `VBExtern/Meta/modules`，bundle 位于 `VBExtern/Modules`。metadata 不进入 bundle。Table 导出以完整 `TableDocument` 语义处理 CSV family 和完整 XLSX 工作簿，并保留 partition、row key、dedup policy 与顺序。

VS Code 监听工程声明的 `externRoot`。默认静默窗口为 10 秒，也可配置为 30 秒。事件持续到来会持续延期，系统不设置最大等待时间。稳定快照需要两次文件清单、大小和 hash 一致。校验失败时保留最后一个有效 generation，状态标记为 invalid，暂停依赖新 metadata 的写入。

Unity ConfigExport、Catalog Exporter、Unity 配置导出 CLI 和 NDJSON 导出协议已移除。Unity 保留 Compiler 对外置 metadata 和 CLI 产物的消费能力。