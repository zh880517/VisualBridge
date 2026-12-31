# C# 模块元数据来源方案：产物与交付

## 7. 输出、Hash 和写入

所有领域使用 `Tools/Metadata/Output/` 中的统一 Output Planner。Planner 接收 Provider 返回的 `MetadataArtifactPlan`，Provider 不直接访问文件系统。

### 7.1 Canonical Snapshot

先构建不包含 `sourceHash` 的 canonical semantic snapshot。对象键按序排列，数组按领域 comparator 排序，文本使用 UTF-8 无 BOM、LF 和固定缩进。Planner 复制 JSON payload 后再写入 `sourceHash`，不会修改 Provider 持有的节点。

### 7.2 sourceHash

`sourceHash` 只覆盖 C# 语义和生成配置，不覆盖机器绝对路径。当前快照包含：

- providerId
- catalogId
- title
- 规范化的 Catalog 内容
- 稳定的 assembly 和 type source 信息
- 参与生成的 metadata manifest 摘要
- 稳定化的程序集相对路径、AssemblyName、MVID、程序集 SHA-256 和引用集合
- Provider 版本、Metadata API 版本、format 和 schemaId

输出文件本身另计算 SHA-256，用于文件漂移和 Project 引用校验。每个输出的 `sourceHash` 和 `outputHash` 独立记录。

### 7.3 Generate 和 Check

- `Generate` 只写发生变化的输出。
- `Check` 只读比较，不创建临时文件和状态文件。
- 生成使用临时文件、flush 和原子替换。
- 发现输出在规划后被修改时，拒绝覆盖并报告冲突。
- 生成清单默认为输出根目录下的 `.visualbridge.metadata.manifest.json`。清单记录输出相对路径、sourceHash、outputHash 和 staleOutputs。
- 旧生成文件通过 manifest 识别并报告 stale。默认 Generate 保留 stale 文件，`CleanStaleOutputs` 只删除仍匹配清单 Hash 的旧文件，已经被手工修改的 stale 文件保留并报告。

### 7.4 providerId

建议新生成物使用 `csharp` 作为 canonical providerId。旧的 `unity.csharp` 只作为迁移期兼容读取值。最终值需要在 Schema、Catalog fixture 和发布兼容矩阵中统一。

## 8. 工具入口和职责

建议提供以下外部入口，具体命令前缀可以与现有 CLI 统一：

```text
visualbridge metadata generate
visualbridge metadata check
visualbridge metadata inspect
```

### 8.1 Metadata CLI

负责 C# 程序集扫描、四域 Catalog、共享 metadata、模块 metadata、Hash、校验和原子写入。

T11 已将入口固定为 `visualbridge metadata generate|check|inspect --manifest <path>`。CLI 以 Manifest 所在 `Config` 目录的父目录作为目标工程根，规范化程序集、搜索目录、共享 metadata、模块 sidecar 和 Catalog 的项目相对路径，并拒绝越过工程根的输出。它先完成 Loader、统一 Scanner、Provider Registry 和所有 Provider 的规划，再执行 Output Planner 的原子应用，因此 Manifest、DLL、Provider 兼容性或 Provider 诊断失败时不会提前改写旧产物。

三个命令共用结构化 JSON 结果。`generate` 成功返回 `generated`，`check` 在输出当前时返回 `current`，发现 drift 或 stale 输出时返回 `drift` 和退出码 2，`inspect` 返回程序集闭包、输入 Hash、Provider 顺序、输出计划和诊断。输入、Provider 或生成失败返回退出码 1，诊断代码、路径和消息按稳定顺序输出。没有模块 `typeMetadata` 绑定时不创建共享/sidecar 计划，领域 Catalog 仍按 Manifest 的 `catalogs[]` 执行。

### 8.2 Module Builder

负责在三份 Bundle 之前调用外部 Metadata CLI，确认 metadata 产物与模块源码、Module SDK、三份 Bundle Artifact 使用同一版本和输入摘要。当前 Builder 通过 `scripts/metadata.mjs` 支持 `--metadata-manifest` 与 `--metadata-cli`，把 CLI 的程序集 Hash、Provider、Schema 和输出 Hash 写入 `module-build-manifest.json`。Check 模式先执行 metadata check，发现 drift 时不进入 Bundle 检查或写入阶段。sidecar 继续位于 `Generated/Meta/modules/<moduleId>`，Project File 只登记相对 `externRoot` 的 `Meta/modules/<moduleId>/...` 路径。

