# 附录 D · 模块平台契约（固化自草案 M）

> 本附录是模块体系（Project 格式、bundle、注册契约、授权、构建）的**唯一依据**。

## D.1 Project File

```text
{
  "formatVersion": 2,
  "projectId": "visualbridge.entity-semantics",
  "documentRoots": ["Config", "Tables"],
  "modules": [
    { "id": "visualbridge.entity", "entry": "Generated/modules.vbmodule.js" },
    { "id": "visualbridge.table", "entry": "Generated/modules.vbmodule.js",
      "options": { "tableLayout": { "nameKeyRow": 2, "dataStartRow": 3 } } }
  ],
  "documentTypes": [
    { "id": "hero-config", "editor": "entity",
      "include": ["Config/Entities/**/*.herojson"], "exclude": [],
      "catalogs": ["Catalog/Common.vbentitycatalog"] }
  ],
  "providers": []
}
```

- `formatVersion` 只接受 `2`；`1` 报 `project.formatVersionUnsupported`，**不自动升级**。
- `modules` 必填（可为空数组）；`id` 在 Project 内唯一且必须等于 bundle 的 `manifest.id`；内置 id 固定为 `visualbridge.graph|entity|structured|table`，editor id 仍是 `graph|entity|structured|table`。
- `externRoot`：可选的模块产物根目录，相对于 Project File，可使用 `..` 指向工作区内独立工具目录；未声明时为 `.`。
- `entry`：相对于 `externRoot` 的规范化路径，使用 `/` 分隔、无 `.`/`..` 段，真实路径不越界且非符号链接别名，后缀必须 `.vbmodule.js`。
- `options`：可选 JSON 对象；Core 只校验是对象，内容由模块 `validateOptions` 校验，诊断定位到 `modules[i].options`。
- `hash`：可选 `sha256:<hex>`；声明后加载时比对，不符报 `module.hashMismatch` 并停用；省略则只记录。
- 两段校验：Core 只校验结构；模块加载后宿主再检查每个 `documentTypes[].editor` 恰好由一个已加载模块提供。多个模块声明同一 editor/分类 → 按 `modules` 顺序保留第一个，其余 `module.editorConflict` 并停用。
- Project Operation：`addModule` / `upsertModule` / `removeModule` / `moveModule` / `setModuleOptions`；不提供 rename（id 必须与 manifest 一致）；`setTableLayout`/`clearTableLayout` 删除。
- `tableLayout` 语义不变（`nameKeyRow ≥ 1`、`dataStartRow > nameKeyRow`），位置移到 `visualbridge.table` 的 `options.tableLayout`，校验移到 Table 模块。

### D.1.1 工程注册表与运行期校验

VS Code 按工程文件 URI、MCP 按已验证的工程文件绝对路径持有独立的 `ProjectModuleRegistry`。业务 `projectId` 用于协议定位。每次装载使用独立的 `ModuleLoader`、注册对象、选项副本与会话工厂。注册表的 `resolveEditor` / `listEditors` / `resolveReferenceKind` 返回模块 ID、editor、实际 SHA-256、选项、完整 editor 注册项与本次装载代次。查询失败只读本工程诊断。工程间可复用相同哈希的只读资源。

每个模块先验证 manifest，再调用 `activate`，校验全部 editor 与选项，最后一次性认领 editor、`semantic.references` 和调试分类。同工程冲突保留声明顺序中首个成功者，后者整体停用，引用类型冲突为 `module.referenceKindConflict`。跨工程允许同名。无效注册报 `module.registrationInvalid`，诊断指向具体字段，例如 `modules[0].editors[0].semantic.parseText`。注册时不创建控制器。校验失败、被替代的异步结果和工程关闭均释放对应注册项，重复释放幂等。

| editor 成员 | 校验或迁移方式 |
| --- | --- |
| `semantic` | 按 Core `DocumentFacet` 实现公共语义、引用和生命周期方法以及 `renderSources`。原独立 codec 迁入该对象。`storage: "text"` 需要 `parseText`，`storage: "sources"` 需要 `planSources` 与 `parseSources`。 |
| `catalog` | 如有 Catalog，实现 `editor`、`extensions`、`parse`、`build`、`createRegistry`、`definitions` 和 `registryDefinitions`。将早期的 `adapter` 方法迁到 facet 上。 |
| `create` | 原 `choices/render` 改为 `prepare` 与 `createDocument`。 |
| `session` | 必须用 `createController` 工厂。将原有 `state/handle` 放在工厂返回的独立控制器上。 |
| `webview` | 必须提供 `webviewTitle` 和存在于 bundle 的 `webviews` 中的资源键。 |
| `reveal` | 若声明定位，需提供 `messageType`、`resultMessageType`、`readTarget` 与 `createMailbox`。 |

