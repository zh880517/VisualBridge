# Runtime Bridge

Runtime Bridge 服务 Unity Editor 的 Play 模式和同机 Player 运行时观察。它提供快照、产物变更事件、调试租约和 Source 映射，和 Editor Bridge 使用独立通道。Player 构建的产物拷贝与构建后处理仍未接线。

进入 Play 模式后由 Editor 宿主启动回环服务，Player 由 Runtime 引导自动启动监听，发现记录位于系统临时目录。VS Code 侧必须显式指定 `instanceId`，陈旧记录不会连接。`getSnapshot` 不占租约，`getDocumentSources` 需要当前连接持有控制租约。

常用菜单是 `Tools / VisualBridge / Runtime Bridge / Status` 和 `Tools / VisualBridge / Runtime Bridge / Start in Play Mode`。Editor Play 服务只监听 `127.0.0.1`，Player 监听边界与认证策略见接入手册。不支持远程设备连接。产物缺失时服务仍可启动，但快照为空。端到端验证使用 `npm run test:runtime-e2e`。
