# 测试工程目录与门禁

本文规定测试代码、共享夹具和人工诊断工具的边界。测试代码只放在能够说明被测模块的目录中，跨工作区复用的普通输入数据统一放在 `TestData/`。Unity 需要通过 AssetDatabase 加载的 parity fixture 保留在 `UnityProject/Assets/VisualBridgePackageTests/Fixtures/`，该目录不属于 UPM 包。`TestData/` 只保存夹具，不保存测试实现。

## 目录职责

| 目录 | 作用 | 运行入口 |
| --- | --- | --- |
| `Core/test` | 宿主无关的领域模型、文档、索引和引用测试 | `npm run test --workspace @visualbridge/core` |
| `Editors/Project/test` | Project 编辑逻辑测试 | `npm run test --workspace @visualbridge/project-editor` |
| `Editors/Ui/test` | 宿主无关的共享 Webview UI 逻辑测试 | `npm run test --workspace @visualbridge/editor-ui` |
| `Modules/<domain>/test` | 领域语义、会话、导出和渲染行为测试 | `npm run test --prefix Modules` |
| `Modules/Shared/*/test` | 模块侧共享 UI 和表单逻辑测试 | `npm run test --prefix Modules` |
| `ModuleSdk/test` | bundle 打包和 Webview SDK 测试 | `npm run test --workspace @visualbridge/module-sdk` |
| `Tools/NodeHost/test` | Project Transaction、Provider、模块装载和运行时宿主测试 | `npm run test --workspace @visualbridge/node-host` |
| `Tools/VisualBridgeMcp/test` | MCP 工具、授权、stdio 和运行时客户端测试 | `npm run test --workspace @visualbridge/mcp` |
| `Tools/VisualBridgeCli/test` | CLI 参数和命令行为测试 | `npm run test --workspace @visualbridge/cli` |
| `Tools/LargeCorpus/test` | 确定性大工程语料和基准测试 | `npm run test --workspace @visualbridge/large-corpus` |
| `Tools/SampleValidation/test` | 维护样例工程的语义验证 | `npm run test --workspace @visualbridge/sample-validation` |
| `Tools/ProtocolContract/test` | 协议生成脚本使用的契约分配输入，不是独立测试套件 | `npm run test:protocol` |
| `Tools/VSCodeExtension/test/unit` | 扩展进程内单元测试 | `npm run test:unit --workspace visualbridge` |
| `Tools/VSCodeExtension/test/host` | 受信任和 Restricted Mode 的 Extension Host 测试 | `npm run test:host --workspace visualbridge` |
| `Tools/VSCodeExtension/test/e2e` | 真实 Unity Editor 或 Runtime Bridge 的 Extension Host 套件 | `npm run test:bridge-e2e`、`npm run test:runtime-e2e` |
| `Tools/VSCodeExtension/test/support` | 测试运行器共享的协议帧、握手和临时目录辅助代码 | 由对应测试入口间接调用 |
| `Tools/VSCodeExtension/test/vsix-runner` | 已打包 VSIX 的隔离 Extension Host 入口 | `npm run test:vscode:cli` |
| `Tools/VSCodeExtension/diagnostics` | 需要人工连接活体 Unity 的诊断工具，不计入自动化门禁 | 手工运行 |
| `UnityProject/Assets/VisualBridgePackageTests/Editor` | Unity Package 的开发宿主 EditMode 测试，覆盖 Compiler、Bridge、Debug 和 Toolchain | Unity batchmode EditMode |
| `UnityProject/Assets/VisualBridgePackageTests/Fixtures` | Unity 测试与 Node 协议校验共享的 parity fixture | 被测试间接读取 |
| `UnityProject/Assets/VisualBridgeGraphDebug/Tests` | GraphDebug 示例功能自己的 Unity EditMode 测试 | Unity batchmode EditMode |

`Editors/Ui/test/uiLogic.test.tsx` 与 `Modules/Shared/Ui/test/uiLogic.test.tsx` 内容相同是刻意的同步结果。后者由模块构建脚本从前者复制，不能把它当成重复测试删除。`Tools/NodeHost/test/providerFixture.mjs` 是共享夹具实现，`providerFixture.test.mjs` 是实际测试，两者职责不同。

## 已完成的第一阶段整理

- VS Code 宿主套件统一放入 `test/host`，Bridge E2E 套件统一放入 `test/e2e`。
- 人工 Bridge 诊断脚本移出 `test/`，放入 `diagnostics/`，避免被误认为自动化测试。
- 开发宿主中的 Unity Package EditMode 测试在保留单一 asmdef 的前提下分为 `Compiler`、`Bridge`、`Debug`、`Toolchain` 和 `Support` 五组。
- Entity、Graph、Structured Compiler fixture 直接写入最小静态 Catalog，测试不依赖已经移除的 CatalogExporter。
- Unity 测试逐条审查后删除了两组完全重复的 Reset/半帧用例，并把四域重复的 BatchExitCodes 断言合并为一个跨域测试。其余用例保留。
- 删除未接入任何 npm 或 CI 门禁的 `RuntimeTypeMetadata` 旧冒烟测试工程及其专用夹具。保留独立的类型元数据生成器本体。
- 删除已移除 ConfigExport 功能留下的 `test:config-export-e2e` 和 CLI `test:e2e` 假入口。
- 根 `test` 入口复用 `test:node`，再追加 Extension Host 测试。拥有多份自动化测试的 Node workspace 采用测试目录通配，新增测试会自动进入本 workspace 的门禁。

## 后续整理顺序

1. VS Code 宿主巨型 `index.cjs` 按产品领域拆成多个宿主套件，保持一个 Extension Host 进程内的共享 fixture 生命周期。
2. 对每个 workspace 补充单独的 `unit` 或 `integration` 子目录，只在同一 workspace 同时存在两种测试时增加层级。
3. 每次目录变更后运行 `codegraph sync .`、对应 workspace 测试、`npm test` 和 `git diff --check`。Unity 侧变更再执行 Unity 接入手册中的 Catalog、Compiler 和 EditMode 门槛。

## 删除判定

只有满足以下条件之一才删除测试或测试工具。它不再对应当前实现，或者没有任何构建、测试、CI 和人工流程引用。仅因为文件名相似、目录重复或测试内容较短，不足以作为删除依据。
