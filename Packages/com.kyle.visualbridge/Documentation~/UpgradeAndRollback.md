# 升级与回滚

更新器把下载文件、校验结果、备份和 journal 保留在 `Library/VisualBridge/Toolchain`。流程顺序是读取设置、读取清单、检查兼容性、下载、校验、备份、原子导入、保存设置、更新 Project File 模块入口，再重新检查 Project 和 Compile。

Project File 固定使用 `Config/VisualBridge.vbproject`。升级工具链或重新构建模块时更新 `externRoot`、顶层 `artifacts` 的入口和 SHA-256，并同步确认 `modules[].export` 与生成的 serializer 格式一致。

任一步骤失败都应恢复原来的 SDK、模块文件和设置资产。不要直接删除 lock、journal 或备份。先保留失败证据，按页面显示的错误恢复动作还原文件，再重新执行 Project 校验和 Compiler Generate/Check。

Package 回退通过 `Packages/manifest.json` 改回目标 Git tag 或完整 commit，并让 Unity Package Manager 重新解析。若当前 Editor 无法重载，关闭并重新打开 Unity 后再验证。
