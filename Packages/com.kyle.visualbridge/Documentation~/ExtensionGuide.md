# 使用与扩展指南

本文说明目标工程如何在 VisualBridge 的边界内增加项目内容。扩展分为 Unity 侧 C# Metadata、Authoring/Catalog 输入和 TypeScript 模块构建三类。三类输入由不同工具维护，不能用 Unity Package 里的某一类输入替代另一类输入。

## 1. 先确定扩展归属

| 需求 | 放置位置 | 由谁生成或校验 |
| --- | --- | --- |
| 给 Structured 或 Entity 增加项目类型、字段和稳定 ID | 游戏程序集中的 C# Metadata，由 Metadata CLI 生成并校验 Catalog | Unity Package 读取外部 Catalog，迁移期只检查 Catalog source 状态 |
| 增加 Graph 节点、端口、Table 列或默认值 | 项目 Authoring 工具生成对应 Catalog | Unity、VS Code 和 MCP 共同读取 Catalog |
| 增加文档格式、操作或编辑器行为 | 目标项目的模块源码和 Module SDK 扩展点 | Module Builder 在构建期合成最终 Bundle |
| 观察游戏侧 Graph 执行 | 游戏侧调用 `VisualBridgeGraphExecutionCapture` 的适配器 | Runtime 调试通道发送事件 |
| 增加独立 MCP Host 或 Transport | 目标项目自己的 Node 工具和 MCP SDK | 目标项目负责进程生命周期与授权 |

Unity Package 不生成 Catalog，也不在 Unity C# 程序集中编译 TypeScript。运行时和 VS Code 只装载已经生成并校验的 Catalog、编译产物和模块 Bundle。

## 2. 增加 C# Metadata

Structured 和 Entity 的类型必须有稳定的 Catalog ID 和字段 ID。下面的示例只声明类型和字段，Catalog 文件仍由项目自己的 Authoring 流程生成并提交：

```csharp
[assembly: VisualBridgeStructuredCatalog("game.settings", "Game Settings")]

[VisualBridgeStructuredConfig("game.settings", "game.rules", "Game Rules")]
public sealed class GameRules
{
    [VisualBridgeField("maxPlayers", "Max Players", Order = 0,
        DefaultJson = "5", Editor = VisualBridgeEditorKind.Number,
        Integer = true, Min = 1, Max = 10)]
    public int MaxPlayers;
}
```

Metadata CLI 使用 `Config/VisualBridge.metadata.json` 扫描程序集并生成 `Config/Catalog`、共享 `.vbtypes.json` 与模块 sidecar。`Config/VisualBridge.vbproject` 的 `documentTypes[].catalogs` 绑定这些 Catalog，`externRoot` 解析三份 Bundle 和 `modules[].typeMetadata`。旧版 Profile 的 `catalogExports[]` 只保留兼容读取，不再驱动 Compiler 反射。删除或修改 Catalog、metadata 或 Bundle 时，VS Code、MCP 与 Unity Compiler 都 fail-closed，修正外部生成物后再执行 Check。

Graph 和 Table 的类型、节点、端口、列、分区和重复键策略来自 Catalog。不要尝试通过 C# Metadata 绕过 Graph 或 Table Catalog，也不要让 Unity Compiler 临时生成 Catalog。

## 3. 增加 Authoring 文档类型

Authoring Project 是 `Config/VisualBridge.vbproject`。新增文档类型时需要同时完成以下工作：

1. 在项目提供的 Catalog 中声明稳定的 `documentTypeId` 和领域类型。
2. 在 Project File 的 `documentTypes[]` 中登记文档根、扩展名和 Catalog 绑定。
3. 确认 `externRoot` 下的模块 Bundle 已提供对应 editor 的 `createDocumentType`。
4. 在 VS Code 中打开文档，先解决所有 error 级诊断，再运行 Unity Compiler Generate。

文档源文件和 Catalog 是项目的权威输入。`Library/VisualBridge/Compiled` 里的 JSON、Source Mapping 和 manifest 都是派生产物，可以删除后重建。

## 4. 扩展领域模块

项目扩展在构建期合入 Graph、Entity、Structured 或 Table 的单一模块 owner。运行时要求每个 `editor` 只有一个最终 owner，第二个同 `editor` 的 Bundle 会产生冲突。扩展代码也不应直接导入内置模块未公开的内部文件。

Module SDK 导出 `DomainModuleExtension` 和 `composeDomainModule`。四个领域模块分别导出 `createGraphModule`、`createEntityModule`、`createStructuredModule` 和 `createTableModule`，它们接收扩展列表并返回组合后的 `DomainModule`。目标项目的 `entries/modules.ts` 应导出合成后的 `modules` 数组：

```ts
import type { DomainModuleExtension } from "@visualbridge/module-sdk";
import { createGraphModule } from "@visualbridge/graph-module";

const gameGraphExtension: DomainModuleExtension = {
  id: "game.graph.documents",
  editor: "graph",
  apply(module) {
    return {
      ...module,
      createDocumentType(documentTypeId, catalogs = []) {
        const type = module.createDocumentType(documentTypeId, catalogs);
        // 在这里包装公开的 DocumentType，增加项目自己的 codec 或 Operation 守卫。
        return type;
      },
    };
  },
};

export const modules = [
  createGraphModule([gameGraphExtension]),
];
```

