# C# 元数据来源开发任务包

## 使用方式

这组文档把 C# 元数据来源方案拆成可单独执行、可独立验收的开发任务。每个任务都应在一个独立会话中完成，先阅读依赖任务和对应设计细化文档，再修改代码，最后执行本任务的验证命令并记录结果。

任务完成后不得把未声明的扩展顺手带入其它任务。需要改变契约、路径、版本或输出格式时，先回到 T00 更新契约，再继续后续任务。

## 依赖关系

```text
T00 契约与路径冻结
 └─ T01 Abstractions 与 Schema
     ├─ T02 程序集发现与 Loader
     │   └─ T03 Attribute 与统一类型模型
     │       └─ T04 确定性输出与 Drift
     │           ├─ T05 Shared Type / Module Metadata
     │           ├─ T06 Provider Registry
     │           │   ├─ T07 Structured Provider
     │           │   ├─ T08 Entity Provider
     │           │   ├─ T09 Graph Provider
     │           │   └─ T10 Table Provider
     │           └─ T11 Metadata CLI 编排
     └───────────────────────────────┘
                     ↓
              T12 Module Builder 接入
                     ↓
              T13 发布包与安装器
                     ↓
              T14 Unity / Host 消费迁移
                     ↓
              T15 全链路门禁
```

T07 至 T10 可以在 T06 完成后并行开发。T11 要等四个内置 Provider 的契约稳定后开始。

## 任务清单

| ID | 任务 | 依赖 | 状态 | 主要验收 |
| --- | --- | --- | --- | --- | --- |
| T00 | 冻结契约和 metadata 路径 | 无 | 已完成 | sidecar 能被现有 `externRoot` 解析 |
| T01 | Abstractions 与 Schema | T00 | 已完成 | C# 契约程序集和 Schema 可编译、可校验 |
| T02 | 程序集发现与 MetadataLoadContext Loader | T01 | 已完成 | DLL 依赖闭包、缺失依赖、重复程序集有诊断 |
| T03 | Attribute 与统一 C# 类型模型 | T02 | 已完成 | 内置和自定义 Attribute 都能形成只读模型 |
| T04 | 确定性输出与 Drift | T03 | 已完成 | 两次生成字节一致，Check 能发现 drift |
| T05 | Shared Type 和 Module Metadata | T04、T00 | 已完成 | `.vbtypes` 与模块 sidecar 生成并可被宿主读取 |
| T06 | Provider Registry 和版本兼容 | T01、T04 | 已完成 | 注册清单、Descriptor、版本和 Hash 逐项校验 |
| T07 | Structured Provider | T06 | 已完成 | Structured Catalog parity 和负例通过 |
| T08 | Entity Provider | T06 | 已完成 | Entity Catalog parity 和负例通过 |
| T09 | Graph Provider | T06 | 已完成 | Graph Catalog V4 parity 和负例通过 |
| T10 | Table Provider | T06 | 已完成 | Table Catalog parity 和负例通过 |
| T11 | Metadata CLI 编排 | T05、T06、T07-T10 | 已完成 | generate/check/inspect 可独立运行，结构化诊断与退出码固定 |
| T12 | Module Builder 和目标工程接入 | T11 | 已完成 | Builder 先生成并检查 metadata，再生成三份 Bundle 并引用 sidecar |
| T13 | 发布包和安装流程 | T12 | 已完成 | Release Manifest、CLI、Provider 包可离线安装 |
| T14 | Unity、VS Code、MCP 消费迁移 | T11、T12 | 已完成 | 消费生成物，不重复生成 Catalog |
| T15 | 全链路门禁和发布验证 | T13、T14 | 已完成 | clean checkout、失败保留旧产物和发布 Hash 校验通过 |

## 共同约束

- 目标程序集使用 metadata-only 方式读取，不执行业务代码。
- Provider 不直接加载程序集、不写文件、不调用 Unity API。
- C# 全名只用于 source 追踪，稳定身份来自显式 ID 和 alias。
- 生成物使用 canonical JSON、UTF-8、LF 和稳定排序。
- 任务默认不修改 Unity 生成的 `.csproj`、`.unity`、`.prefab` 或 `.asset`。
- 每个任务结束时执行 `git diff --check`。

## T15 完成摘要

T15 已在 2026-12-31 完成。C# Metadata CLI、四个内置 Provider、Module Builder、发布资产、Unity Compiler、VS Code Trusted/Restricted Host 和 MCP 消费门禁均已执行。Generate/Check 连续运行保持当前状态，漂移、stale、依赖缺失、输出越界、Provider Hash 冲突和失败保留旧产物均有通过记录。

详细命令、退出码和环境限制记录在 [`T15-EndToEndGates.md`](T15-EndToEndGates.md)。

## 设计文档索引

- [`CSharpMetadataSourceDesign.md`](../CSharpMetadataSourceDesign.md)
- [`CSharpMetadataSourceArchitecture.md`](../CSharpMetadataSourceArchitecture.md)
- [`CSharpMetadataSourceLoader.md`](../CSharpMetadataSourceLoader.md)
- [`CSharpMetadataSourceDomains.md`](../CSharpMetadataSourceDomains.md)
- [`CSharpMetadataProviders.md`](../CSharpMetadataProviders.md)
- [`CSharpMetadataSourceDistribution.md`](../CSharpMetadataSourceDistribution.md)
