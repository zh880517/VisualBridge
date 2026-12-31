# VisualBridge 工具链

这里放目标工程使用的 Module Builder、SDK、源码包和独立依赖。工具链读取模块源码包，序列化器写入 `../Generated/` 下的三份 Artifact。MCP 工具位于同级的 `../MCP/`，其 `mcp.js` 也写入 `../Generated/`。

## 三产物 Module Builder

目标工程工具链使用 `entries/shared.ts`、`entries/modules.ts` 和 `entries/mcp.ts` 生成 `Generated/shared.js`、`Generated/modules.vbmodule.js` 与 `Generated/mcp.js`。MCP 入口必须绑定目标项目的四域序列化器。

配置了 `Config/VisualBridge.metadata.json` 时，Builder 通过 `--metadata-manifest` 和 `--metadata-cli` 先运行 Metadata CLI，再生成三份 Bundle。CLI 可以由目标工程工具目录提供，Builder 不携带 self-contained CLI。生成结果中的模块 sidecar 位于 `Generated/Meta/modules/<moduleId>`，`Config/VisualBridge.vbproject` 只登记相对 `externRoot` 的 `Meta/modules/<moduleId>/...` 路径。`module-build-manifest.json` 会保存 metadata 输入程序集 Hash、Provider、Schema 和输出摘要。
