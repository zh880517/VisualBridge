# T13 发布包和安装流程

## 目标

把 Metadata CLI、Provider、Abstractions、Schema、Module Builder 和 Module Sources 放入可校验的 Release 资产，并定义目标工程安装流程。

## 依赖

T12。

## 技术细节

Release 资产至少包括：

- self-contained Metadata CLI，按 RID 分包
- Module Builder tgz
- Module Sources tgz
- Module SDK 和 MCP SDK tgz
- Provider zip，含 `metadata-provider.json`、Provider DLL、Abstractions DLL 和 Schema
- `visualbridge-release.json`
- `SHA256SUMS`

Provider zip 中的 Abstractions DLL 必须与 Metadata CLI 工具根中的 canonical copy 具有相同程序集身份、版本和字节 Hash。安装器只保留一份可加载的 Abstractions copy，Provider 不得携带另一份冲突版本。

Provider target framework 必须属于 CLI 支持矩阵。self-contained CLI 只负责 CLI 自身运行时，Provider 仍需声明目标 framework、RID 依赖和是否允许 framework-dependent 执行。

目标工程安装到：

```text
VisualBridge/Tools/Metadata/bin/<rid>
VisualBridge/Tools/Metadata/providers
VisualBridge/Source
VisualBridge/entries
VisualBridge/Meta/types
VisualBridge/Generated/Meta/modules
```

安装器先验证 Release Manifest 和 SHA-256，再解包工具。工具版本、Provider 版本、Schema Hash 和 SDK 版本写入 `visualbridge-metadata-tools-manifest.json`。

## 验证

- Release 资产清单完整且 Hash 正确。
- 离线目标工程能够安装并运行 CLI。
- Windows、macOS、Linux RID 资产按矩阵验证。
- CLI、Provider 和 Abstractions 的 target framework/RID 组合通过兼容矩阵验证。
- CLI、Provider、Module Builder 版本不一致时安装或生成失败。
- 安装失败不会破坏目标工程已有工具和生成物。

## 实现记录

- `Tools/Release/metadata-release.mjs` 负责按 `win-x64`、`osx-x64`、`linux-x64` 生成 Metadata CLI zip，生成 Provider zip，并在无法执行真实 `dotnet publish` 时提供确定性的 `--fixture` 资产用于离线验证。真实发布使用 `dotnet publish --self-contained true -p:PublishSingleFile=true`，Provider 包的 Abstractions 复制源固定为 `Tools/Metadata/Abstractions` 的构建产物。
- `Tools/Release/generate-manifest.mjs` 将 Metadata CLI 与 Provider 包纳入 Release Manifest 和 `SHA256SUMS`，同时记录 RID、target framework、自包含标记和 Provider 支持矩阵。缺少任意 RID CLI 或 Provider 包时清单生成失败。
- `Tools/Release/install-metadata-tools.mjs` 提供离线安装和工具锁定清单。安装前验证所有资产和兼容矩阵，安装过程使用临时 staging 目录和失败回滚，Provider Abstractions 只复制到 CLI canonical 目录。
- `Tests/Integration/release-packaging.test.mjs` 覆盖 RID 资产完整性、重复生成字节稳定、Release Manifest/SHA256SUMS、Provider canonical Abstractions、target framework/RID 兼容、离线目标工程安装和坏包失败后保留旧工具。

T13 验证入口：

```text
node --test Tests/Integration/release-packaging.test.mjs
node --check Tools/Release/metadata-release.mjs
node --check Tools/Release/install-metadata-tools.mjs
```

## 非目标

不实现商业分发服务和在线账号认证。
