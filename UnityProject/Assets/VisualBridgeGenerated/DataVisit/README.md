# DataVisit 垂直切片

本目录保存 DataVisit 模型源、ledger、schema 和由 metadata CLI 生成的 C# registry。ledger、schema 和 registry 是编译产物与内部序列化输入，不属于 VisualBridge Authoring 文档资源，不能由文档浏览器编辑。

- `DataVisitVerticalSlice.Models.cs` 是供 metadata-only scanner 读取的模型源
- `DataVisit.typeids.json` 是动态类型 wire ID ledger
- `DataVisit.schema.json` 是 metadata-only 扫描的 schema 快照
- `DataVisitVerticalSlice.g.cs` 是由 ledger 和 schema 派生的访问函数与注册表

fixture 的 catalog ID 是 7，`DamageEvent` 的 wire type ID 是 263，schema hash 由 canonical schema JSON 计算为 `sha256:61a4094342e36a9157e6ff184cc3b4f76136a924c2d6e4a07f922a7848833a76`。修改 schema 或 ledger 后必须重新运行 metadata CLI generate、codegen，并通过 drift check。
