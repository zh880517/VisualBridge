# 故障排查

| 现象 | 诊断位置 | 恢复动作 |
| --- | --- | --- |
| 找不到 Project Settings 页面 | Unity Package Manager、Console | 确认 Package 已解析且 Editor 程序集无编译错误，重开 Project Settings |
| Release 无法读取 | 页面清单状态、网络和 GitHub URL | 检查固定清单地址与代理，选择可访问的 tag，不使用浮动分支 |
| VSIX 安装失败 | `Library/VisualBridge/Toolchain` 安装记录、VS Code Output | 确认 VS Code CLI 可用，重试用户级安装并检查版本冲突 |
| SDK 哈希不匹配 | 清单 SHA-256 与下载文件 | 删除对应临时下载，重新下载，保留失败记录 |
| 模块未加载或 API 不一致 | Project File 的 `modules`、VS Code Output | 校验入口路径、manifest ID、apiVersion 和哈希后重新导入 |
| Authoring Project 路径无效 | Project Settings 路径状态 | 将路径改为工程内规范路径，避免 `..`、符号链接和 junction |
| Catalog 或 Compile drift | Unity Console 和 Check 退出码 | 先检查源文件和 Profile，再执行对应 Generate |
| Editor Bridge 无法连接 | Unity Console、VS Code Output | 打开正确工作区，显式选择实例，确认 VSIX 服务已启动 |
| Runtime Bridge 记录陈旧 | 系统临时目录发现记录和 Play 状态 | 退出并重新进入 Play，使用新的 `instanceId` |

恢复时保留 `Library/VisualBridge/Toolchain` 中的错误证据，不要用删除缓存掩盖失败原因。