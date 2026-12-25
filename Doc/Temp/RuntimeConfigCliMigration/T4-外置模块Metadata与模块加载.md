# T4 外置模块 Metadata 与模块加载

## 依赖

T1、T2。

## 目标

让模块专属类型以外置 JSON 形式存在于 `VBExtern/Meta/modules`，由 NodeHost 统一加载，模块 bundle 不读取 JSON。

## 影响范围

- `Protocol/Schema/visualbridge-project.schema.json`
- `ModuleSdk/src/index.ts`
- `Tools/NodeHost/src/moduleLoader.ts`
- `Tools/NodeHost/src/projectModuleRegistry.ts`
- `Tools/VSCodeExtension/src/modules/bundleModuleSource.ts`
- `VBSource/Modules/`
- `VBExtern/Meta/modules/`
- `VBExtern/Modules/`

## 实现内容

- Project File 增加 `modules[].typeMetadata`
- Project File 增加 `modules[].export`
- Module manifest 只声明预期 metadata formatVersion 和 namespace
- NodeHost 读取模块 metadata sidecar
- 校验模块 namespace、typeId、共享类型引用和模块 hash
- ModuleHost 提供只读 shared/module TypeRegistry
- 构建流程把模块 metadata 输出到 `VBExtern/Meta/modules`
- 构建流程把 bundle 输出到 `VBExtern/Modules`
- metadata 和 bundle 分别计算 hash

## 局部验证

- metadata 文件缺失时模块加载失败
- metadata namespace 与 manifest 不匹配时模块加载失败
- 模块类型重复定义时加载失败
- 模块可以引用共享类型
- 共享类型不能引用模块类型
- metadata 修改后 generation 变为 stale
- bundle 不直接读取文件系统
- 两个工程使用不同的外置目录时相互隔离
- 模块 export 配置能被加载并传入导出器

建议命令：

```text
npm run check --workspace @visualbridge/node-host
npm run test --workspace @visualbridge/node-host
npm run check --workspace @visualbridge/module-sdk
npm run build:bundles
```

## 完成标准

模块 bundle、外置 module metadata、模块 export 配置和 Project File 三者能被 NodeHost 统一装载，并生成包含独立 hash 的 ModuleRegistry。

## 后继任务

T5、T8。
