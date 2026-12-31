# C# Metadata 全链路验证记录

本页归档 T15（2026-12-31）的最终验证矩阵、实际命令、产物 Hash 和环境限制，并记录本次临时文档清理后的门禁复核。架构和交付约束见 [C# Metadata 架构与交付](CSharpMetadataArchitecture.md)。

状态：已完成

完成日期：2026-12-31

## 目标

验证从 C# 编译输出到目标工程消费的完整闭环，并形成开发会话可复用的门禁命令。

## 依赖

T13、T14。

## 验证矩阵

1. clean checkout 安装工具和 Module Sources。
2. 编译 Unity C# 或 dotnet C# 工程。
3. Metadata Generate 和 Check 连续运行两次。
4. 修改 Attribute、Provider、Schema、DLL 和 Module Source，逐项验证 drift。
5. 删除输入类型，验证 stale 输出诊断。
6. 故意破坏 Provider Hash、程序集依赖和输出路径，验证 fail-closed。
7. 生成失败时验证上一组有效产物仍可用。
8. Module Builder Generate/Check。
9. Unity Compiler Generate/Check。
10. VS Code Host Trusted 和 Restricted 测试。
11. MCP stdio 和 module export 测试。
12. `npm run check:docs`、`git diff --check` 和发布 Manifest 校验。

## 完成标准

- 所有任务产物有版本、Hash 和输入清单。
- 生成结果在 Windows CI 和目标工程本地一致。
- 任何版本或路径不兼容都在生成前失败。
- 不依赖全局工具、Unity 临时目录或仓库相对路径。
- 任务完成后更新主任务索引和对应设计文档链接。

## 实际验证记录

以下命令在 Windows、Node.js 26.13.1、npm 11.20.0 和 .NET SDK 11.0.101 环境执行。Metadata CLI 的目标框架仍为 `net10.0`。

### C# Metadata 和四域 Provider

- `dotnet build Tools/Metadata/Abstractions/VisualBridge.Metadata.Abstractions.csproj --configuration Release --no-restore` 通过。
- `dotnet build Tools/Metadata/Registry/VisualBridge.Metadata.Registry.csproj --configuration Release --no-restore` 通过。
- `dotnet build Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj --configuration Release --no-restore` 通过。
- `dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj --configuration Release` 通过。T02 至 T11 自测全部通过，测试工程报告已有 CS8602 警告，但无失败。
- `dotnet run --project Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj --configuration Release --no-build -- metadata generate --manifest output/t11-root-module/Config/VisualBridge.metadata.json` 连续两次通过，输出 Hash 和 sourceHash 保持一致。
- 同一 manifest 的 `metadata check` 连续两次通过，结果为 `current`，退出码为 0。
- `output/t11-manual/VisualBridge.metadata.json` 的越界输出路径被拒绝，诊断为 `metadata.output-path-escape`，退出码为 1。
- Metadata Output Planner 和四域 Provider 测试覆盖 Attribute、Provider、Schema、程序集 Hash、漂移、stale、失败保留旧产物、依赖缺失和输出路径失败。上述 C# 自测通过。

### Module Builder、目标工程和发布资产

- `node --test Tests/Integration/target-module-build.test.mjs` 通过 2 项。测试覆盖 clean temporary target、真实 .NET fixture、sidecar lookup、三份 Bundle、metadata drift、坏程序集 manifest、失败不写入和 Bundle 不包含 metadata JSON。
- `npm run test:module-packaging` 通过 3 项。
- `npm run build:module-builder` 和 `npm run check:module-builder` 均通过。
- `npm run test:release-packaging` 通过 4 项。测试覆盖三 RID CLI、Provider canonical Abstractions、Release Manifest、SHA256SUMS、离线安装、兼容矩阵和坏包回滚。
- `npm run build:metadata-release` 通过，真实生成 `win-x64`、`osx-x64` 和 `linux-x64` self-contained CLI 以及 Provider zip。
- `npm run release:manifest -- --version 0.1.0` 通过，生成 14 项资产。
- `node --input-type=module -e "import { verifyReleaseManifest } from './Tools/Release/install-metadata-tools.mjs'; const r=await verifyReleaseManifest('Products/Release/0.1.0'); console.log(JSON.stringify({version:r.manifest.version, assets:r.manifest.assets.length, shaEntries:r.sums.size}));"` 通过，Manifest 和 SHA256SUMS 都有 14 项。
- Release metadata Hash 为 `linux-x64=a2992c699083f68971d00c0e0a04cf0a3f06585cc516b8701d3c1192af74495d`、`osx-x64=21aa8d08b282557765f593bace5ace1c2c328eb8b20f80305ca124422abee205`、`win-x64=7d304c11518dc1e7bc6fe212d8d8398320cc9cba49f7dcb8f0f0f9c459e4d6a0`、`providers=b09dca78cf17280e36f0a9f14bc6daf7ef5375bda869083c47682859a062b071`。
- `npm run check:sdk` 通过，Module SDK 和 MCP SDK 字节基线通过。

### Unity、VS Code 和 MCP 消费

- `npm run generate:unity:cli` 通过。Structured、Entity、Graph、Table 都报告 `changed=false`、`stale=0`。
- `npm run check:unity:cli` 通过。四个领域都报告 `changed=false`、`stale=0`。
- `npm run test:vscode:host` 通过，Trusted 和 Restricted 都报告 PASS。
- `npm run test:vscode:cli` 通过，安装后 Host、Trusted 和 Restricted 都报告 PASS。
- `node --test Tests/Host/project-adapters.test.mjs` 通过 9 项，包含 MCP InMemory transport、路径边界、事务回滚和漂移检查。
- `node --test Tests/Integration/module-loader.test.mjs` 通过。
- `node --test Tests/Integration/unity-asset-provider-mcp.test.mjs` 通过，包含 MCP module export 和 Unity asset route。
- PowerShell 命令 `$env:VISUALBRIDGE_WORKSPACE=(Resolve-Path Tools/TestSupport/fixtures/StructuredSemanticProject).Path; '' | node Source/Hosts/MCP/dist/main.js` 通过，stdio 入口退出码为 0。

### 文档、协议和环境限制

- `npm run check:protocol` 通过，19 个 compiled schemas 和 4 个确定性产物一致。
在当时的 T15 会话中完成依赖、协议、全量构建、TypeScript、Module、架构和 LargeCorpus 门禁，随后被 `check:docs` 的已完成临时文档目录阻断。`.gitkeep` 本身是门禁允许的目录哨兵。本次文档清理移除这些已完成临时文档后，重新执行 `npm run check:docs` 已通过。
`npm run check:docs` 在 T15 会话中独立运行得到同一历史失败，本次清理后的复核结果见文末。
- `npm run test:bridge-e2e` 在清理阶段检测到 `UnityProject/Temp/UnityLockfile` 仍被当前 UnityProject Editor 持有，返回 EBUSY。按照仓库规范没有关闭或终止 Unity 进程。
- `npm run test:runtime-e2e` 能进入 Unity CLI 启动路径，但当前已运行 Editor 环境使 runtime E2E start 返回 1，且没有 Unity log tail。没有重启其它 Unity 实例。
- `codegraph sync .` 报告索引已经是最新。
- `git diff --check` 通过。

本任务没有发现需要修改的 C# Metadata 功能阻塞。T15 的临时设计与任务文档已在本次会话归档到知识库并从 Doc/Temp 删除。

## 文档清理复核

- 删除已完成的 C# Metadata 设计文档与 T00-T15 任务文档，仅保留 Doc/Temp/.gitkeep。
- npm run check:docs 通过，且未修改文档检查器。
- git diff --check 在本次文档改动上通过。
- Bridge E2E 和 Runtime E2E 的 Unity Editor 锁与运行环境限制仍按上文记录保留，清理过程没有终止、重启或修改当前 Unity Editor。

\n\n
