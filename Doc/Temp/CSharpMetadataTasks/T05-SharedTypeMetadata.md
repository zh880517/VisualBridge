# T05 Shared Type 和 Module Metadata

状态：已完成

## 目标

把现有 RuntimeTypeMetadata 迁移到统一扫描和 Output Planner，并生成共享类型 metadata 与模块 sidecar。

## 依赖

T04，T00。

## 技术细节

- 共享类型输出到 `VisualBridge/Meta/types`。
- 模块 sidecar 输出到 `VisualBridge/Generated/Meta/modules/<moduleId>`。
- 顶层 Project `typeMetadata` 相对项目根引用共享 metadata。
- `modules[].typeMetadata` 相对 `externRoot` 引用模块 sidecar。
- 复用统一 Field、Reference、默认值、编辑器和类型模型。
- 修复现有工具的 nested type、generic type、global namespace、derived type 和有限集合支持边界。
- sidecar 输出不进入 JS Bundle，但位于 externRoot 可解析范围内。

实现补充：共享生成器直接消费统一扫描模型中的字段 Attribute、类型形状、默认值和继承关系，并通过 Output Planner 生成 canonical JSON、sourceHash 和输出 manifest。metadata source manifest 的模块 `typeMetadata[].output` 使用项目相对路径，生成器将其映射到 `Generated` 下的 `Meta/modules/<moduleId>/...`。全局 namespace 使用空字符串，输出文件名为 `global.vbtypes.json`。

为保持现有 `.vbtypes` 消费兼容，输出文档中的 `typeId` 和 named type reference 继续使用原有 C# 全名形式。统一扫描模型内部仍保留稳定哈希 typeId，供 source 追踪和后续 Provider 使用。

## 验证

- 现有 `.vbtypes` fixture parity。
- Unity Asset Provider 能读取共享 metadata 和模块 sidecar。
- 模块 sidecar namespace、Hash、路径越界和缺失错误测试。
- `MetadataLoadContext` 下 primitive 和 generic 类型映射测试。
- 共享输出和模块 sidecar 都通过 `check` 漂移检查，模块输出路径越界会产生结构化诊断。

T05 验证结果：`dotnet build Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj --configuration Release`、`dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj --configuration Release`、`node --test Tests/Integration/unity-asset-provider.test.ts`、`node --test Tools/ModulePackaging/test/bundle.test.mjs`、共享/sidecar、global namespace、派生类型、数组/List/HashSet/Dictionary、Hash、Check、宿主缺失/namespace/path 错误和 Bundle 排除测试均通过。

## 非目标

不生成四域 Catalog，不实现自定义 Provider Registry。
