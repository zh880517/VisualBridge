# T08 Entity Provider

状态：已完成

## 目标

从 C# Attribute 生成 `.vbentitycatalog`。

## 依赖

T06、T04、T03。

## 技术细节

读取 `EntityCatalog`、`EntityComponentGroup`、`EntityType`、`EntityComponent` 和 `Field`。生成 Component Group、Entity Type、Component Type、允许组、递归字段和 source。

复用共享字段 Builder、ID/alias 冲突校验和 Entity Catalog Validator。Catalog ID、groupId、字段集合和类型来源必须 fail-closed。

## 验证

- 历史 Entity Catalog fixture parity。
- 组、Entity、Component、字段重复和未知组引用负例。
- 组件和 Entity 的 Document Type binding 测试。
- Check drift 和失败保留旧输出测试。

T08 实现了 `EntityMetadataProvider`、`EntityCatalogValidator` 及 Registry 内置注册。测试覆盖组别和 alias、Entity/Component 类型、递归字段、Component source、Entity/Component Document Type 绑定、重复身份、未知组、字段默认值和根类型错误、Check drift、确定性重复生成以及失败保留旧输出。

验证入口：

```text
dotnet build Tools/Metadata/Registry/VisualBridge.Metadata.Registry.csproj --configuration Release
dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj --configuration Release
git diff --check
```

## 非目标

不实现 Entity 文档操作和编译产物生成。
