# T12 Module Builder 和目标工程接入

状态：已完成

## 目标

让 Module Builder 在构建三份 Bundle 前生成并校验 C# metadata，且让 Project File 能找到模块 sidecar。

## 依赖

T11、T00。

## 技术细节

- Builder 调用 Metadata CLI 或使用统一 Node wrapper。
- `externRoot` 保持 `VisualBridge/Generated`。
- `modules[].typeMetadata[].path` 使用相对 `externRoot` 的路径 `Meta/modules/<moduleId>/...`，对应磁盘上的 `VisualBridge/Generated/Meta/modules/<moduleId>`。
- Bundle 输出保持 `shared.js`、`modules.vbmodule.js`、`mcp.js` 和 `module-build-manifest.json`。
- metadata 生成失败时停止 Bundle 构建。
- Builder manifest 记录 Metadata CLI、Provider、Schema 和输入 DLL Hash。
- Module Bundle 不把 metadata JSON 打入 JS 文件。

最小 Project 片段必须保持以下关系：

```text
externRoot = ../VisualBridge/Generated
modules[0].typeMetadata[0].path = Meta/modules/game.dialogue/Game.Dialogue.vbtypes.json
实际文件 = VisualBridge/Generated/Meta/modules/game.dialogue/Game.Dialogue.vbtypes.json
```

禁止把 `Generated/Meta/modules/...` 再写进 `modules[].typeMetadata[].path`，否则宿主会在 `externRoot/Generated` 下重复拼接目录。

## 验证

- 目标工程最小 fixture 完成 metadata → Bundle → Project File 装载。
- `modules[].typeMetadata` 被 Unity Asset Provider 正确读取。
- Builder check 能发现 metadata 或 Bundle drift。
- Module Sources、entries、Project/Serialization 和目标模块扩展都能进入 sourceRoot。

## 非目标

不实现 Release 资产打包，不修改 VS Code Loader 逻辑。

## 实现记录

- `Tools/ModulePackaging/scripts/metadata.mjs` 提供统一 Node wrapper，调用外部 Metadata CLI。支持 `.csproj`、已构建 .NET DLL、Node 脚本和可执行文件，不把 CLI 或 self-contained 运行时打入 Builder。
- `build.mjs` 接受 `--metadata-manifest` 和 `--metadata-cli`，并能自动发现 sourceRoot 或其目标工程父目录下的 `Config/VisualBridge.metadata.json`。Generate 在 `shared.js`、`modules.vbmodule.js`、`mcp.js` 前执行 `metadata generate`，Check 在 Bundle 检查前执行 `metadata check`。CLI 非零退出时立即停止，Bundle 临时目录和输出不会进入构建阶段。
- `module-build-manifest.json` 增加 `metadata` 摘要，记录 manifest、CLI、输入程序集路径与 SHA-256、Provider、Schema、metadata 输出 Hash 和 sourceHash。metadata JSON 留在 sidecar 目录，不进入 JS Bundle。
- 目标工程路径继续使用 `externRoot = ../VisualBridge/Generated`。模块 sidecar 磁盘路径是 `VisualBridge/Generated/Meta/modules/<moduleId>/...`，Project File 只登记 `Meta/modules/<moduleId>/...`。
- `Tests/Integration/target-module-build.test.mjs` 使用真实 .NET fixture 验证 metadata → Bundle → Project File → sidecar lookup，覆盖三份 Bundle、metadata summary、Bundle 排除 metadata、Metadata drift fail-closed 和 Unity Asset Provider 的相对 `externRoot` 装载。

## T12 验证结果

```text
node --check Tools/ModulePackaging/scripts/build.mjs
node --check Tools/ModulePackaging/scripts/metadata.mjs
node --test Tests/Integration/target-module-build.test.mjs
node --test Tests/Integration/unity-asset-provider.test.ts
npm run test:module-packaging
dotnet build Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj --configuration Release
dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj --configuration Release
npm run build:module-builder
npm run check:module-builder
```

以上验证通过。`npm run check` 已执行到 `check:docs`，被既有的 `Doc/Temp contains an unsupported entry` 门禁阻断，具体条目包含 `.gitkeep`、CSharpMetadataSource* 和 CSharpMetadataTasks。Metadata CLI 使用仓库外部 .NET 工具路径注入，未实现 Release 打包或 self-contained CLI 资产。
