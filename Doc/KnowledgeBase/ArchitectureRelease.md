# 发布目录与旧实现退场

关键词 `Products/Generated`、`Products/Packages`、`Products/SDK`、`Products/Modules`、`Products/VSCode`、`Products/Release`、`build`、`check`、`release:manifest`

入口是根 `package.json` 的 `build`、`build:release`、`check` scripts 和 `Tools/Release`。

源代码只从 `Source`、`SDK` 和 `Packages/com.kyle.visualbridge` 进入 VisualBridge 发布流水线。目标项目发布另外接收内置模块源码包和可独立运行的 Module Builder，由目标项目生成自己的最终模块 Bundle。`Products/Generated/Protocol`、`Products/SDK`、源码包和 Builder 是构建输入产物，`Products/Modules` 只保留为仓库测试基线。`Tests`、`Doc/Temp`、旧 `Src`、旧模块 workspace 和开发用缓存不能进入正式发布包。

发布流程先构建 Contracts、Kernel、Domain、两个 SDK、Module Builder、Application、Adapters、Modules、UI 和 Hosts。`build:release` 随后从 `Source/Hosts/VSCode/dist` 生成 `Products/VSCode/visualbridge-<version>.vsix`，从 `Packages/com.kyle.visualbridge` 生成 `Products/Packages/com.kyle.visualbridge-<version>.zip`，从包内 `Documentation~` 生成 `Products/Docs/VisualBridge-TargetProjectDocs-<version>.zip`，并由 `generate-manifest.mjs` 汇总 VSIX、Unity 包、目标工程文档、Module SDK、MCP SDK、内置模块源码包和 Module Builder 到 `Products/Release/<version>`。目标项目可只下载文档资产和需要的工具资产，不需要访问本仓库的 `Doc/KnowledgeBase`。四域 Bundle 只作为仓库测试或迁移基线保留，不作为目标项目的默认安装资产。每个清单资产都带版本、下载地址和 sha256。发布流程不从 `Products/.staging/VSCode` 取正式资产。

Windows 归档使用 PowerShell `Compress-Archive`，Unix 使用 `tar`。归档命令只接收仓库内固定的 Unity 包目录和产品目录，临时 VSIX staging 位于系统临时目录，打包完成后自动清理。

旧实现的删除条件是新入口已经接管构建、测试和打包，CodeGraph 只索引新源码，依赖门禁没有旧根导入，且文档入口全部指向。删除动作保持为独立提交，便于回溯。
