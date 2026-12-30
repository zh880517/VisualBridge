# Project Settings / VisualBridge

设置资产固定在 `ProjectSettings/VisualBridgeSettings.asset`，由 Unity 原生序列化保存。用户只需要配置相对 Unity 工程根的 `Config` 目录和 `VisualBridge` 目录。Project File、Catalog、模块源码、Builder、MCP、metadata、bundle 和工具路径由这两个目录自动派生。下载缓存、临时文件、备份和错误日志放在 `Library/VisualBridge/Toolchain`，不应提交版本库。

`ProjectSettings/VisualBridgeIntegration.json` 保存 Unity Compiler 的 Authoring Project、外置 Catalog 登记和 Compile 输出配置。它与工具链设置分离。

## 路径校验

Project File 固定为 `Config/VisualBridge.vbproject`。文件中的 `externRoot` 相对于 `Config/` 解析，顶层 `artifacts.shared`、`artifacts.modules` 和 `artifacts.mcp` 的 `entry` 相对于 `externRoot`。`modules[].export.outputRoot` 相对于 `Config/` 且不能越界。Catalog 和 Authoring 文档路径以 Project File 所在目录为根，Unity 工程内的 Authoring Project 不得越界。

路径统一使用 `/` 分隔。页面拒绝 `..` 越界、符号链接、junction 和路径别名逃出工程边界的配置。路径无效时先修正设置，再执行导入或 Compile。

## 提交建议

设置资产、Integration Profile、Authoring 源文件、Catalog 和需要协作的模块 bundle 应按团队策略提交。`Library/VisualBridge/Toolchain` 和 `Library/VisualBridge/Compiled` 是派生产物，不提交。

## 三产物模块运行时

Project Settings 选择三份 Artifact 生成目录，并记录每项 Hash。运行时按 `shared.js`、`modules.vbmodule.js`、`mcp.js` 的依赖关系加载，VS Code 和 MCP 使用同一组目标项目构建产物。