### 8.3 Unity Package

负责读取 Project File 绑定的外部 Catalog、编译 Authoring 文档、生成 `Library/VisualBridge/Compiled` 产物和 Asset Index。四个 Compiler 不读取 `catalogExports[].types`，也不通过 `Type.GetType`、`TypeCache` 或字段反射生成 Catalog。Structured/Entity 仅在迁移期检查 Catalog source 状态，Graph/Table 直接使用 Catalog JSON。

### 8.4 Debug Generator

`VisualBridgeDebugGenerator` 保持独立。它继续负责 C# 调试接口到 Debug Contract、C# writer 和 TypeScript 声明的生成，不并入领域 Catalog 模型。

### 8.5 VS Code、MCP 和 Unity Asset Provider

VS Code 与 MCP 以 `Config/VisualBridge.vbproject` 为入口。三份 Bundle 从 `externRoot` 解析，顶层 `.vbtypes.json` 以 Project 根解析，模块 sidecar 以 `externRoot` 解析。读取前校验路径、namespace、Schema、sourceHash 和文件 Hash，任何缺失或过期输入都 fail-closed。Unity Asset Provider 复用同一模块 sidecar 解析，并在 AssetDatabase manifest 存在时校验 metadata 文件 Hash。

## 9. 迁移路径

### 阶段一

冻结 Metadata Source Manifest、输出目录、providerId、Hash 规则和错误模型。

### 阶段二

从历史 Exporter 抽取共享字段模型、类型映射、canonical JSON、Schema Validator、sourceHash 和原子写入逻辑。

### 阶段三

按 Structured、Entity、Graph、Table 的顺序迁移四域 Builder，并以当前手写 Catalog fixture 做字节和语义 parity。

### 阶段四

接入 `Meta/types`、`Meta/modules` 和 `modules[].typeMetadata`。让自定义模块脚手架创建稳定的 metadata 引用模板。

### 阶段五

让 Unity Compiler 只消费外部生成物。过渡阶段可以保留 Structured 和 Entity 的最小绑定检查，用于发现旧 Catalog 与 C# 来源不一致。最终以 metadata manifest 和 sourceHash 校验取代重复的 C# 语义解析。

### 阶段六

将 `metadata generate/check` 接入目标项目构建门禁和发布清单，补齐正式文档并删除历史上关于 Unity 内部 Catalog Export 的过时表述。

## 10. 验收标准

1. 修改任一 C# Attribute 后，所有受影响的 `.vbtypes`、模块 sidecar 和四域 Catalog 都能确定性更新。
2. 同一程序集、同一 manifest 连续生成两次时，文件清单和字节完全一致。
3. `Check` 能发现输出漂移、缺失输出和 stale 输出。
4. 四域 Catalog 都能通过对应 Schema 和现有 Compiler Validator。
5. Graph 的 Data Type、Port、Dynamic Port、Graph Type 和 Node Type 具有一致的 CLR 类型映射。
6. Table 的 Column、Sheet、Cell Encoding、Partition 和 Dedup Policy 都能从 C# 来源恢复。
7. `Meta/modules` 的 sidecar 能被 Project File 引用并参与模块 metadata 校验。
8. 生成器不启动 Unity Editor，不使用 Unity `TypeCache`，不执行业务构造函数。
9. Unity Compile、VS Code、MCP 和 Module Builder 消费同一组生成文件。
10. 现有 Debug Contract 生成链保持独立且行为不变。

## 11. T15 验证状态

T15 已完成。Windows 环境中的 Metadata Abstractions、Registry、RuntimeTypeMetadata 和测试 fixture 编译通过，T02 至 T11 自测通过。目标工程临时安装、Metadata Generate/Check、四域 Provider、Module Builder、三 RID Release CLI、Provider canonical Abstractions、SHA256SUMS、Unity Compiler、VS Code Trusted/Restricted Host 和 MCP 路由均已验证。T15 还验证了漂移、stale、缺失依赖、输出越界、Provider Hash 冲突与失败保留旧生成物。

文档门禁仍受仓库原有 `Doc/Temp` 目录内容阻断，Bridge E2E 受当前 UnityProject Editor 持有的 UnityLockfile 限制，Runtime E2E 在当前已运行 Editor 环境中未能启动。上述限制不属于 C# Metadata 功能失败，命令和退出状态详见 [`CSharpMetadataTasks/T15-EndToEndGates.md`](CSharpMetadataTasks/T15-EndToEndGates.md)。
