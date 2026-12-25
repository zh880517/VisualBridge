# RuntimeTypeMetadata

独立的 C# metadata 生成器读取已编译程序集，不启动 Unity Editor，也不使用 Unity TypeCache。

```text
dotnet build Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj
dotnet build TestData/RuntimeTypeMetadataFixture/Valid/RuntimeTypeMetadataFixture.csproj
dotnet run --project Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj -- --assembly <assembly.dll> --output VBExtern/Meta/types
dotnet run --project Tools/RuntimeTypeMetadata/Tests/RuntimeTypeMetadata.Tests.csproj -- <assembly.dll> VBExtern/Meta/types
```

字段必须在 `VisualBridgeFieldAttribute` 上显式声明 `Tag`。`AllowDerivedTypes` 表示字段自身的引用多态，`AllowDerivedElementTypes` 表示集合元素的引用多态。生成结果按 namespace 输出 `.vbtypes.json`，并计算与 Core Registry 一致的 `sourceHash`。
