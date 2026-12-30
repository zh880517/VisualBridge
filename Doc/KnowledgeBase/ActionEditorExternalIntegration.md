# ActionEditor 外部接入与本地联调方案

本文定义 VisualBridge 与 `D:/GitHub/ActionEditor` 的接入边界、外部包引用方式和跨 Unity / VS Code 开发流程。

## 1. 结论

VisualBridge 的 TypeScript Core 不放入 `Packages/com.kyle.visualbridge`。

`com.kyle.visualbridge` 是 Unity C# 包，只包含 Unity 编译和运行所需的内容。VS Code 扩展、MCP、TypeScript Core、Node Host、Module SDK 和协议生成工具继续由 VisualBridge monorepo 管理。

Unity 包与 VS Code 扩展之间通过两类交接面通信。

1. 离线交接面使用 Integration Profile、Catalog、Authoring Document、稳定 ID 和 JSON Schema。
2. 本机回环 Bridge 使用 Editor Bridge、Runtime Bridge、发现记录、token、消息 Schema 和契约版本。

这两类交接面不要求 Unity 加载 TypeScript，也不要求 VS Code 加载 Unity 程序集。

## 2. 组件所有权

| 组件 | 所在目录 | 是否进入 Unity Package | 主要职责 |
| --- | --- | --- | --- |
| Unity C# Runtime | `Packages/com.kyle.visualbridge/Runtime` | 是 | Metadata、Runtime Bridge、产物加载和 Graph 执行采集 |
| Unity C# Editor | `Packages/com.kyle.visualbridge/Editor` | 是 | Catalog、Compiler、Editor Bridge、Runtime Bridge 宿主和菜单 |
| Unity EditMode Tests | `UnityProject/Assets/VisualBridgePackageTests` | 否 | VisualBridge 开发宿主的 EditMode 测试，不进入 UPM 包 |
| TypeScript Core | `Core` | 否 | 宿主无关的 Project、Document、Catalog、Reference 和事务能力 |
| VS Code UI | `Source/UI`、`Modules` | 否 | Webview 和领域编辑器 |
| VS Code Extension | `Source/Hosts/VSCode` | 否 | 激活、命令、Custom Editor、Bridge 消费和 DAP 检查适配器 |
| MCP Server | `Source/Hosts/MCP` | 否 | AI 使用的 Project、Document、Operation、Reference 和 Runtime 检查入口 |
| Node Host | `Source/Adapters` | 否 | Project Transaction 和文件系统宿主能力 |
| 协议 Schema | `Source/Contracts/Schema` | 否 | Unity、VS Code 和 MCP 共同遵守的协议单一事实来源 |
| 生成的 C# 契约 | `Packages/com.kyle.visualbridge/Editor/Generated` | 是 | Unity 编译时使用的协议 C# 投影 |
| 生成的 TypeScript 契约 | `Products/Generated/Protocol` | 否 | TypeScript 编译时使用的协议投影 |

平台协议以 `Source/Contracts/Schema` 为事实来源，领域协议以各自 `Source/Modules/<domain>/schema` 为事实来源。生成的 TypeScript 和 C# 文件属于派生产物，不能手工分叉维护。

## 3. ActionEditor 的开发引用

建议使用外部源码目录或 Git submodule，让 ActionEditor 直接引用 VisualBridge 仓库中的 Unity Package。

```text
ActionEditor/
├── External/
│   └── VisualBridge/                 # 固定提交的外部源码
├── Packages/
│   ├── com.kyle.action-framework/
│   └── manifest.json
└── Tools/
    └── VisualBridge/
        ├── source-lock.json
        ├── use-local.ps1
        ├── use-release.ps1
        └── verify.ps1
```

开发模式下，ActionEditor 的 `Packages/manifest.json` 使用相对本地路径。

```json visualbridge-schema=visualbridge-primitives.schema.json#/$defs/jsonObject
{
  "com.kyle.visualbridge": "file:../External/VisualBridge/Packages/com.kyle.visualbridge"
}
```

