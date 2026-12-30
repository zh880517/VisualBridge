# 工程模块隔离验收

本文只记录当前三产物模块模型的隔离边界和可复验检查，不保留旧单文件 Bundle、旧 Module API 或旧 SDK 的回归结果。

## 工程与运行边界

[NodeHost 注册表](../../Source/Adapters/src/module-bundle-loader.ts) 先校验 `shared.js`，再加载 `modules.vbmodule.js`，MCP 请求需要时加载 `mcp.js`。每个工程按 Project File 绝对路径维护独立运行时，`projectId` 只用于业务定位。三份 Artifact 的入口和 SHA-256 来自 Project File 顶层 `artifacts`。

VS Code 和 MCP 使用同一组目标项目 Artifact。运行时不读取 TypeScript 源码，不由 ModuleLoader 编译源码，也不通过第二个同 editor Bundle 覆盖模块 owner。

## 当前验收项

| 验收项 | 结果要求 |
| --- | --- |
| Artifact 完整性 | `shared.js`、`modules.vbmodule.js`、`mcp.js` 均存在，入口位于 `externRoot` 内，Hash 与字节一致 |
| 依赖摘要 | `modules.vbmodule.js` 校验 `shared.js` 摘要，`mcp.js` 校验 shared/modules 摘要 |
| 模块集合 | Project 的 `modules[].id` 与 `modules.vbmodule.js` manifest 完整匹配，editor 不重复 |
| 目标项目扩展 | `DomainModuleExtension` 在构建期合入单一模块 owner |
| 导出配置 | `modules[].export` 的 `formatId`、`outputRoot` 和 `extension` 被 MCP export 工具实际消费和校验 |
| 工程隔离 | 同名 module ID、editor、Catalog、文档和 Artifact 只在所属工程内解析 |
| 授权边界 | Restricted Mode 不求值模块，MCP 只有显式启用后才加载目标工程 Artifact |
| 释放行为 | 工程关闭、Artifact 变化或加载失败时释放当前工程资源，不查询其它工程的同名模块 |

## 可复验入口

- [Module Bundle Loader](../../Source/Adapters/src/module-bundle-loader.ts)
- [File Project Runtime](../../Source/Hosts/Composition/src/file-project-runtime.ts)
- [MCP Runtime](../../Source/Hosts/MCP/src/runtime.ts)
- [MCP export provider](../../Source/Modules/Shared/Runtime/src/mcp.ts)
- [Module packaging tests](../../Tools/ModulePackaging/test)
- [Project runtime integration tests](../../Tests/Integration)
- [VS Code host tests](../../Tests/Host)

## 验证要求

每次修改模块契约、Builder、Loader 或导出运行时后，至少执行：

```powershell
npm run check:docs
npm run test:module-packaging
npm run check:modules
npm run build:release -- --version <version>
git diff --check
```

发布前还要解包 Docs ZIP、Unity Package、Module Sources 和 Module Builder，确认入口、版本、扩展 API 和导出 serializer 与源码一致。

## 三份 Artifact 的组合加载

FileProjectRuntime 先校验并缓存 `shared.js`，再加载 `modules.vbmodule.js` 并核对模块 ID、editor 与 Project modules 集合。MCP 延迟加载 `mcp.js`，并核对两个依赖摘要。工程依赖索引按三份 Artifact 记录 Hash，工程关闭或重新打开时复用同一工程范围内的缓存键。
