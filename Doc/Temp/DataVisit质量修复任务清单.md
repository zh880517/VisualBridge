# DataVisit 质量修复任务清单

## 1. 文档目的

本文档整理 DataVisit 独立包完成后的代码审查结果，作为后续修复与验收清单。

本清单只覆盖 DataVisit Runtime、metadata-only 分析、代码生成、Unity 垂直切片和测试门禁。Authoring JSON、VisualBridge Protocol、TypeScript Domain 与 ActionEditor EntityView 不在本轮范围内。

当前 DataVisit 采用以下单一路径：

```text
DLL metadata
  -> DataVisit metadata scanner
  -> type ID ledger
  -> C# Visit/registry codegen
  -> Unity normal compile
  -> SevenBit / RawBit payload
```

当前没有编译完成后的 IL 注入步骤，也不应重新引入第二套 Unity 反射代码生成器。

## 2. 已有验证基线

- DataVisit Golden、Ledger、Envelope 测试通过。
- RuntimeTypeMetadata 测试通过。
- Unity CLI EditMode 测试和四域 Compiler Check 通过。
- 现有 happy path 通过，以下任务针对兼容性、异常输入、生成物一致性和测试覆盖缺口。

## 3. 优先级和执行规则

- `P0` 表示当前生成物或协议无法可靠使用，必须优先修复。
- `P1` 表示可能造成数据错误、兼容性破坏、资源耗尽或生成失败。
- `P2` 表示工程质量、文档和可维护性问题。
- 任务按编号顺序执行，每个任务完成后单独验证、单独提交并推送。
- 每个任务必须增加回归测试，不能只修改实现。
- 所有生成物必须由唯一 CLI codegen 产生，禁止手工维护第二份生成结果。

## 4. 任务列表

### DV-R01 修复垂直切片 schema hash 和生成物漂移

**优先级**

P0

**问题**

- `DataVisitVerticalSlice.g.cs` 使用 `sha256:fixture-datavisit-schema-v1`，不符合包络要求的 `sha256:` 加 64 位十六进制格式。
- Unity 中的 `.g.cs` 与当前 `metadata datavisit codegen` 实际输出形态不一致。
- 当前垂直切片把模型、registry 和访问代码放在同一个手工 fixture 文件中，不能证明 DLL 到 codegen 再到 Unity 编译的真实链路。

**实现要求**

- 从 canonical schema JSON 计算真实 SHA-256。
- 将模型源文件、schema、ledger 和 CLI 生成的 registry 分开保存。
- 生成的 `.g.cs` 必须带生成器头，并与 CLI 输出字节一致。
- 增加 drift check，检测 schema、ledger、生成 C# 和 type ID 资产不一致。

**验收**

- Envelope Wrap/Read 可以使用垂直切片的真实 schema hash 完成 round-trip。
- 重新运行 codegen 不产生 diff。
- CI 能发现手工修改生成物的情况。

### DV-R02 补齐包络和编解码输入校验

**优先级**

P1

**已确认问题**

- SevenBit 以错误类型读取 float/double 时静默返回零值。
- SevenBit varint 尾字节的有效位没有校验，超宽数值会截断接受。
- Dictionary malformed entry 会被静默忽略。
- 未知 DynamicBegin 的跳过路径未消费外层 StructEnd，后续字段会错位。
- 未知动态类型 ID 的兼容跳过分支不可达，当前会直接抛异常。

**实现要求**

- 所有类型不匹配都抛出 `DataVisitErrorCode.IncompatibleDataType`。
- 校验 uint varint 最后一个分组不超过 4 位，ulong 最后一个分组不超过 1 位。
- Dictionary、DynamicDictionary 和其他结构化 entry 遇到非法 header 时 fail-closed。
- 明确未知动态类型策略。选择跳过时必须消费完整内外层结构，选择拒绝时统一返回稳定错误码。

**验收**

- 错误类型、超宽 varint、错误 entry 和未知动态结构都有回归测试。
- 后续字段在未知字段跳过后仍能正确读取。
- 不再出现错误 payload 被静默转换成零值或空集合的情况。

### DV-R03 落实资源限制和递归保护

**优先级**

P1

**问题**

`MaxRecursionDepth` 和 `MaxDynamicObjectCount` 已声明，但没有接入 SevenBit、RawBit 或动态类型访问流程。

**实现要求**

- 增加编解码上下文，统一携带 payload、集合、字符串、递归和动态对象计数。
- 每次进入结构体、动态对象和容器时更新上下文，并在离开时恢复。
- 资源限制触发时返回明确错误码，不依赖底层 `OutOfMemoryException` 或 `StackOverflowException`。
- RawBit 的字符串校验使用 `MaxStringBytes`，长度值只允许协议定义的 null 标记 `-1`。

