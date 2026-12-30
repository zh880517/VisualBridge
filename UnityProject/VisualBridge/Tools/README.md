# VisualBridge 工具链

这里放目标工程使用的 Module Builder、SDK、源码包和独立依赖。工具链读取模块源码包，序列化器写入 `../Generated/` 下的三份 Artifact。MCP 工具位于同级的 `../MCP/`，其 `mcp.js` 也写入 `../Generated/`。

## 三产物 Module Builder

目标工程工具链使用 `entries/shared.ts`、`entries/modules.ts` 和 `entries/mcp.ts` 生成 `Generated/shared.js`、`Generated/modules.vbmodule.js` 与 `Generated/mcp.js`。MCP 入口必须绑定目标项目的四域序列化器。
