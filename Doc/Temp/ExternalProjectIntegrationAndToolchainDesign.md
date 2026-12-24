# VisualBridge 外部工程接入与工具链管理设计

> 状态：待确认
>
> 本文先冻结接入方向、目录边界、Project Settings 资产、GitHub Release 交付和更新流程。确认通过后再进入独立开发会话。本文阶段不修改代码、不实现安装器、不调整现有目录。

## 1. 设计目标

VisualBridge 需要能够接入多个独立的 Unity 游戏工程。目标工程通过 Git URL 安装 `com.kyle.visualbridge` Unity Package，Unity Editor 通过该 Package 的 Project Settings 页面管理 VisualBridge 工具链。

工具链管理范围包括：

- 安装和更新 VisualBridge VS Code 插件
- 选择、安装和更新 Module SDK
- 选择、导入和更新 VisualBridge 模块
- 配置 SDK 源码和产物目录
- 配置模块扩展源码和 bundle 产物目录
- 配置游戏配置 Authoring Project 目录
- 记录工程选择的工具链版本和资产哈希

VSIX 不进入目标游戏工程的版本库。它由 Unity Package 的 Editor 工具下载并安装到用户的 VS Code 环境。

## 2. 非目标

本阶段不做以下内容：

- 不把 TypeScript Core、Node Host 或 VS Code 源码放进 Unity Package
- 不把 VSIX、`node_modules` 或 Node Runtime 放进目标 Unity 工程
- 不在 Unity Package 内执行任意 TypeScript 源码
- 不把安装缓存作为 Authoring 源文件
- 不把工具链版本字段写进现有 `VisualBridge.project.vbjson`
- 不立即把现有 `VisualBridgeIntegration.json` 迁移成 Unity Asset
- 不在本设计中实现远程设备连接和 Player 产物接线

## 3. 总体边界

```text
目标 Unity 工程
├─ com.kyle.visualbridge
│  ├─ Runtime 程序集
│  ├─ Editor 程序集
│  └─ Project Settings / VisualBridge
│
│  Project Settings 页面负责工具链管理
│       ├─ GitHub Release 清单
│       ├─ VSIX 安装与更新
│       ├─ SDK 选择与导入
│       └─ 模块选择与更新
│
├─ 游戏 C# 程序集
├─ VisualBridge Authoring Project
└─ ProjectSettings/VisualBridgeSettings.asset

用户 VS Code 环境
└─ VisualBridge VSIX
   ├─ Core
   ├─ NodeHost
   ├─ MCP
   └─ 加载目标工程声明的 .vbmodule.js
```

Unity Package 是工程侧的管理入口和 Unity 集成实现。VSIX 是用户级工具载荷。模块 bundle 是工程级选择结果。SDK 主要服务于项目自定义模块的开发和构建。

## 4. 目标工程目录

建议目标工程采用以下目录布局：

```text
GameProject/
├─ Assets/
├─ Packages/
│  ├─ manifest.json
│  └─ packages-lock.json
├─ ProjectSettings/
│  ├─ VisualBridgeIntegration.json
│  └─ VisualBridgeSettings.asset
├─ VisualBridgeAuthoring/
│  ├─ VisualBridge.project.vbjson
│  ├─ Catalog/
│  ├─ Logic/
│  ├─ Entities/
│  ├─ Config/
│  ├─ Tables/
│  └─ Modules/
│     ├─ visualbridge.graph.vbmodule.js
│     ├─ visualbridge.entity.vbmodule.js
│     ├─ visualbridge.structured.vbmodule.js
│     ├─ visualbridge.table.vbmodule.js
│     └─ project.custom.vbmodule.js
├─ VisualBridgeExtensions/
│  ├─ Sdk/
│  ├─ Modules/
│  └─ Build/
└─ Library/
   └─ VisualBridge/
      └─ Toolchain/
```

目录职责如下：

