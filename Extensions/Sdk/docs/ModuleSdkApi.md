# Module SDK API

`@visualbridge/module-sdk` 导出 `ModuleBundle`、`ModuleRegistration`、`ModuleHost`、editor registration、facet 类型、`MODULE_API_VERSION` 和 `MODULE_SDK_VERSION`。`webview` 子路径导出 ready proposal、token 握手、消息封装和 `WEBVIEW_THEME_STYLE`。`build` 子路径导出 `buildModule()` 与 `ModuleBuildError`。

`apiVersion` 是宿主兼容契约。API 版本不一致时模块会停用。`sdkVersion` 用于诊断和警告，已发行模块可以省略。editor ID、reference kind 和文档类型 ID 必须保持稳定，变更会影响已有 Project File。

模块的 semantic 方法负责解析、渲染、引用和生命周期。Catalog facet 负责 Catalog 解析与 registry 构建。Session controller 只在文档打开时创建。Webview 必须完成 `visualbridge.ready` 和 token 回显握手。