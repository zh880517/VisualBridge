# T9 Unity 导出删除

## 依赖

T6、T7、T8。

## 目标

删除 Unity 侧配置和 Catalog 导出入口，确保新 CLI 是唯一导出路径。

## 删除范围

- `Packages/com.kyle.visualbridge/Editor/ConfigExport/`
- `Packages/com.kyle.visualbridge/Tests/Editor/VisualBridgeConfigExportTests.cs`
- Structured、Entity、Graph、Table Catalog Exporter 和 Batch
- Unity TypeCache 导出集成
- `Tools/NodeHost/src/configExport.ts` 中的 Unity spawn 和 NDJSON 逻辑
- `Tools/VisualBridgeCli/test/runUnityConfigExportE2E.mjs`
- `--unity-cli` 和旧 `--extension`
- `Protocol/Schema/visualbridge-config-export.schema.json`
- configExport 相关 Protocol manifest 和生成物

## 重构范围

- Unity Compiler 若保留，改为消费 CLI 产物或新的外置 metadata
- Integration Profile 删除 Catalog Export 配置
- 旧 Unity 导出菜单和 batch 入口全部删除
- 旧 ConfigExport 文档不保留运行时说明

## 局部验证

- `rg` 找不到 Unity ConfigExport 命令和 Writer
- `rg` 找不到 NodeHost Unity spawn
- `rg` 找不到 `visualbridge-config-export.schema.json` 的有效引用
- CLI 测试不需要 Unity CLI
- VS Code 导出命令不显示 Unity CLI 文案
- Unity Package 仍能编译需要保留的 Runtime 和 Compiler 消费端

建议命令：

```text
npm run check:protocol
npm run check --workspace @visualbridge/node-host
npm run check --workspace @visualbridge/cli
dotnet build .\UnityProject\Assembly-CSharp.csproj
dotnet build .\UnityProject\Assembly-CSharp-Editor.csproj
```

## 完成标准

仓库不存在 Unity 配置导出或 Catalog 导出入口。导出只能由 Node CLI 和模块 Export Facet 完成。
