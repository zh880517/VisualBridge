# VisualBridge CLI

CLI 直接读取 `Config/VisualBridge.vbproject`，加载 `VBExtern` 中的模块 bundle 和外置 metadata，并调用模块 Export Facet 生成声明的运行时 artifact。Table 模块还会读取当前模块对应的 `documentTypes[].catalogs`，从 Catalog metadata 解析 TableType、Sheet、Column、cellEncoding 和分区规则。CLI 不启动 Unity 或 VS Code。

`Src/CLI` 是唯一 Node 产品入口。`visualbridge export` 面向 shell 和 CI 导出，`visualbridge mcp` 提供 AI Host 的 stdio MCP 服务。两者共享 NodeHost 的模块加载、Export Facet、ArtifactSink、路径校验和错误语义。

```text
visualbridge export --project Config/VisualBridge.vbproject --module game.table [--format game.runtime.bytes] [--file Tables/Skills_A.csv] [--id row-id]
```

输出路径、扩展名、事务和 SHA-256 由 Project File 与 NodeHost ArtifactSink 校验，序列化逻辑由模块 Export Facet 负责。JSON 形态使用 `domain`、`formatId`、`source`、`hash` 和 `value` 的 canonical envelope，Table 的 `value` 保留完整 `TableDocument` 语义和 effective rows。