| 目录 | 职责 | 是否提交版本库 |
| --- | --- | --- |
| `Packages/manifest.json` | 通过 Git URL 固定 `com.kyle.visualbridge` 的 tag 或 commit | 是 |
| `Packages/packages-lock.json` | Unity Package Manager 解析出的 Git revision | 是 |
| `ProjectSettings/VisualBridgeSettings.asset` | 工具链选择、路径配置和工程级锁定设置 | 是 |
| `ProjectSettings/VisualBridgeIntegration.json` | 现有 Unity Integration Profile | 是 |
| `VisualBridgeAuthoring` | Authoring Project、Catalog 和游戏配置源文件 | 是 |
| `VisualBridgeAuthoring/Modules` | 当前工程实际加载的模块 bundle | 按工程策略决定，推荐提交或由锁文件恢复 |
| `VisualBridgeExtensions` | SDK 源码、项目模块源码和构建脚本 | 是，存在项目扩展时提交 |
| `Library/VisualBridge/Toolchain` | 下载缓存、临时文件、备份和安装状态 | 否 |
| `Library/VisualBridge/Compiled` | Unity Compiler 派生产物 | 否 |

TypeScript 源码不得放入 `Assets/`，也不得放入 `Packages/com.kyle.visualbridge/`。模块的 `.vbmodule.js` 是 VS Code 运行时产物，必须位于 Authoring Project 根目录内，并由 `VisualBridge.project.vbjson` 显式声明。

## 5. VisualBridge 仓库目录调整

当前仓库中的 Unity Package 继续保留在：

```text
Packages/com.kyle.visualbridge/
```

目标工程的正式引用使用 Unity Package Manager 支持的 Git URL，并固定到 Release tag 或完整 commit：

```json
{
  "dependencies": {
    "com.kyle.visualbridge": "https://github.com/zh880517/VisualBridge.git?path=Packages/com.kyle.visualbridge#v0.1.0"
  }
}
```

Unity Package Manager 从 Git 仓库的 `path` 子目录读取 `package.json`，`#v0.1.0` 用于固定发布版本。正式工程不得引用 `main` 或其他浮动分支。Git 客户端必须在目标开发机上可用。

开发仓库和本地联调仍可以使用 `file:../../Packages/com.kyle.visualbridge`，但该形式只用于 VisualBridge 自身开发宿主和临时调试，不作为目标工程的正式交付方式。

后续在 Package 的 Editor 侧增加工具链管理边界：

```text
Packages/com.kyle.visualbridge/Editor/
└─ Toolchain/
   ├─ VisualBridgeProjectSettings.cs
   ├─ VisualBridgeProjectSettingsProvider.cs
   ├─ VisualBridgeReleaseManifest.cs
   ├─ VisualBridgeArtifactDownloader.cs
   ├─ VisualBridgeVsixInstaller.cs
   ├─ VisualBridgeSdkInstaller.cs
   ├─ VisualBridgeModuleInstaller.cs
   └─ VisualBridgeUpdateTransaction.cs
```

VisualBridge 仓库中的发布输入和生成产物建议按逻辑分层：

```text
VisualBridge/
├─ Packages/com.kyle.visualbridge/       # Unity Package 源码
├─ ModuleSdk/                            # SDK 源码
├─ Modules/                              # 内置模块源码
├─ Modules/Sdk/                          # 确定性 SDK tgz
├─ Tools/VSCodeExtension/                # VSIX 源码和打包脚本
├─ Tools/Release/                        # 发布清单和发布脚本
├─ Products/                             # 本地发布过程中的产品暂存目录
└─ .github/workflows/release.yml         # GitHub Release 工作流
```

`Products/` 可以作为发布过程中的暂存目录，不作为目标工程的运行目录。目标工程通过 GitHub Release 资产获取产品，不引用 VisualBridge 开发仓库的绝对路径。

## 6. Project Settings 资产

Project Settings 页面使用 Unity 原生 Asset 序列化，不使用 `EditorPrefs`，也不把新的工具链设置保存成 JSON。

建议资产路径为：

```text
ProjectSettings/VisualBridgeSettings.asset
```

建议类型为：

```csharp
VisualBridgeProjectSettings : ScriptableSingleton<VisualBridgeProjectSettings>
```

使用 Unity `FilePathAttribute` 将文件固定到 ProjectSettings 目录。设置修改后由 `Save(true)` 写回工程资产。

### 6.1 资产中保存的内容

工具链版本和选择：

- GitHub Release 仓库
- Release 渠道
- 工程目标 VisualBridge 版本
- VSIX 版本
- SDK 版本
- 已选择模块 ID、版本、入口和哈希
- 模块启用状态

工程路径：

- SDK 源码目录
- SDK 产物目录
- 模块扩展源码目录
- 模块 bundle 产物目录
- 游戏配置工程目录
- `VisualBridge.project.vbjson` 文件路径

页面显示状态：

