# 使用与扩展指南

本文说明目标工程如何在 VisualBridge 的边界内增加项目内容。扩展分为 Unity 侧 C# Metadata、Authoring/Catalog 输入和 TypeScript 模块构建三类。三类输入由不同工具维护，不能用 Unity Package 里的某一类输入替代另一类输入。

## 1. 先确定扩展归属

| 需求 | 放置位置 | 由谁生成或校验 |
| --- | --- | --- |
| 给 Structured 或 Entity 增加项目类型、字段和稳定 ID | 游戏程序集中的 C# Metadata，加上项目提供的 Catalog | Unity Package 读取并校验 Catalog 与类型闭包 |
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

在 `ProjectSettings/VisualBridgeIntegration.json` 的 `catalogExports[]` 登记 Catalog 文件、Catalog ID 和 Structured/Entity 编译需要的 assembly-qualified 类型名闭包。类型名变化会造成 Catalog drift。修正 Catalog 或 Profile 后重新执行对应的 Generate，再用 Check 验证。

Graph 和 Table 的类型、节点、端口、列、分区和重复键策略来自 Catalog。不要尝试通过 C# Metadata 绕过 Graph 或 Table Catalog，也不要让 Unity Compiler 临时生成 Catalog。

## 3. 增加 Authoring 文档类型

Authoring Project 是 `Config/VisualBridge.vbproject`。新增文档类型时需要同时完成以下工作：

1. 在项目提供的 Catalog 中声明稳定的 `documentTypeId` 和领域类型。
2. 在 Project File 的 `documentTypes[]` 中登记文档根、扩展名和 Catalog 绑定。
3. 确认 `externRoot` 下的模块 Bundle 已提供对应 editor 的 `createDocumentType`。
4. 在 VS Code 中打开文档，先解决所有 error 级诊断，再运行 Unity Compiler Generate。

文档源文件和 Catalog 是项目的权威输入。`Library/VisualBridge/Compiled` 里的 JSON、Source Mapping 和 manifest 都是派生产物，可以删除后重建。

## 4. 扩展领域模块

项目扩展在构建期合入 Graph、Entity、Structured 或 Table 的单一模块 owner。运行时不支持通过第二个同 `editor` 的 Bundle 做 overlay，也不应直接导入内置模块的内部文件。

Module SDK 导出 `DomainModuleExtension` 和 `composeDomainModule`。四个领域模块分别导出 `createGraphModule`、`createEntityModule`、`createStructuredModule` 和 `createTableModule`，它们接收扩展列表并返回组合后的 `DomainModule`。最小扩展示例如下：

```ts
import type { DomainModuleExtension } from "@visualbridge/module-sdk";
import { createGraphModule } from "@visualbridge/graph-module";

const gameGraphExtension: DomainModuleExtension = {
  id: "game.graph.documents",
  editor: "graph",
  apply(base) {
    return {
      ...base,
      createDocumentType(documentTypeId, catalogs = []) {
        const type = base.createDocumentType(documentTypeId, catalogs);
        // 在这里包装公开的 DocumentType，增加项目自己的 codec 或 Operation 守卫。
        return type;
      },
    };
  },
};

export default createGraphModule([gameGraphExtension]);
```

组合规则是确定性的：扩展按 `id` 排序，空 ID、重复 ID、editor 不匹配或改写模块 `manifest` 都会使构建失败。扩展必须保持 `id`、`editor` 和 `apiVersion` 不变，只通过公开的 `DomainModule` 与 `DocumentType` 契约增加行为。未在 Module SDK 导出的内部 codec、状态和 Webview 实现不属于扩展 API。

### 构建目录

Module Builder 的 `sourceRoot` 必须包含已解包的源码包 `Source/` 目录和项目自己的 `entries/` 目录。例如：

```text
VisualBridge/
├─ source/
│  ├─ Source/Contracts/
│  ├─ Source/Domain/
│  └─ Source/Modules/
├─ entries/
│  ├─ graph.ts
│  ├─ entity.ts
│  ├─ structured.ts
│  └─ table.ts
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

把 `Config/VisualBridge.vbproject` 的 `externRoot` 指向 `../VisualBridge/Generated`，把 `modules[].entry` 直接写成生成的 `.vbmodule.js` 文件名。发布或 CI 应保存 Builder、Module SDK、源码包、扩展列表和最终 Bundle 的 SHA-256。构建失败时继续使用上一次有效 Bundle，不要让 VS Code、MCP 或 Unity 读取半成品。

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
