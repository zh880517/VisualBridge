# Unity Authoring 参考工程

这是 VisualBridge 的 Unity 开发宿主参考工程。它同时用于 Unity Package 的本地开发、四领域离线编译验证、EditMode 测试和 VS Code 安装验收。

目录中的 `VisualBridge.vbproject` 是 Authoring Project 配置，`Catalog/` 保存项目提供的四领域 Catalog，`Config/`、`Entities/`、`Graphs/` 和 `Tables/` 保存可直接审阅的 Authoring 源文件，`Modules/` 保存由模块源码构建出的本地 bundle。

在仓库根目录运行以下命令构建模块并验证工程。

```powershell
npm run build:bundles
npm run check:targets
```

安装 VS Code VSIX 后，可以直接打开本目录进行 Project 发现、文档编辑和模块加载验收。Unity Editor 的 Profile、Catalog 校验、四领域 Compile 和 Bridge 验收命令见 [`Doc/KnowledgeBase/UnityIntegrationManual.md`](../../Doc/KnowledgeBase/UnityIntegrationManual.md)。
