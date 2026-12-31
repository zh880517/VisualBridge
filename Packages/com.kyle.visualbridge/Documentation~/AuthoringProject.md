# Authoring Project

`VisualBridge.vbproject` 是 Authoring Project 的唯一入口。文件位于配置工程的 `Config/` 目录，声明 `externRoot`、`documentRoots`、`documentTypes`、Catalog 绑定、Provider 和 `modules`。

`externRoot` 是相对于 `Config/` 的生成产物根目录。三份 Artifact 和模块 metadata 均从该根目录解析，顶层 `artifacts.*.entry` 与 `modules[].typeMetadata[].path` 都相对于 `externRoot`。共享类型 metadata 由顶层 `typeMetadata` 以工程根目录为基准引用。模块的导出目录由 `modules[].export.outputRoot` 声明。

```json
{
  "formatVersion": 2,
  "projectId": "game.project",
  "externRoot": "../VisualBridge/Generated",
  "artifacts": {
    "shared": { "entry": "shared.js", "hash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" },
    "modules": { "entry": "modules.vbmodule.js", "hash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" },
    "mcp": { "entry": "mcp.js", "hash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" }
  },
  "documentRoots": ["Config"],
  "modules": [
    {
      "id": "visualbridge.graph",
      "typeMetadata": [],
      "export": {
        "formatId": "visualbridge.graph.runtime.bytes",
        "outputRoot": "Compiled/Graph",
        "extension": ".bytes"
      }
    }
  ],
  "documentTypes": []
}
```

`documentTypes[].catalogs` 是项目提供的 Catalog 文件路径。Catalog 是 Unity Compiler、VS Code 和 MCP 的共同输入，不能由 Unity Compiler 临时生成。三份模块 Artifact 可以由目标项目的 Builder 构建或由团队锁文件恢复，路径必须落在 `externRoot` 与工程允许的目录内。VSIX 通过 GitHub Release 安装到用户级 VS Code，不放入目标工程。

不要把 TypeScript 源码、`node_modules`、VSIX 或 SDK 缓存放入 Unity `Assets/`。