路径相对于 `ActionEditor/Packages/manifest.json` 所在目录解析。

这种方式有以下特征。

- Unity 编译的是外部 VisualBridge 源码中的 Unity 包
- 修改 Unity C# 后可以直接在 ActionEditor 中重新编译
- 修改 TypeScript Core、协议或 VS Code 扩展时仍然在 VisualBridge 根目录执行 Node 工具链
- ActionEditor 不保存一份可编辑的 VisualBridge 包副本
- VisualBridge 的提交历史和 ActionEditor 的提交历史保持独立

ActionEditor 可以通过 VS Code 多根工作区同时打开两个根目录。

```text
ActionEditor/
External/VisualBridge/
```

## 4. VS Code 扩展的本地联调

本地联调需要同时启动 Unity Editor 和 VisualBridge 的 VS Code Extension Host。两侧通过 Editor Bridge 或 Runtime Bridge 通信。

```text
ActionEditor Unity Editor
        │
        ├── com.kyle.visualbridge 的 Unity C# 包
        │
        └── Editor Bridge / Runtime Bridge
                         │
VisualBridge VS Code Extension Host
        │
        ├── VisualBridge Core
        ├── Editors / Modules
        └── VisualBridge MCP 或 Node Host
```

推荐流程如下。

1. 在 VisualBridge 根目录执行 `npm ci`
2. 修改平台协议时更新 `Source/Contracts/Schema`，修改领域契约时更新对应模块的 `schema` 目录
3. 执行 `npm run generate:protocol`
4. 执行 `npm run check:protocol`
5. 执行 `npm run check` 和相关测试
6. 使用 `npm run test:vscode:host` 验证扩展 Host
7. 使用 ActionEditor 的 Unity Editor 验证包编译、菜单和 Profile
8. 涉及连接行为时执行 `npm run test:bridge-e2e` 或 `npm run test:runtime-e2e`

VS Code 扩展打包时，TypeScript Core 会作为扩展构建依赖被打入扩展 bundle。它通过 npm 构建链进入 VSIX，不通过 Unity UPM Package 进入 Unity 工程。

## 5. 内部成品引用

本地路径只用于开发联调。稳定分支和发布流程应固定 VisualBridge 的提交或版本。

`Source/Hosts/MCP/package-lock.json` 建议记录：

```json visualbridge-schema=visualbridge-primitives.schema.json#/$defs/jsonObject
{
  "repository": "VisualBridge",
  "commit": "<commit-sha>",
  "unityPackage": "com.kyle.visualbridge",
  "unityPackageVersion": "0.1.0",
  "protocolContractHash": "<contract-hash>",
  "extensionVersion": "0.1.0",
  "unityVersion": "6000.7.1f1"
}
```

