# 模块构建

配置文件示例：

```json
{
  "entry": "src/module.ts",
  "outfile": "dist/example.vbmodule.js",
  "webviews": { "example": "src/webview/index.ts" }
}
```

`buildModule()` 先构建 Webview，再将 Webview 文本注入宿主入口，最终产物是 Node 22 可求值的 CommonJS bundle。发布构建不写 source map，只允许 `require` Node 内置模块。构建完成后检查 manifest、导出函数、webview key 和 bundle 文件扩展名。

模块源码、测试和构建脚本应位于独立的模块工程或明确纳入版本控制的外部工具目录。交付产品目录固定包含 `Sdk/` 与 `Extensions/Modules/` 两个文件夹，模块 bundle 写入 `Extensions/Modules/`，再由 Project File 的 `externRoot` 引用。不要写入 Unity `Assets/`，也不要把 VSIX 复制到目标工程。
