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
    ├── VisualBridge.project.vbjson
    └── VisualBridgeConfig/            # Catalog、Authoring 文档及其它项目配置
```

`VisualBridge.project.vbjson` 是插件专属配置文件。`moduleRoot` 写成相对于该文件所在目录的路径，`modules[].entry` 再相对于 `moduleRoot` 指向 bundle。这样配置工程无需持有模块产物。VSIX 不属于项目工程内容，只安装到用户级 VS Code 扩展目录。

```json visualbridge-schema=visualbridge-project.schema.json visualbridge-parser=project
{
  "formatVersion": 2,
  "projectId": "game.project",
  "documentRoots": ["VisualBridgeConfig"],
  "moduleRoot": "../VisualBridgeTools/artifacts",
  "modules": [
    {
      "id": "visualbridge.graph",
      "entry": "Modules/game.vbmodule.js"
    }
  ],
  "documentTypes": []
}
```

`moduleRoot` 只影响模块 bundle 的装载。Document、Catalog、Provider 和 Project Transaction 仍以 Project File 所在目录作为工程根，Provider 入口也继续限制在工程根内。模块 bundle 必须位于 MCP 工作区内，不能通过符号链接或 junction 逃逸。

Unity 的 `Project/VisualBridge` 设置页默认把模块 bundle 输出到 `VisualBridgeExtensions/Modules`。导入模块时会自动把 `moduleRoot` 和 `modules[].entry` 写入 Project File。历史 Project File 未声明 `moduleRoot` 时，默认值仍是 `.`，因此原有工程布局保持兼容。

VS Code 扩展运行在 VS Code 自带的 Extension Host 中，不需要用户单独安装 Node.js。当前 CLI/MCP 是 Node 进程，直接运行源码或 Node 产物需要 Node.js 22.22.1。若产品要求完全免装 Node，需要另行交付包含 Node Runtime 的独立 CLI 可执行文件。

VSIX 安装使用 GitHub Release 清单：

```text
https://github.com/zh880517/VisualBridge/releases/latest/download/visualbridge-release.json
```

读取 `assets` 中 `kind: "vsix"` 的 `url`，下载并执行 `code --install-extension <下载文件> --force`。Release 清单同时提供 SHA-256，Unity Project Settings 会在导入前校验该值。