- 当前 Package 版本
- VSIX 安装状态
- SDK 安装状态
- 模块加载状态
- 路径校验结果
- Release 清单读取结果

以下内容不进入 Asset：

- 下载临时文件
- 下载缓存
- 解压临时目录
- 备份文件
- 上一次更新的错误堆栈
- 用户级 VS Code 扩展实际安装路径

这些内容放入 `Library/VisualBridge/Toolchain` 或系统临时目录。

### 6.2 现有 Integration Profile 的关系

现有文件继续保留：

```text
ProjectSettings/VisualBridgeIntegration.json
```

它仍然保存 Catalog Export、Authoring Project 文件和 Compile Output 配置。Project Settings 页面可以编辑或生成它，但不把它和工具链 Asset 混成一个文件。

这样可以保持现有 Profile Schema、`VisualBridgeIntegrationProfileLoader`、Catalog Exporter、四域 Compiler 和既有测试的兼容性。

如果后续决定把 Integration Profile 也改为 `.asset`，应作为独立的配置契约迁移任务处理，并同步更新所有 C# loader、测试、文档和 batch 入口。

## 7. Project Settings 页面

页面注册路径为：

```text
Project Settings / VisualBridge
```

页面包含四个区域。

### 7.1 版本与更新

- 当前 Unity Package 版本
- 当前 VSIX 版本
- 当前 SDK 版本
- 当前模块版本
- Release 渠道
- 检查更新
- 安装或更新 VSIX
- 更新 VisualBridge Package
- 打开更新日志

### 7.2 SDK 管理

- SDK 源码目录
- SDK 产物目录
- 可用 SDK 版本
- 当前选中的 SDK
- 导入 SDK
- 更新 SDK
- 移除 SDK

### 7.3 模块管理

- 模块扩展源码目录
- 模块 bundle 产物目录
- 可用模块列表
- 已导入模块列表
- 模块版本
- Module API 版本
- 哈希校验状态
- 导入模块
- 更新模块
- 移除模块

### 7.4 工程路径

- 游戏配置工程目录
- Authoring Project 文件
- Catalog 目录
- Compile 输出目录
- 路径有效性
- Project File 刷新
- Catalog Generate/Check 快捷入口
- Compile Generate/Check 快捷入口

## 8. 路径规则

为了保证团队协作和 CI 可复现，工程配置路径默认使用 Unity Project 相对路径，统一使用 `/` 分隔。

路径约束如下：

- 游戏配置工程必须位于 Unity Project 内
- Authoring Project 必须位于游戏配置工程目录内
- 模块产物目录必须位于 Authoring Project 根目录内
- `Assets/` 不得包含 TypeScript 源码、Node 依赖和模块源码
- SDK 源码和模块源码可以位于 Unity Project 内的 `VisualBridgeExtensions`，也可以使用明确标记的本机外部路径
- 产物目录不允许通过符号链接、junction 或路径别名逃出工程边界
- 外部源码路径如果未纳入版本控制，页面必须显示本机路径提示

模块入口仍需满足 Project Module 既有规则。导入后必须校验入口位于 Project Root 内、文件以 `.vbmodule.js` 结尾、模块 ID 与 bundle manifest 一致，并且声明的哈希与实际字节一致。

## 9. GitHub Release 交付

每次版本使用 Git tag 创建 Release，例如：

```text
v0.1.0
v0.2.0
v0.2.1
```

每个 Release 上传明确的工具链资产。Unity Package 的正式安装路径是仓库 Git URL，Release 资产主要供 VSIX、SDK、模块和产品清单下载：

```text
VisualBridge-0.1.0.vsix
VisualBridge-ModuleSdk-0.2.0.tgz
VisualBridge-Modules-0.1.0.zip
visualbridge-release.json
SHA256SUMS
```

如需离线安装，可以额外上传 `VisualBridge-UnityPackage-0.1.0.zip` 作为备用载荷。在线正式安装和更新仍以 Git URL 加 Release tag 为准。

模块也可以按模块分别上传，便于 Project Settings 页面选择导入：

```text
visualbridge.graph-0.1.0.vbmodule.js
visualbridge.entity-0.1.0.vbmodule.js
visualbridge.structured-0.1.0.vbmodule.js
visualbridge.table-0.1.0.vbmodule.js
```

产品清单至少记录：

