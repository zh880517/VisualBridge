# 模块扩展指南

模块是运行在 VS Code Extension Host 中的 `.vbmodule.js` bundle。模块工程通过 `@visualbridge/module-sdk` 获取契约类型和构建入口。模块机制提供工程隔离和加载校验，不提供安全沙箱。

入口必须导出 `manifest`、`activate` 和可选的 `webviews`。`manifest` 至少包含稳定 `id`、模块 `version`、`apiVersion` 和 editors。`activate(host)` 返回 `ModuleRegistration`。

每个 editor 注册 semantic、catalog、create、session、webview、mcp 或 debug facet 时，只实现该 editor 实际需要的 facet。引用声明放在 `semantic.references`，不使用引用时传空数组。Workspace Trust 或 Restricted Mode 下，宿主可能停用模块。

建议使用 `module.build.json` 配置 `entry`、`outfile` 和 webview 入口，先运行 `visualbridge-build-module`，再把 bundle 放入 Authoring Project 的 `Modules` 目录并写入 `VisualBridge.project.vbjson`。