# 宿主组合根

关键词 `@visualbridge/vscode-host`、`@visualbridge/cli-host`、`@visualbridge/mcp-host`、`EditorSession`、`WebviewEpoch`、`WorkspaceTrust`、`McpToolName`

入口分别是 `Source/Hosts/VSCode/src/index.ts`、`Source/Hosts/CLI/src/index.ts` 和 `Source/Hosts/MCP/src/index.ts`。

依赖方向是 Host 到 UI、Application、Adapters，再到 Domain、Kernel 和 Contracts。宿主只负责生命周期、权限、协议映射和组合根，不实现文档规则。

产物是 VS Code extension bundle、CLI executable 和 MCP tool adapter。三个宿主使用同一组 Application command/query，错误在宿主边界映射为稳定错误信封。

验证使用 `npm run check`、`npm run test`，以及可用时的 `npm run test:vscode:host`、`npm run test:vscode:cli`。

## VS Code 会话

Custom Editor 打开后创建有 epoch 的 `EditorSession`。每次 Webview 重建都必须携带新的 epoch，旧消息在映射器入口被拒绝。保存通过 Application writer 完成，文件冲突只返回稳定的 `sourceConflict` 结果，由 UI 决定确认或恢复交互。

Workspace Trust 和 Restricted Mode 是 Host 权限输入。Domain 不读取 VS Code 状态，MCP 和 CLI 也不能绕过相同的 allowlist。

## MCP 与 CLI

MCP tool name、输入 DTO 和输出 DTO 由 Contracts 维护。CLI 复用同一 Application handler，不通过 shell 拼接文件操作。分页、游标、baseHash 和错误码进入明确的请求类型，缺失字段在入口报错。

## MCP Host 与模块 Bundle

宿主入口由 `Source/Hosts/MCP` 提供。模块 Bundle 和 MCP Bundle 经过 Project File 的三份 Artifact 摘要校验后才建立注册表。领域语义不在宿主中复制实现。

## MCP Host 入口更新

VisualBridge 产品工具运行时由 MCP Host 提供。VS Code Host 负责编辑器生命周期，Unity CLI 与 VS Code CLI 仅指外部工具。
