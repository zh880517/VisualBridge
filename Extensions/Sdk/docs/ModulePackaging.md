# 模块打包与导入

模块 bundle 文件名以 `.vbmodule.js` 结尾。导入前宿主会验证 manifest 的模块 ID、版本、`apiVersion`、入口路径和 SHA-256。Project File 的 `externRoot` 可以把入口指向工作区内独立的工具产物目录，入口自身不能通过 `.`、`..`、符号链接或 junction 逃出 `externRoot` 或 MCP 工作区边界。

`VisualBridge.vbproject` 中的 `externRoot` 与 `modules[].entry` 是工程声明，bundle 文件是工具目录中的派生产物。团队可以提交工具目录中的 bundle，也可以用锁文件恢复，但恢复后仍需重新检查哈希。VSIX 不进入目标工程，使用 GitHub Release 资产安装到用户级 VS Code。

SDK tgz 随 `README.md`、`docs/`、`dist/`、`src/` 和 `tsconfig/` 分发。使用仓库的确定性 packer 生成 `Products/Extensions/Sdk/*.tgz`，`npm run check:sdk` 会校验字节基线。
