# 工程模块隔离验收

本次在 Windows 10.0.19044、Node.js 22.22.1、npm 10.9.4、VS Code 1.105.1 上验证，基线为 `4466ca3`。工程仍使用 Project File v2 与单文件 `.vbmodule.js`。模块 API 版本保持 1，SDK 为 0.2.0。

## 工程与运行边界

[NodeHost 注册表](../Tools/NodeHost/src/projectModuleRegistry.ts) 依据装载结果建立只读查询视图。VS Code 以 Project File URI 为键，MCP 使用已核验的工程文件路径。每个进程自行维护装载代次。`projectId` 用于业务定位，模块 ID 和 editor 只在所属工程内解析。授权和故障恢复见 [模块系统](ModuleSystem.md) 与 [宿主说明](VSCodeHost.md)。

[夹具生成器](../Tools/TestSupport/fixtures/ProjectModuleIsolation/fixture.mjs) 在临时目录建立两份工程，使用相同模块 ID、editor、文档路径和原始内容。`IsolationA` 与 `IsolationB` 都加载 `isolation.probe`，分别提供 A1 和 B2 两种实现，每个实现有 `probe` 和 `second` 两个 editor。B 另有 `isolation.dialogue`。A2 与 A1 的模块版本均为 1.0.0。打开和写入验证都使用临时副本。

## 回归证据

| 回归 | 涉及任务 | 修复前与验收结果 |
| --- | --- | --- |
| R1 | PM-01、03、04 | 原先 A 取到 B2。现按两种顺序打开，A1、B2 的会话、Catalog、索引标题、创建和引用各自一致。改名只改目标工程。 |
| R2 | PM-03、04 | 删除、加载失败、API 停用、恢复和关闭 B 时 A 仍可用。在 B 的一个解析器抛出异常时，同工程另一 editor 和 A 保持可查询。被拒绝的 editor 不再出现。重复释放仅执行一次。 |
| R3 | PM-05 | 原先 A1、A2 得到相同依赖键。只替换 A 的 bundle 后，18 个逻辑文档中 4 个重算、14 个复用。再次刷新 0 个重算、18 个复用。单独更换 B 的双 editor 模块同样重算 4 个，Dialogue 继续复用。 |
| R4 | PM-03、05 | 让异步激活晚于新请求结束，并在激活期间关闭工程。旧结果无法恢复登记。索引取消后仍能读取上一份完整结果。 |
| R5 | PM-01、02 | 旧 `state/handle` 实例及缺少 `parseText` 的注册原先会显示 loaded。现在拒绝无效形状并定位到字段。四域均可创建独立控制器。 |
| R6 | PM-01、06 | 同一 stdio 连接依次读取 A、B、A，Schema 标题从 A1、B2、B2 修正为 A1、B2、A1。 |
| R7 | PM-06 | B 的两个 editor 原先都返回 B2。现在分别为 B2、B2-second。查询、创建、引用和操作独立，非法输入不落盘。 |
| R8 | PM-02、04、06、08 | Restricted Mode、非本地根、显式跳过和默认禁用 MCP 均未求值。工作区授信后可重新解析。工具参数不能提升授权。 |
| R9 | PM-04、05、14 | 脏文本与双分栏 CSV 都能延后切换、继续修改并保存。切换后旧预览被拒，另一分表字节未变。强制失效的多源草稿在原声明、原 bundle 和原磁盘基线恢复后可保存。 |
| R10 | PM-07、08、11 | Graph 节点、Entity 组件、CSV 与 XLSX 行、Dialogue 台词的首开、重复定位和隐藏后恢复均每请求一次确认。错误归属、非法路径和无效目标被拒绝。 |
| R11 | PM-02、09 | 仓外重建基线 SDK 0.1.0 的四域并创建控制器。当前 SDK 重建产物与仓内哈希一致。SDK 差异仅告警，API 不匹配不激活。 |
| R12 | PM-10 | 模拟同分类的两个工程，A 的记录只更新 A，重载 A 时 B 保留历史。未识别归属进入通用观察者。独立回看与在线窗口互不覆盖。 |
| R13 | PM-11 | Dialogue 在仓外构建，通过真实 Webview 完成创建、编辑、撤销、重做、保存、重开、引用定位与改名。MCP 验证相同输入、非法写入和重构预览及提交，关闭 B 后 A 仍可编辑。 |

[装载器回归](../Tools/NodeHost/test/moduleLoader.test.mjs)、[VS Code 注册与代次](../Tools/VSCodeExtension/test/unit/projectFacets.test.ts)、[调试归属与重放](../Tools/VSCodeExtension/test/unit/projectDebugFacets.test.ts)、[双工程真实宿主](../Tools/VSCodeExtension/test/host/projectIsolation.cjs)、[多源分栏与定位](../Tools/VSCodeExtension/test/host/sourceReload.cjs) 和 [真实 stdio](../Tools/VisualBridgeMcp/test/stdio.test.mjs) 保存可复验的断言。

## 仓外模块与两端结果

第五领域只新增 [独立工程](../Tools/TestSupport/fixtures/ProjectModuleIsolation/Dialogue/package.json)、[锁文件](../Tools/TestSupport/fixtures/ProjectModuleIsolation/Dialogue/package-lock.json)、[构建入口](../Tools/TestSupport/fixtures/ProjectModuleIsolation/Dialogue/build.mjs)、[领域注册](../Tools/TestSupport/fixtures/ProjectModuleIsolation/Dialogue/dialogue.ts)、[台词语义与会话](../Tools/TestSupport/fixtures/ProjectModuleIsolation/Dialogue/line.ts)、[Webview](../Tools/TestSupport/fixtures/ProjectModuleIsolation/Dialogue/webview.ts)、样式、类型配置、夹具与测试接线。生产路由、VSIX 文件关联、四域和 Unity 均无 Dialogue 专用分支。

