# DataVisit 独立包落地计划

## 1. 目标与范围

DataVisit 在 VisualBridge 中承担 Unity Runtime 游戏加载、Unity Editor 内部序列化、编译产物和高频二进制 payload。它不承担 VisualBridge Authoring 源文件、VS Code/MCP 编辑文档或公开 JSON Protocol。

本计划的结果是：

- 在当前仓库加入独立 UPM 包 `Packages/com.kyle.datavisit/`。
- Runtime 核心保持宿主无关，不引用 Unity API。
- Editor 代码生成器单独放在 Editor 程序集中。
- 现有 DLL metadata 扫描链负责发现类型、字段和动态类型约束。
- 一个受版本控制的 ID ledger 负责分配和冻结动态类型 wire ID。
- 生成器输出 DataVisit 访问函数、TypeID 注册代码、ID ledger 校验结果和 Schema Hash。
- 先用一个 Unity Runtime/Editor 垂直切片验证，再接入更多业务模块。

## 2. 当前代码依据

- VisualBridge 的 DLL metadata 入口位于 `Tools/RuntimeTypeMetadata/`，使用 `MetadataLoadContext` 和 `MetadataModelScanner` 生成统一 `CSharpTypeModel`。
- 当前 `CSharpTypeModel.TypeId` 由程序集名、MetadataToken 和完整类型名计算，适合 metadata 内部关联，不适合作为长期 DataVisit wire ID。
- `VisualBridgeFieldAttribute.Tag` 已经由 metadata 生成链读取，能够作为字段 wire tag 的输入。
- ActionEditor 的 DataVisit 生成器通过生成的 TypeID enum 恢复旧 ID，新类型按 Catalog 内最大 ID 递增分配。
- DataVisit 动态类型的 wire ID 当前遵循 `(localId << 8) | catalogId`，其中低 8 位是 `VisitCatalogAttribute.TypeIDFieldIndex`。

## 3. 包结构

```text
Packages/com.kyle.datavisit/
├─ package.json
├─ Runtime/
│  ├─ DataVisit.Runtime.asmdef
│  ├─ IVisitier.cs
│  ├─ TypeVisitT.cs
│  ├─ InnerTypeVisit.cs
│  ├─ Attribute/
│  ├─ SevenBit/
│  ├─ RawBit/
│  └─ Reset/
├─ Editor/
│  ├─ DataVisit.Editor.asmdef
│  ├─ DataVisitCodeGenerator.cs
│  ├─ DataVisitMetadataGenerator.cs
│  └─ DataVisitIdManifestValidator.cs
├─ Documentation~/
│  └─ DataVisit.md
└─ Tests/README.md
```

第一阶段保留 `DataVisit` namespace 和现有公开 API，减少 ActionEditor 迁移成本。`TypeVisit`、`TypeVisitT` 等现有全局命名空间类型先保持兼容，后续再通过兼容 facade 迁移到明确 namespace。

VisualBridge 的业务程序集不默认引用 DataVisit。需要 Runtime 加载或 Editor 序列化的模块显式引用 `DataVisit.Runtime`，需要生成代码的模块显式引用 `DataVisit.Editor`。

## 4. 动态类型 ID 方案

### 4.1 权威关系

DLL metadata 只负责发现和校验。持久化 ID ledger 才是 wire ID 的唯一权威。生成的 C# enum、注册代码和运行时注册表都是 ledger 的派生物。

```text
分析 DLL
  -> MetadataLoadContext
  -> DataVisit 类型扫描
  -> ID ledger 读取、校验和分配
  -> 生成 Visit 函数、TypeID enum、Init 和 manifest hash
  -> SevenBit / RawBit
```

### 4.2 Stable Key 与 Wire ID 分离

每个动态类型需要一个长期稳定的 `typeKey`，建议新增：

```csharp
[DataVisitTypeId("game.action.damage")]
public sealed class DamageEvent : ActionEvent
{
}
```

`typeKey` 用于重命名和迁移。它不直接作为二进制中的数字 ID。

数字 ID 继续使用现有格式：

```text
wireTypeId = (localId << 8) | catalogId
```

规则如下：

