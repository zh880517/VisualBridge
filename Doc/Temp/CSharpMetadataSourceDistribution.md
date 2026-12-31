# C# 模块元数据来源方案：工具发布与目标工程接入

## 1. 发布资产

C# Metadata 工具不作为 Unity Package 内的 Editor 菜单发布。建议由 VisualBridge Release Manifest 统一发布以下资产：

| 资产 | 内容 | 目标用途 |
| --- | --- | --- |
| Metadata CLI | 独立 .NET CLI 或 self-contained executable | 扫描 C# DLL，生成共享 metadata、模块 metadata 和 Catalog |
| Metadata Abstractions | Provider 编译所需的稳定 C# 契约程序集 | 自定义 Module Metadata Provider 编译依赖 |
| Built-in Providers | Structured、Entity、Graph、Table 和 shared type provider | 内置领域生成 |
| Module Builder | Node 入口、目标工程编排和 Artifact 构建 | 调用 Metadata CLI 并生成三份 Bundle |
| Metadata Schemas | `.vbtypes`、四域 Catalog 和 Provider 输出 Schema | 生成时校验和目标工程消费 |
| Build Manifest | 工具、Provider、Schema、Module SDK 的版本和 Hash | 目标工程锁定兼容闭包 |

发布资产应带版本、入口、依赖版本和 SHA-256。目标工程不应依赖仓库相对路径、开发机全局工具或 Unity Editor 安装目录中的临时文件。

### 1.1 Release 包结构

现有 Release 资产已经包含 Module Builder、Module Sources、Module SDK、MCP SDK、VSIX、Unity Package、目标项目文档、`visualbridge-release.json` 和 `SHA256SUMS`。C# Metadata 方案在同一 Release 中增加以下资产：

```text
Products/Release/<releaseVersion>/
├─ visualbridge-release.json
├─ SHA256SUMS
├─ visualbridge-module-builder-<sdkVersion>.tgz
├─ visualbridge-module-sources-<sdkVersion>.tgz
├─ visualbridge-module-sdk-<sdkVersion>.tgz
├─ visualbridge-mcp-sdk-<sdkVersion>.tgz
├─ visualbridge-metadata-cli-<toolVersion>-<rid>.zip
├─ visualbridge-metadata-providers-<toolVersion>.zip
├─ VisualBridge-TargetProjectDocs-<releaseVersion>.zip
├─ VisualBridge-UnityPackage-<releaseVersion>.zip
└─ VisualBridge-<releaseVersion>.vsix
```

Metadata CLI 的每个运行平台使用独立 RID 资产。Provider 包包含 `metadata-provider.json`、Provider 程序集、Metadata Abstractions 程序集和 Provider Schema。Release Manifest 记录每个资产的 kind、版本、入口、依赖和 SHA-256，目标工程先校验 Manifest，再解包任何工具。

## 2. 目标工程的推荐布局

目标工程可以采用以下布局。路径可以由 Project Settings 调整，但必须保持每个根目录位于工程根内。

```text
TargetProject/
├─ Config/
│  ├─ VisualBridge.vbproject
│  ├─ VisualBridge.metadata.json
│  └─ Catalog/
├─ VisualBridge/
│  ├─ Meta/
│  │  ├─ types/
│  │  └─ modules/
│  ├─ MetadataProviders/
│  ├─ Tools/
│  │  └─ Metadata/
│  ├─ Modules/
│  └─ Generated/
└─ Library/
   └─ VisualBridge/
      └─ Compiled/
```

目录职责如下：

