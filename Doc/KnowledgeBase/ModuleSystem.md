# 模块系统

## 1. 文档定位

VisualBridge 的领域能力（Graph、Entity、Structured、Table）以**领域模块**的形式交付。目标项目使用源码包、Module SDK 和 Module Builder，在构建期生成 `shared.js`、`modules.vbmodule.js` 和 `mcp.js` 三份 Artifact。Project File 声明三份 Artifact 的入口与 Hash，宿主在受信任的本地工作区里装载。本文说明模块开发、Project 声明、授权与装载、构建与 SDK 升级、故障定位与当前边界。

模块的调试展示通过 `debug` facet 接入（见 [`DebugArchitecture.md`](DebugArchitecture.md) §5.3）；宿主的激活期接线见 [`VSCodeHost.md`](VSCodeHost.md)；Project File 由 [`ProjectCatalogManagement.md`](ProjectCatalogManagement.md) 与 Schema 定义；Unity 侧的离线 Catalog/Compile 不受模块系统影响，见 [`UnityIntegrationManual.md`](UnityIntegrationManual.md)。

## 2. 仓库布局与依赖方向

```mermaid
flowchart LR
  Core["Source/Domain/"] --> SDK["Products/SDK/Module/<br/>@visualbridge/module-sdk"]
  SDK --> Graph["Source/Modules/Graph"]
  SDK --> Entity["Source/Modules/Entity"]
  SDK --> Structured["Source/Modules/Structured"]
  SDK --> Table["Source/Modules/Table"]
  Graph --> Bundle["Target Project Generated/*.js"]
  Entity --> Bundle
  Structured --> Bundle
  Table --> Bundle
  Bundle --> NodeHost["Source/Adapters<br/>ModuleLoader + ProjectModuleRegistry"]
  NodeHost --> Host["VS Code 每个工程的模块与 Webview 资产"]
  NodeHost --> MCP["MCP 按请求固定的工程模块"]
```

- `Source/Domain/`：与宿主无关的领域契约与公共类型；不得引用 VS Code、Webview DOM 或 Unity API。
- `SDK/Module/` 是模块 SDK 源码，`Products/SDK/Module/` 是模块作者使用的只读 SDK `.tgz`。`SDK/MCP/` 与 `Products/SDK/MCP/` 提供 MCP 公共 API。模块源码位于 `Source/Modules/`，不反向依赖宿主实现。
- `Source/Modules/`：一个**独立的 npm root**（自己的 lockfile 与 workspaces），含四个领域包与 Shared Form/Runtime；仓库构建会生成测试基线，目标项目则使用源码包和自己的 entries 生成三份 Artifact。
- `Source/Adapters/`：`ModuleLoader`（装载、校验、facet 注册）与 Project Transaction。VS Code 扩展与 MCP 共用它。
- `Source/` or `Source/Hosts/VSCode/`：仍留在宿主侧的编辑器代码，只有 `Source/UI`（`@visualbridge/editor-ui` 共享视觉层）与 `Source/Hosts/Composition`（Project 文件编辑逻辑）；`Source/` 只是保留的空占位（`.gitkeep`）；领域编辑器已随领域实现搬到 `Source/Modules/`。

依赖方向不可破坏：`Protocol → Core → 模块 / 宿主适配器`；Unity 只消费生成的协议契约，不引用 TypeScript Core。

## 3. 模块形态

当前模块 Bundle 由 `modules.vbmodule.js` 提供，导出 `module-bundle` manifest 和模块注册表。每个 `DomainModule` 暴露稳定的 `manifest` 与 `createDocumentType`，内置模块工厂是 `createGraphModule`、`createEntityModule`、`createStructuredModule` 和 `createTableModule`。

MCP Bundle 由 `mcp.js` 提供，导出 `mcp-bundle` manifest、动态工具注册表和目标项目提供的 `ModuleExportSerializer`。四个内置 MCP provider 生成 `<moduleId>.validate` 与 `<moduleId>.export` 工具。导出工具调用 serializer 返回 bytes、formatId、extension 和 diagnostics，再由宿主 Artifact Writer 写入。