上述早期形状在真实宿主中无法完成相关调用。SDK 0.1.0 的标准工厂和四域 bundle 仍受支持。仅装载过、未能创建会话的试验模块需按表迁移后重建。

### D.1.2 模块侧 UI 发布

`Source/UI` 是共享 UI 的源码维护位置。`npm run build:sdk` 将入口 `index.ts`、`src/` 与 `test/` 发布到 `Source/Modules/Shared/Ui`。`npm run check:sdk` 校验双向文件集合和内容字节。两个 npm 工程各自维护包清单和 TypeScript 配置。若目标多出文件，脚本会提示人工确认归属，避免自动删除本地改动。

领域 Webview 引用模块工程内部的 `@visualbridge/editor-ui` 和 `@visualbridge/form-editor`。发布后独立复制 `Source/Modules/` 即可安装和构建，运行时不依赖主仓源码。

## D.2 Bundle

```js
module.exports = {
  manifest: { id: "visualbridge.graph", version: "0.1.0", apiVersion: 1,
              sdkVersion: "0.2.0", editors: ["graph"] },
  activate(host) { /* 返回 ModuleRegistration */ },
  webviews: { graph: { script: "<IIFE 文本>", style: "<CSS 文本>" } },
};
```

- 只允许 `require` Node 内置（`module.isBuiltin`）；其余依赖全部打进文件；发布构建不带 source map。
- 构建：先用 esbuild 打 Webview（`iife` + CSS，`platform: browser`、`target: es2022`、`minify`），再打宿主入口（`platform: node`、`format: cjs`、`target: node22`、`bundle: true`），把前者作为字符串注入虚拟模块；最后校验可求值、manifest 合法、无非内置 require。
- 装载：读字节 → SHA-256 → `vm.compileFunction(code, ["module","exports","require"], { filename })`，`require` 只放行内置；**这不是沙箱**，模块与宿主同权限、同进程。
- 状态：`loaded` / `failed` / `untrusted` / `disabled` / `stale`。失败只影响该模块提供的 editor（回退只读 Shell）。
- 错误码：`module.invalidPath` / `module.entryAlias` / `module.notFound` / `module.hashMismatch` / `module.loadFailed` / `module.manifestInvalid` / `module.idMismatch` / `module.apiVersionMismatch` / `module.activateFailed` / `module.registrationInvalid` / `module.editorConflict` / `module.referenceKindConflict` / `module.optionsInvalid` / `module.untrusted` / `module.disabled` / `module.callFailed`。
- `apiVersion` 必须等于 `MODULE_API_VERSION`（当前 1），不兼容时停用且不调用 `activate`。`version` 由模块提供，仅用于展示。`sdkVersion` 由 `buildModule` 写入，等于构建工具的 `MODULE_SDK_VERSION`。与宿主 SDK 不同产生 `module.sdkVersionMismatch` 警告，旧包未声明该字段时正常加载。

### D.2.1 目标项目构建输入

目标项目使用内置模块时，Graph、Entity、Structured、Table 与 Shared UI/Form 的源码作为目标项目构建输入。目标项目使用版本化 Module SDK 和可独立运行的 Module Builder，在构建期将内置实现与项目扩展合成为最终 Bundle。运行时仍只加载本节定义的单个 `.vbmodule.js`，不读取 TypeScript 源码，不由 ModuleLoader 编译，也不通过第二个同 `editor` Bundle 做 overlay。

仓库内生成的 `Products/Modules/*.vbmodule.js` 可以作为测试和迁移基线。目标项目的规范运行时输入是自己的构建输出，Project File 的 `modules[].entry` 和可选 `hash` 必须指向该输出。最终 Bundle 的 manifest、`apiVersion`、外部依赖限制、SHA-256 校验和释放语义保持本节不变。

## D.3 注册契约