**验收**

- 深层嵌套 payload、动态对象数量超限、字符串超限和集合超限都有测试。
- 失败前不会进行无界数组、字符串或容器分配。

### DV-R04 统一 RawBit 端序和确定性输出

**优先级**

P1

**问题**

- RawBit 直接使用宿主内存布局，Envelope 却固定声明 little-endian。
- Dictionary 和 HashSet 直接按枚举顺序写入，插入顺序不同会产生不同 bytes。

**实现要求**

- RawBit 显式按 little-endian 读写所有整数和浮点值，或在包络层明确声明平台限制并禁止跨端读取。
- 为 Dictionary/HashSet 定义确定性排序规则，或明确它们不属于 golden bytes 和跨端协议范围。
- 排序规则必须在 schema 或 API 文档中说明，不能依赖 comparer 默认行为。

**验收**

- 小端和模拟不同宿主端序的测试得到一致数值。
- 相同逻辑内容、不同插入顺序的集合生成相同 bytes。
- Golden bytes 和 checksum 不随容器插入顺序变化。

### DV-R05 修复 Runtime 注册初始化和内置类型 bootstrap

**优先级**

P1

**问题**

- 生成的 `Init()` 先设置 initialized，再执行注册。注册失败后不能重试。
- `Init()` 没有线程安全保护。
- `TypeVisit` 静态字典没有并发保护。
- primitive 集合依赖调用方手动执行 `InnerTypeVisit.Register()`。

**实现要求**

- 生成的 bootstrap 负责一次性初始化内置类型。
- 使用线程安全的一次性初始化方案，注册成功后才标记完成。
- 注册失败时保持可重试状态，并保证部分注册不会污染下一次初始化。
- 明确重复注册、模块冲突和测试清理 API 的生命周期。

**验收**

- 未手动调用 `InnerTypeVisit.Register()` 时，primitive 容器仍可 round-trip。
- 并发调用 Init 只得到一次有效注册。
- 注册异常后再次调用 Init 可以成功，或返回一致的不可恢复错误。

### DV-R06 收紧 metadata scanner 和 ledger 校验

**优先级**

P1

**问题**

- scanner 可能收集 private 字段，生成代码会引用不可访问成员。
- 缺省 fieldIndex 按字段名排序推导，新增字段可能改变既有 wire index。
- fieldIndex 0 或负值没有统一拒绝。
- ledger 读取只建立 `typeKey -> wireTypeId` 映射，没有校验 catalog、catalogId、wireTypeId 的组合一致性。
- alias 激活路径可能错误地重新标记 canonical type 为 reserved。

**实现要求**

- metadata model 保留字段可访问性，只有 public instance writable field 可以进入 codegen。
- 要求字段显式声明稳定 fieldIndex，或由 ledger 单独分配并冻结。
- 完整校验 catalog、catalogId、localId、wireTypeId、status、alias 和 tombstone。
- 修复 alias 激活时的 canonical key 记录逻辑。

**验收**

- private、readonly、static、fieldIndex 0、重复 alias、跨 catalog wire ID 冲突都有失败测试。
- 新增字段不会改变已有字段的 fieldIndex。
- 删除和重命名只产生预期的 tombstone 或 alias 变化。

### DV-R07 修复 codegen 类型映射和多 catalog 生成

**优先级**

P1

**问题**

- 生成器只注册第一个 catalog 的 manifest。
- `decimal` 和 `char` 被 scanner 识别为 primitive，但 `IVisitier` 没有对应重载。
- 泛型类型、嵌套泛型和 C# 关键字名称没有安全处理。
- 生成测试没有编译生成出的 C#。

**实现要求**

- 多 catalog schema 必须逐个生成 manifest，或明确拒绝多 catalog 输入。
- 对不支持的 primitive、泛型形状和关键字名称给出确定性诊断。
- 使用可靠的 C# 类型名和标识符转义逻辑。
- 将生成结果放入临时 csproj，执行真实编译检查。

**验收**

- 多 catalog、decimal、char、泛型、嵌套类型和关键字命名都有测试。
- 生成代码能够在 Unity 使用的 C# 编译环境中通过编译。

### DV-R08 补齐 Unity 和 CI 测试门禁

**优先级**

P1

**实现要求**

- 增加 Player/runtime load smoke test。
- 增加 Domain Reload 后的注册恢复测试。
- 增加真实 DLL metadata 到 CLI codegen 再到 Unity 编译的集成测试。
- 将 Golden、Ledger、Envelope 和 RuntimeTypeMetadata 测试接入根级测试入口。
- 对全局 `TypeVisit` 和 `DataVisitRegistry` 增加 SetUp/Teardown 或独立进程隔离。
- 将生成资产 drift check 接入 CI。

