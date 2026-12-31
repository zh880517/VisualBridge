# T03 Attribute 与统一 C# 类型模型

状态：已完成

## 目标

把 Loader 输出的程序集转换为 Provider 可消费的只读统一模型。

## 依赖

T02。

## 技术细节

- 使用 `CustomAttributeData` 读取构造参数和命名参数。
- 保存所有 Attribute 原始信息，不只保存内置领域认识的 Attribute。
- Attribute 参数转换为 MetadataValue 子类型。
- 使用 context 内类型身份解析 primitive、enum、generic、array、List、Dictionary 和 nested type。
- 统一生成 `CSharpTypeModel`、`CSharpFieldModel`、`CSharpAttributeData`。
- 记录字段声明路径、程序集来源和稳定 typeId。
- 不把 C# 全名当成持久 ID。
- 对类型循环、重复字段、非法 Attribute 参数和不可解析类型 fail-closed。

实现落点：

- `Tools/RuntimeTypeMetadata/MetadataModelScanner.cs` 暴露 `MetadataModelScanner.Scan`，只接收 `MetadataAssemblyLoadResult`，不重新加载程序集。
- `CSharpTypeModel.SourcePath`、`CSharpFieldModel.SourcePath` 和 `CSharpFieldModel.AssemblyName` 保存规范相对来源。自定义字段 Attribute 的显式 ID 作为字段模型 ID，未声明 ID 的字段使用稳定哈希。
- `TypeId` 和 Attribute 中的 `typeId` 使用程序集简单名、metadata token 和递归泛型签名计算 SHA-256，不使用绝对路径或跨 `MetadataLoadContext` 的 `Type` 对象比较。
- enum 成员不作为字段模型参与类型循环判断。array、List、Dictionary 和 nested type 的元素、键和值都会进入类型身份和循环检查。
- Attribute 读取或类型、字段解析失败时抛出 `MetadataModelScanException`，诊断代码包括 `metadata.attribute-invalid`、`metadata.duplicate-field` 和 `metadata.type-cycle`。
- 兼容 CLI 在旧 `.vbtypes` 生成前先运行统一扫描器，保证所有调用入口都经过 metadata-only Attribute 读取。

## 验证

- Structured、Entity、Graph、Table 共享的字段 Attribute 和内置 Attribute 正例 fixture。
- 自定义未知 Attribute 能保留原始参数。
- `typeof` 参数、enum、数组和 null 参数 parity 测试。
- 相同 DLL 连续扫描模型 canonical bytes 一致。
- 类型循环、重复字段 ID 和非法 Attribute 读取失败测试。

验证命令：

```text
dotnet build Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj --configuration Release
dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj --configuration Release
git diff --check
```

## 非目标

不生成四域 Catalog，不处理输出路径和 Hash。
