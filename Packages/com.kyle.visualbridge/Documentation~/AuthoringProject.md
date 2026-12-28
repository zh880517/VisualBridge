# Authoring Project

`VisualBridge.vbproject` 是 Authoring Project 的唯一入口。文件位于配置工程的 `Config/` 目录，声明 `externRoot`、`documentRoots`、`documentTypes`、Catalog 绑定、Provider 和 `modules`。

`externRoot` 是相对于 `Config/` 的外置工具根目录。模块 bundle、共享类型 metadata 和模块 metadata 均从这个根目录解析，模块条目的 `entry` 直接相对于 `externRoot`，不再使用 `moduleRoot`。

```json
{
  "formatVersion": 2,
  "projectId": "game.project",
  "externRoot": "../VisualBridgeTools/artifacts",
  "documentRoots": ["VisualBridgeConfig"],
  "modules": [
    {
      "id": "visualbridge.graph",
      "entry": "Modules/game.vbmodule.js",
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

`documentTypes[].catalogs` 是项目提供的 Catalog 文件路径。Catalog 是 Unity Compiler、VS Code 和 MCP 的共同输入，不能由 Unity Compiler 临时生成。模块 bundle 可以由工具目录构建或由团队锁文件恢复，路径必须落在 `externRoot` 与工程允许的目录内。VSIX 通过 GitHub Release 安装到用户级 VS Code，不放入目标工程。

不要把 TypeScript 源码、`node_modules`、VSIX 或 SDK 缓存放入 Unity `Assets/`。