- `catalogId` 为 1 到 255，全局唯一且永不复用。
- `localId` 在 Catalog 内单调递增且永不复用。
- 删除类型保留 `reserved` tombstone。
- 类型重命名只更新 CLR 名称，保留 `typeKey` 和 `wireTypeId`。
- 类型跨 Catalog 移动默认拒绝，需要显式迁移计划。
- class 与 struct 之间的变更默认拒绝。
- 未声明 `DataVisitTypeId` 的类型在迁移阶段可以使用 metadata 生成的临时 key，但生成器必须给出诊断，并要求后续补充显式 key。
- 不使用程序集扫描顺序、反射顺序、MetadataToken 或当前类型名 hash 直接决定长期 wire ID。

### 4.3 ID ledger 形状

建议将 ledger 作为目标工程中可审查的生成输入，例如 `Assets/VisualBridgeGenerated/DataVisit/DataVisit.typeids.json`。它不是 Authoring 资源，不由 VS Code 文档编辑器修改。

```json
{
  "formatVersion": 1,
  "catalogs": [
    {
      "catalogKey": "game.action",
      "catalogId": 4,
      "types": [
        {
          "typeKey": "game.action.damage",
          "wireTypeId": 1028,
          "clrName": "Game.DamageEvent",
          "kind": "class",
          "status": "active",
          "aliases": [],
          "fields": [
            { "fieldKey": "amount", "fieldIndex": 1, "tag": 1, "status": "active" }
          ]
        }
      ]
    }
  ]
}
```

### 4.4 现有分析 metadata 的接入方式

将 DataVisit 扫描器接入 `Tools/RuntimeTypeMetadata` 的统一 `CSharpTypeModel`，读取：

- `VisitCatalogAttribute`
- `VisitFieldAttribute`
- `VisitDynamicFieldAttribute`
- `VisitTypeTagAttribute`
- `VisualBridgeFieldAttribute.Tag`

现有 `VisitCatalogAttribute` 的 Catalog 配置通过 abstract property 暴露，metadata-only 扫描不能执行这些 property。为此增加构造参数型 companion attribute，例如 `[DataVisitCatalog("game.action", 4)]`，或者在 metadata source manifest 中声明 `catalogKey`、`catalogId` 和生成输出。现有 `VisitCatalogAttribute` 保留为 Unity Editor 兼容路径，最终生成器以 companion attribute 或 manifest 的声明为准。

扫描器负责检查 public instance field、无参构造函数、动态类型可实例化约束、容器元素约束、字段索引冲突、tag 冲突、Catalog 冲突和字段类型形状。

DataVisit 输出可以作为 metadata CLI 的独立 provider 或独立 plan batch。第一阶段不把二进制 wire ID 填入现有 `.vbtypes.json` 的 `typeId` 字段，避免把编辑器 metadata 身份和 Runtime wire 身份混在一起。可以在同一生成批次中记录 `dataVisitTypeKey`、`dataVisitWireTypeId` 和 `dataVisitSchemaHash`。

## 5. 可执行任务计划

### DV-01 固定包边界

**范围**

- 新建 `Packages/com.kyle.datavisit/package.json`。
- 在 `UnityProject/Packages/manifest.json` 以 `file:` 依赖接入该包，并保持 `com.kyle.visualbridge` 不默认引用它。
- 从 ActionEditor 迁移 Runtime DataVisit 文件，保持 namespace、字节格式和公开 API。
- 新建 Runtime 与 Editor asmdef。
- 添加 package 文档和 asmdef 依赖说明。

**验收**

- Runtime asmdef `noEngineReferences` 为 true。
- Runtime 不引用 `VisualBridge.Protocol`、Newtonsoft.Json 或 UnityEditor。
- Unity Runtime 和 Editor 工程可以分别编译该包。

### DV-02 固定现有格式行为

**范围**

- 为 SevenBit、RawBit、Reset 建立最小模型。
- 固定 null、empty、Required、动态 class、动态 array/list/dictionary、enum、struct 和未知字段行为。
- 保存 C# golden bytes。

**验收**

- 相同模型和相同值连续生成的 bytes 一致。
- 旧 ActionEditor fixture 可以在新包中读取。
- 截断输入、超长输入和未知动态 TypeID 都返回结构化失败，不泄漏未处理异常。

### DV-03 引入稳定类型 key 与 ID ledger

**范围**

- 新增 `DataVisitTypeIdAttribute` 或等价稳定 key 入口。
- 定义 ledger Schema 和严格解析器。
- 实现 Catalog ID、local ID、wire ID 的分配与 tombstone 规则。
- 生成 `DataVisit.typeids.json` 的确定性输出。