- Release 版本和 tag
- Unity Package 资产
- VSIX 资产
- SDK 资产
- 模块资产
- 每个资产的 SHA-256
- Unity 版本要求
- Protocol Contract 版本
- Module API 版本
- SDK 版本

更新工具优先读取固定的最新清单地址：

```text
https://github.com/zh880517/VisualBridge/releases/latest/download/visualbridge-release.json
```

版本选择需要旧版本或预发布版本时，再通过 GitHub Release API 查询指定 tag。下载完成后必须校验清单中的哈希，不能仅依赖文件名和版本号。

## 10. 安装和更新流程

Project Settings 页面执行更新时采用以下流程：

1. 读取本地 `VisualBridgeSettings.asset`
2. 读取 GitHub Release 产品清单
3. 检查 Unity、Protocol 和 Module API 兼容性
4. 计算更新计划
5. 下载到 `Library/VisualBridge/Toolchain` 临时目录
6. 校验 SHA-256 和资产类型
7. 校验模块 manifest、模块 ID 和 API 版本
8. 备份当前 SDK、模块和资产配置
9. 原子导入 SDK 或模块
10. 更新 `VisualBridgeSettings.asset`
11. 更新 `VisualBridge.project.vbjson` 中的模块入口和哈希
12. 安装或更新用户级 VSIX
13. 请求 VS Code 重载模块
14. 重新校验 Project、Catalog 和模块状态

任何步骤失败都必须恢复原来的模块文件、SDK 文件和 Asset 设置。

VisualBridge Package 自身不能在当前 Unity Editor 进程中直接覆盖。Package 更新应修改 `Packages/manifest.json` 中的 Git revision，并请求 Unity Package Manager 重新解析。若当前 Editor 无法安全重载 Package，应在关闭并重新打开 Editor 后完成切换。

## 11. 版本兼容和更新锁定

工程锁定信息保存在 `VisualBridgeSettings.asset`。至少包括：

- VisualBridge Package 版本
- VisualBridge Package Git URL 和 revision
- VSIX 版本
- Protocol Contract 版本
- Module API 版本
- SDK 版本
- 每个模块的版本和 SHA-256

更新工具需要区分以下状态：

- 可更新
- 已是最新
- 版本不兼容
- 哈希不匹配
- 资产缺失
- 模块 API 不匹配
- VSIX 未安装
- VSIX 已安装但版本不符合工程要求

VSIX 是用户级安装。多个工程需要不同 VSIX 版本时，需要使用独立 VS Code Profile，或者规定所有工程使用同一兼容版本。Project Settings 页面应显示这个冲突，不应静默覆盖另一个工程的插件版本。

## 12. 发布工作流

VisualBridge 仓库后续新增：

```text
.github/workflows/release.yml
```

它在 `v*.*.*` tag 推送时执行：

1. 检查 Package、VSIX、SDK、模块和 Protocol 版本一致性
2. 安装 Node.js 22.22.1 和 npm 10.9.4
3. 执行 `npm ci`
4. 执行 `npm run check`
5. 执行 `npm test`
6. 构建 SDK、模块和 VSIX
7. 打包 Unity Package
8. 生成产品清单
9. 生成 SHA-256 清单
10. 创建 GitHub Release
11. 上传产品资产

Release 生成失败时不得创建可供更新器读取的稳定版本清单。

## 13. 目录调整摘要

| 当前内容 | 调整后的职责 |
| --- | --- |
| `Packages/com.kyle.visualbridge/Editor` | 增加 `Toolchain`，承载 Project Settings 和安装更新实现 |
| `Packages/manifest.json` | 以 Git URL 引用指定 Release tag 或完整 commit |
| `Packages/packages-lock.json` | 保存 Unity Package Manager 解析出的 Git revision |
| `ProjectSettings/VisualBridgeIntegration.json` | 继续作为现有 Integration Profile |
| 新增 `ProjectSettings/VisualBridgeSettings.asset` | 保存工具链版本、模块选择和路径配置 |
| `VisualBridgeAuthoring/Modules` | 保存当前工程加载的模块 bundle |
| 新增 `VisualBridgeExtensions` | 保存 SDK 源码、模块源码和构建脚本 |
| `Library/VisualBridge/Toolchain` | 保存下载缓存、临时文件和回滚备份 |
| 新增 `Tools/Release` | 保存发布清单生成和资产打包脚本 |
| 新增 `.github/workflows/release.yml` | 自动创建 GitHub Release 并上传资产 |
| 新增 `Packages/com.kyle.visualbridge/Documentation~` | 保存目标工程使用的 Package 文档 |

