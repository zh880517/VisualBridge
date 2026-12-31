# T07 Structured Provider

状态：已完成

## 目标

从 C# Attribute 生成 `.vbstructuredcatalog`，恢复历史 Structured Exporter 的语义覆盖。

## 依赖

T06、T04、T03。

## 技术细节

读取 `StructuredCatalog`、`StructuredConfig` 和 `Field`。生成 Config Type、递归 object、List、array、Dictionary、enum、默认值、编辑器、范围、整数标记、只读标记、引用和 source。

保留稳定 ID、alias 和 Catalog 绑定校验。禁止构造配置对象或调用 `OnCreate()`。复用共享字段 Builder 和 Structured Catalog Validator。

实现落点：`Tools/Metadata/Registry/StructuredMetadataProvider.cs` 提供可执行的内置 Provider，`StructuredCatalogValidator` 负责宿主无关的 V1 结构校验。程序集级 Attribute、枚举成员和字段静态/只读标记由统一模型保存，Provider 只消费 metadata-only 模型，不加载业务程序集。

Provider 的 `Options` 支持 `catalogs[]`，每项包含 `id`、`title`、`output` 和 `documentTypes[]`，也支持单 Catalog 的 `catalogId`、`title`、`output` 与 `documentTypes`。每个输出必须使用 `.vbstructuredcatalog`，每个 Config ID 或 alias 必须被一个 Structured Document Type 唯一绑定。输出 Artifact 通过 `MetadataOutputPlanner` 生成 canonical JSON、sourceHash 和 drift manifest，失败时返回错误诊断且不产生新的 artifact。

## 验证

- 历史 Structured Catalog fixture 字节 parity。
- 默认值、select、range、color、reference、类型循环和非法 identifier 负例。
- Check drift 不写盘。
- 每个生成 Config 必须绑定唯一 Document Type。

T07 验证覆盖历史字段排序的确定性字节输出、递归默认值、枚举 select、number range/integer、color、reference、类型循环、非法 identifier、未绑定和多重绑定、Check drift 与失败保留旧输出。

## 非目标

不修改 Structured Compiler 的文档编译语义。