- `Config/VisualBridge.metadata.json` 保存程序集、Provider、Catalog 输出和模块 metadata 配置。
- `Config/Catalog` 保存四域 Catalog 生成物。
- `VisualBridge/Meta/types` 保存共享 `.vbtypes.json`。
- `VisualBridge/Generated/Meta/modules` 保存模块 sidecar。Project File 使用相对 `externRoot` 的 `Meta/modules` 路径。
- `VisualBridge/MetadataProviders` 保存目标项目自定义 Provider 的受信任工具包或其引用。
- `VisualBridge/Tools/Metadata` 保存目标工程实际使用的 CLI、Module Builder 和锁定清单。
- `VisualBridge/Generated` 保存 `shared.js`、`modules.vbmodule.js` 和 `mcp.js`。
- `Library/VisualBridge/Compiled` 保存 Unity Compiler 的派生产物，不进入模块发布 Bundle。

## 3. 工具放入目标工程的方式

### 3.1 开发和 CI 模式

目标工程从发布包解出 Metadata CLI、Module Builder、Metadata Abstractions、内置 Provider 和 Schema，放入 `VisualBridge/Tools/Metadata`。工程提交工具版本清单和 SHA-256，不提交运行时缓存。

这种模式适合团队协作和 CI，因为所有开发者使用同一组工具，不依赖本机安装的 .NET 全局工具或 Unity 路径。

### 3.2 源码包模式

目标工程可以使用 VisualBridge 源码包、Module SDK 和 Module Builder 源码自行构建工具。构建过程需要把工具版本、Provider 版本、Schema Hash 和 Module SDK 版本写入 Build Manifest。

源码包模式适合需要调试 Provider 或维护自定义模块的项目。最终发布仍应锁定构建后的 CLI 和 Builder 版本，避免运行时依赖源码目录。

### 3.3 Provider 供应方式

自定义 Provider 作为模块工具资产的一部分分发。目标工程的 Provider 注册清单只引用受信任工具根目录内的 Provider 描述文件，并校验 Provider 程序集 Hash。

业务 C# DLL 位于 Unity 编译输出目录，属于被扫描输入。它不放入 Provider 工具目录，也不承担 Provider 执行职责。

### 3.4 首次安装流程

目标工程的首次安装由项目工具维护者或 CI 执行，步骤固定如下：

1. 获取目标 VisualBridge Release 的 `visualbridge-release.json` 和 `SHA256SUMS`。
2. 校验 Release 版本、平台 RID 和所有下载资产的 SHA-256。
3. 将 `visualbridge-module-sources-<sdkVersion>.tgz` 解包到 `VisualBridge/Source`。
4. 将 Module Builder tgz 安装到目标工程的工具工作区，并固定 `package-lock.json`。
5. 将 Metadata CLI 解包到 `VisualBridge/Tools/Metadata/bin/<rid>`。
6. 将 Provider 包解包到 `VisualBridge/Tools/Metadata/providers`，校验每个 Provider 的程序集 Hash。
7. 将 Module SDK、MCP SDK 和 Provider Abstractions 安装到对应的 Node 或 .NET 工具依赖目录。
8. 创建 `VisualBridge/entries`、目标项目的 `Source/Project/Serialization` 和需要的模块扩展目录。
9. 写入或校验 `Config/VisualBridge.metadata.json`、`Config/VisualBridge.vbproject` 和工具锁定清单。
10. 执行一次 Metadata Generate、Module Builder Generate 和 Unity Compiler Check。

安装过程不修改业务 C# 源码，不把 Unity `Library` 目录复制进工具目录，也不把 Metadata CLI 放入 Unity Package。

### 3.5 目标工程工具布局

建议安装后的工具区域如下：

```text
VisualBridge/
├─ Source/                         # Module Sources 解包内容
├─ Modules/                        # 目标项目模块扩展
├─ entries/                        # Module Builder 的目标项目入口
├─ Tools/
│  └─ Metadata/
│     ├─ bin/<rid>/
│     │  └─ visualbridge-metadata-cli
│     ├─ providers/
│     │  ├─ metadata-provider.json
│     │  ├─ *.Metadata.dll
│     │  └─ schemas/
│     ├─ visualbridge-module-builder.tgz
│     ├─ visualbridge-metadata-tools-manifest.json
│     └─ package-lock.json
├─ Meta/
│  ├─ types/
│  └─ modules/
└─ Generated/
```

