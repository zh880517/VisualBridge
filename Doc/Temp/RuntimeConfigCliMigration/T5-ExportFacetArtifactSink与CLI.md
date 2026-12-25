# T5 Export Facet、ArtifactSink 与 CLI

## 依赖

T1、T2、T4。

## 目标

建立模块自定义序列化能力，平台只负责快照、artifact、hash、输出路由和事务。

## 影响范围

- `ModuleSdk/src/index.ts`
- `Tools/NodeHost/src/`
- `Tools/VisualBridgeCli/src/cli.ts`
- `Tools/VisualBridgeCli/package.json`
- `Tools/VSCodeExtension/src/commands/`
- 新增 export manifest 和 artifact 类型

## Project File 导出路由

每个模块的 export 配置包含：

- `formatId`
- `outputRoot`
- `extension`

`outputRoot` 相对于 `Config` 目录。模块返回的 artifact 必须位于该目录下，并使用声明的扩展名。

示例：

```json
{
  "formatId": "game.runtime.bytes",
  "outputRoot": "Compiled/Table",
  "extension": ".bytes"
}
```

## 实现内容

新增模块级 Export Facet：

```ts
interface ModuleExportFacet {
  readonly formats: readonly ExportFormat[];
  plan(request: ExportPlanRequest): Promise<ExportPlan>;
  export(plan: ExportPlan, context: ExportContext, sink: ArtifactSink): Promise<ExportResult>;
}
```

`ExportContext` 提供：

- Project File
- SharedTypeRegistry
- ModuleTypeRegistry
- 源文件快照
- 源文件 hash
- 模块 options
- 用户选择参数

`ArtifactSink` 负责：

- 输出根目录校验
- 扩展名校验
- 相对路径校验
- 目录穿越拒绝
- 重复目标拒绝
- 临时文件
- SHA-256
- Project Transaction
- 回滚

CLI 直接读取 `Config/VisualBridge.vbproject`，不调用 Unity。

## 局部验证

- CLI 可以直接加载 NodeHost 和 module bundle
- CLI 不启动 Unity 进程
- 模块输出自定义 JSON 或二进制格式
- artifact 不能写出模块声明的 outputRoot
- artifact 扩展名不匹配时失败
- artifact 重复目标被拒绝
- 事务冲突会回滚
- 事务失败不会留下半成品
- 同一输入重复导出字节一致

建议命令：

```text
npm run check --workspace @visualbridge/node-host
npm run check --workspace @visualbridge/cli
npm run test --workspace @visualbridge/node-host
npm run test --workspace @visualbridge/cli
```

## 完成标准

存在一个不依赖 Unity 的 CLI 导出垂直切片，模块能够通过自己的 Export Facet 在 Project File 指定的 outputRoot 和 extension 下产出 artifact。

## 后继任务

T6、T7、T8。