组合规则是确定性的：扩展按 `id` 排序，空 ID、重复 ID、editor 不匹配或改写模块 `manifest` 都会使构建失败。扩展必须保持 `id`、`editor` 和 `apiVersion` 不变，只通过公开的 `DomainModule` 与 `DocumentType` 契约增加行为。未在 Module SDK 导出的内部 codec、状态和 Webview 实现不属于扩展 API。

### 导出格式扩展

领域模块的导出工具由目标工程的 `entries/mcp.ts` 注册。每个声明导出的模块必须提供一个 `ModuleExportSerializer`，把文档、Catalog 和模块 options 编译成目标项目运行时需要的字节。内置的 `<moduleId>.export` 工具负责预览、调用 serializer 和通过宿主 Artifact Writer 写入工程目录。

```ts
import type { ModuleExportSerializer } from "@visualbridge/module-runtime";

const graphSerializer: ModuleExportSerializer = {
  moduleId: "visualbridge.graph",
  version: "game-1.0.0",
  formatId: "game.graph.runtime.v1",
  extension: ".graphbin",
  serialize: ({ document, catalog, options }) => ({
    formatId: "game.graph.runtime.v1",
    extension: ".graphbin",
    bytes: compileGraphForGame(document, catalog, options),
    diagnostics: [],
  }),
};

export const serializers = [graphSerializer];
```

`entries/mcp.ts` 还要注册需要的内置 MCP provider，并导出 `serializers`。Builder 会检查每个模块都有匹配的 serializer。serializer 只能通过公开契约访问输入，不直接访问 VS Code、Unity 或宿主文件系统。

### 三产物构建目录

Module Builder 的 `sourceRoot` 必须包含已解包的源码包 `Source/` 目录、目标项目自己的序列化器源码和 `entries/` 目录。例如：

```text
VisualBridge/
├─ Source/
│  ├─ Contracts/
│  ├─ Domain/
│  ├─ Modules/
│  └─ Project/Serialization/
├─ entries/
│  ├─ shared.ts
│  ├─ modules.ts
│  ├─ mcp.ts
│  └─ serializers.ts
├─ Tools/
├─ MCP/
└─ Generated/
```

在目标工程的 Node 工具目录运行 Builder：

```powershell
node .\node_modules\@visualbridge\module-builder\scripts\build.mjs `
  --source-root .\VisualBridge `
  --entry-root .\VisualBridge\entries `
  --output .\VisualBridge\Generated `
  --no-distribute
```

Builder 会生成 `shared.js`、`modules.vbmodule.js`、`mcp.js` 和 `module-build-manifest.json`。把 `Config/VisualBridge.vbproject` 的 `externRoot` 指向 `../VisualBridge/Generated`，在顶层 `artifacts` 中记录三份产物的入口和 SHA-256，在 `modules[]` 中记录模块 ID、类型 metadata、options 以及 `export.formatId`、`export.outputRoot` 和 `export.extension`。发布或 CI 应保存 Builder、Module SDK、源码包、扩展列表和三份 Artifact 的 SHA-256。构建失败时继续使用上一次有效 Artifact 组，不要让 VS Code、MCP 或 Unity 读取半成品。

如果只需要新增一个模块脚手架，优先在 **Project Settings / VisualBridge** 页面点击 **创建自定义模块…**。它会维护 `VisualBridge/Modules`、`VisualBridge/MCP`、`VisualBridge/Meta` 和 Project File 的基本关系，后续扩展只需在生成的模块目录中实现公开 Module SDK 入口。

## 5. 接通 Runtime 观察

游戏侧 Graph 执行观察使用 Runtime 包公开的采集门面和项目自己的适配器。适配器负责把引擎实例、Graph 类型和节点映射到 Catalog 中的稳定 ID，再上报开始、结束、边流转和数据摘要。不要把临时对象地址、文件行号或 C# 全名当作跨运行的稳定身份。

Runtime Bridge 当前提供快照、产物变更事件、调试租约和 Source 映射。它是检查通道，不提供断点、单步或远程设备连接。进入 Play 模式前先完成四域 Compile，发现快照为空时检查 `Library/VisualBridge/Compiled` 和生成 manifest。

## 6. 安全与版本边界

- 目标工程只提交 Authoring 源、Catalog、Profile、模块源码和团队决定提交的 Bundle。`Library/VisualBridge/Toolchain` 与 `Library/VisualBridge/Compiled` 是缓存和派生产物。
- Workspace Trust、MCP 模块授权、路径边界和 Bundle Hash 校验仍然生效。构建期可信不能替代运行时授权。
- Package、VSIX、Module API、Protocol Contract、Module SDK 和 Builder 需要使用同一 Release 清单中的兼容版本。
- 升级时先保存失败下载、校验结果和 journal，再按 [升级与回滚](UpgradeAndRollback.md) 恢复，不要直接删除证据。

## 7. 不在当前扩展范围内的内容

当前版本不支持运行时即时编译 TypeScript、第二个 Bundle 覆盖同一 editor、远程 Runtime 连接、Unity 内生成 Catalog、Table `.xlsx` 编译和独立 Player 构建期产物拷贝。需要这些能力时，应先在目标项目的构建或部署流程中建立明确的外部步骤，不要修改 Package 内部程序集来绕过边界。
