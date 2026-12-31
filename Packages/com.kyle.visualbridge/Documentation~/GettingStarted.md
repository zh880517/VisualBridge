# 新工程接入

## 1. 安装 Package

在目标工程 `Packages/manifest.json` 中固定 Git URL、Release tag 或完整 commit。正式工程不要引用 `main` 或其它浮动分支。

```json
"com.kyle.visualbridge": "https://github.com/zh880517/VisualBridge.git?path=Packages/com.kyle.visualbridge#<release-tag>"
```

通过 Git URL 安装时，目标工程的 Git 客户端必须可用。离线交付时也可以把 Release 中的 Unity Package ZIP 解压到目标工程的 `Packages/` 后再由 Unity Package Manager 解析。

## 2. 打开设置页

打开 `Project Settings / VisualBridge`。首次打开时会创建 `ProjectSettings/VisualBridgeSettings.asset`。页面只配置 `Config` 和 `VisualBridge` 两个相对 Unity 工程根的目录，Project File、Catalog、模块、工具、metadata 和生成产物路径都会自动派生。

## 3. 准备 Authoring Project

Authoring Project 只保存 Project File、Catalog、文档源和项目开发配置。Project File 使用 `VisualBridge.vbproject`，通过顶层 `externRoot` 指向生成产物根目录。三份 Artifact 的 `entry` 相对于 `externRoot`，按 [AuthoringProject.md](AuthoringProject.md) 创建最小 Project File 和文档根。

Catalog 由项目的 Authoring 工具或其它受信任流程提供。Unity Package 只读取和校验 Profile 登记的 Catalog，不提供 Catalog 生成命令。

## 4. 安装 VSIX 与选择工具链

VSIX 不写入目标 Unity 工程。工具链默认从 `https://github.com/zh880517/VisualBridge/releases/latest/download/visualbridge-release.json` 读取 GitHub Release 清单，选择并校验 `kind` 为 `vsix` 的资产后安装到用户级 VS Code 环境。MCP Host 仍由 Node.js 26.13.1 运行。

在 SDK 区域选择 SDK 版本并导入。在模块区域选择内置源码包和 Module Builder，校验 API 版本和 SHA-256 后导入。目标项目使用自己的 `entries/shared.ts`、`entries/modules.ts` 和 `entries/mcp.ts` 生成三份 Artifact，再更新 `externRoot`、顶层 `artifacts` 和 `modules[].export`。目标工程无需保存 VSIX。修改两个根目录后，工具会移动目录并刷新 Project File 与 Unity Integration Profile 中的引用。

## 5. 配置 Profile 和生成产物

继续使用 `ProjectSettings/VisualBridgeIntegration.json` 配置 Authoring Project 和 Compile 输出。使用 `Config/VisualBridge.metadata.json` 的外部 Metadata CLI 生成 Catalog 与 metadata，再由 `Config/VisualBridge.vbproject` 绑定 Catalog 和 sidecar。Unity 不生成 Catalog。直接执行对应的 Structured、Entity、Table 或 Graph Compiler Generate，再用 Check 检查编译产物 drift。Check 命令退出码为 `2` 时表示发现 drift，需要重新 Generate。

在 **Project Settings / VisualBridge** 页面点击 **创建自定义模块…**可以创建自定义模块。工具会校验模块 ID 和 Editor ID，创建 `VisualBridge/Modules/<moduleId>` 的源码脚手架、`VisualBridge/Generated/Meta/modules/<moduleId>` metadata 目录、Module Builder 注册文件，并把模块声明追加到 `Config/VisualBridge.vbproject`。模块 `typeMetadata[].path` 相对于 `externRoot` 使用 `Meta/modules/<moduleId>/...`，最终 bundle 直接写入 `VisualBridge/Generated`。