```ts
export const MODULE_API_VERSION = 1;

export interface ModuleBundle {
  readonly manifest: ModuleManifest;
  activate(host: ModuleHost): ModuleRegistration | Promise<ModuleRegistration>;
  readonly webviews: Readonly<Record<string, { readonly script: string; readonly style: string }>>;
}

export interface ModuleRegistration {
  readonly editors: readonly EditorRegistration[];
  validateOptions?(options: JsonObject | undefined): readonly DocumentDiagnostic[];
  dispose?(): void;
}

export interface EditorRegistration<TDocument = unknown, TRegistry = unknown> {
  readonly editor: string;
  readonly semantic: DocumentFacet<TDocument, TRegistry>;
  readonly catalog?: CatalogFacet<CatalogWithSource, TRegistry>;
  readonly create?: CreateFacet<CreateFacetInput>;
  readonly session: ModuleSessionFactory;
  readonly presentation?: { readonly displayName?: string; readonly icon?: string; readonly createTitle?: string };
  readonly webview: string;
  readonly webviewTitle: string;
  readonly reveal?: { readonly messageType: string; readonly resultMessageType: string;
                      readTarget(location: ReferenceLocation): JsonValue | undefined;
                      createMailbox(): RevealMailbox };
  readonly mcp?: McpFacet<TDocument, TRegistry>;
  readonly operationSchema?: JsonObject;
  readonly debug?: DebugFacet;
}
```

上例列出宿主实际使用的注册成员。完整类型见 [SDK 入口](../../../Source/Domain/src/module.ts)。

| 成员 | 职责 |
| --- | --- |
| `semantic` | `describe`、`validate`、`applyOperations`、`collectReferences`、`replaceReferenceValues` 以及稳定身份的收集、重映射和删除。两项操作校验钩子见 D.3.1。 |
| `semantic.references` | 列出 `{ kind, createProvider(loadReferenceData), rename?, deleteTarget? }`。无引用类型时填空数组。引用数据由解析结果的 `referenceData` 提供，按工程及 editor 分开收集。 |
| `catalog` | 宿主读取并缓存源文件，调用模块解析、建表、枚举定义以及可选的绑定检查。 |
| `create` | 准备问题并生成文档数据。Quick Pick、路径选择与写入由宿主负责。 |
| `presentation` | 可选显示名、主题图标 ID 和创建标题，仅在授权并装载后读取。创建能力由 `create` 决定。 |
| `session` | 打开文档时由工厂构造会话控制器。 |
| `reveal` | 模块将 `ReferenceLocation` 解释为元素目标，信箱在面板就绪后交付，消息名由模块提供。 |
| `mcp` | 分别实现 `queryCatalog(registry, request)` 和 `queryDocument(mode, document, request, context)`，MCP 只为同时具备 Catalog 与查询能力的 editor 提供语义工具。 |
| `operationSchema` | 由 `visualbridge_project` 返回本工程该 editor 的操作 JSON Schema。 |
| `debug` | 通过分类声明记录消费能力，详见 D.4。 |

`TDocument` 必须是纯 JSON，宿主会将它作为 Provider Validator 的 `content` 发送。`activate(host)` 接收日志和本模块的 `project` 视图，含工程 ID、匹配的 Document Type 及选项副本。默认激活时新注册表尚未发布，`catalogs.get` 返回 `undefined`，`references.search/resolve` 返回空列表。实际文档能力通过对应的 facet 上下文和会话宿主提供。模块接口不提供 `vscode` 或直接写入能力，写回经 `WorkspaceEdit` 或 NodeHost Project Transaction 完成。

### D.3.1 `semantic` facet 的两个可选钩子（B4 扩展，§8-400 已裁决接受）

```ts
guardOperations?(
  document: TDocument,
  operations: unknown,
  context: DocumentFacetContext<TRegistry>,
): readonly DocumentDiagnostic[];

validateTransition?(
  before: TDocument,
  after: TDocument,
  context: DocumentFacetContext<TRegistry>,
): readonly DocumentDiagnostic[];
```

- **定位**：二者是 `semantic`（Core `DocumentFacet`）上的**可选**成员，不引入新 facet；未实现与"恒放行"等价。`DocumentFacetContext` 与同 facet 其它方法同源（只读宿主视图，无文件访问、无写入）。
- **调用时机**：唯一消费点是宿主应用 Operations 的编排，顺序固定为
  `解析文档 → guardOperations（整批预检）→ applyOperations → validateTransition(before, after) → Reference 变更校验 → 渲染 → Provider 校验`。
  任一钩子返回**非空**诊断数组即整批拒绝，不渲染、不写盘；只有空数组才继续下一段。
