# VisualBridge V2 VS Code Host

关键词 `@visualbridge/vscode-host-v2`、`activate`、`visualbridge.documentEditor`、`Webview epoch`、`Restricted Mode`

入口是 `src/extension.ts` 和 `src/index.ts`。`extension.ts` 负责 VS Code 生命周期、Custom Editor 注册、命令路由和 Webview 消息边界。`webview-epoch.ts` 拥有 epoch、token 和来源校验，`editor-routing.ts` 拥有异步重载后的 Project/Document Type 路由校验。文档读写与领域操作由 Host 组合根注入 Application handler。

宿主 manifest 保留四个 Custom Editor 和四个 View。编辑器消息必须带当前 epoch，旧 Webview 的消息会在边界被忽略。受限工作区只能执行只读操作，保存和覆盖冲突需要显式端口。

旧 CJS Extension Host 通过 `@visualbridge/vscode-host-v2/cjs` 使用这些纯逻辑，构建时会内联 `dist/index.cjs`，VSIX 不依赖运行时 ESM 包。构建使用 `npm run build --workspace @visualbridge/vscode-host-v2`。发布包由 `npm run build:release:v2` 写入 `Products/VSCode`，不会包含 `Tests` 或 TypeScript 源码。
