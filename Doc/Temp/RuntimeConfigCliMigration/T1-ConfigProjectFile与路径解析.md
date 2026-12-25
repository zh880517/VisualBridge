# T1 Config Project File 与路径解析

## 依赖

T0。

## 目标

让 `Config/VisualBridge.vbproject` 成为插件和 CLI 的唯一工程入口，并通过 `externRoot` 定位所有外部运行产物和通过模块 export 配置定位输出产物。

## 影响范围

- `Protocol/Schema/visualbridge-project.schema.json`
- `Protocol/Generated/*`
- `Core/Project/*`
- `Tools/NodeHost/src/*`
- `Tools/VisualBridgeCli/src/cli.ts`
- `Tools/VSCodeExtension/src/project/projectRegistry.ts`
- `Tools/VSCodeExtension/src/modules/*`
- `Samples/PreUnityAuthoring`
- `UnityProject/VisualBridgeAuthoring` 迁移样例

## 实现内容

- Project File 支持 `Config/VisualBridge.vbproject`
- 增加 `externRoot`
- 增加共享 metadata 文件声明
- 增加模块 metadata 文件声明
- 增加 `modules[].export.formatId`
- 增加 `modules[].export.outputRoot`
- 增加 `modules[].export.extension`
- 将 module entry 和 metadata path 解析基准统一为 `externRoot`
- 将 document root 和 outputRoot 解析基准设为 `Config`
- 生成 `configRootUri`、`projectRootUri`、`externRootUri`
- 规范化路径并拒绝目录越界、符号链接和重复目标
- 拒绝两个模块声明相同的 `formatId` 或相同的输出根和扩展名组合

## 局部验证

- Project File 正常解析
- `../VBExtern` 能解析为 ProjectRoot 下的目录
- `Compiled/Table` 能解析为 `Config/Compiled/Table`
- 越界的 externRoot 和 outputRoot 被拒绝
- 缺失 export extension 被拒绝
- 扩展名必须以 `.` 开头并符合路径规则
- metadata、bundle 和 outputRoot 不能逃出工程根目录
- 多个 Project File 的路径相互隔离
- Project File 变更后旧 extern watcher 能释放

建议命令：

```text
npm run check --workspace @visualbridge/core
npm run check --workspace @visualbridge/node-host
npm run test --workspace @visualbridge/node-host
```

## 完成标准

CLI 和 VS Code 都能从 `Config/VisualBridge.vbproject` 解析工程根、Config 根、VBExtern 根和每个模块的导出路由。路径不再依赖硬编码的 `VBExtern` 或 Unity Project 推断。

## 后继任务

T2、T4、T5、T8。
