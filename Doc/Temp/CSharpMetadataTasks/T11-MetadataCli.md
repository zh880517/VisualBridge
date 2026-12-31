# T11 Metadata CLI 编排

状态：已完成

## 目标

把 Loader、Scanner、Output Planner、Provider Registry 和四域 Provider 编排为独立 CLI。

## 依赖

T05、T06、T07、T08、T09、T10。

## 技术细节

提供三个入口：

```text
visualbridge metadata generate --manifest Config/VisualBridge.metadata.json
visualbridge metadata check --manifest Config/VisualBridge.metadata.json
visualbridge metadata inspect --manifest Config/VisualBridge.metadata.json
```

`generate` 规划全部输出后原子提交。`check` 只读比较。`inspect` 输出程序集闭包、Provider、输入 Hash、输出计划和诊断。

CLI 不替代 Unity 或 dotnet build。Manifest 路径、搜索目录、输出根和 provider 绑定必须规范化，并且所有输出路径必须位于目标工程根内。

## 验证

- 缺失 Manifest、非法 Manifest、缺失 DLL、Provider 版本不兼容均 fail-closed。
- generate/check/inspect 的退出码和结构化结果固定。
- Windows PowerShell、Node wrapper 和 CI 调用同一入口。
- 失败时旧 metadata、Catalog 和 sidecar 保留。

## 非目标

不负责 Module Bundle 构建，不修改 Unity Project Settings。

## 实现记录

- `Tools/RuntimeTypeMetadata/MetadataCli.cs` 提供 `metadata generate`、`metadata check` 和 `metadata inspect` 三个入口。Manifest 解析会拒绝未知字段、非法 JSON、缺失 DLL、路径越界和不兼容的 Provider 输出绑定。
- CLI 复用 `AssemblyDiscovery`、`MetadataAssemblyLoader`、`MetadataModelScanner`、`MetadataGenerator`、`MetadataProviderRegistry`、四个内置领域 Provider 和 `MetadataOutputPlanner`。Provider 按 `providerId` 稳定排序，所有计划成功后才开始原子应用。
- `generate` 返回结构化 `generated` 结果，`check` 返回 `current` 或 `drift`，drift/stale 使用退出码 2，输入、Provider 和生成失败使用退出码 1。`inspect` 只输出程序集闭包、输入 Hash、Provider、输出计划和诊断，不写文件。
- 没有 `modules[].typeMetadata` 绑定时跳过共享/sidecar 计划，领域 Catalog 仍由 `catalogs[]` 驱动。Structured 的文档类型绑定由 CLI 根据统一扫描模型生成确定性内部 options，Manifest 契约本身不增加未登记字段。

## T11 验证结果

```text
dotnet build Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj --configuration Release --no-restore
dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj --configuration Release --no-restore
git diff --check
```

测试覆盖 valid/invalid Manifest、缺失 DLL、Provider 格式不兼容、输出路径越界、generate/check/inspect 结构化结果、退出码 0/1/2、Provider 确定性排序、drift 只读检查和旧输出保留。
