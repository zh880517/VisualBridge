# DataVisit 操作手册

## 范围

DataVisit 是独立的二进制访问与运行时注册包。运行时不依赖 Unity API。类型发现只使用 `MetadataLoadContext` 的 metadata-only 扫描，代码生成只有 `Tools/RuntimeTypeMetadata` 提供的 CLI 路径。生成的 C#、schema 和 ID ledger 是编译输入，不属于 Authoring 文档资源。

本包不负责 VisualBridge Authoring JSON、VisualBridge Protocol 或 TypeScript Domain。

## 快速开始

### 声明 Catalog 和稳定类型 key

业务类型使用 `DataVisitCatalogAttribute` 声明 catalog 身份，使用 `DataVisitTypeIdAttribute` 声明跨 CLR 重命名保持不变的 `typeKey`。每个需要生成的字段必须是 public instance writable field，并显式提供正整数 `fieldIndex`。

```csharp
using DataVisit;

namespace Game.Actions;

[DataVisitCatalog("game.action", 4)]
[DataVisitTypeId("game.action.damage")]
public sealed class DamageEvent
{
    [VisitField(1, 1)]
    public int Amount;

    [VisitField(2, 2)]
    public string Label = string.Empty;
}
```

`DataVisitCatalogAttribute` 和 `DataVisitTypeIdAttribute` 是 metadata-only scanner 的权威入口。不要使用旧的 Unity 反射式生成器，也不要手工编辑 `.g.cs`。

### 运行 metadata-only CLI

先构建包含模型的 DLL，再读取受版本控制的 `DataVisit.typeids.json`。CLI 不加载或执行目标程序集的代码。

```powershell
dotnet run --project Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj -- metadata datavisit generate `
  --assembly <assembly.dll> `
  --search-path <dependency-directory> `
  --ledger <DataVisit.typeids.json> `
  --output <DataVisit.schema.json>

dotnet run --project Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj -- metadata datavisit check `
  --assembly <assembly.dll> `
  --search-path <dependency-directory> `
  --ledger <DataVisit.typeids.json> `
  --output <DataVisit.schema.json>

dotnet run --project Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj -- metadata datavisit codegen `
  --schema <DataVisit.schema.json> `
  --output <generated-directory> `
  --namespace <namespace> `
  --class-name <registry-class>
```

`check` 会拒绝 schema、ledger 或生成输出漂移。`codegen` 逐次只接受一个 catalog。多 catalog 输入必须按 catalog 分开生成。

### 初始化和访问

生成的 registry `Init()` 会在一次性注册事务中验证 manifest、注册类型，全部成功后才标记初始化完成。注册失败可以安全重试。内置 primitive 类型会在第一次 `TypeVisitT<T>.Visit` 时自动 bootstrap，不要求调用方手动执行 `InnerTypeVisit.Register()`。

```csharp
var original = new DamageEvent { Amount = 42, Label = "editor" };
using var stream = new MemoryStream();
var packer = new SevenBitPackVisitier(stream);
TypeVisitT<DamageEvent>.Visit(packer, 0, string.Empty, 0, ref original);

var restored = new DamageEvent();
var unpacker = new SevenBitUnPackVisitier(stream.ToArray());
TypeVisitT<DamageEvent>.Visit(unpacker, 0, string.Empty, 0, ref restored);
```

## 数据行为

| 情况 | 行为 |
| --- | --- |
| null 引用 | SevenBit 的非 Required 字段省略。Required 引用写入空结构或空容器。RawBit 使用长度 `-1` 或 `Null` marker。 |
| empty 字符串或容器 | SevenBit 按协议写入零长度或省略默认字段。RawBit 写入长度 `0`。 |
| unknown dynamic type ID | 拒绝读取并返回 `DataVisitErrorCode.UnknownTypeId`。 |
| codec version 不匹配 | 返回 `UnsupportedFormatVersion`。 |
| schema hash 不匹配 | 包络读取返回 `SchemaMismatch`。 |
| checksum 不匹配 | 包络读取返回 `ChecksumMismatch`。 |
| 类型不匹配或结构化 entry 非法 | 返回 `IncompatibleDataType`。 |
| 截断、超长或超大集合 | 返回 `TruncatedPayload`、`InvalidLength` 或 `PayloadLimitExceeded`，不会进行无界分配。 |

`DataVisitPayloadEnvelope` 的固定头包含 magic、codec、独立 formatVersion、小端标记、payloadLength、schemaHash 和 SHA-256 checksum。SevenBit 和 RawBit 都受 payload、字符串、集合、递归和动态对象上限保护。

## 编解码器

### SevenBit

SevenBit 使用字段 header、可变长整数、结构开始/结束标记和动态类型 ID。非 Required 默认值可以省略，读取时未知字段会消费完整结构后继续读取后续字段。`Dictionary<TKey,TValue>` 和 `HashSet<T>` 按元素协议字节逐字节排序，插入顺序不影响输出。

### RawBit

RawBit 所有整数和浮点值显式按 little-endian 读写。字符串和数组使用 int32 长度，只有 `-1` 表示 null，其他负值都会失败。RawBit 不提供 schema 演进兼容，字段布局变化后必须重新生成并迁移数据。容器同样按协议字节排序以保证确定性输出。

## ID ledger

`DataVisit.typeids.json` 是动态类型 wire ID 的唯一权威。wire ID 为 `(localId << 8) | catalogId`。catalog ID 在 1 到 255 之间，local ID 单调递增且永不复用。删除类型保留 `reserved` tombstone。重命名只更新 CLR 名称，alias 激活不会改变 canonical `typeKey`。

解析器会拒绝未知字段、重复 type key、重复 alias、跨 catalog wire ID 冲突、local ID 不一致、class/struct 形状变化以及非正 fieldIndex。

## 测试与门禁

```powershell
npm run test:datavisit
npm run check:datavisit
dotnet run --project Packages/com.kyle.datavisit/Tests/DataVisit.Golden.csproj
dotnet run --project Packages/com.kyle.datavisit/Tests/DataVisit.Ledger.csproj
dotnet run --project Packages/com.kyle.datavisit/Tests/DataVisit.Envelope.csproj
```

`npm run test:datavisit` 会运行 Golden、Ledger、Envelope、metadata-only scanner、CLI codegen、生成物 drift 和生成 C# 临时工程编译检查。Unity EditMode 门禁还覆盖 runtime load smoke 和 bootstrap/domain reload 后的 primitive 注册恢复。

## Nullable 契约

DataVisit runtime 项目开启 nullable analysis。`Dictionary<TKey,TValue>` 的 key 类型必须满足 `notnull`，动态 value 类型必须满足 `class, new()`。运行时 API 对可空引用保留现有 wire 行为，包内测试项目将 nullable warnings 作为兼容性记录，后续迁移会逐步把可空参数注解扩展到所有访问器实现。

## 非目标

本包不实现编译完成后的 IL 注入，不恢复旧 Unity 反射式生成器，不修改 Authoring JSON、VisualBridge Protocol、TypeScript Domain、ActionEditor EntityView、MessageID 或 payload。
