# Authoring Project

`VisualBridge.project.vbjson` 是 Authoring Project 的唯一入口。它声明 `documentRoots`、`moduleRoot`、`documentTypes`、Catalog 绑定、Provider 和 `modules`。`moduleRoot` 是相对于 Project File 的模块产物根目录，`modules[].entry` 相对于该根目录，并与 bundle manifest 的模块 ID 和哈希一致。

模块声明示例：

```json
{
  "modules": [
    { "id": "visualbridge.graph", "entry": "Modules/visualbridge.graph.vbmodule.js" }
  ]
}
```

Graph、Entity、Structured 和 Table 的 Document Type 应分别声明匹配的 editor、文件扩展名和 Catalog。Authoring 源文件由 VS Code 和模块拥有。Catalog、Compile 输出和 Source Mapping 是 Unity 侧派生产物，可删除后重新生成。

模块 bundle 可以由工具目录构建并由 `moduleRoot` 引用，也可以由团队锁文件恢复。VSIX 通过 GitHub Release 安装到用户级 VS Code，不放入目标工程。不要把 TypeScript 源码、`node_modules`、VSIX 或 SDK 缓存放入 `Assets/`。
