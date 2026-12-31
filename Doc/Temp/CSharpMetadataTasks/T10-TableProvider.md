# T10 Table Provider

状态：已完成

## 目标

从 C# Attribute 生成 `.vbtablecatalog`。

## 依赖

T06、T04、T03。

## 技术细节

读取 `TableCatalog`、`TableType`、`Field` 和 `TableColumn`。生成 Sheet、Column、nameKey、cellEncoding、Dictionary column、key column、row display name pattern、partition 和 duplicate policy。

复用 Structured 字段模型，保持 Table 专属编码和分区规则。生成器不解析 CSV/XLSX 数据文件。

## 验证

- Table Catalog fixture parity。
- scalar、JSON、delimited、Dictionary、key column、partition 和 dedup 负例。
- xlsx 输入不属于 Catalog 生成器职责。
- Table Catalog Validator 和 Check drift 通过。

## 非目标

不实现 Table CSV/XLSX 编译。

## 实现记录

`TableMetadataProvider` 已接入 Provider Registry，输出 `visualbridge.table.catalog` V1。Provider 使用统一扫描模型读取程序集级 Table Catalog、类型级 Table Type 和字段级 Field/Table Column，复用 Structured 的递归字段 Builder 生成 Dictionary entry、默认值、编辑器和引用定义。Table 专属层负责 Sheet 默认值、name key、标量/JSON/delimited 编码、key column、row display name、分区去重与 duplicate policy。`TableCatalogValidator` 在输出前校验列身份、编码和值形状、Dictionary key/value 字段、行名占位符、分区引用和重复策略。测试 fixture 覆盖 Catalog parity、三种 cell encoding、Dictionary、key column、partition、invalid reference、漂移和失败保留旧产物。Table Provider 不访问 CSV/XLSX 文件。

验证入口：

```text
dotnet build Tools/Metadata/Registry/VisualBridge.Metadata.Registry.csproj --configuration Release
dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj --configuration Release
git diff --check
```
