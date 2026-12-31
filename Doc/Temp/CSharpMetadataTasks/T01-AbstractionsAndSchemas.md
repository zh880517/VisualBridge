# T01 Metadata Abstractions 与 Schema

状态：已完成

## 目标

建立 Provider、Core Model、Metadata Value、Provider 注册清单和 Metadata Source Manifest 的稳定契约。

## 依赖

T00。

## 建议文件

- `Tools/Metadata/Abstractions/VisualBridge.Metadata.Abstractions.csproj`
- `Tools/Metadata/Abstractions/MetadataProvider.cs`
- `Tools/Metadata/Abstractions/MetadataModel.cs`
- `Source/Contracts/Schema/visualbridge-metadata-source.schema.json`
- `Source/Contracts/Schema/visualbridge-metadata-provider.schema.json`

Metadata source/provider Schema 必须加入 `Source/Contracts/contract-manifest.json`，进入现有 Protocol Contract 的 generate/check 闭包。不得只把 Schema 放在 Tools 目录中单独维护。

T01 已将两个 Schema 登记到 `csharpGeneration.schemas`，并生成协议索引、TypeScript 声明和两份 C# 契约产物。Provider 契约的 `metadataApiVersion` 固定为 `1.0.0`，MetadataValue 使用带 `kind` 判别字段的具体类型。

## 技术细节

定义以下公开类型：

- `IVisualBridgeMetadataProvider`
- `MetadataProviderDescriptor`
- `MetadataProviderContext`
- `MetadataProviderPlan`
- `MetadataArtifactPlan`
- `MetadataDiagnostic`
- `MetadataSourceSnapshot`
- `CSharpAssemblySnapshot`
- `CSharpTypeModel`
- `CSharpFieldModel`
- `CSharpAttributeData`

`MetadataValue` 必须有具体子类型，至少覆盖 `StringMetadataValue`、`NumberMetadataValue`、`BooleanMetadataValue`、`EnumMetadataValue`、`TypeMetadataValue`、`ArrayMetadataValue` 和 `NullMetadataValue`。Provider 不接触 `Assembly`、`Type` 或 `FieldInfo`。

版本初始值固定为 `metadataApiVersion = 1.0.0`。Provider format 使用 `formatId + formatVersion + schemaId`。

## 验证

- Abstractions 项目 `dotnet build`。
- Schema 通过 Protocol Contract 生成和校验。
- `npm run generate:protocol` 和 `npm run check:protocol` 能发现 Schema manifest 漂移。
- C# 单元测试覆盖 MetadataValue 序列化、属性参数和未知字段拒绝。
- Provider registration fixture 能通过 Schema。
- `git diff --check`。

完成验证还包括 `dotnet build Tools/Metadata/Abstractions/VisualBridge.Metadata.Abstractions.csproj`、`npm run generate:protocol` 和 `npm run check:protocol`。

## 非目标

不实现程序集扫描、Provider 加载和四域生成。