**验收**

- 新增类型不会改变既有 wire ID。
- 删除类型不会释放旧 ID。
- CLR 类型重命名保留 wire ID。
- ID 冲突、重复 key、Catalog 冲突和 class/struct 变化 fail-closed。

### DV-04 接入 DLL metadata 分析链

**范围**

- 在 `Tools/RuntimeTypeMetadata` 中复用现有 assembly discovery、MetadataLoadContext 和 `CSharpTypeModel`。
- 新增 DataVisit 类型扫描和诊断。
- 将字段 tag、动态类型和容器形状映射到 DataVisit schema。
- 增加 `metadata datavisit generate/check/inspect` 或等价 metadata provider 输出。

**验收**

- 不启动目标程序集、不执行目标 DLL 代码即可完成扫描。
- Unity Editor 反射扫描和 metadata-only 扫描对同一 fixture 产生相同的类型、字段、tag 和 wire ID。
- 输入 DLL、依赖闭包、ledger 或输出发生 drift 时，check 命令给出确定性诊断。

### DV-05 生成 Visit 代码和 Runtime 注册表

**范围**

- 从 ledger 和 metadata 生成 Visit 方法、TypeID enum、Init 方法和 registry manifest hash。
- 生成代码排序固定，不依赖 AppDomain 枚举顺序。
- 先保留现有 `TypeVisit` 静态 API，内部为后续实例化 registry 留出入口。

**验收**

- 生成代码字节稳定。
- 显式调用 Init 后，静态和动态类型都可以 round-trip。
- 重复 Init 不改变注册结果。
- 不同模块的 TypeID 不冲突。

### DV-06 加入 Unity 垂直切片

**范围**

- 在 `UnityProject/Assets/VisualBridgeGenerated/DataVisit/` 放置 fixture 生成物。
- 选一个 Runtime/Editor 数据模型接入 DataVisit。
- 通过现有 Unity CLI 运行 Editor round-trip、Runtime load 和 recompile 后恢复测试。

**验收**

- Unity Editor 与 Player 使用相同 wire ID 和 schema hash。
- Domain Reload 后注册结果一致。
- 生成物只属于编译产物或内部序列化，不被 Authoring 文档浏览器当作可编辑资源。

### DV-07 安全与版本包络

**范围**

- 在 DataVisit payload 外增加 magic、codec、formatVersion、schemaHash、payloadLength、endianness 和 checksum。
- 增加最大 payload、递归深度、字符串长度、容器数量和动态对象数量限制。
- 将未知类型、版本不匹配、schema 不匹配和校验失败转换为稳定错误码。

**验收**

- 恶意截断和超大长度不会导致无界分配。
- schema hash 不匹配时拒绝读取或进入显式迁移路径。
- SevenBit 和 RawBit 的格式版本独立递增。

### DV-08 迁移 ActionEditor 使用方

**范围**

- 梳理 ActionEditor EntityView 的 MessageID 和 payload 使用。
- 让 EntityView 使用生成的 ledger 和 registry manifest。
- 保证旧 MessageID 和旧 bytes 可以读取。

**验收**

- EntityView 事件的 MessageID 与 payload 在迁移前后保持一致。
- ActionEditor 与 VisualBridge 不存在两套 DataVisit 实现或两份 wire ID ledger。

## 6. 首批实现顺序

第一批只做 DV-01、DV-02 和 DV-03 的最小切片，暂不改现有四域 Authoring 编译器。完成后再做 DV-04，把 metadata-only 分析接入 ID ledger 生成。这样可以先固定包边界和 wire 兼容性，再把 DLL 分析纳入生成流水线。

## 7. 关键设计决策

- 独立包的代码来源必须只有一份，ActionEditor 和 VisualBridge 共享同一包。
- ID ledger 是动态类型数字 ID 的权威，生成 C# 代码只是派生物。
- 现有 `MetadataModelScanner.TypeId` 不直接作为 DataVisit wire ID。
- DataVisit 的 Runtime 核心不进入 TypeScript Domain，也不进入 VisualBridge Protocol。
- DataVisit 生成物可被 Git 审查，但不属于 Authoring 可编辑资源。
- 生成器和 check 命令必须 fail-closed，禁止静默重新编号。