Module Builder 的 `sourceRoot` 必须能看到 `Source/`、目标项目的 `Source/Project/Serialization` 和 `entries/`。目标项目的 `Modules/` 内容通过入口文件或项目扩展映射进入 Builder 输入，不直接复制到发布 Bundle。

### 3.6 首次生成和日常更新

首次安装完成后，目标工程运行以下逻辑命令：

```text
visualbridge-module-builder --source-root VisualBridge --entry-root VisualBridge/entries --output VisualBridge/Generated \
  --metadata-manifest ../Config/VisualBridge.metadata.json --metadata-cli Tools/Metadata/bin/visualbridge-metadata-cli
visualbridge-module-builder --source-root VisualBridge --entry-root VisualBridge/entries --output VisualBridge/Generated --check \
  --metadata-manifest ../Config/VisualBridge.metadata.json --metadata-cli Tools/Metadata/bin/visualbridge-metadata-cli
```

Builder 内置的 Node wrapper 负责选择外部 CLI、传入 manifest 和收集结构化日志。`--metadata-cli` 可以指向 CLI 可执行文件、已构建的 .NET DLL 或 .csproj，CLI 不打包进 Builder。未提供 manifest 时 Builder 保持只构建三份 Bundle 的兼容行为。

日常更新只重新执行 Builder Generate 和 Check。Builder 在 Bundle 前依次执行 metadata generate/check，metadata 失败时停止 Bundle 阶段。构建摘要记录 manifest、CLI、输入程序集 SHA-256、Provider、Schema、metadata 输出 Hash 和三份 Bundle Hash。生成失败时保留上一组有效 metadata、Catalog 和 Bundle。

### 3.7 工具锁定清单

`visualbridge-metadata-tools-manifest.json` 需要记录：

- Release version
- Metadata CLI version、RID 和 SHA-256
- Module Builder version 和 SHA-256
- Module Sources version 和 SHA-256
- Module SDK、MCP SDK 和 Protocol version
- Provider ID、Provider version、程序集 SHA-256
- Schema ID、Schema version 和 Schema SHA-256
- 生成命令版本和输入 manifest SHA-256

CI 在执行 Generate 前先校验锁定清单。锁定清单与 Release Manifest 不一致时，先完成工具升级，再生成业务 metadata。

## 4. 目标工程的生成流程

推荐生成顺序如下：

```text
1. 编译 Unity C# 或 dotnet C# 工程
2. 等待所有根程序集生成完成
3. Module Builder wrapper 调用 Metadata CLI，生成 Meta/types、Generated/Meta/modules 和四域 Catalog
4. Module Builder wrapper 调用 Metadata Check，校验输出和 sourceHash
5. Metadata Check 成功后，Module Builder 生成 shared.js、modules.vbmodule.js、mcp.js
6. 更新 Project File 的 Artifact Hash 和 metadata 引用
7. Unity Compiler Generate 或 Check
8. VS Code / MCP 消费 Project File、Catalog、metadata 和 Bundle
```

Metadata CLI 不替代 Unity 或 dotnet 构建。它必须在 C# 编译成功后运行。程序集缺失、依赖闭包不完整或编译输出过期时，生成失败并保留上一组有效派生产物。

## 5. 目标工程如何使用生成结果

### 5.1 Unity Compiler

Unity Compiler 读取 `Config/Catalog` 中由 Metadata CLI 生成、并由 Project File `documentTypes[].catalogs` 绑定的外部 Catalog。它生成 `Library/VisualBridge/Compiled` 下的领域编译产物和 Source Mapping，不读取 C# 程序集，不重新生成 Catalog。Structured/Entity 在迁移期只拒绝 `source.status = stale` 的 Catalog。

### 5.2 VS Code 和 MCP

VS Code 和 MCP 通过 `Config/VisualBridge.vbproject` 找到：

