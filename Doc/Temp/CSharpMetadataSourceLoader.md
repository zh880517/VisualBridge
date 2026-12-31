# C# 模块元数据来源方案：程序集扫描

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