目标项目扩展使用 Module SDK 导出的 `DomainModuleExtension` 和 `composeDomainModule`。扩展在构建期包装公开的 `DomainModule` 或 `DocumentType`，保持同一个模块 ID、editor 和 API 版本。运行时每个 editor 只保留一个最终 owner。

## 4. Project 声明

Project File 的 `artifacts` 是必填对象，分别声明 `shared.js`、`modules.vbmodule.js` 和 `mcp.js` 的入口与 SHA-256。`modules` 仍是必填数组，每项声明稳定 `id`、类型 metadata、可选 `options` 与 `export`：

| 字段 | 约束 |
| --- | --- |
| `id` | 稳定标识；必须与 `modules.vbmodule.js` 中的 module manifest 一致 |
| `typeMetadata` | 目标项目提供的 metadata 引用列表 |
| `options` | 可选 JSON 对象；形状由模块的 `validateOptions` 校验，宿主不理解其业务含义 |
| `export` | 必填的 `formatId`、`outputRoot` 和 `extension`，描述模块运行时导出配置 |

`documentTypes[].editor` 只是稳定 Adapter ID。未注册的 ID 仍是合法声明：宿主用通用只读 Document Shell 显示 Project、Document Type、Adapter ID、路径与源码，不提供领域编辑、Catalog 语义、Reference 或 Lifecycle。模块未加载（`untrusted` / `failed` / `disabled`）时，其 editor 回退到只读 Shell，并给出原因。只有能确认是文本时才预览源码。

内置四域的源码和默认 entries 在模块源码包中。目标项目必须在构建期将内置模块和项目扩展合成，运行时只装载目标项目自己的三份 Artifact。

`typeMetadata` 是宿主消费外部生成 metadata 的 sidecar 引用。顶层 `typeMetadata[].path` 以 Project 根为基准，模块 `typeMetadata[].path` 以 `externRoot` 为基准，因此模块 sidecar 应位于 `Generated/Meta/modules/<moduleId>`，而 Project File 只登记 `Meta/modules/<moduleId>/...`。sidecar 不进入任何 JavaScript Bundle。Catalog 则由 `documentTypes[].catalogs` 绑定，VS Code、MCP 和 Unity Compiler 都从该绑定读取同一份生成文件。

## 5. 授权与装载

这是**执行模块代码**的边界，不是沙箱：

1. **授权判据唯一**：`resolveModuleAuthorization` 要求 Workspace Trust **且** Project Root 是本地 `file` scheme；否则全部模块为 `untrusted`，不装载、不求值、不注册 facet。`VB_SKIP_MODULES=1` 走 `skipped`（工作区已信任但进程刻意跳过，便于排查），宿主与注册源必须调用**同一个**判据函数。
2. **Restricted Mode 零执行**：未信任工作区里不装载任何模块；此时领域文档以只读 Shell 打开，Project File 的模块诊断说明原因。宿主与注册源各写一份判据会造成 Remote-SSH/devcontainer 下的越权，代码注释与测试都锁住这一点。
3. **装载顺序**：路径规范化与别名检查 → 读字节并计算 SHA-256 → `vm.compileFunction` → manifest 校验 → `activate` → registration / options / editor 冲突校验。任一步失败只影响该模块，其它编辑器不受影响。
4. **状态**：`loaded`、`failed`、`untrusted`、`disabled`、`stale`。`hashMismatch` 与 `apiVersionMismatch` 归 `disabled`（文件被动过或契约版本不符，宿主拒绝执行），其余装载错误归 `failed`；`stale` 表示模块文件在已装载后发生变化、需要重新装载，宿主先标记再重建。

### 工程归属与切换