**验收**

- `npm test` 能运行 DataVisit 相关门禁。
- 测试顺序变化不会改变结果。
- Editor、Player、Domain Reload 的 wire ID、schema hash 和 registry manifest 一致。

### DV-R09 更新文档和 nullable 契约

**优先级**

P2

**实现要求**

- 重写 DataVisit 快速开始，统一使用 `DataVisitCatalogAttribute`、`DataVisitTypeIdAttribute` 和当前 metadata-only CLI。
- 删除旧路径、旧生成器和无法由 CLI 扫描的示例。
- 明确 null、empty、unknown type、版本不匹配和 schema mismatch 的行为。
- 修正 `Dictionary<TKey, TValue>` 的 `notnull` 约束和可空参数注解。
- 将 nullable warnings 纳入 DataVisit 编译门禁，或记录明确的兼容策略。

**验收**

- 文档示例可以直接通过当前 scanner 和 codegen。
- DataVisit 相关项目编译不再产生未解释的 nullable warnings。

## 5. 推荐执行顺序

```text
DV-R01
  -> DV-R02
  -> DV-R03
  -> DV-R04
  -> DV-R05
  -> DV-R06
  -> DV-R07
  -> DV-R08
  -> DV-R09
```

DV-R01 必须先完成，因为当前垂直切片 schema hash 不能进入包络协议。DV-R02 至 DV-R05 负责运行时安全和初始化正确性。DV-R06 和 DV-R07 负责生成输入与输出的确定性。DV-R08 和 DV-R09 在实现稳定后补齐工程门禁和使用文档。

## 6. 非目标

- 不实现编译后 IL 注入。
- 不保留旧 Unity 反射式代码生成器。
- 不修改 Authoring JSON、VisualBridge Protocol 或 TypeScript Domain 的边界。
- 不迁移 ActionEditor EntityView、MessageID 或 payload。

## 7. 实施记录

以下记录对应本轮从 `d1b2cf2` 开始的实际提交。每个任务在开始下一个任务前完成了独立验证并推送到 `origin/main`。

| 任务 | 状态 | commit | 主要验证 | 已知限制 |
| --- | --- | --- | --- | --- |
| DV-R01 | 已完成 | `819a2ba` | `dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj`，包含垂直切片 schema/codegen drift 与临时 C# 编译 | 现有 Unity 生成 `.csproj` 是工程快照，新增模型源在 Unity 重新生成工程后纳入 |
| DV-R02 | 已完成 | `09ed54e` | `dotnet run --project Packages/com.kyle.datavisit/Tests/DataVisit.Golden.csproj`，覆盖 varint、类型不匹配、非法 entry、未知动态结构 | 未知动态类型采用拒绝策略，返回 `UnknownTypeId` |
| DV-R03 | 已完成 | `a939676` | Golden、Ledger、Envelope 独立测试，覆盖递归、动态对象、字符串、集合和 payload 限制 | 资源限制错误统一使用现有 `DataVisitErrorCode`，nullable 警告仍按兼容策略记录 |
| DV-R04 | 已完成 | `9072f45`，补充资产 metadata `e8bebbf` | Golden little-endian、Dictionary/HashSet 插入顺序、包络 checksum 稳定性测试 | 集合排序规则固定为协议字节逐字节字典序，业务 comparer 不参与编码顺序 |
| DV-R05 | 已完成 | `9f24a3e` | Golden primitive bootstrap、并发 bootstrap、注册事务失败回滚和 RuntimeTypeMetadata 生成测试 | 测试清理 API 只用于测试生命周期，不应在业务运行时调用 |
| DV-R06 | 已完成 | `13044b9` | Ledger 测试和 RuntimeTypeMetadata 测试，覆盖访问性、fieldIndex、alias、wire ID 和 catalog 校验 | metadata scanner 对未显式声明 fieldIndex 直接失败，不再推导索引 |
| DV-R07 | 已完成 | `053607f` | RuntimeTypeMetadata 测试，覆盖多 catalog 拒绝、decimal/char/generic 诊断、keyword 转义和临时 csproj 编译 | 一次 codegen 调用只接受一个 catalog，调用方需按 catalog 分批生成 |
| DV-R08 | 已完成 | `e8231a8`，补充 gate 构建提交 `683ba56`，进程执行修复 `1b59acb` | `npm run test:datavisit`，根级 `test:all`/`check` 已接入 DataVisit gate，新增 Unity runtime smoke 和 domain reload 测试 | 本轮未运行完整 `npm test`、真实 Unity Player 构建和 bridge E2E，新增 Unity 测试需在匹配 Unity Editor 中执行 |
| DV-R09 | 已完成 | `c02c04f` | Golden、Ledger、Envelope 编译验证，文档和 nullable API 审查 | 仍有少量历史 nullable warnings，文档记录了兼容策略，后续可继续收紧实现内部注解 |

