# VisualBridge Architecture V2 任务计划

> 本文是 V2 破坏性重构的执行清单。正式架构约束见 [`Doc/ArchitectureV2.md`](../ArchitectureV2.md)。任务完成后删除本文件，并把长期有效的结论整理到正式文档。

## 0. 工作规则

- 分支：`refactor/architecture-v2`。
- 新实现从 `Source/` 开始，禁止从旧 `Src/` 复制代码或建立运行时依赖。
- 每个阶段先写接口和契约，再写实现，再接入宿主，再补测试和文档。
- 修改源码后执行 `codegraph sync .`，结构调整阶段执行 `codegraph index .`。
- 每个阶段都运行 `git diff --check`、依赖策略和受影响测试。
- UX 回归以现有文档和隔离 Host/E2E 为准，旧代码只用于行为对照。

## 1. 阶段与交付物

### A. 架构基线和工程骨架

- [x] 建立 `Source/`、`Source/Modules`、`Tests/`、`Products/Generated` 目录及 workspace 边界。
- [x] 建立 `@visualbridge/contracts-v2`、`kernel-v2`、`domain-v2`、`application-v2`、`adapters-v2` 的最小 package。
- [x] 增加依赖矩阵、架构测试和禁止跨层 import 的策略脚本。
- [x] 把 Schema 生成器改为只接受 `Source/Contracts/Schema`，生成物写入 Products 临时区。迁移期间仍阶段性输出 Unity 包和旧路径兼容副本，宿主迁移结束后删除。
- [x] 形成 V2 build/check/test 入口，未迁移能力明确失败而不是静默回退。

### B. Contracts 和 Kernel

- [x] 迁移协议 Schema、消息、错误码、版本和 C#/TypeScript 生成契约。唯一 Schema 源为 `Source/Contracts/Schema`，登记清单为 `Source/Contracts/contract-manifest.json`，生成物以 `Products/Generated/Protocol` 为规范输出。
- [x] 实现 branded identity、SourcePath、ContentHash、Generation、Cursor、Diagnostic、Result 和前置条件类型。
- [x] 为每个公共类型写参数约束和序列化契约测试。
- [ ] Unity Package 只消费生成的 wire/data bags，禁止引用 TypeScript 实现。

### C. Project / Document 垂直切片

- [x] 实现 Project File 解析、发现、ProjectContext 和 document root。
- [x] 实现 DocumentType 注册、Parser、Serializer、Validator、Operation 和 DocumentSession。
- [ ] 实现 Create/Copy/Move/Safe Delete strict preview/apply。
- [ ] 实现 source hash、外部修改冲突和原子写入端口。
- [x] 完成纯领域单元、文件适配器集成和 CLI 语义回归。

### D. Graph 模块和共享编辑原语

- [x] 实现 Graph Document 核心、节点/连线稳定操作和端点规则。Catalog V4 与 typed subgraph 仍待迁移。
- [x] 实现 Form Field 基础类型与校验模型。Reference Picker、Undo/Redo 仍待迁移。
- [ ] 实现 Graph Editor ViewModel、事件映射和 Webview epoch 接线。
- [ ] 通过 Graph 行为回归保留现有画布、字段、剪贴板和 Inspector UX。

### E. Catalog / Reference / Transaction 平台能力

- [ ] 实现 Catalog Registry、来源 hash、stale 状态和只读 Browser。
- [ ] 实现 Reference Provider、反向关系、重命名预览和多文件事务。
- [ ] 实现锁、journal、阶段提交、条件回滚和人工恢复诊断。
- [ ] 为 baseHash、stableIdRemap、closure 和 conflict 结果建立契约测试。

### F. Entity / Structured / Table 模块

- [x] 按同一模块模板实现三个领域的核心 Domain/Codec。Application/Editor/Export 仍待迁移。
- [x] Entity 保留 Component、共享字段和确定性 JSON 核心语义。
- [x] Structured 保留类型绑定、原子字段编辑和 JSON 语义核心。
- [x] Table 保留 row key、列与稳定 CSV 输出核心。CSV family、XLSX、partition、dedup 仍待迁移。
- [ ] 完成四域共享 Form、Reference、Lifecycle 和诊断回归。

### G. NodeHost / Provider / CLI / MCP

- [ ] 实现 NodeHost 端口适配器、Provider 进程隔离、Trust 和 allowlist。
- [ ] 把 CLI 命令映射到 Application commands/queries。
- [ ] 把 MCP V2 八个稳定工具映射到同一 Application 层。
- [ ] 验证错误信封、分页、游标、并发控制和原子写入。

### H. VS Code Host 和 UI

- [ ] 迁移激活、Project Registry、Custom Editor、DocumentSession、诊断和命令路由。
- [ ] 迁移共享 Shell、主题 Token、布局、Form 和领域 Webview。
- [ ] 迁移保存、冲突确认、撤销/重做、Restricted Mode 和 Webview epoch。
- [ ] 通过隔离 Extension Host 和针对性页面验证 UX。

### I. Unity Package / Editor Bridge / Runtime Bridge

- [ ] Unity 侧只接入生成契约和明确的 Adapter API。
- [ ] 迁移 Profile、外置 Catalog、四域 Compile、Editor Bridge 和 Runtime Bridge。
- [ ] 运行 C# 快速编译、Unity batchmode Compile/Check、EditMode、Bridge E2E 和 Runtime E2E。
- [ ] 确认 UPM 包不包含 TypeScript、Host 源码和测试。

### J. 发布迁移和旧实现删除

- [ ] 统一 SDK、模块 bundle、VSIX、UPM 和 generated contracts 的 Products 输出。
- [ ] 检查空缓存安装、依赖 allowlist、生成字节一致性和文档门禁。
- [ ] 删除旧 `Src/` 运行时源码、旧 workspace 和兼容脚本。
- [ ] 删除本任务文档，更新正式架构、领域文档、README 和发布清单。
- [ ] 运行全量 `npm run check`、`npm test`、VS Code Host/CLI、Bridge E2E、Runtime E2E 和 `git diff --check`。

## 2. 阶段验收矩阵

| 阶段 | 主要验证 | 允许进入下一阶段的条件 |
| --- | --- | --- |
| A-B | TypeScript check、contract tests、dependency policy | 包边界和生成物边界固定 |
| C-E | Domain/Integration tests、CLI semantic tests | Project/Document/Transaction 闭环稳定 |
| D/F | 四域编辑器与 Codec tests、Host UX tests | 四域操作和共享原语不重复实现 |
| G-H | MCP/CLI/Extension Host tests | 所有宿主调用同一 Application API |
| I | dotnet build、Unity batchmode、EditMode、Bridge E2E | Unity 只消费契约和派生产物 |
| J | 全量 check/test/package、空缓存复现 | 旧实现可安全删除，Products 可发布 |

## 3. 完成定义

任务只有在以下条件全部满足后才算完成：

- 新架构源码、Schema、生成物、测试和发布物目录职责清晰且由自动化门禁约束。
- 所有公共接口的参数、前置条件、错误和返回值有类型与文档。
- 底层没有跨层防御性兜底，边界校验和业务拒绝可追踪。
- UX 和冻结协议行为通过相应回归门禁。
- CodeGraph 已对最终目录重新索引，文档关键词可定位公开入口。
- 旧实现已删除，且删除后全量验证通过。