VS Code 按工程文件 URI 发布整份注册表，MCP 按已核验的工程文件绝对路径维护独立实例。业务 `projectId` 用于定位请求。`modules[]` 指定实现和选项，`documentTypes[].editor` 从本工程选取注册项。同一 bundle 可提供多个 editor。语义、Catalog、创建、控制器、定位和操作 Schema 来自同一注册项。不同工程只按内容摘要复用 Webview 静态资源。模块关闭、冲突或加载失败后，宿主不会向其他工程查找同名 editor。

VS Code 监听声明入口的新增、删除与修改。`stale` 表示磁盘与已装载内容有差异。确认前，现有会话仍绑定原版本。可以选择稍后处理，通过 `visualbridge.reloadModules` 重新加载指定工程。保存失败、仍有编辑或在途写入会延后切换。定义变化期间，新定义不能使用旧选项。成功切换后，干净面板重新绑定，旧预览需要重新生成。宿主在整份注册表可用后才发布，并释放旧 loader。迟到的准备结果只能释放自己的资源。

MCP 的启用开关为 `VISUALBRIDGE_MODULES_ENABLED`。进程启动后，工具参数无法改变授权。请求开始时按工程核验声明、入口和实际字节，同一请求固定一次解析结果。变化时下一次请求建立新实例，最后一个使用旧实例的请求结束后释放它。Provider 在独立子进程运行，有独立的授权、可执行入口和生命周期，详见 [Provider 契约](ProjectProvider.md)。

## 6. 构建与 SDK 升级

```powershell
npm run build:modules      # 生成仓库测试基线、源码包和 Module Builder
npm run prepare:modules    # 确保测试工程的三份 Artifact 存在
npm run build:bundles      # 重新生成 shared.js/modules.vbmodule.js/mcp.js
npm run check:targets      # 校验 Artifact 与源码一致（drift 即失败）
npm run build:sdk          # 生成并更新 Products/SDK/Module/*.tgz 与 Products/SDK/MCP/*.tgz
npm run check:sdk          # 校验 SDK tgz 与声明一致
npm run check:dependencies --prefix Source/Modules  # 校验 Modules 可独立拷出仓库的依赖策略
```

- `build:sdk` 用仓库自带的确定性打包器（最小 ustar writer + gzip stored 块，**不使用 `npm pack`**）产出两个 SDK `.tgz`，字节只由仓库内容决定，因此 `check:sdk` 的字节基线**跨 Node/npm/zlib 版本稳定**；`check:sdk` 重新打包后与已提交的 `Products/SDK/Module/*.tgz` 和 `Products/SDK/MCP/*.tgz` 逐字节比较。
- SDK 2.0.0 由构建工具注入 `sdkVersion`，模块自行管理 `version`。模块 manifest 的 `apiVersion` 必须等于宿主 `MODULE_API_VERSION`（当前 2）。不匹配会被 `module.apiVersionMismatch` 停用；`sdkVersion` 不一致会产生 warning 并阻止发布门禁通过。
- 模块 workspace 依赖根工程发布的 `Products/SDK/Module/*.tgz` 与声明的构建依赖。Builder 将运行时依赖合入三份 Artifact，运行期只允许求值符合 manifest 和依赖摘要的产物。
- 根级 `npm run check` 会在类型检查前调用 `npm run check:dependencies --prefix Source/Modules`，因此模块依赖策略与主仓库依赖策略同时作为发布门禁。

### 6.1 目标项目自行编译模式

目标项目使用内置模块时，正式交付模型是“源码包 + Module SDK + Module Builder”。Graph、Entity、Structured、Table 以及 Shared UI/Form 的源码作为目标项目的构建输入，由目标项目自己的 Node 工具链编译为 `shared.js`、`modules.vbmodule.js` 和 `mcp.js`。仓库内的 `Products/Modules/` 继续用于仓库测试和迁移基线，不作为目标项目的规范输入。