### 根级门禁

当前 DataVisit 独立门禁为：

```powershell
npm run test:datavisit
npm run check:datavisit
```

`test:datavisit` 会先构建 metadata fixtures，再运行 Golden、Ledger、Envelope 和 RuntimeTypeMetadata 测试。RuntimeTypeMetadata 测试包含 schema/ledger/codegen drift、生成 C# 临时工程编译和异常输入诊断。

### 本轮已确认的边界

- 没有恢复旧 Unity 反射式生成器。
- 没有实现编译完成后的 IL 注入。
- 没有修改 Authoring JSON、VisualBridge Protocol、TypeScript Domain、ActionEditor EntityView、MessageID 或 payload。

## 8. 已知限制跟进

### 8.1 Unity 和 DataVisit 门禁自包含

提交 `f75d6f9` 修复了两项完整门禁问题：

- DataVisit dotnet gate 在结束时清理自身生成的 `bin/obj`，避免测试 DLL 被 Unity 当作工程程序集导入。
- Unity EditMode/Compiler gate 在由自身启动 Editor 时负责关闭 Editor，确保后续 Bridge E2E 能用带有 E2E 环境变量的新 Editor。

### 8.2 完整验证结果

以下验证已在本轮通过：

- `npm test`
  - DataVisit、全部 Node workspace、LargeCorpus、ModulePackaging
  - Unity EditMode 355 项
  - 四域 Compiler Check，四域均 `changed:false`、`stale:0`
  - trusted 与 Restricted Mode Extension Host
  - Bridge E2E，`open=ok`、`missing=bridge.documentUnresolved`、`reveal=ok`
  - Runtime E2E，12 cases、0 skipped
- `npm run test:bridge-e2e`
- `npm run test:runtime-e2e`
- Unity StandaloneWindows64 Player build

Player build 使用 Unity `6000.7.1f1` 和 `Assets/Scenes/SampleScene.unity`，结果为 `Succeeded`，0 errors、69 warnings，输出位于系统临时目录，没有进入仓库。

### 8.3 剩余限制

- DataVisit 和 metadata fixture 仍有历史 nullable warnings，当前不影响测试通过。
- 本轮没有把完整 `npm test` 产生的所有历史 nullable warnings 作为错误升级。
- Player 构建已完成，未把临时 Player 运行进程纳入 Bridge E2E。当前 Bridge E2E 和 Runtime E2E 使用真实 Unity Editor/Play 模式链路。

### 8.4 Nullable warning cleanup

提交 `44f76aa` 完成了 DataVisit nullable 契约清理：

- `IVisitier`、RawBit、SevenBit、Reset 和 envelope API 对 null payload、数组、字符串和容器统一标注。
- ledger parser 的 JSON nullable flow 已收紧。
- metadata fixture 和测试程序的 nullable 上下文已按测试用途处理。
- Runtime 的旧 ref 泛型委托无法表达值类型与引用类型的条件可空性，相关文件保留运行时协议校验，并用文件级 `#nullable disable warnings` 明确边界。

清理后通过：

- `npm run test:datavisit`，DataVisit 和 RuntimeTypeMetadata 项目无 `CS860x`、`CS8618`、`CS8625`、`CS8632` 编译警告。
- `npm run check:datavisit`
- 完整 `npm test`
- Unity Player 构建、Bridge E2E 和 Runtime E2E

### 8.5 Unity Player warning cleanup

提交 `5f1009a` 和 `d9012df` 完成 Player 构建 warning 处理：

- SampleScene 移除不需要的 AudioListener，消除 Audio 模块 warning。
- `Tools/Unity/run-player-build.mjs` 在内存中剔除当前 URP Player 不使用的 Unity 内置 HD-only debug shader。
- 构建报告保留两条 Unity 内置 shader stripping 信息到 `ignoredWarnings`，不把它们隐藏为普通 warning。

当前门禁命令如下：

```powershell
npm run build:unity:player
```

结果为 `Succeeded`、0 errors、0 actionable warnings。Player 输出仍写入系统临时目录。

### 8.6 复用 Unity Editor 的 E2E 配置

提交 `6775b9b` 和 `464d536` 让 Bridge E2E 与 Runtime E2E 临时脚本显式接收并设置结果文件、控制文件和端口范围。这样 Unity CLI 复用已有 Editor 时，E2E 仍能使用本次运行的配置。

最终完整 `npm test` 已通过，包含 355 项 EditMode、四域 Compiler Check、trusted/restricted Host、Bridge E2E 和 Runtime E2E 12 cases。
