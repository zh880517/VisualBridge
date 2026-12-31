# T14 Unity、VS Code、MCP 消费迁移

状态：已完成

## 目标

让宿主和 Unity Compiler 消费外部生成物，并移除重复的 Catalog 生成职责。

## 依赖

T11、T12。

## 技术细节

- Structured/Entity 过渡期保留最小 sourceHash 或类型绑定检查。
- Graph/Table 不新增 C# 反射生成路径。
- Unity Compiler 只读取 `Config/Catalog` 和外部 metadata。
- VS Code/MCP 通过 Project File、externRoot 和 metadata references 读取 sidecar。
- 更新 `CSharpMetadata.md`、`ExtensionGuide.md`、`ModuleSystem.md`、`UnityIntegrationManual.md` 中的所有权描述。
- 修正文档中把 Unity Catalog Export 描述为已实现的历史表述。

## 验证

- Unity 四域 Compile Generate/Check 使用外部 Catalog。
- VS Code/MCP 读取模块 sidecar 和三份 Bundle。
- Restricted/Trusted workspace 行为保持不变。
- 删除 metadata 或 Catalog 时宿主 fail-closed。

## 非目标

不实现新的 Authoring UI，不修改 Runtime Bridge 协议。

## 完成记录

- Unity Structured、Entity、Graph、Table Compiler 均从 Project File 的 `documentTypes[].catalogs` 读取外部 Catalog，不再使用 `catalogExports[].types` 做 C# 反射或重复 Catalog 生成。Structured/Entity 只保留 Catalog source 状态检查。
- Structured 编译字段默认值、别名和类型校验改为基于 Catalog JSON 物化，避免执行或加载业务类型。Graph/Table 同样取消 Profile Catalog 信任依赖。
- VS Code、MCP 和 Unity Asset Provider 继续从 `externRoot` 解析三份 Bundle 与模块 sidecar，顶层 metadata 以 Project 根解析，缺失、越界、namespace、Schema、Hash、同一 sidecar 的 namespace 冲突或 stale 输入 fail-closed。
- 同步更新 `CSharpMetadata.md`、`ExtensionGuide.md`、`ModuleSystem.md`、`UnityIntegrationManual.md` 及相关架构文档，明确外部 Metadata CLI 与宿主消费边界。
