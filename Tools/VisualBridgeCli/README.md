# VisualBridge CLI

CLI 直接读取 `Config/VisualBridge.vbproject`，加载 `VBExtern` 中的模块 bundle 和外置 metadata，并调用模块 Export Facet 生成声明的运行时 artifact。CLI 不启动 Config/VisualBridge.vbproject。

```text
visualbridge export --project Config/VisualBridge.vbproject --module game.table [--format game.runtime.bytes] [--file Tables/Skills_A.csv] [--id row-id]
```

输出路径、扩展名、事务和 SHA-256 由 Project File 与 NodeHost ArtifactSink 校验，序列化逻辑由模块 Export Facet 负责。
