# VisualBridge Unity 目标工程样例

`UnityProject` 本身就是目标工程根目录。打开 VS Code 时使用：

```powershell
code .\UnityProject
```

## 目录布局

```text
UnityProject/
├── Config/                         # 项目配置与 Authoring 编辑内容
│   ├── VisualBridge.vbproject      # Project 唯一入口
│   ├── Catalog/                    # 项目提供的四类 Catalog
│   ├── Entities/
│   ├── Graphs/
│   ├── Tables/
│   └── Game.gamesettings
└── VisualBridge/                   # VisualBridge 工具链与派生产物
    ├── Modules/                    # 目标项目模块源码、扩展和 lockfile
    ├── Tools/                      # Builder、SDK 与工具依赖
    ├── MCP/                        # MCP 工具配置与启动脚本
    ├── Generated/                 # 三份运行时 Artifact 与模块 sidecar
    │   ├── shared.js
    │   ├── modules.vbmodule.js
    │   ├── mcp.js
    │   └── Meta/modules/<moduleId>/ # 模块 sidecar
    └── Meta/
        └── types/                  # Unity/C# 共享类型元数据
```

`Config/VisualBridge.vbproject` 的 `documentRoots` 指向 `Config`。Catalog、四类 Authoring 文档和 `VisualBridge.metadata.json` 都是项目输入，属于 `Config/`。Project File 的 `externRoot` 指向 `../VisualBridge/Generated`，顶层 `artifacts` 从 `VisualBridge/Generated/` 装载三份最终 Artifact。

`VisualBridge/Modules`、`VisualBridge/Tools`、`VisualBridge/Meta` 和 `VisualBridge/Generated` 只承载 VisualBridge 工具链、源码、元数据及编译产物。共享类型元数据位于 `VisualBridge/Meta/types`，模块 sidecar 位于 `VisualBridge/Generated/Meta/modules/<moduleId>`。模块 `typeMetadata[].path` 相对于 `externRoot` 解析，不能把 `Generated/` 再写入该字段，也不能把 metadata 打进 bundle。

仓库样例使用根仓库的 `Source/Modules` 构建三份 Artifact，因此 `VisualBridge/Modules`、`VisualBridge/Tools` 和 `VisualBridge/MCP` 中只保留职责说明。真实目标工程应把模块源码、Builder、SDK、MCP 工具和独立 lockfile 放入这些目录，再把 `shared.js`、`modules.vbmodule.js` 和 `mcp.js` 写入 `VisualBridge/Generated`。

Unity 的 `ProjectSettings/VisualBridgeIntegration.json` 登记 `Config/VisualBridge.vbproject` 与 `Config/Catalog`。四域 Generate/Check 只把派生数据写入 `Library/VisualBridge/Compiled`。

Unity Editor 的 Profile、Catalog 校验、四域 Compile 与 Bridge 验收命令见仓库的 [`UnityIntegrationManual.md`](../Doc/KnowledgeBase/UnityIntegrationManual.md)。

## 生成模块产物

样例工程使用 `Generated/shared.js`、`Generated/modules.vbmodule.js` 和 `Generated/mcp.js`。这些文件由目标工程构建流程生成，Project File 只引用三份 Artifact 及其 Hash。配置 Metadata CLI 后，Module Builder 在 Bundle 阶段前生成并检查 `Meta/types`、`Generated/Meta/modules` 和 Catalog，失败时不会开始新的 Bundle 构建。`module-build-manifest.json` 同时记录 metadata 输入和 Bundle 摘要。
