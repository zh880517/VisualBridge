# T8 VBExtern 监听与 VS Code 重载

## 依赖

T1、T4。使用 T5 的 ModuleRegistry generation 和原子发布机制。

## 目标

让 VS Code 监听 Project File 指定的 `externRoot`，在外部产物稳定后校验并重载。

## 影响范围

- `Tools/VSCodeExtension/src/project/projectRegistry.ts`
- `Tools/VSCodeExtension/src/modules/bundleModuleSource.ts`
- `Tools/VSCodeExtension/src/modules/documentFacetRegistry.ts`
- `Tools/NodeHost/src/moduleLoader.ts`
- `Tools/NodeHost/src/projectModuleRegistry.ts`
- VS Code Extension Host 测试

## 监听规则

- 监听 `externRoot/**`
- `VBSource` 不参与运行时监听
- 忽略 `*.tmp`、`*.rollback`、`*.partial`
- 工程关闭时释放 watcher
- `externRoot` 修改时释放旧 watcher，绑定新目录

## 去抖规则

- 默认静默窗口 10 秒
- 允许配置为 30 秒
- 期间任何事件都会重新计时
- 不设置最大等待时间
- 连续构建期间不触发中间重载
- 静默窗口结束后读取稳定快照

稳定快照需要两次读取结果一致，包括文件清单、大小和 hash。

## 成功重载

```text
加载共享 metadata
    ↓
加载模块 metadata
    ↓
创建新 ModuleLoader
    ↓
创建新 ProjectModuleRegistry
    ↓
构建新的 document facets
    ↓
发布新 generation
    ↓
释放旧 Registry
```

## 失败处理

校验失败时：

- 保留最后一个有效 generation
- 标记 extern 状态为 invalid
- 发布 Project File 诊断和 Output Channel 诊断
- 禁止新的模块导出
- 禁止依赖新 metadata 的写入
- 现有会话保留旧内容
- 新会话提示外部依赖无效

干净会话可以自动切换新 generation。脏会话保留草稿并暂停自动写回，等待用户处理 generation 变化。

## 局部验证

- 创建、修改、删除事件
- 10 秒去抖
- 30 秒配置
- 事件持续期间持续延期
- 稳定快照失败
- metadata 合法变更自动重载
- metadata 非法变更保留旧 Registry
- bundle 变更重新创建模块和 Webview
- 脏会话不会被覆盖
- 多工程 watcher 相互隔离
- 共享 externRoot 时事件分发正确

建议命令：

```text
npm run test:unit --workspace visualbridge
npm run test:host --workspace visualbridge
```

## 完成标准

VS Code 能够在不重启扩展的情况下，安全加载 `VBExtern` 的新 metadata、bundle 和 CLI 产物。