项目扩展必须在构建期合入对应的内置模块。最终 Bundle 对每个 `editor` 只保留一个 owner，运行时不通过第二个 Bundle 做 overlay，也不由 ModuleLoader 编译 TypeScript。VS Code 与 MCP 继续通过 `Source/Adapters` 的 ModuleLoader 装载同一份目标项目最终 Bundle。

可交付的 Builder 必须脱离 VisualBridge monorepo 的相对路径工作，校验源码包、SDK、Protocol、Module API、扩展点版本和输入 Hash，并输出确定性的三份 Artifact、SHA-256 与构建摘要。目标项目的 Project File 声明三份 Artifact 入口和 Hash，源码和构建配置由独立的模块锁文件管理。完整边界见 [目标项目模块编译架构](TargetProjectModuleBuildArchitecture.md)。

## 7. 故障定位

模块问题有两条可观察通道：

1. **Output 通道 `VisualBridge`**：宿主写入 `[modules] ...` 日志（工程装载、信任变化、模块准备失败、关闭与释放、重复 Create 等）；模块自己的 `host.log()` 也进这里。排障顺序建议：先看 Output，再看 Project File 上的诊断。
2. **Problems**：模块诊断合并进 Project File 的 `visualbridge-project` 诊断集合，定位到 `artifacts.*`、`modules[i]`、`modules[i].export` 或 `modules[i].options`。一条模块失败不会阻断其它模块，也不会阻断只读 Shell。

常见症状与判据：

| 症状 | 先查什么 |
| --- | --- |
| 打开文档只显示只读 Shell，提示需要信任工作区 | Workspace Trust 是否授予、Project Root 是否本地 `file` scheme；`VB_SKIP_MODULES` 是否被设置 |
| `artifacts.*` 报入口或 hash 错误 | 三份 Artifact 是否存在、入口是否位于 `externRoot` 内、声明的 SHA-256 是否与实际字节一致 |
| `modules[]` 与 `modules.vbmodule.js` 不一致 | Project 的模块 ID 是否与 module-bundle manifest 完整匹配，editor 是否重复 |
| `modules[i].options` 报错 | 模块自己的 options 校验诊断，以及 `modules[i].export` 的 formatId、outputRoot 和 extension |
| MCP 导出提示 serializer 缺失 | `mcp.js` 是否导出了匹配 module ID 的 `ModuleExportSerializer`，`entries/mcp.ts` 是否注册了 provider 和 serializers |
| 三份 Artifact 之间依赖摘要不一致 | 重新运行同一 Builder，更新 `artifacts` 中的入口和 SHA-256 |

常见错误包括 Artifact 缺失、SHA-256 不匹配、manifest kind 错误、模块 ID/editor 重复、Project modules 集合与 Bundle 清单不一致、serializer 缺失和导出写入路径越界。错误会隔离当前工程或当前工具调用，不会让宿主从其它工程寻找同名模块。

## 8. 已知限制与边界

本节条目都是模块平台的**既定边界**（归属：模块平台设计本身，不是待办任务）；每条给出边界、原因与用户可见后果。模块级故障的定位与错误码见 §7。

