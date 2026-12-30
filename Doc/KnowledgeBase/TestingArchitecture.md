# 测试工程目录与门禁

本文规定测试代码、共享夹具和人工诊断工具的边界。测试实现统一放在根 `Tests/` 或独立工具 workspace 的 `test/` 目录。`Source/` 只保存可发布源码和运行时实现，不保存测试实现。跨工作区复用的输入数据统一放在 `Tools/TestSupport/fixtures/`。Unity 需要通过 AssetDatabase 加载的 parity fixture 保留在 `UnityProject/Assets/VisualBridgePackageTests/Fixtures/`，该目录不属于 UPM 包。

## 目录职责

| 目录 | 作用 | 运行入口 |
| --- | --- | --- |
| `Tests/Unit` | Kernel、Domain、Application、模块语义和 Project codec 测试 | `npm run test` |
| `Tests/Integration` | Authoring Project、文件适配器和跨层事务测试 | `npm run test` |
| `Tests/Host` | Host 边界、MCP、CLI、VS Code 和运行时宿主测试 | `npm run test` |
| `Tests/Host/VSCode/host` | Trusted、Restricted 和 installed Extension Host 测试 | `npm run test:vscode:host`、`npm run test:vscode:cli` |
| `Tests/Host/VSCode/e2e` | 真实 Unity Editor、Editor Bridge 和 Runtime Bridge Extension Host 套件 | `npm run test:bridge-e2e`、`npm run test:runtime-e2e` |
| `Tests/Host/VSCode/support` | VS Code E2E 运行器共享辅助代码 | 由对应测试入口间接调用 |
| `Tools/LargeCorpus/test` | 确定性大工程语料和增量构建测试 | `npm run test` |
| `Tools/ModulePackaging/test` | 模块 bundle 打包和加载测试 | `npm run test` |
| `Tools/ProtocolContract/test` | 协议契约分配与生成校验输入 | `npm run test:protocol` |
| `Tools/TestSupport/fixtures` | 跨工作区共享的自动化输入夹具 | 由各测试入口复制或读取 |
| `UnityProject/Assets/VisualBridgePackageTests/Editor` | Unity Package EditMode 测试 | `npm run test:unity:cli`（Unity CLI Pipeline `test run`） |
| `UnityProject/Assets/VisualBridgePackageTests/Fixtures` | Unity 与 Node 共享的 parity fixture | 被测试间接读取 |
| `Source/Hosts/VSCode/diagnostics` | 需要人工连接活体 Unity 的诊断工具 | 手工运行，不属于自动化门禁 |

## 测试边界

- `Source/` 不得出现 `test` 或 `tests` 目录。
- VS Code 测试入口和 Extension Host 套件位于 `Tests/Host/VSCode`，不会随 VS Code Host 源码进入发布包。
- `Tests/` 不属于任何产品包，VSIX、Unity UPM zip、SDK tgz 和模块 bundle 都必须显式排除它。
- 测试夹具与测试实现分离。夹具只能进入 `Tools/TestSupport/fixtures` 或 Unity 测试工程的 Fixture 目录。
- 人工诊断工具不能被测试通配自动发现，也不能作为发布门禁的成功证据。

## 验证顺序

1. 修改源码后运行 `codegraph sync .`。
2. 运行受影响 workspace 的 `check` 和 `test`。
3. 运行 `npm run check` 和 `npm test`。
4. VS Code Host 或 Bridge 改动再运行对应的 `npm run test:vscode:host`、`npm run test:vscode:cli`、`npm run test:bridge-e2e` 和 `npm run test:runtime-e2e`。
5. Unity 变更再执行 Unity 接入手册中的 Unity CLI 四域 Compile Generate/Check、EditMode 和 dotnet 快速编译门槛。
6. 最后运行 `git diff --check` 和目录结构门禁。

## 删除判定

只有当测试或测试工具不再对应当前实现，或者没有任何构建、测试、CI 和人工流程引用时才能删除。文件名相似、目录重复或测试内容较短都不足以作为删除依据。删除前必须更新测试矩阵并重新运行完整门禁。
