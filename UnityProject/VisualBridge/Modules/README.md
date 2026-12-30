# VisualBridge 模块源码

真实目标工程把模块源码、项目扩展和独立 lockfile 放在这里。Module Builder 使用这些输入生成 `../Generated/shared.js`、`../Generated/modules.vbmodule.js` 和 `../Generated/mcp.js`。

仓库样例使用根仓库的 `Source/Modules` 构建模块，因此这里只保留目录职责说明。

目标工程源码包包含 Contracts、Kernel、Domain、四个内置模块、Shared Runtime 和 Project/Serialization。Tools/ModulePackaging/entries/mcp.ts 显式绑定四个序列化器，构建结果写入 Generated 三份 Artifact。
