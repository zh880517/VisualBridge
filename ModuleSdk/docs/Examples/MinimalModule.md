# 最小模块示例

```ts
import {
  MODULE_API_VERSION,
  type ModuleHost,
  type ModuleRegistration,
} from "@visualbridge/module-sdk";

export const manifest = {
  id: "visualbridge.example",
  version: "0.1.0",
  apiVersion: MODULE_API_VERSION,
  editors: ["example"],
};

export function activate(host: ModuleHost): ModuleRegistration {
  host.log("info", "example activated");
  return {
    editors: [/* 返回与 webviews key 对应的 EditorRegistration */],
  };
}
```

实际模块还需要提供 editor 的 semantic、session、webview 或其他所需 facet，并在构建配置中声明 webview 入口。构建后把 `.vbmodule.js` 放入 Authoring Project 的 `Modules` 目录，再在 Project File 中声明它。