- **为什么是两个钩子而不是一个**：`guardOperations` 只看当前文档 + 操作本身，用来拒绝"这类操作必须走别的工具"（例如稳定 id 改名必须走 `visualbridge_refactor_reference`），不需要 `after`；`validateTransition` 比较前后文档，用来兜住"同一次 apply 内目标消失"这类**只能由前后比较得出**的同文档不变量。Reference Provider 解析目标时读的是**写入前**的字节，拦不住这一类。
- **失败如何映射到错误码**：钩子返回的是 `DocumentDiagnostic[]`（`severity: "error"` + 领域诊断码 + 可定位的 `path`）。宿主把它变成 Operation 批次结果 `status: "invalid"` 并**原样**回传 `diagnostics[]`（MCP `visualbridge_apply_operations` 的结构化输出）；**不映射成 `module.*` 错误码**——那是文档语义错误，而 `module.*` 只描述 bundle 的发现/装载/授权。`path` 约定：整批策略用 `operations[i].type`，不变量用领域元素路径。钩子**抛错**属**模块缺陷**（附录 D.2 的 `module.callFailed`）：宿主不吞错，也不落 `internal`——`internal` 只留给宿主自身的 bug，否则"第三方模块有 bug"会被误报成"VisualBridge 有 bug"。因此宿主对**每一处模块代码调用**（`parseText`/`parseSources`/`validate`/`collectReferences`/`planSources`/`guardOperations`/`applyOperations`/`validateTransition`/`renderSources`，以及 `mcp.queryCatalog`/`mcp.queryDocument`）统一包裹：抛错 → `module.callFailed`，message 带模块 id、钩子名与原始 message（`details = { moduleId, operation, message }`）；宿主已给出的稳定错误码（如 `request.invalidSelector`）原样透传。`module.callFailed` 因此进入 MCP 公开错误清单（`Source/Contracts/contract-manifest.json` 的 `errors.mcpPublic`），与其它 `module.*` 码不同——后者只出现在 `modules[].diagnostics[]`。
- **四个领域 facet 的实现语义**：

| editor | `guardOperations` | `validateTransition` |
| --- | --- | --- |
| graph | 对 `graph.renameElement` 报 `lifecycle.required`（稳定元素 id 改名必须走 Refactor）；元素删除不设守卫 | 用前后文档 + Catalog Registry 找仍指向已删元素的悬空引用 |
| entity | 对 `entity.renameComponent` 报 `lifecycle.required`；组件删除不设守卫（组件没有跨文件引用语义） | 用前后文档 + Catalog Registry 找悬空的组件引用 |
| table | 仅当 `table.setCell` 命中该分表定义里的 **key 列**时报 `lifecycle.required`；行删除不设守卫；无 Registry 或未配置 `tableLayout` 时恒放行（不误伤） | 未实现：key 列变更已被 guard 挡到 Refactor 路径，行删除不产生同文档不变量 |
| structured | 未实现 | 未实现（配置文档没有稳定身份，也没有跨文档引用） |

### D.3.2 SDK 是模块唯一的类型与运行时来源

模块对平台的依赖统一通过 `@visualbridge/module-sdk`。SDK 0.2.0 明列四域与 Shared 实际消费的 45 个 Core 类型，涵盖 Catalog、Document、Field、Reference、Project 和会话。运行函数及常量保留既有显式导出，例如 `canonicalJsonStringify`、`parseProjectFile`、`ReferenceService` 与 `validateFieldValue`。API 1 同时保留原有 Core 与 Protocol 类型通配再导出以兼容旧模块。

本版新增根入口 `MODULE_SDK_VERSION`、`EditorPresentation`，以及 `EditorRegistration.presentation`、`DebugFacet.connectOnOpen` 和构建结果 `inputs`，没有删除导出。删除已承诺类型、运行函数或不兼容地修改注册结构时须升级 API 并提供迁移指引。

打包器将 Core 的 JS、声明和 Protocol 声明复制到 SDK，随包源码及发布产物的引用均改为包内路径。运行 `node Tools/ModulePackaging/scripts/build.mjs --check` 在仓外执行独立安装、类型检查与四域构建，核验 TypeScript 和 esbuild 的输入路径。

