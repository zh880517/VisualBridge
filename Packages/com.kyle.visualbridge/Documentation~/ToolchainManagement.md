# 工具链管理

Project Settings 从固定地址读取稳定清单 `https://github.com/zh880517/VisualBridge/releases/latest/download/visualbridge-release.json`。需要旧版本或预发布版本时按 tag 查询 Release API。清单记录 Release tag、资产 URL、SHA-256、Unity 版本要求、Protocol Contract 版本、Module API 版本和 SDK 版本。目标工程的完整离线手册位于清单中 `kind` 为 `docs` 的资产，Unity Package ZIP 自身也包含同一套 `Documentation~`。

更新流程会先检查兼容性，再下载到 `Library/VisualBridge/Toolchain` 临时目录，校验 SHA-256、资产类型、模块 manifest、模块 ID 和 API 版本，最后原子导入。VSIX 安装到用户级 VS Code。模块导入后需要刷新 Extension Host 或重新加载 VS Code 窗口。

稳定版本适合团队协作。预发布版本必须由页面显式选择。多个工程要求不同 VSIX 版本时页面显示冲突，不会静默覆盖另一个工程的安装版本。Package 自身更新通过修改 `Packages/manifest.json` 的 Git revision 并让 Unity Package Manager 重新解析完成。无法在当前 Editor 安全重载时，关闭并重开 Unity。
