# 外部工程目录布局

VisualBridge 接入其它项目时，建议把工具交付物与项目配置分开保存。项目只提交配置文件和开发过程中的配置目录，不复制扩展源码、CLI 源码、`node_modules` 或构建产物。

```text
Workspace/
├── VisualBridgeTools/                 # 工具目录
│   ├── source/                        # 扩展工具与 CLI 源码（开发机可选）
│   ├── artifacts/                     # CLI 产物和模块 bundle，VSIX 通过 Release 下载
│   │   └── Modules/
│   │       └── game.vbmodule.js
│   └── package.json                   # 仅在从源码开发时使用
└── GameProject/                       # 项目配置工程
    ├── Config/VisualBridge.vbproject
    └── VisualBridgeConfig/            # Catalog、Authoring 文档及其它项目配置
```

`Config/VisualBridge.vbproject` 是插件专属配置文件。`externRoot` 写成相对于该文件所在目录的路径，`modules[].entry` 再相对于 `externRoot` 指向 bundle。这样配置工程无需持有模块产物。VSIX 不属于项目工程内容，只安装到用户级 VS Code 扩展目录。

```json visualbridge-schema=visualbridge-project.schema.json visualbridge-parser=project
{
  "formatVersion": 2,
  "projectId": "game.project",
  "documentRoots": ["VisualBridgeConfig"],
  "externRoot": "../VisualBridgeTools/artifacts",
  "modules": [
    {
      "id": "visualbridge.graph",
      "entry": "Modules/game.vbmodule.js",
      "typeMetadata": [],
      "export": { "formatId": "visualbridge.graph.runtime.bytes", "outputRoot": "Compiled/Graph", "extension": ".bytes" }
    }
  ],
  "documentTypes": []
}
```

`externRoot` 只影响模块 bundle 的装载。Document、Catalog、Provider 和 Project Transaction 仍以 Project File 所在目录作为工程根，Provider 入口也继续限制在工程根内。模块 bundle 必须位于 MCP 工作区内，不能通过符号链接或 junction 逃逸。

Unity 的 `Project/VisualBridge` 设置页默认把模块 bundle 输出到 `VisualBridgeExtensions/Modules`。导入模块时会自动把 `externRoot` 和 `modules[].entry` 写入 Project File。历史 Project File 未声明 `externRoot` 时，默认值仍是 `.`，因此原有工程布局保持兼容。

VS Code 扩展运行在 VS Code 自带的 Extension Host 中，不需要用户单独安装 Node.js。当前 CLI/MCP 是 Node 进程，直接运行源码或 Node 产物需要 Node.js 26.13.1。若产品要求完全免装 Node，需要另行交付包含 Node Runtime 的独立 CLI 可执行文件。

VSIX 安装使用 GitHub Release 清单：

```text
https://github.com/zh880517/VisualBridge/releases/latest/download/visualbridge-release.json
```

读取 `assets` 中 `kind: "vsix"` 的 `url`，下载并执行 `code --install-extension <下载文件> --force`。Release 清单同时提供 SHA-256，Unity Project Settings 会在导入前校验该值。

## Runtime Config CLI 迁移状态

当前工程运行时配置导出由 Node CLI 和模块 `Export Facet` 负责。工程使用三层布局 `Config`、`VBExtern`、`VBSource`。`Config/VisualBridge.vbproject` 通过 `externRoot` 定位外置运行产物。每个模块声明 `formatId`、`outputRoot` 和 `extension`，其中 `outputRoot` 相对 `Config` 且不能越界。

共享类型 metadata 位于 `VBExtern/Meta/types`，模块 metadata 位于 `VBExtern/Meta/modules`，bundle 位于 `VBExtern/Modules`。metadata 不进入 bundle。Table 导出以完整 `TableDocument` 语义处理 CSV family 和完整 XLSX 工作簿，并保留 partition、row key、dedup policy 与顺序。

VS Code 监听工程声明的 `externRoot`。默认静默窗口为 10 秒，也可配置为 30 秒。事件持续到来会持续延期，系统不设置最大等待时间。稳定快照需要两次文件清单、大小和 hash 一致。校验失败时保留最后一个有效 generation，状态标记为 invalid，暂停依赖新 metadata 的写入。

Unity ConfigExport、Catalog Exporter、Unity 配置导出 CLI 和 NDJSON 导出协议已移除。Unity 保留 Compiler 对外置 metadata 和 CLI 产物的消费能力。
