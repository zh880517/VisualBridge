# Editor Bridge

Editor Bridge 负责 Unity 与 VS Code 之间的 open/reveal 请求。它使用本机统一帧通道和 token 握手，不能写 Authoring 文件、Catalog 或编译产物。

前置条件是 VS Code 已安装 VisualBridge VSIX 并打开包含 `Config/VisualBridge.vbproject` 的关联工作区。在 Unity 菜单选择 `Tools / VisualBridge / Editor Bridge / Open in VS Code…`，显式选择匹配的 VS Code 实例后再 Connect。多个实例匹配时必须手动选择，系统不会静默挑选。

连接失败时查看 Unity Console 和 VS Code Output。确认工作区包含有效的 `VisualBridge.vbproject`、模块 Bundle 已加载且 Bridge 服务处于运行状态。目标工程不需要把 VSIX 放进 Unity 工程，VSIX 安装在使用者的 VS Code 用户环境中。
