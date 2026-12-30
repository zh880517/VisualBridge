# MCP 工具

这里放目标工程使用的 MCP 工具配置、启动脚本和独立依赖。MCP 工具消费 `../Generated/` 中的编译产物，并与 VS Code 扩展保持相同的 Project File、Catalog 和 metadata 约定。

MCP 构建生成的 `mcp.js` 与 `shared.js`、`modules.vbmodule.js` 一起写入 `../Generated/`，不再单独建立生成子目录。
