# DataVisit 垂直切片

本目录只保存 DataVisit ledger、schema 和生成的 C# registry。它们是编译产物与内部序列化输入，不属于 VisualBridge Authoring 文档资源，不能由文档浏览器编辑。

- `DataVisit.typeids.json` 是动态类型 wire ID ledger
- `DataVisit.schema.json` 是 metadata-only 扫描的 schema 快照
- `DataVisitVerticalSlice.g.cs` 是由 ledger 和 schema 派生的访问函数与注册表

fixture 的 catalog ID 是 7，`DamageEvent` 的 wire type ID 是 263，schema hash 固定为 `sha256:fixture-datavisit-schema-v1`。