构建脚本逐一检查 27 个输入都位于仓外临时工程。SDK tgz 的 SHA-256 为 `93c8de29c6916c27a8cb9a7bd13932a4a8576c5c8e0a3ad3a13f929ca2221a55`。Dialogue 在注入求值计数器之前的 SHA-256 为 `d793dbae1b9df5cc11d724c51b7a2abef0aa92272413d4803025580f3bbd48b5`。

VS Code 与 MCP 对 `Docs/New.dialogue` 的断言一致。初次保存时 `documentId` 为 `dialogue-new`，`entryId` 为 `dialogue-new-line`，`text` 为 `Updated`，`target` 为 `dialogue-main`。空台词被拒绝。重构后 `New.dialogue` 仅改变 `target`，`Main.dialogue` 的 `documentId` 与自引用同步变为 `renamed-dialogue`，主台词仍为 `Hello`。新建和读取无错误诊断，元素 `line1` 指向主文档。

## 实际宿主截图

- [按工程区分的创建候选](Images/ModuleIsolation/creation.png) 中同名 editor 具有各自的标题和图标，Dialogue 只出现在 B。
- [旧 SDK 的 Entity](Images/ModuleIsolation/legacy.png) 使用基线的 0.1.0 工具链构建，未声明新增展示字段。当前宿主正常打开并显示字段。
- [Restricted Mode](Images/ModuleIsolation/restricted.png) 只展示静态工程信息、只读提示与可确认的文本，求值计数文件不存在。
- [Dialogue 定位](Images/ModuleIsolation/dialogue.png) 展示首条台词的选中状态和目标文档。
- Entity 编辑器的[浅色](Images/ModuleIsolation/light.png)、[深色](Images/ModuleIsolation/dark.png)、[高对比](Images/ModuleIsolation/contrast.png)截图覆盖共享表单、按钮和组件信息。高对比主题下的组件类型和添加按钮已改用成对的前景色和背景色。

## 验证与回退

PM-12 覆盖下表。首次全量测试暴露了候选 Document Type 的 Catalog 校验问题。修复后使用当前工程已授权的解析器验证候选定义，写入前再次检查代次。首次打包检查发现运行时导入 SDK 造成 Core 重复打包。两宿主改用 NodeHost 的 SDK 版本常量，经 SDK 字面量类型检查。原门禁保留。

| 验证组 | 执行内容 | 结果 |
| --- | --- | --- |
| V1 | `npm run prepare:modules`，Core、NodeHost 和扩展单测 | 退出 0。分别通过 58、88 和 468 项 |
| V2 | `npm run test --workspace @visualbridge/mcp` | 退出 0。63 项通过，1 项文件符号链接测试受 Windows `EPERM` 限制跳过。目录别名和越界测试通过 |
| V3 | `npm run check:sdk`，SDK 类型与测试，Modules 依赖、类型与测试，`npm run build:bundles`、`npm run check:targets` 及 `node ModuleSdk/scripts/check-external.mjs` | 退出 0。SDK 7 项，Modules 135 项，四域仓外构建与分发哈希一致 |
| V4 | `npm run test:vscode:host` 与全量测试中的真实宿主 | 退出 0。扩展开发宿主 104 项，Restricted Mode 11 项 |
| V5 | `npm run check`、`npm run build`、`npm test`、`npm run test:vscode:cli` | 退出 0。VSIX 已在隔离目录安装、检查和激活。119 个构建输入未包含领域实现。协议检查覆盖 16 个 Schema、4 份生成产物和 8 个 MCP 工具 |
| V5 收尾 | `codegraph sync .`、`npm run check:docs`、`git diff --check`、`git status --short` | 退出 0。文档门禁验证 59 份 Markdown、32 个公开命令、4 个自定义编辑器、4 个视图和 8 个实时 MCP 工具契约 |
| V6 | 条件未触发 | 宿主调试测试使用模拟记录。没有修改 Bridge 传输、Protocol 和 Unity 源码，也未启动 Unity |

PM-13 以 `Editors/Ui` 为单一发布源，`build:sdk` 同步入口、源码和测试，`check:sdk` 对比 10 份文件及双向集合。保留漂移检查来保护独立 npm 工程中的副本。PM-15 尚无第二个复用需求，触发条件见[自定义 UI](VisualBridgeArchitectureAuthoring.md#自定义-ui)。PM-16 已完成[五轮分发对照](WorkspaceIndexPerformance.md#13-模块分发与延迟解包评估)，保持单文件格式。

仓外安装沿用既有依赖，npm 报告 1 项中危和 3 项高危告警。本次只升级模块 SDK，未执行依赖自动修复。

回退时将两端宿主、Core 与 NodeHost、SDK、锁文件和标准模块成套还原，重新构建并验证已有工程。保留业务源文件，重新生成所有预览。模块在宿主进程内执行，工程隔离不提供进程沙箱。现有连接及录制缺少稳定工程指纹，归属不明时只保留通用记录，详见[调试边界](DebugArchitecture.md#54-多工程归属)。
