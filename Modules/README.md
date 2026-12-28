# Modules/ — 领域模块工作区

这里放**可以整体拷出仓库**的四个领域模块（graph / entity / structured / table）。工作区对平台的唯一
依赖是 `Sdk/visualbridge-module-sdk-<version>.tgz`：模块源码只 `import "@visualbridge/module-sdk"`，
不 import 仓库里任何其它包。契约见 `Doc/Contracts/Appendix-D-ModulePlatform.md` §D.2 / §D.3。

## 布局

```
Modules/
  package.json          私有工作区（6 个 workspace；不在根 package.json 的 workspaces 里）
  package-lock.json     pin Sdk/*.tgz 的 integrity —— 只在 tgz 重建后生成
  .npmrc .nvmrc         与根同一套引擎/精确版本纪律
  build.targets.json    4 个模块的打包配置 + 7 个分发目标
  scripts/build.mjs     打包 + 分发（--check 只校验）
  scripts/check-dependencies.mjs
  Sdk/*.tgz             SDK 二进制产品
  BuiltIn/*.vbmodule.js 内置领域模块 bundle 产品
  Shared/Form/          @visualbridge/form-editor（webview 表单基件）
  Shared/Ui/            @visualbridge/editor-ui（webview 共享 UI）
  Graph/ Entity/ Structured/ Table/
    index.ts            领域 facet 的公开面（宿主/测试从这里取）
    src/module.ts       模块入口：manifest + activate(host)（见下「入口形状」）
    src/                语义 + 会话 + create + mcp facet
    src/webview/        Webview UI（React，打进 bundle 的 webviews 文本）
    test/               语义/会话测试（只依赖 SDK tgz）
```

`Shared/Ui` 的发布源是主仓 `Editors/Ui`。修改该目录后从主仓运行 `npm run build:sdk`，命令会同步入口、`src/` 和 `test/`，保留两套工程的包清单和 tsconfig。`npm run check:sdk` 双向检查文件集合和字节差异。`Shared/Form` 由模块工程独立维护。四域 Webview 均从工程内部解析这两个共享包。SDK tgz 固定写入 `Sdk/`，内置模块 bundle 固定写入 `BuiltIn/`，两者共同构成仓库中的模块产品目录。

## 入口形状（三条硬约定）

1. **入口只导出 `manifest` 与 `activate(host)`。**
2. **入口不要导出 `webviews`。** `buildModule()` 的 wrapper 会用构建配置生成的那一份覆盖它
   （`ModuleSdk/src/build/index.ts:96-102`），入口自己导出的既不生效、也不报错 —— 最容易误以为
   生效的坑。`scripts/build.mjs` 的 `assertEntryShape` 会在打包前直接失败。
3. **输出名固定 `<editor>.vbmodule.js`。** 仓库产品目录使用 `BuiltIn/<editor>.vbmodule.js`，目标工程使用
   `Modules/<editor>.vbmodule.js`，因此分发后不需要改 Project File。

`manifest` 最少四个字段：`id` / `version` / `apiVersion`（必须等于 `MODULE_API_VERSION`）/
`editors`。`sdkVersion` 由打包器根据自身版本写入，只用于诊断。每个 editor 单独登记 `semantic`、`session.createController` 和 Webview。`semantic.references` 即使没有类型也须提供空数组。可选的 `presentation` 给出 `displayName`、`icon` 和 `createTitle`，`debug.connectOnOpen` 表示打开文档时请求连接 Runtime。`activate(host)` 返回 `ModuleRegistration`（`editors[]` +
可选 `validateOptions` / `dispose`）。

`buildModule()` 返回的 `inputs` 记录宿主入口和 Webview 的磁盘输入，打包脚本拒绝解析到本工程之外的文件。`hash` 就是 `sha256:<hex>`，与 Project File `modules[].hash` 同形，可直接写入。

## 分发

`build.targets.json` 的 `targets` 是 7 个工程根目录（`TestData/*` 5 个、`Samples/PreUnityAuthoring`、
`UnityProject/VisualBridgeAuthoring`）。**每个目标只收它自己 Project File 里 `modules[].entry` 声明的那几个
bundle**：声明了却没有 bundle 是错误，目录里多出未声明的也是错误（`npm run check:targets` 会报
drift）。目标目录必须位于 `Assets/` 之外，否则 Unity 会把 `.vbmodule.js` 当资产导入。

## 命令

| 命令 | 作用 |
| --- | --- |
| `npm install` | 只在 tgz 重建后跑（`engine-strict` 要求 Node 26.13.1） |
| `npm run check` | 6 个 workspace 的 `tsc --noEmit` |
| `npm test` | 6 个 workspace 的测试 |
| `npm run build` | 打 4 个 bundle 并分发到 7 个目标 |
| `node scripts/build.mjs --no-distribute` | 只打 4 个 bundle，不写 7 个目标工程（`TestData/**` 只读时用） |
| `npm run check:targets` | 只校验分发与最新产物一致 |
| `npm run check:dependencies` | Modules 独立依赖策略 |

## SDK 升级与仓外复验

SDK 版本以 `build.targets.json` 的 `sdkVersion` 与六个工作区的 tgz 路径为准，模块自身版本可独立更新。升级时先在主仓运行 `npm run build:sdk`，然后进入 `Modules/` 执行 `npm install`。不要在主仓根目录执行 `npm install --prefix Modules`，npm 11.20.0 在该环境会把主仓误加为 `file:..` 依赖。检查锁文件只变更 SDK 的路径、版本和 integrity。

在主仓根目录执行 `node ModuleSdk/scripts/check-external.mjs`。它在仓外复制纯源码与发行包，使用独立锁文件跑 `npm ci`、六个工作区的类型检查与四域构建，检查 TypeScript 和 esbuild 的实际输入。语义测试仍在主仓运行，因为运行时要读取固定的工程样例。