## 14. 目标工程使用文档

目标工程使用的文档随 Unity Package 一起交付，统一放在：

```text
Packages/com.kyle.visualbridge/Documentation~/
├─ README.md
├─ GettingStarted.md
├─ ProjectSettings.md
├─ CSharpMetadata.md
├─ AuthoringProject.md
├─ ToolchainManagement.md
├─ EditorBridge.md
├─ RuntimeBridge.md
├─ UpgradeAndRollback.md
└─ Troubleshooting.md
```

这些文档面向接入工程的开发者和技术美术，不面向 VisualBridge 平台内部开发者。文档内容全部使用中文，代码标识符、菜单名称、命令、Schema 字段和路径保持英文。

### 14.1 `README.md`

说明 Package 的适用范围、支持的 Unity 版本、安装后的第一步操作和文档导航。

需要明确当前支持范围：

- Structured、Entity、Graph 和 Table 的离线 Catalog/Compile
- VS Code Editor Bridge 的 open/reveal
- Play 模式 Runtime Bridge 的快照、事件、租约和 Source 映射
- 由 Unity Project Settings 管理 VSIX、SDK 和模块

同时列出当前限制，例如远程设备连接、Table XLSX Unity 编译和独立 Player 产物接线。

### 14.2 `GettingStarted.md`

提供新工程的完整接入步骤：

1. 在 `Packages/manifest.json` 中加入 `com.kyle.visualbridge` 的 Git URL
2. 打开 `Project Settings / VisualBridge`
3. 配置游戏配置工程目录
4. 选择 SDK 和模块
5. 安装或更新 VSIX
6. 创建或导入 `VisualBridge.project.vbjson`
7. 配置 Integration Profile
8. 生成 Catalog
9. 编译 Authoring 文档
10. 从 VS Code 打开工程

该文档使用一个最小完整目录作为示例，不依赖 ActionEditor 的专用命名。

### 14.3 `ProjectSettings.md`

说明 Project Settings 页面中的每个区域、字段、按钮、校验状态和错误恢复方式。

重点说明：

- `VisualBridgeSettings.asset` 的保存位置
- `VisualBridgeIntegration.json` 的现有职责
- SDK、模块源码和产物目录的规则
- 游戏配置工程目录和 Authoring Project 的关系
- 设置文件是否应提交版本库
- 路径越界、符号链接和本机外部路径的诊断

### 14.4 `CSharpMetadata.md`

说明目标工程如何通过 C# Attribute 提供 Catalog 描述，内容包括：

- Structured Catalog
- Entity Catalog
- Graph Catalog
- Field、Port、Node、Component 和默认值
- 稳定 ID、alias 和 C# 类型名的职责差异
- `VisualBridgeIntegration.json` 中 `catalogExports[].types` 的配置方式
- Catalog Generate、Check 和 drift 处理

该文档需要包含真实 C# 代码片段，并标明哪些类型可以被扫描、哪些构造函数和运行时初始化不会执行。

### 14.5 `AuthoringProject.md`

说明 `VisualBridge.project.vbjson`、Document Roots、Document Types、Catalog、Modules 和 Provider 的工程关系。

需要包含：

- Graph、Entity、Structured 和 Table 的最小声明
- 自定义文件扩展名的路由方式
- `modules[].entry` 的路径约束
- Authoring 源文件和 Unity 派生产物的所有权
- 文件提交、忽略和恢复建议

### 14.6 `ToolchainManagement.md`

说明 GitHub Release、产品清单、VSIX、SDK 和模块的安装更新流程。

需要包含：

- 稳定版本和预发布版本的区别
- 版本兼容检查
- SHA-256 校验
- VSIX 的用户级安装位置
- 模块导入和 VS Code 重载
- 更新失败后的恢复
- Unity Package 自身更新需要重启或 Package Manager 切换

### 14.7 `EditorBridge.md` 和 `RuntimeBridge.md`

分别说明 Unity Editor Bridge 和 Play 模式 Runtime Bridge 的使用方式、连接前置条件、实例选择、常见错误和当前能力边界。

两篇文档需要保持通道独立，不把 Editor Bridge 的 open/reveal 和 Runtime Bridge 的快照、租约、Source 映射混成一个协议。

### 14.8 `UpgradeAndRollback.md`

