> 状态：本文保留为迁移历史记录。迁移已完成，当前源码目录以 `Source/`、发布产物以 `Products/` 为准，文中的旧 `Src/` 与 `Extensions/` 仅表示迁移前基线。

# 工具与扩展目录迁移方案

本文记录 VisualBridge 当前目录设计与已完成的破坏式迁移。迁移后的源码、工具、产品和文档只引用当前路径，历史结构不参与任何构建、测试、发布或运行时流程。

## 强制约束

- 当前设计是唯一实现，不保留旧路径、旧入口、旧文件名、旧配置字段、兼容别名、适配层、转发层或双写逻辑。
- CLI、MCP、SDK、宿主接口和领域模块使用稳定名称，不用历史版本后缀区分当前实现。
- 历史说明只能放在 `Doc/KnowledgeBase/Archive/`，不能被门禁、构建或运行时读取。
- Unity 工程只消费 `Products/SDK` 与 `Products/Modules` 生成的产品，宿主插件通过 Project File 的 `externRoot` 加载模块 bundle。

## 当前目录

```text
VisualBridge/
├─ Src/
│  ├─ Common/
│  │  ├─ Core/
│  │  ├─ NodeHost/
│  │  ├─ Project/
│  │  └─ Ui/
│  ├─ Protocol/
│  ├─ VSCodePlugin/
│  └─ CLI/
├─ Source/Modules/
│  ├─ Sdk/
│  └─ Modules/
│     ├─ Shared/Ui/
│     ├─ Shared/Form/
│     ├─ Graph/
│     ├─ Entity/
│     ├─ Structured/
│     └─ Table/
├─ Tools/
│  ├─ Build/
│  ├─ Release/
│  ├─ DependencyPolicy/
│  ├─ Documentation/
│  ├─ LargeCorpus/
│  └─ TestSupport/
├─ Packages/
├─ UnityProject/
├─ Products/
│  └─ Source/Modules/
│     ├─ Sdk/
│     └─ Modules/
└─ Doc/
   ├─ KnowledgeBase/
   └─ Temp/
```

## MCP Host

`Source/Hosts/MCP` 是唯一 Node 产品工作区。`visualbridge-mcp` 负责 stdio MCP JSON-RPC，目标项目 `mcp.js` 提供领域和 `<moduleId>.export` 工具。宿主与目标项目共享 `Source/Adapters` 的模块加载、Project Transaction、路径校验、Hash、导出和 Artifact Writer 服务。MCP 保留八个宿主工具 Schema，传输和错误外壳独立于目标项目领域工具。

## 构建与发布

- `Source/Modules` 维护独立 lockfile，bundle 输入只来自该目录及其本地依赖。
- `Tools/Release/build-sdk.mjs` 把 SDK tgz 生成到 `Products/SDK`。
- `npm run build:modules` 生成 `Products/Modules` 下的三份测试 Artifact，并按目标工程 Project File 分发到工程外部生成目录。
- Release workflow 只从 `Products/SDK` 与 `Products/Modules` 打包。
- `Source/Hosts/VSCode`、Unity 安装器和测试夹具只消费生成的 bundle，不引用领域源码。

## 迁移记录

1. 平台共享源码已移动到 `Source`，协议源码已移动到 `Source/Contracts`，VS Code 宿主已移动到 `Source/Hosts/VSCode`。
2. 领域模块与 SDK 已移动到 `Extensions`，模块构建脚本已随工作区移动。
3. MCP Host 源码、测试和依赖已合并到 `Source/Hosts/MCP`，两个旧 workspace 已删除。
4. 根 workspace、lockfile、TypeScript 配置、文档、依赖策略、发布清单、Release workflow、VS Code 脚本、Unity 安装器和 LargeCorpus 引用均指向当前路径。
5. 旧目录、旧入口和旧配置引用已删除，源码目录不保存 bundle 副本。

## 验证

迁移完成后按仓库协作规范运行 `codegraph sync .`、`npm run check`、`npm test`、`npm run check:docs`、`npm run check:protocol`、VS Code Host、VSIX CLI、Unity dotnet 和 Unity CLI 门槛。`git diff --check` 必须通过。

## MCP Host 入口更新

VisualBridge 产品工具运行时统一到 MCP Host。旧的独立 MCP Host 入口在清理阶段删除。
