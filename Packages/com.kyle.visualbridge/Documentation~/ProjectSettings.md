# Project Settings / VisualBridge

设置资产固定在 `ProjectSettings/VisualBridgeSettings.asset`，由 Unity 原生序列化保存。它记录 Release 仓库、渠道、Package/VSIX/SDK/Module 版本、模块入口与哈希，以及 SDK、模块、游戏配置和 Authoring Project 路径。下载缓存、临时文件、备份和错误日志放在 `Library/VisualBridge/Toolchain`，不应提交版本库。

`ProjectSettings/VisualBridgeIntegration.json` 继续保存 Authoring Project、Catalog Export 和 Compile 输出配置。两者职责分离，旧 Profile Schema 和现有 batch 入口保持兼容。

## 路径校验

路径统一使用 Unity Project 相对路径和 `/` 分隔。游戏配置工程必须位于 Unity Project 内，Authoring Project 只提供 Project File 和项目配置目录。模块 bundle 产物默认位于 `VisualBridgeExtensions/Modules`，由 Project File 的 `moduleRoot` 和 `modules[].entry` 共同定位。`Assets/` 不得放置 TypeScript 源码、Node 依赖、VSIX 或模块源码。外部源码路径必须明确显示为本机路径。

页面拒绝 `..` 越界、符号链接、junction 和路径别名逃出工程边界的配置。路径无效时先修正设置，再执行导入或 Compile。

## 提交建议

设置资产、Integration Profile、Authoring 源文件和需要协作的模块 bundle 应按团队策略提交。`Library/VisualBridge/Toolchain` 和 `Library/VisualBridge/Compiled` 是派生产物，不提交。