说明工具链更新的事务过程、备份位置、失败状态、手工恢复方法和版本回退流程。

文档不得建议直接删除 lock、journal 或恢复材料。恢复流程必须保留失败证据，并在恢复后重新执行 Project、Catalog 和 Compile 检查。

### 14.9 `Troubleshooting.md`

按用户可观察现象组织排障内容，例如：

- Project Settings 页面找不到
- GitHub Release 无法读取
- VSIX 安装失败
- SDK 哈希不匹配
- 模块显示为未加载
- Module API 版本不一致
- Authoring Project 路径无效
- Catalog drift
- Compile drift
- Editor Bridge 无法连接
- Runtime Bridge 发现记录陈旧

每一项都需要给出诊断位置、保留数据范围和恢复动作。

## 15. SDK 包中的模块扩展文档

模块扩展开发文档随 `@visualbridge/module-sdk` 一起交付，不放入 Unity Package 的 `Documentation~`。这样模块作者只需要获取 SDK 包，就能获得与当前 SDK 版本匹配的类型、构建说明和扩展约束。

SDK 源码仓库建议增加以下文档目录：

```text
ModuleSdk/
├─ README.md
├─ docs/
│  ├─ ModuleExtensionGuide.md
│  ├─ ModuleSdkApi.md
│  ├─ ModuleBuild.md
│  ├─ ModulePackaging.md
│  └─ Examples/
│     └─ MinimalModule.md
└─ package.json
```

生成的 SDK tgz 需要包含 `README.md` 和 `docs/`，保证通过 Project Settings 导入 SDK 后，模块开发者可以直接阅读对应版本的文档。

SDK 文档应覆盖：

- SDK 安装和目录结构
- `@visualbridge/module-sdk` 的导入方式
- 模块必须导出的 `manifest`、`activate` 和 `webviews`
- `apiVersion`、`sdkVersion`、editor ID 和 reference kind
- semantic、catalog、create、session、webview、mcp 和 debug facet
- 模块源码、测试、构建和 bundle 输出目录
- `.vbmodule.js` 的导入、哈希锁定和更新
- `VisualBridge.project.vbjson` 的 modules 声明
- Workspace Trust、Restricted Mode 和模块执行边界

SDK 文档需要明确模块 bundle 在 VS Code Extension Host 中执行，模块机制提供工程隔离和加载校验，不提供安全沙箱。

Unity Package 的 `Documentation~` 只说明如何选择、导入和更新 SDK 以及如何使用已经构建的模块，不重复 SDK 内的模块 API 文档。

## 16. 后续开发拆分

确认本文后，开发应在新会话中按以下顺序进行：

1. 设计并实现 `VisualBridgeSettings.asset` 数据模型
2. 实现 `Project Settings / VisualBridge` 页面
3. 实现路径校验和工程状态诊断
4. 实现 Release 清单解析和资产下载
5. 实现 SDK 导入和更新
6. 实现模块选择、导入、哈希校验和更新
7. 实现 VSIX 安装和更新
8. 实现更新事务、备份和回滚
9. 实现 GitHub Release 工作流
10. 增加 EditMode、安装器和发布流程验证
11. 整理 Unity Package `Documentation~`
12. 将模块扩展文档打入 SDK tgz
13. 更新正式文档和接入样例

## 17. 当前确认点

本文需要在开发前确认以下决策：

- 工具链设置统一使用 `ProjectSettings/VisualBridgeSettings.asset`
- 现有 `VisualBridgeIntegration.json` 首期继续保留
- VSIX 由 Unity Package 管理并安装到用户 VS Code，不进入目标工程
- SDK 和模块通过 GitHub Release 资产选择导入和更新
- `com.kyle.visualbridge` 通过 GitHub 仓库 URL 加 Release tag 或完整 commit 安装
- `main` 和其他浮动分支不作为正式工程 Package 来源
- 模块 bundle 放入 Authoring Project 的 `Modules` 目录
- TypeScript 源码放在 `VisualBridgeExtensions` 或明确标记的外部源码目录
- 下载缓存和回滚材料放在 `Library/VisualBridge/Toolchain`
- 工具链页面位于 `Project Settings / VisualBridge`
- 目标工程接入文档放在 `Packages/com.kyle.visualbridge/Documentation~`
- 模块扩展开发文档随 `@visualbridge/module-sdk` 一起交付
- 确认通过后，再在新的开发会话中实现，不在本次文档阶段修改代码
