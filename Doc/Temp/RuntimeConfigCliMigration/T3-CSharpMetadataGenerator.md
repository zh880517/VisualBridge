# T3 C# Metadata Generator

## 依赖

T2。

## 目标

通过独立 C# 工具生成 `VBExtern/Meta/types`，不启动 Unity Editor，不使用 Unity TypeCache。

## 影响范围

- `Packages/com.kyle.visualbridge/Runtime/Metadata/VisualBridgeFieldAttribute.cs`
- 其它 C# metadata Attribute
- 新增 `Tools/RuntimeTypeMetadata/`
- `VBExtern/Meta/types/`
- C# 生成器测试和固定 fixture

## 实现内容

- 增加显式字段 Tag
- 增加字段自身的 `AllowDerivedTypes`
- 增加集合元素的 `AllowDerivedElementTypes`
- 读取 C# 编译产物或 Roslyn 编译信息
- 按 namespace 输出独立 `.vbtypes.json`
- 输出字段编辑器属性、默认值、引用属性和递归类型
- 输出值类型、引用类型和允许派生类型
- 生成 sourceHash

## 局部验证

- 缺失 Tag 生成失败
- 值类型开启多态生成失败
- 引用字段和引用元素分别生成多态信息
- Dictionary key/value metadata 正确
- 同一输入重复生成字节一致
- 生成结果通过 T2 Registry 校验

建议命令：

```text
dotnet build .\Tools\RuntimeTypeMetadata\RuntimeTypeMetadata.csproj
npm run check --workspace @visualbridge/core
```

## 完成标准

给定固定 C# fixture，工具能稳定生成 `VBExtern/Meta/types`，且不需要 Unity Editor 进程。

## 回滚点

保留 C# Attribute 作为运行时 metadata 声明。删除 Unity Editor 侧读取和导出逻辑由 T9 处理。