- `externRoot`
- `modules[].typeMetadata`
- 四域 Catalog 路径
- 三份 Bundle Artifact

宿主读取 `.vbtypes.json` 和模块 sidecar 时校验 namespace、文件路径、Hash 和 Schema。顶层 metadata 以 Project 根解析，模块 sidecar 以 `externRoot` 解析，Project File 只登记 `Meta/modules/<moduleId>/...`。模块 Bundle 不直接读取这些文件，metadata 由宿主或 Module Runtime registry 提供。Restricted workspace 不执行 Bundle，Trusted workspace 在 sidecar 或 Bundle 缺失、过期时保持 fail-closed。

### 5.3 Module Builder

Module Builder 读取 Metadata Source Manifest、Provider Registry、模块源码、Module SDK 和 Protocol 版本。提供 `--metadata-manifest` 后，`scripts/metadata.mjs` 先调用外部 Metadata CLI，再构建三份 Bundle 和 `module-build-manifest.json`。Project File 继续把 `externRoot` 指向 `VisualBridge/Generated`，`modules[].typeMetadata[].path` 只写 `Meta/modules/<moduleId>/...`。构建摘要的 metadata 区域记录 CLI、Provider、Schema 和输入 DLL Hash。Metadata JSON 保持在 sidecar 目录，不会被打入任何 JS Bundle。

## 6. 版本和升级

目标工程应提交一份工具闭包清单，至少锁定：

- Metadata CLI 版本和 Hash
- Metadata Abstractions 版本
- Module Builder 版本和 Hash
- Module SDK 版本
- 每个 Provider 的 `providerId`、版本和程序集 Hash
- Metadata Schema ID 和版本
- Protocol Contract 版本

升级任一工具时，先运行 Metadata Check 和 Module Builder Check，再运行四域 Compiler Check。Provider API、Module API 或输出格式不兼容时，构建必须在生成前失败。

生成物更新采用以下策略：

1. 先在临时目录完成所有输出规划和 Schema 校验。
2. 所有输出成功后再执行原子替换。
3. 失败时保留上一组可用的 Catalog、metadata 和 Bundle。
4. 生成清单记录输入 DLL、Provider、Schema 和输出 Hash。

## 7. 发布边界

正式发布包包含工具、Provider、Schema、Module SDK 和 Build Manifest。以下内容属于目标工程缓存或派生产物，不进入 VisualBridge 工具发布包：

- Unity `Library/ScriptAssemblies`
- `Library/VisualBridge/Compiled`
- 项目业务 C# DLL
- 目标项目的 `Meta/types` 和 `Generated/Meta/modules` 具体文件
- 目标项目的四域 Catalog
- 目标项目的 `Generated` Bundle

目标工程可以提交这些生成结果，也可以在 CI 中生成。两种模式都必须使用同一套工具版本和 Hash 校验规则。

## 8. 首次接入验收

目标工程首次安装工具后，应验证以下流程：

1. C# 编译输出可以被 Metadata CLI 找到。
2. 依赖程序集闭包可以完整解析。
3. `.vbtypes.json`、模块 sidecar 和四域 Catalog 均通过 Schema。
4. Provider 注册清单的程序集 Hash 正确。
5. `modules[].typeMetadata` 能定位生成的 sidecar。
6. Module Builder 能生成三份 Bundle 并更新 Artifact Hash。
7. Unity Compiler 能消费 Catalog 并生成 Compiled Data。
8. VS Code 和 MCP 能在同一 Project File 下读取模块和 metadata。
9. 删除或修改任意输入后，Metadata Check 能报告 drift。
10. 生成失败时上一组有效产物仍然可用。

## 9. 发布平台待决项

正式发布前需要冻结以下平台矩阵：