## D.4 调试 facet

```ts
export interface DebugFacet {
  readonly categories: readonly string[];
  onRecord(record: DebugRecord, context: EditorContext<unknown>): DebugRenderUpdate | undefined;
  readonly windowTitle?: string;
  readonly connectOnOpen?: boolean;
}

export interface DebugRecord {
  readonly kind?: "event" | "queryResult";
  readonly seq: number;
  readonly sessionId: string;
  readonly instanceId: string;
  readonly category: string;
  readonly frame: number;
  readonly method: string;
  readonly params: Readonly<Record<string, JsonValue>>;
  readonly wireBytes: number;
  readonly at: number;
}
```

- 宿主拥有数据面（接收、按契约解码、实例存储、回放、录制）；模块只消费 `DebugRecord`、返回渲染增量，**拿不到原始字节**。
- 记录先按所属工程限定消费者，再按分类、文档投递。缺少工程身份时保留诊断。同工程内重复认领按 `modules` 顺序保留首个成功模块，其余报 `module.editorConflict`。
- `debug.connectOnOpen` 请求宿主在打开文档时连接 Runtime，宿主负责授权、去重、提示与释放。
- `onRecord` 抛错 → 捕获、计数、日志，该分类回退 `GenericDebugConsumer`，不影响其他分类。
- `DebugRecord` / `DebugRenderUpdate` 属于公开契约，发布后形状不可随意改（跨 `apiVersion` 兼容不在本次范围）。

## D.5 会话控制器与 effect

```ts
export interface ModuleSessionController {
  state(document: ModuleSessionDocument, host: ModuleSessionHost): JsonValue | Promise<JsonValue>;
  handle(message: ModuleSessionMessage, document: ModuleSessionDocument,
         host: ModuleSessionHost): Promise<readonly ModuleSessionEffect[]>;
  checkOperations?(operations: unknown): string | undefined;
  dispose?(): void;
}
```

- 查询走 `ModuleSessionHost`，状态变化用 effect 返回，宿主按序执行。完整定义见 [Core 会话契约](../../../Source/Domain/src/module.ts)。
- `apply` 的 `operations` 为文本替换 `{ kind: "text", text }` 或多源文档 `{ kind: "sources", document }`。宿主检查修订号后应用 `WorkspaceEdit` 或 Custom Document 更新，陈旧请求整批拒绝。
- 控制器不得导入 `vscode`，必须能在假宿主下测试。宿主先处理握手、引用桥与调试窗口消息。

## D.6 授权与工程布局

| 宿主 | 条件 | 未授权 |
| --- | --- | --- |
| VS Code | Workspace 已信任且 Project Root 是本地 `file` scheme | 不加载模块，文档走只读 Shell 并说明；`onDidGrantWorkspaceTrust` 后自动加载 |
| MCP | `VISUALBRIDGE_MODULES_ENABLED=1`（只接受 `0`/未设置/`1`）且 entry 真实路径在 `VISUALBRIDGE_WORKSPACE` 内 | 领域请求返回 `document.editorUnsupported` + `reason: modulesDisabled`；`visualbridge_project` 正常返回并标注状态 |

- 授权只在宿主启动或 Trust 变化时读取；Tool 参数不能提权；模块授权与 Provider 授权相互独立。

`Source/Modules/` 是根 monorepo 的四域模块 workspace，`Source/Modules/Shared/Form` 等包由根工作区直接构建。bundle 由 `npm run build:modules` 生成到 `Products/Modules`。模块 SDK 和 MCP SDK 分别由 `SDK/Module`、`SDK/MCP` 生成到 `Products/SDK/Module`、`Products/SDK/MCP`，`check:sdk` 执行两个归档的字节校验和独立消费者检查。

Webview 资源：解到 `context.globalStorageUri/modules/<sha256>/<key>.js|.css`，设为 `localResourceRoots`；HTML 由宿主统一生成（`<div id="root" data-project-id data-document-type data-relative-path>` + nonce + 样式链接），CSP 固定为四个领域编辑器并集：

```text
default-src 'none'; img-src ${cspSource} data:; style-src ${cspSource} 'unsafe-inline'; script-src 'nonce-…'
```

模块只能提供脚本、样式与标题，不能改 CSP；激活时清理无人引用的旧 hash 目录。
