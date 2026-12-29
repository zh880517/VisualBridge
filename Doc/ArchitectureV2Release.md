# V2 发布目录与旧实现退场

关键词 `Products/Generated`、`Products/Packages`、`Products/Extensions`、`Products/VSCode`、`Products/Release`、`build:v2`、`check:v2`、`release:manifest`

入口是根 `package.json` 的 V2 scripts 和 `Tools/Release`。

源代码只从 `Source`、`Extensions/Sdk` 和 `Packages/com.kyle.visualbridge` 进入发布流水线。`Tests`、`Doc/Temp`、旧 `Src`、旧模块 workspace 和开发用缓存不能进入发布包。

发布流程先构建 Contracts，再构建 Kernel、Domain、Application、Adapters、Modules、UI 和 Hosts，最后生成 VSIX、SDK、模块 bundle、UPM 包和 release manifest。每个产物必须带版本、协议版本和 sha256。

旧实现的删除条件是新入口已经接管构建、测试和打包，CodeGraph 只索引新源码，依赖门禁没有旧根导入，且文档入口全部指向 V2。删除动作保持为独立提交，便于回溯。

