# Runtime Config CLI 迁移任务集

## 文档性质

本目录是一次性迁移的执行计划。任务完成后，必须把稳定结论整理进正式文档，并删除本目录。

## 总体目标

将配置运行时序列化从 Unity Editor 迁移到 Node CLI 和模块 Export Facet，覆盖 Structured、Entity、Graph、Table。工程共享类型元数据和模块专属类型元数据都使用外置 JSON。VS Code 监听 `VBExtern`，在外部产物稳定后重新校验和发布模块 generation。

本任务集不保留以下兼容层：

- Unity ConfigExport Writer/Callbacks
- Unity CLI `visualbridge.config_export`
- Unity NDJSON payload 协议
- 旧 Catalog V1 作为运行时导出回退
- 旧字段顺序推导 Tag
- 新旧导出结果双跑适配

## 目录目标

```text
ProjectRoot/
├─ Config/
│  ├─ VisualBridge.vbproject
│  ├─ Graph/
│  ├─ Entity/
│  ├─ Structured/
│  ├─ Table/
│  └─ Compiled/
├─ VBExtern/
│  ├─ Meta/types/
│  ├─ Meta/modules/
│  ├─ Modules/
│  └─ cli/
└─ VBSource/
   ├─ SDK/
   └─ Modules/
```

## Project File 导出配置

每个模块在 `Config/VisualBridge.vbproject` 中声明自己的导出产物根目录和文件扩展名：

```json
{
  "id": "game.table",
  "entry": "Modules/game.table.vbmodule.js",
  "typeMetadata": [
    {
      "namespace": "game.table",
      "path": "Meta/modules/game.table.vbmodule.types.json"
    }
  ],
  "export": {
    "formatId": "game.runtime.bytes",
    "outputRoot": "Compiled/Table",
    "extension": ".bytes"
  }
}
```

`outputRoot` 相对于 `Config` 目录解析，必须位于 `Config` 内。模块返回的 artifact 路径必须位于该根目录，并且使用声明的扩展名。ArtifactSink 负责最终路径、扩展名、hash 和事务校验。

## 任务依赖

```text
T0 契约与目录冻结
 └─ T1 Config Project File 与路径解析
     ├─ T2 共享类型 Metadata Registry
     │   └─ T3 C# Metadata Generator
     ├─ T4 外置模块 Metadata 与模块加载
     │   └─ T8 VBExtern 监听和 VS Code 重载
     └─ T5 Export Facet、ArtifactSink 和 CLI
         ├─ T6 Structured、Entity、Graph 导出器
         └─ T7 Table 导出器
             └─ T9 Unity 导出删除
                 └─ T10 全量验证和正式文档收尾
```

T3 可以在 T2 接口稳定后与 T4 并行。T6 和 T7 可以在 T5 完成后并行。T8 需要 T1、T4，并使用 T5 的 generation 和模块重载结果。

## 执行规则

每个任务都必须独立完成以下内容：

1. 实现范围内的源码或文档变更
2. 受影响单元测试
3. 任务文档列出的局部校验
4. 记录未完成项和已知限制
5. 验证通过后再进入后继任务

验证失败时保留当前任务的诊断和临时产物，不跳过失败任务进入后续阶段。

## 统一完成证据

最终阶段必须提供：

- `npm run check`
- `npm test`
- `npm run check:docs`
- `git diff --check`
- C# metadata generator 的 `dotnet build` 和测试
- CLI 不启动 Unity 的端到端测试
- VS Code Extension Host 的 `VBExtern` watcher 测试
- 旧 Unity ConfigExport 和 Catalog Export 入口不存在的检查

## 任务文档

- [T0 契约与目录冻结](T0-契约与目录冻结.md)
- [T1 Config Project File 与路径解析](T1-ConfigProjectFile与路径解析.md)
- [T2 共享类型 Metadata Registry](T2-共享类型MetadataRegistry.md)
- [T3 C# Metadata Generator](T3-CSharpMetadataGenerator.md)
- [T4 外置模块 Metadata 与模块加载](T4-外置模块Metadata与模块加载.md)
- [T5 Export Facet、ArtifactSink 与 CLI](T5-ExportFacetArtifactSink与CLI.md)
- [T6 Structured、Entity、Graph 导出器](T6-领域导出器.md)
- [T7 Table 导出器](T7-Table导出器.md)
- [T8 VBExtern 监听与 VS Code 重载](T8-VBExtern监听与VSCode重载.md)
- [T9 Unity 导出删除](T9-Unity导出删除.md)
- [T10 全量验证与正式文档收尾](T10-全量验证与正式文档收尾.md)
