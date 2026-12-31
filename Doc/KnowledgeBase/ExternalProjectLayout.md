# 外部工程目录布局

VisualBridge 接入其它项目时，目标项目需要保存模块源码依赖、项目扩展源码、独立锁文件和构建配置，并自行生成三份最终 Artifact。项目不复制 VisualBridge 的 VS Code 扩展源码、CLI 源码或 `node_modules`。仓库 `Products/Modules` 只用于测试验证，目标项目使用自己的 Builder 输出。

```text
GameProject/                           # 目标项目根目录
├── Config/                            # 项目文件、Catalog 与 Authoring 编辑内容
│   ├── VisualBridge.vbproject
│   ├── Catalog/
│   ├── Entities/
│   ├── Graphs/
│   └── Tables/
└── VisualBridge/                      # VisualBridge 工具链与派生产物
    ├── Modules/                       # 模块源码、项目扩展与独立 lockfile
    ├── Tools/                         # SDK、源码包和 Module Builder
    ├── MCP/                           # MCP 工具配置与启动脚本
    ├── Generated/                     # 目标项目生成的三份 Bundle 和模块 sidecar
    │   └── Meta/modules/<moduleId>/   # 模块 metadata
    └── Meta/types/                    # Unity/C# 共享类型 metadata
```

`Config/VisualBridge.vbproject` 是插件专属配置文件，`Config/VisualBridge.metadata.json` 是 Metadata Source Manifest。目标项目构建流程先从 `VisualBridge/Modules/` 的源码依赖和扩展源码生成三份最终 Artifact，再由 `externRoot` 指向 `VisualBridge/Generated`。顶层 `artifacts.shared`、`artifacts.modules` 和 `artifacts.mcp` 的 `entry` 相对于 `externRoot`，`modules[]` 只声明模块 ID、类型 metadata、options 和 export 配置。Project File 不指向 TypeScript 源码，也不要求复制 VisualBridge monorepo。VSIX 不属于项目工程内容，只安装到用户级 VS Code 扩展目录。


```json visualbridge-schema=visualbridge-project.schema.json visualbridge-parser=project
{
  "projectId": "game.project",
  "externRoot": "../VisualBridge/Generated",
  "artifacts": {
    "shared": { "entry": "shared.js", "hash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" },
    "modules": { "entry": "modules.vbmodule.js", "hash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" },
    "mcp": { "entry": "mcp.js", "hash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" }
  },
  "documentRoots": ["Config"],
  "modules": [],
  "documentTypes": []
}
```

`externRoot` 只影响最终模块 bundle 的装载。Document、Catalog、Provider 和 Project Transaction 仍以 Project File 所在目录作为工程根，Provider 入口也继续限制在工程根内。目标项目生成的模块 bundle 必须位于 MCP 工作区内，不能通过符号链接或 junction 逃逸。源码包、Builder 和生成目录的边界由目标项目构建工具校验，运行时 ModuleLoader 不读取源码，也不编译 TypeScript。

Unity 的 `Project/VisualBridge` 设置页默认把 SDK、源码包和 Module Builder 放到 `VisualBridge/Tools`，MCP 工具放到 `VisualBridge/MCP`，把目标项目生成的 `shared.js`、`modules.vbmodule.js` 和 `mcp.js` 放到 `VisualBridge/Generated`。构建完成后再把 `externRoot`、顶层 `artifacts` 入口和 SHA-256 写入 Project File。当前 Project File 必须显式声明 `externRoot`。

VS Code 扩展运行在 VS Code 自带的 Extension Host 中，不需要用户单独安装 Node.js。当前 MCP Host 是 Node 进程，直接运行源码或 Node 产物需要 Node.js 26.13.1。若产品要求完全免装 Node，需要另行交付包含 Node Runtime 的独立 CLI 可执行文件。

VSIX 安装使用 GitHub Release 清单。Unity 工具链把 SDK、内置模块源码包和 Module Builder 解包到 `VisualBridge/Tools`，先在目标项目中生成三份最终 Artifact，再让 Project File 声明 `externRoot` 和顶层 `artifacts`：

```text
https://github.com/zh880517/VisualBridge/releases/latest/download/visualbridge-release.json
```

读取 `assets` 中 `kind: "vsix"` 的 `url`，下载并执行 `code --install-extension <下载文件> --force`。Release 清单同时提供 SHA-256，Unity Project Settings 会在导入前校验该值。

## Runtime Config CLI 迁移状态

当前工程运行时配置导出由 MCP Host、目标项目 `mcp.js` 中的 export 工具和 `ModuleExportSerializer` 负责。工程使用 `Config` 与 `VisualBridge` 两层布局。`Config/VisualBridge.vbproject` 通过 `externRoot` 定位三份 Artifact。每个模块声明 `formatId`、`outputRoot` 和 `extension`，其中 `outputRoot` 相对 `Config` 且不能越界。

共享类型 metadata 位于 `VisualBridge/Meta/types`，模块 metadata 位于 `VisualBridge/Generated/Meta/modules/<moduleId>`，目标项目编译出的最终 bundle 位于 `VisualBridge/Generated`。顶层 `typeMetadata` 以工程根为基准，`modules[].typeMetadata[].path` 相对于 `externRoot` 解析。metadata 不进入 bundle。Table 导出以完整 `TableDocument` 语义处理 CSV family 和完整 XLSX 工作簿，并保留 partition、row key、dedup policy 与顺序。

VS Code 监听工程声明的 `externRoot`。默认静默窗口为 10 秒，也可配置为 30 秒。事件持续到来会持续延期，系统不设置最大等待时间。稳定快照需要两次文件清单、大小和 hash 一致。校验失败时保留最后一个有效 generation，状态标记为 invalid，暂停依赖新 metadata 的写入。

Unity Compiler 只消费项目提供的 Catalog、外置 metadata 和 CLI 产物。

## 三产物构建

Module Builder 只接受 `entries/shared.ts`、`entries/modules.ts` 和 `entries/mcp.ts`，输出 `shared.js`、`modules.vbmodule.js`、`mcp.js` 以及 `module-build-manifest.json`。MCP 入口必须显式注册目标工程的序列化器，清单会记录模块、工具、导出工具和序列化器。

## 三产物模块运行时

Unity 工具目录的生成产物统一为 shared.js、modules.vbmodule.js 和 mcp.js。
