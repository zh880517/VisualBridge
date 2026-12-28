# @visualbridge/module-sdk

VisualBridge 模块作者使用的只读 SDK。仓库把它打包成 `.tgz` 放进 `Products/Extensions/Sdk/`，内置模块 bundle 分发到测试工程和发布目录。模块工程不反向依赖主仓库源码。

## 子路径

| 子路径 | 用途 |
| --- | --- |
| `@visualbridge/module-sdk` | 模块契约类型（`ModuleBundle` / `ModuleRegistration` / facet）、Core 公开类型与 Protocol 领域类型再导出、`MODULE_API_VERSION`、`MODULE_SDK_VERSION` |
| `@visualbridge/module-sdk/webview` | Webview 骨架：ready proposal、token 回显、`postMessage` 封装、`--vb-*` 主题 Token |
| `@visualbridge/module-sdk/build` | `buildModule()` 与 `ModuleBuildError` |
| `@visualbridge/module-sdk/tsconfig/*.json` | 模块 / Webview 的 TypeScript 基础配置 |

## 最小模块

`buildModule` 从入口读取命名导出 `manifest` 与 `activate`，并注入 `webviews` 及本工具的 `manifest.sdkVersion`。

```ts
import { MODULE_API_VERSION, type ModuleHost, type ModuleRegistration } from "@visualbridge/module-sdk";

export const manifest = {
  id: "visualbridge.example",
  version: "0.1.0",
  apiVersion: MODULE_API_VERSION,
  editors: ["example"],
};

export function activate(host: ModuleHost): ModuleRegistration {
  host.log("info", "example activated");
  return createRegistration(); // 至少返回一个 EditorRegistration
}
```

入口中的 `webviews` 导出不会被读取：`buildModule` 按配置中的 `webviews` 打包并注入虚拟模块。

`activate` 返回 `ModuleRegistration`（`editors`、可选 `validateOptions`/`dispose`）；
`editors` 至少一项，且每个 `EditorRegistration.webview` 必须命中 bundle `webviews` 的 key。

`semantic.storage` 决定解析方法。文本提供 `parseText`，多源提供 `planSources` 和 `parseSources`，两者都实现 `renderSources`、公共语义和生命周期方法。引用类型放入 `semantic.references`，无引用时用空数组。会话使用 `session.createController()`，打开文档时才实例化。可选 `presentation.displayName/icon/createTitle` 描述展示信息，`debug.connectOnOpen` 请求连接 Runtime。

SDK 0.2.0 的 API 仍为 1。`src/index.ts` 显式列出的 Core 类型和运行函数是维护清单，其余 Core 与 Protocol 类型为 API 1 兼容导出。已发行的模块无需补写 `sdkVersion`。构建的 SDK 版本不同时宿主发出警告，API 版本不同则停用模块。

## 打包

构建配置是 CLI 自己的 JSON 输入，不属于 Protocol 文档或 Schema 示例（因此用普通文本围栏，不做 Schema 校验）：

```text
{
  "entry": "src/module.ts",
  "outfile": "dist/example.vbmodule.js",
  "webviews": {
    "example": "src/webview/index.ts"
  }
}
```

```powershell
visualbridge-build-module module.build.json
```

`buildModule()` 先用 esbuild 把每个 Webview 打成 IIFE + CSS，再打宿主入口
（CJS / node22）并把 Webview 文本注入虚拟模块。发布构建默认不写 source map；
产物必须可求值、manifest 合法，且只允许 `require` Node 内置模块。

## Webview 骨架

```ts
import {
  connectWebviewBridge,
  WEBVIEW_THEME_STYLE,
  type WebviewMessageTarget,
} from "@visualbridge/module-sdk/webview";

const bridge = connectWebviewBridge();
await bridge.ready;
bridge.postMessage({ type: "example.hello" });
```

- 模块脚本向宿主发送 `visualbridge.ready` proposal（含 `apiVersion` 与 token）；
- 宿主回显 `visualbridge.readyAck` 的 token 后 `ready` resolve；
- 握手消息不会转发给 `onMessage` 订阅者；
- 主题只消费 `--vb-*` 变量，`WEBVIEW_THEME_STYLE` 提供 VS Code 变量回落。

`referenceBridge` 的迁移不在本骨架范围；宿主负责生命周期握手、reference bridge
与调试窗口消息的路由。

## 仓库内维护

- `npm run build:sdk`：打包到 `Products/Extensions/Sdk/`；
- `npm run check:sdk`：重新打包后与已提交 tgz 比字节；
- tgz 由仓库内确定性 ustar + gzip(stored) packer 生成，不依赖 `npm pack`/zlib 版本；
- SDK 的声明会内嵌 Core 公开 `.d.ts` 与 Protocol `contracts.d.ts`，因此 Core
  公开 API 变化但未重打包也会被 `check:sdk` 检出。

## 扩展文档

发布的 SDK tgz 同时包含 `docs/`。模块作者可以阅读 [模块扩展指南](docs/ModuleExtensionGuide.md)、[API 说明](docs/ModuleSdkApi.md)、[构建说明](docs/ModuleBuild.md)、[打包与导入](docs/ModulePackaging.md) 和 [最小模块示例](docs/Examples/MinimalModule.md)。
