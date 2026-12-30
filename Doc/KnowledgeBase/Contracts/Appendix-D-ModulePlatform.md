# 附录 D · 模块平台契约

> 本附录描述当前三产物模块模型。

## D.1 Project File

```json visualbridge-schema=visualbridge-project.schema.json visualbridge-parser=project
{
  "projectId": "visualbridge.entity-semantics",
  "externRoot": "../VisualBridge/Generated",
  "artifacts": {
    "shared": { "entry": "shared.js", "hash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" },
    "modules": { "entry": "modules.vbmodule.js", "hash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" },
    "mcp": { "entry": "mcp.js", "hash": "sha256:0000000000000000000000000000000000000000000000000000000000000000" }
  },
  "documentRoots": ["Config", "Tables"],
  "modules": [
    {
      "id": "visualbridge.entity",
      "typeMetadata": [],
      "export": {
        "formatId": "visualbridge.entity.runtime.bytes",
        "outputRoot": "Compiled/Entity",
        "extension": ".bytes"
      }
    },
    {
      "id": "visualbridge.table",
      "typeMetadata": [],
      "options": { "tableLayout": { "nameKeyRow": 2, "dataStartRow": 3 } },
      "export": {
        "formatId": "visualbridge.table.runtime.bytes",
        "outputRoot": "Compiled/Table",
        "extension": ".bytes"
      }
    }
  ],
  "documentTypes": []
}
```

- `formatVersion` 只接受 `2`，旧版本不自动升级。
- `externRoot` 是相对于 Project File 所在 `Config/` 目录的 Artifact 根目录，解析后必须位于工程边界内。
- `artifacts.shared`、`artifacts.modules` 和 `artifacts.mcp` 分别指向 `shared.js`、`modules.vbmodule.js` 和 `mcp.js`。入口相对于 `externRoot`，Hash 必须与实际字节匹配。
- `modules` 必填且可以为空。每项的 `id` 必须与 `modules.vbmodule.js` 中的模块 manifest 一致。`typeMetadata` 引用项目提供的 metadata，`options` 的业务含义由模块处理。
- `modules[].export` 必填，包含稳定 `formatId`、相对于 `Config` 的 `outputRoot` 和带点的 `extension`。
- `documentTypes[].editor` 从本工程的最终模块注册表中解析。未注册 editor 仍可由只读 Document Shell 展示。

## D.2 三份运行时 Artifact

目标项目的 Module Builder 固定生成：

| Artifact | 内容 | 依赖 |
| --- | --- | --- |
| `shared.js` | shared-runtime manifest 和公共运行时 | 无 |
| `modules.vbmodule.js` | module-bundle manifest 和 Graph、Entity、Structured、Table 模块注册表 | `shared.js` |
| `mcp.js` | mcp-bundle manifest、MCP 工具注册表和目标项目 serializers | `shared.js`、`modules.vbmodule.js` |

Loader 先校验 `shared.js`，再校验 `modules.vbmodule.js`，MCP 请求需要时加载 `mcp.js`，并检查依赖摘要、Artifact Hash、模块 ID 和 editor 唯一性。VS Code 和 MCP 只使用同一组最终 Artifact，不从 TypeScript 源码启动运行时编译，也不通过第二个同 editor Bundle 做 overlay。

## D.3 DomainModule 与构建期扩展

当前 `DomainModule` 的公开形状是稳定 `manifest` 和 `createDocumentType`。Module SDK 导出：

```ts
export interface DomainModuleExtension {
  readonly id: string;
  readonly editor: "graph" | "entity" | "structured" | "table";
  readonly apply: (module: DomainModule) => DomainModule;
}

export function composeDomainModule(
  base: DomainModule,
  extensions?: readonly DomainModuleExtension[],
): DomainModule;
```

四个内置模块分别提供 `createGraphModule`、`createEntityModule`、`createStructuredModule` 和 `createTableModule`。目标项目在 `entries/modules.ts` 中调用这些工厂并传入扩展。组合过程按扩展 ID 排序，拒绝空 ID、重复 ID、editor 不匹配和 manifest 改写。扩展只能包装公开的 `DomainModule`、`DocumentType`、codec 或 Operation 契约。

运行时每个 editor 只有一个最终 owner。目标项目扩展必须和内置模块在构建期合成为同一个模块 Bundle。

## D.4 MCP Export 工具

领域模块的导出能力由 MCP Bundle 的 `<moduleId>.export` 工具提供。目标项目必须在 `entries/mcp.ts` 中注册内置 MCP provider，并为每个声明导出的模块提供 `ModuleExportSerializer`：

```ts
export interface ModuleExportSerializer {
  readonly moduleId: string;
  readonly version: string;
  readonly formatId: string;
  readonly extension: string;
  readonly serialize: (input: ModuleExportInput) => Promise<ModuleExportResult> | ModuleExportResult;
}
```

`ModuleExportInput` 可以包含 `document`、`catalog` 和模块 `options`。`ModuleExportResult` 返回 `bytes`、`formatId`、`extension` 和 diagnostics。预览模式只返回结果信息，正式写入经宿主注入的 Artifact Writer 完成，模块 serializer 不直接访问文件系统、VS Code 或 Unity API。

当前仓库的默认 serializer 只是 JSON 转 UTF-8 bytes 的最小实现。目标项目应替换为自己的游戏运行时格式编译器。

## D.5 构建输入与发布

目标项目接收以下发布资产：

- Module SDK
- Graph、Entity、Structured、Table 和 Shared 源码包
- Module Builder
- Protocol / Contract 资产
- 目标工程文档

目标项目自己的源码、扩展、serializer、独立 lockfile 和 `entries` 目录属于构建输入。Builder 读取 `entries/shared.ts`、`entries/modules.ts` 和 `entries/mcp.ts`，输出三份 Artifact 和 `module-build-manifest.json`。构建摘要应保存源码 Hash、扩展列表、Builder 版本、SDK 版本、Protocol 版本和三份 Artifact Hash。

## D.6 授权与安全边界

- VS Code 只有在 Workspace Trust 和本地 `file` Project Root 满足要求时才执行模块。
- Restricted Mode 不求值任何模块入口，使用只读 Shell。
- MCP 在显式启用模块后加载目标工程 Artifact，并在请求开始时重新校验入口和字节。
- Module Bundle 与宿主同进程、同权限。Bundle 构建约束不是安全沙箱。
- 运行时不从其它工程寻找同名模块，也不以加载顺序覆盖模块 owner。