1. **模块不做沙箱**：模块在扩展宿主进程内执行，与宿主同特权；`require` 只放行 Node 内置模块是**打包约定**，不是安全边界（`process`、`global`、动态 `import()` 仍按 Node 语义可用）。宿主不把原始字节交给模块是接口约定，不是隔离。只能装载已经审查的工程模块。
2. **共享 UI** 以 `Source/UI` 为发布源。`npm run build:sdk` 同步模块侧入口、源码和测试，保留两套清单与 tsconfig。`npm run check:sdk` 检查双向文件集合和字节，防止仓外模块使用过期副本。
3. **只读与授权** 在 Restricted Mode 下只显示静态信息。授予 Trust 后宿主重新解析工程，已打开的只读壳可切换为领域编辑器。
4. **editor 归属按状态优先级**：同一 editor 被多个**已加载**模块声明时，loader 把后声明者判 `disabled` 并报 `module.editorConflict`，同一 editor 只有一个可用 owner；宿主组装归属时**已加载模块优先**于 failed/disabled/untrusted 的同名声明，因此先声明但失败的模块不会遮蔽后面真正可用的模块，失败的那一方回退只读 Shell 并给出原因。
5. **模块 options 的校验归模块**：宿主只保证它是 JSON 对象并转发给 `validateOptions`；没有 `validateOptions` 的模块，`options` 写错不会报错，只会在运行期表现为默认行为。
6. **仓外构建** 使用已发布的 SDK tgz、独立 lockfile 和声明依赖。运行 `node Tools/ModulePackaging/scripts/build.mjs --check` 可复验四域。第五领域的独立示例见 [Dialogue 构建入口](../../Tests/Integration/file-project-runtime.test.ts)。
7. **发行边界** 目标项目使用本地三份 Artifact。更新任一 Artifact 后，必须同步更新 `artifacts` 中对应的 SHA-256。三份 Artifact 的依赖和 Hash 记录见 [性能评估](WorkspaceIndexPerformance.md#artifact-依赖索引)。

## Runtime Config CLI 迁移状态

当前工程运行时配置导出由 MCP Host、MCP Bundle 的 `export` 工具和目标项目注入的 `ModuleExportSerializer` 协作完成。工程使用 `Config` 与 `VisualBridge` 两层布局。`Config/VisualBridge.vbproject` 通过 `externRoot` 定位三份运行时 Artifact。每个模块声明 `formatId`、`outputRoot` 和 `extension`，其中 `outputRoot` 相对 `Config` 且不能越界。

共享类型 metadata 位于 `VisualBridge/Meta/types`，模块 metadata 位于 `VisualBridge/Generated/Meta/modules/<moduleId>`，bundle 位于 `VisualBridge/Generated`。顶层 `typeMetadata` 以工程根为基准，`modules[].typeMetadata[].path` 相对于 `externRoot` 解析。metadata 不进入 bundle。Table 导出以完整 `TableDocument` 语义处理 CSV family 和完整 XLSX 工作簿，并保留 partition、row key、dedup policy 与顺序。

VS Code 监听工程声明的 `externRoot`。默认静默窗口为 10 秒，也可配置为 30 秒。事件持续到来会持续延期，系统不设置最大等待时间。稳定快照需要两次文件清单、大小和 hash 一致。校验失败时保留最后一个有效 generation，状态标记为 invalid，暂停依赖新 metadata 的写入。

Unity Compiler 只消费项目提供的 Catalog、外置 metadata 和 CLI 产物。它不读取模块源码或 C# 程序集来生成 Catalog。缺失、越界、namespace 不匹配或 sourceHash 无效的 metadata 会 fail-closed，宿主保留上一次有效模块 generation。

## 三产物运行时契约（T0）

模块工程统一生成 `Generated/shared.js`、`Generated/modules.vbmodule.js` 和 `Generated/mcp.js`。Project File 通过顶层 `artifacts.shared`、`artifacts.modules` 和 `artifacts.mcp` 声明入口与 SHA-256。`modules[]` 只保存模块 ID、类型元数据、选项和导出配置，不再保存 Bundle 入口或 Bundle Hash。

`shared.js` 导出 `shared-runtime` 清单，`modules.vbmodule.js` 导出 `module-bundle` 清单和四域模块注册表，`mcp.js` 导出 `mcp-bundle` 清单、动态工具描述和目标工程序列化器。Loader 先校验 shared，再校验 modules，MCP 产物按需校验两个依赖摘要。

## Loader 验收

Loader 必须覆盖三份 Artifact 的缺失、损坏、Hash 错配、Manifest kind 错误、依赖摘要错配、重复模块 ID/editor 与 Project modules 集合冲突。相同工程路径和摘要只执行一次求值。
