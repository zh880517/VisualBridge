# T09 Graph Provider

状态：已完成

## 目标

从 C# Attribute 生成 Graph Catalog V4。

## 依赖

T06、T04、T03。

## 技术细节

使用两遍扫描。第一遍收集 Graph Catalog、Data Type、Graph Type、Node Type。第二遍解析 Port、DynamicPortGroup、Field、NodeConstraint、InitialNode、子图目标和端口类型推导。

统一 CLR 类型到 Data Type ID 的映射，支持显式 `DataTypeId` 覆盖。保持 graphTypes、nodeTypes、dataTypes 的稳定排序和 sourceHash。

## 验证

- Graph Catalog V4 fixture parity。
- 数据类型兼容、端口方向、最大连接数、动态端口、初始节点、节点约束和子图负例。
- 注册顺序变化不改变输出字节。
- Graph Catalog Validator 和 Check drift 通过。

## 非目标

不实现 Graph Document 编译和运行时执行器。

## 实现记录

`GraphMetadataProvider` 已接入 Provider Registry，输出 `visualbridge.graph.catalog` V4。Provider 第一遍收集程序集 Graph Catalog/Data Type 以及类型级 Graph Type/Node Type，第二遍解析共享字段、静态端口、动态端口组、约束、初始节点和子图目标。端口数据类型使用统一 `CSharpTypeReferenceModel` 推导，显式 `DataTypeId` 优先。`GraphCatalogValidator` 在输出计划生成前校验数据类型兼容引用、端口方向和连接上限、动态组 item、节点选择器以及跨 Graph/Node 引用。

测试 fixture 覆盖 Graph Catalog V4、Data Type accepts、CLR 推导与显式覆盖、端口方向和最大连接数、动态端口、约束、初始节点、子图、稳定排序、无效引用、Check drift 和失败保留旧产物。

验证入口：

```text
dotnet build Tools/Metadata/Registry/VisualBridge.Metadata.Registry.csproj --configuration Release
dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj --configuration Release
git diff --check
```