| 项目 | 需要确定的内容 |
| --- | --- |
| 操作系统 | Windows、macOS、Linux 的支持范围 |
| CPU 架构 | x64、arm64 是否都提供原生工具 |
| .NET 运行时 | framework-dependent 还是 self-contained |
| Unity 版本 | Unity 6000.7 及后续版本的程序集兼容范围 |
| Node 入口 | Module Builder 是否统一通过 Node 调用 CLI |
| Provider 执行 | 同进程受信任执行，还是默认独立子进程 |
| 工具更新 | 工具包是否由项目锁文件或 Release Manifest 固定 |

默认建议是发布 Windows、macOS 和 Linux 的 self-contained CLI，Module Builder 通过统一 Node 入口调用。Provider 先放在受信任构建进程中执行，出现不受信任模块场景后再切换到独立子进程协议。

## 10. T13 已冻结的发布与安装实现

T13 将平台矩阵冻结为 `win-x64`、`osx-x64` 和 `linux-x64`，Metadata CLI 的目标框架为 `net10.0`。每个 CLI zip 包含 `bin/<rid>/metadata-cli.runtime.json`，明确 RID、目标框架和 `selfContained: true`，并把唯一的 `VisualBridge.Metadata.Abstractions.dll` 放在同一工具根的 CLI 目录中。CLI 自包含 .NET 运行时，Provider 仍按包中的兼容清单声明 target framework、支持 RID 和 framework-dependent 约束。

Provider 包保留 Registry 可读取的 `metadata-provider.json`，并在 `providers/<providerId>/` 下保存每个内置 Provider 的清单。Provider 程序集只保留一份，包内的 Abstractions 位于 `abstractions/VisualBridge.Metadata.Abstractions.dll`。安装时先和 CLI 目录中的 canonical copy 比较程序集身份所对应的字节 Hash，再把 Provider 文件复制到 `VisualBridge/Tools/Metadata/providers`，不会把第二份 Abstractions 放入可加载目录。Provider Schema、Metadata Source Schema 和 Type Metadata Schema 一起进入 zip。

`Tools/Release/generate-manifest.mjs` 收集这些资产并把 `rid`、`targetFramework`、`selfContained` 或支持 RID 写入 `visualbridge-release.json`。三份 RID CLI 和一个 Provider 包是必需资产。`SHA256SUMS` 与清单逐条交叉校验，目标工程只接受同一清单中的文件。

`Tools/Release/install-metadata-tools.mjs` 只从本地 Release 目录安装。它先校验 Release Manifest、SHA-256、RID 和 target framework，再在目标工程外的临时目录解包 Module Sources、Module Builder、SDK、CLI 和 Provider。目标路径固定为 `VisualBridge/Tools/Metadata/bin/<rid>`、`VisualBridge/Tools/Metadata/providers`、`VisualBridge/Source`、`VisualBridge/entries`、`VisualBridge/Meta/types` 和 `VisualBridge/Generated/Meta/modules`。所有准备成功后才通过目录替换提交，失败时保留原有工具与生成物。安装完成写入 `visualbridge-metadata-tools-manifest.json`，记录 Release、CLI、Builder、Sources、SDK、Provider、Schema 和输入清单 Hash。

## 11. T15 发布与接入门禁状态

T15 已完成。真实 self-contained Metadata CLI 已按 `win-x64`、`osx-x64` 和 `linux-x64` 生成，Provider 包、Release Manifest 和 `SHA256SUMS` 通过重复生成与逐项 Hash 校验。离线目标工程安装测试确认 staging 回滚、唯一 Abstractions copy、Module Sources 和 Builder 资产安装路径都符合本文件的布局约定。

目标工程集成测试进一步确认 Metadata CLI 先于三份 Bundle 运行，metadata JSON 留在 sidecar 目录，Bundle 不包含 metadata JSON，Project File 使用相对于 `externRoot` 的 sidecar 路径。完整 T15 命令和限制见 [`CSharpMetadataTasks/T15-EndToEndGates.md`](CSharpMetadataTasks/T15-EndToEndGates.md)。