VisualBridge 当前不需要面向外部市场发布 VS Code 扩展。VSIX 通过 GitHub Release 交付，目标项目不保存 VSIX。安装工具读取 [Release 清单](https://github.com/zh880517/VisualBridge/releases/latest/download/visualbridge-release.json)，校验 SHA-256 后安装扩展 bundle，并在更新失败时保留上一版本用于回滚。

首次安装需要一个可交付的 bootstrap 成品。后续更新可以由已安装的扩展工具准备新版本，并在 VS Code 重启时完成替换。VSIX 可以作为 Release 内部资产保留，不需要发布到 Marketplace。目标项目只提交 `VisualBridge.vbproject`、Catalog、Authoring 文档和项目开发配置目录。

正式使用不依赖开发机上的 `D:/GitHub/VisualBridge` 绝对路径。ActionEditor 可以引用固定的 Unity 包成品目录或归档，VS Code 插件使用 GitHub Release 获取 VSIX，目标项目先用源码包与 Builder 生成模块 bundle，再由 Project File 的 `externRoot` 引用该生成目录。

## 6. VisualBridge 开发仓库的源码与成品

VisualBridge 开发仓库同时保存源码依赖、构建工具和运行时产品。目标项目在自己的 Node 工具链中编译内置模块源码与项目扩展，VS Code 运行时只消费目标项目生成的最终模块 bundle。

| 逻辑层 | 当前目录 | 作用 |
| --- | --- | --- |
| 源码 | `Core` | TypeScript Core 源码 |
| 源码 | `Editors`、`Modules/*/src` | 编辑器和领域模块源码 |
| 源码 | `Source/Contracts/Schema` | 协议单一事实来源 |
| 源码 | `Source/Hosts/VSCode/src` | VS Code 扩展源码 |
| 源码 | `Source/Hosts/MCP`、`Source/Adapters` | MCP 和 Node 宿主源码 |
| Unity 源码包 | `Packages/com.kyle.visualbridge` | Unity C# Runtime 和 Editor |
| 成品 | `Products/SDK/Module/*.tgz`、`Products/SDK/MCP/*.tgz` | 模块作者和 MCP 集成使用的独立 SDK 产品 |
| 成品 | `Products/ModuleSources`、`Products/ModuleBuilder` | 目标项目编译所需的内置模块源码包和构建工具 |
| 测试基线 | 测试工程 `Generated/shared.js`、`modules.vbmodule.js`、`mcp.js` | 仓库测试和迁移验证用的三份 Artifact，不是目标项目默认输入 |
| 成品 | `Source/Hosts/Composition/dist` | Project Editor Webview 成品 |
| 成品 | `Source/Hosts/VSCode/dist` | VS Code 扩展 Host bundle 和资源 |
| 成品 | `Products/.staging/VSCode/*.vsix` | 内部安装载荷，不发布到公共市场 |
| 成品 | `Products/Generated/Protocol` | TypeScript 协议投影 |
| Unity 派生成品 | `Packages/com.kyle.visualbridge/Editor/Generated` | Unity 使用的 C# 协议投影 |

仓库产品目录固定为以下形态。

```text
VisualBridge/
├── Source/
│   ├── Contracts/
│   ├── Domain/
│   └── Modules/                 # 内置模块源码
├── SDK/
│   ├── Module/
│   └── MCP/
├── Tools/
│   └── ModulePackaging/         # Module Builder 源码
├── Products/
│   ├── SDK/
│   ├── ModuleSources/
│   └── ModuleBuilder/
└── Packages/
    └── com.kyle.visualbridge/
```

Release 工作流把两个 SDK、内置模块源码包、Module Builder、VSIX 和 Unity UPM 包复制到 `Products/Release/<version>`，并生成带 SHA-256 的 `visualbridge-release.json`。Unity 工具链按清单安装源码包与 Builder，再在目标项目中生成最终模块 bundle。四域 bundle 可以保留为仓库测试基线，不作为目标项目的规范安装输入。

VS Code 侧的模块加载器使用 Project File 的 `externRoot` 和顶层 `artifacts` 指向目标项目生成的 `shared.js`、`modules.vbmodule.js` 和 `mcp.js`，不加载源码包中的 TypeScript。MCP 使用同一组最终 Artifact。

Node 由开发者或目标项目构建流程用于修改 TypeScript、生成协议、编译内置模块与项目扩展、构建最终 bundle 和制作产品包。VS Code、MCP 和 Unity 运行时不编译 TypeScript。

ActionEditor 的正式链接也应指向 VisualBridge 的 Unity 成品包目录或归档。开发者进行本地联调时，才把 Unity 链接切换到 Unity C# 源码包，并在目标项目工具目录使用 Node 重新生成模块和 VS Code 所需成品。

## 7. MCP 的额外边界

当前 `Source/Hosts/MCP` 是 Node 进程。使用 Unity 包和已安装的 VS Code 扩展时，使用者不需要单独安装 Node。若产品包还要求提供 VisualBridge MCP，则需要单独选择一种交付方式：

- 要求用户安装固定版本 Node
- 发布包含 Node Runtime 的独立 MCP 可执行文件
- 把 MCP 作为宿主应用的一部分打包

MCP 不能仅通过 Unity UPM 包或 VSIX 自动获得无 Node 运行能力。该选择应单独记录在消费仓库的安装文档中。

## 8. ActionEditor 专属扩展

如果功能只服务于 ActionEditor，代码放在 ActionEditor 的适配包中。

```text
Packages/com.kyle.action-integrations/
├── Runtime/
├── Editor/
├── Tests/
└── Documentation~/
```

该包可以依赖 `com.kyle.action-framework` 和 `com.kyle.visualbridge`。VisualBridge 基础包保持通用，不直接依赖 Action Framework。通用的 VisualBridge 能力继续在 VisualBridge 仓库实现，ActionEditor 专属的节点、Catalog 标记、配置映射和测试放入适配包。

## 9. 生成物和同步规则

以下文件由 VisualBridge 生成器维护。

- `Products/Generated/Protocol/contracts.d.ts`
- `Products/Generated/Protocol/contracts.g.cs`
- `Packages/com.kyle.visualbridge/Editor/Generated/VisualBridgeProtocolContracts.g.cs`
- 扩展构建目录中的 bundle 和 VSIX 资源

修改协议时，必须先修改 Schema，再生成两侧契约。ActionEditor 中不手工修改生成的 C# 协议文件，也不在 Unity Package 内复制 TypeScript Core。

## 10. 当前改造边界

本方案首期只需要调整接入流程和文档，不要求重构 VisualBridge 的 Core、VS Code Extension 或 Unity 包程序集。

后续如果需要新增跨栈能力，按以下顺序判断代码位置。

1. 平台协议字段、错误码或消息行为变化放入 `Source/Contracts/Schema`，领域字段变化放入对应模块的 `schema` 目录
2. 宿主无关的文档语义变化，放入 `Core` 或对应 `Modules`
3. VS Code 交互变化，放入 `Editors` 或 `Source/Hosts/VSCode`
4. Unity 通用能力变化，放入 `Packages/com.kyle.visualbridge`
5. ActionEditor 专属能力变化，放入 ActionEditor 的集成包

这样可以让 ActionEditor 在本地链接模式下参与 VisualBridge 的完整开发，又能让 VisualBridge 继续作为可独立发布的工具链和 Unity 包使用。

## 11. 防止 TypeScript 被 Unity 识别

VisualBridge 的 TypeScript 源码、Node 依赖和 VS Code 构建产物不应放入 ActionEditor 的 `Assets/`，也不应放入 `Packages/com.kyle.visualbridge/`。

推荐的目录关系如下。

```text
ActionEditor/
├── External/
│   └── VisualBridge/
│       ├── Source/Domain/                  # TypeScript 源码
│       ├── Source/               # VS Code UI 源码
│       ├── Modules/               # 领域模块源码
│       ├── Source/Contracts/              # Schema 与生成器
│       ├── Tools/                 # Extension、MCP、Node Host
│       └── Packages/
│           └── com.kyle.visualbridge/  # Unity C# UPM 包
└── Packages/
    └── manifest.json
```

ActionEditor 的包引用必须指向具体的 Unity 包目录：

```json visualbridge-schema=visualbridge-primitives.schema.json#/$defs/jsonObject
{
  "com.kyle.visualbridge": "file:../External/VisualBridge/Packages/com.kyle.visualbridge"
}
```

不要把引用指向 `External/VisualBridge` 根目录，也不要把 VisualBridge monorepo 复制到 `Assets/`。

Unity Package 目录只放入 C# Runtime、Editor、包 README、`package.json` 和必要的 `.meta` 文件。开发宿主的 Unity EditMode 测试位于 `UnityProject/Assets/VisualBridgePackageTests/`，不会随 UPM 包分发。`Core`、`Editors`、`Modules/*/src`、`Protocol`、`Tools`、`node_modules`、`dist` 和 `.vsix` 都位于 Unity Package 目录之外。`dist` 和 `.vsix` 可以作为 VisualBridge 的成品提交，但不能放进 Unity Package。

通过 `External/VisualBridge` 打开 VS Code 多根工作区时，TypeScript 工具链可以正常运行。Unity 只加载 manifest 指向的 UPM 包目录，不会因为本地链接而导入外部仓库的 TypeScript 源码。

如果未来把 VisualBridge 源码放到 ActionEditor 同一个 Git 仓库，也应保留 `External/VisualBridge` 这一目录边界。不要把 TypeScript 源码放到 `Assets` 或 Unity 包目录中。

## 12. VS Code 扩展与 Core 的源码依赖

VS Code 扩展源码就在 VisualBridge 当前仓库中开发。扩展依赖的宿主无关逻辑继续放在 `Core`，扩展适配和 VS Code API 代码放在 `Source/Hosts/VSCode`。

```text
VisualBridge/
├── Source/Domain/                          # @visualbridge/core 源码
├── Source/Contracts/                      # Schema 与协议生成器
├── Tools/
│   ├── NodeHost/                  # @visualbridge/node-host
│   ├── VSCodeExtension/
│   │   ├── src/                   # 扩展源码
│   │   ├── dist/                  # 扩展成品 bundle
│   │   └── artifacts/             # 内部安装载荷
│   └── VisualBridgeMcp/
└── Modules/
    ├── Entity/src/                # 领域源码
    ├── Graph/src/
    ├── Structured/src/
    └── Table/src/
```

扩展通过 npm workspace 依赖 Core，源码中使用包名导入：

```typescript
import { compareUtf16CodeUnits } from "@visualbridge/core";
```

当前根 `package.json` 已将 `Core` 和 `Source/Hosts/VSCode` 纳入 workspace，扩展的 `package.json` 通过 `@visualbridge/core: "*"` 声明依赖。开发者执行 npm 安装后可以直接类型检查、测试和调试两个 workspace。

构建扩展时，esbuild 将 `@visualbridge/core` 的运行时代码打入 `Source/Hosts/VSCode/dist/extension.js`。VSIX 或内部产品包只携带这个 bundle 和必要资源，不携带 `Source/Domain/**/*.ts`、workspace 目录或 `node_modules`。

因此，Core 的放置规则是：

1. 源码放在 VisualBridge 的 `Core` workspace
2. 扩展源码放在 `Source/Hosts/VSCode/src`
3. 扩展通过 npm workspace 引用 `@visualbridge/core`
4. 构建后由 bundle 携带 Core 的运行时代码
5. Unity Package 只保留 C# 投影和 Unity 侧实现

如果某段逻辑只服务于 VS Code 扩展，放在 `Source/Hosts/VSCode/src`。如果逻辑也被 MCP、Node Host 或其他宿主复用，放在 `Core`。如果逻辑属于 Graph、Entity、Structured 或 Table 领域编辑器，放在对应 `Source/Modules/<domain>/src` 并构建成 `.vbmodule.js` 成品。

## 13. ActionEditor 自有扩展与 VisualBridge SDK

ActionEditor 的专属 VisualBridge 扩展应由 ActionEditor 自己持有源码，VisualBridge 只提供 SDK 和稳定扩展契约。

推荐目录如下：

```text
ActionEditor/
├── Tools/VisualBridgeModules/
│   ├── package.json
│   ├── package-lock.json
│   ├── sources/
│   │   ├── builtin/              # 内置模块源码包
│   │   └── extensions/           # ActionEditor 项目扩展源码
│   ├── build-manifest.json
│   └── generated/Modules/        # Builder 输出的最终 bundle
└── Packages/
    └── com.kyle.action-integrations/
        ├── Runtime/
        ├── Editor/
        └── Tests/
```

三部分职责分别是：

- `Tools/VisualBridgeModules/sources` 保存内置模块源码依赖和 ActionEditor 专属 TypeScript 扩展源码
- `Tools/VisualBridgeModules/generated/Modules` 保存由目标项目 Builder 编译后、由 VS Code 和 MCP 加载的 `.vbmodule.js`
- `com.kyle.action-integrations` 保存需要访问 Unity API、Action Framework 或 VisualBridge C# API 的适配代码

ActionEditor 扩展不应复制 VisualBridge monorepo 或 `node_modules`，也不应把 TypeScript SDK 放进 Unity Package。它应通过版本化源码包、Module SDK 和 Module Builder 编译目标项目自己的最终 bundle。

### SDK 的两种引用模式

开发联调模式使用 VisualBridge 源码中的 SDK：

```json visualbridge-schema=visualbridge-primitives.schema.json#/$defs/jsonObject
{
  "devDependencies": {
    "@visualbridge/module-sdk": "file:../../../VisualBridge/Products/SDK/Module"
  }
}
```

稳定同步模式使用 VisualBridge 构建出的 SDK 成品：

```json visualbridge-schema=visualbridge-primitives.schema.json#/$defs/jsonObject
{
  "devDependencies": {
    "@visualbridge/module-sdk": "file:../Products/SDK/Module/visualbridge-module-sdk-2.0.0.tgz"
  }
}
```

稳定模式应将 SDK 版本写入 `package-lock.json` 和 `visualbridge-extension-lock.json`。锁文件建议同时记录 VisualBridge 源码提交、SDK 版本、协议契约 Hash、模块 API 版本和生成 bundle 的 SHA-256。

### 是否可以直接链接 Git 仓库

可以使用 npm 的 Git 依赖，但当前 `Products/SDK/Module` 与 `Products/SDK/MCP` 位于 VisualBridge monorepo 的子目录中。npm Git 依赖默认把整个 Git 仓库作为一个 package 根目录，不能直接把子目录当成独立 package 安装。因此当前仓库不建议直接写成：

```json visualbridge-schema=visualbridge-primitives.schema.json#/$defs/jsonObject
{
  "@visualbridge/module-sdk": "git+https://example.com/VisualBridge.git#main"
}
```

适合当前结构的方式有三种：

1. 开发期使用 `file:` 链接到本地 `Products/SDK/Module` 或 `Products/SDK/MCP` 目录
2. VisualBridge 生成对应 SDK tgz，外部工程用 `file:` 指向发布清单中的归档
3. 将 SDK 拆成独立仓库或发布到内部 npm registry，再使用 Git tag 或版本号引用

如果以后把 SDK 拆成独立仓库，Git 依赖可以写成：

```json visualbridge-schema=visualbridge-primitives.schema.json#/$defs/jsonObject
{
  "@visualbridge/module-sdk": "git+https://example.com/Products/SDK/Module.git#2.0.0"
}
```

对于当前 monorepo，推荐开发期本地 `file:`，稳定分支使用版本化 `.tgz` 或内部 registry。这样既能直接调试 SDK 修改，又能让 ActionEditor 的锁文件准确记录升级版本。

### 更新同步流程

1. VisualBridge 先发布或生成新的 SDK、内置模块源码包和 Module Builder
2. ActionEditor 更新源码包、Builder 版本和锁文件
3. ActionEditor 编译内置模块源码与项目扩展，并执行类型检查和单元测试
4. Builder 生成带构建摘要和 SHA-256 的目标项目最终 bundle
5. VS Code、MCP 和 CLI 加载同一份生成 bundle
6. Unity 侧只在 C# 适配接口发生变化时更新 `com.kyle.action-integrations`

这样 VisualBridge SDK 的升级不会要求把 VisualBridge 源码复制进 ActionEditor，也不会让 Unity 识别 TypeScript。开发者可以使用本地 `file:` 链接快速联调，稳定分支使用 `.tgz` 和锁文件保证可复现。

## MCP Host 入口更新

外部 AI 工具通过 MCP Host 访问 Project、Document、Transaction 和模块导出工具。
