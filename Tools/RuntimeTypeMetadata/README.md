# RuntimeTypeMetadata

独立的 C# metadata 生成器读取已编译程序集，不启动 Unity Editor，也不使用 Unity TypeCache。

```text
dotnet build Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj
dotnet run --project Tools/RuntimeTypeMetadata/RuntimeTypeMetadata.csproj -- --assembly <assembly.dll> --output UnityProject/VisualBridge/Meta/types
```

传入 `--manifest Config/VisualBridge.metadata.json` 时，工具还会读取 `modules[].typeMetadata[].output`，把模块 sidecar 写入 `VisualBridge/Generated/Meta/modules/<moduleId>`。Project File 对应登记相对于 `externRoot` 的 `Meta/modules/<moduleId>/...` 路径。生成和检查都复用统一扫描模型与 Output Planner，`--check` 只读取现有文件。

字段必须在 `VisualBridgeFieldAttribute` 上显式声明 `Tag`。`AllowDerivedTypes` 表示字段自身的引用多态，`AllowDerivedElementTypes` 表示集合元素的引用多态。生成结果按 namespace 输出 `.vbtypes.json`，并计算与 Core Registry 一致的 `sourceHash`。

字段引用可以继续使用 `VisualBridgeFieldAttribute` 上的兼容属性，也可以在同一字段上额外添加 `VisualBridgeReferenceAttribute`。引用字段仍需 `VisualBridgeFieldAttribute` 提供字段 ID、标题和 Tag。Table、Entity、Graph 和项目扩展引用使用目标 JSON：

```csharp
[VisualBridgeField("skill", "Skill", Tag = 1)]
[VisualBridgeReference("table.row", "{\"tableTypeId\":\"game.skills\"}")]
public string Skill;
```

Unity 资源引用使用 `Type`、项目相对根目录和保存格式。`FileName` 只保存资源文件名，`RelativePath` 保存相对于根目录的路径：

```csharp
[VisualBridgeField("icon", "Icon", Tag = 2)]
[VisualBridgeReference(typeof(UnityEngine.Sprite), "Assets/Game/Icons", VisualBridgeReferencePathFormat.RelativePath)]
public string Icon;
```

资源引用导出为 `reference.kind = "unity.asset"`，目标包含 `resourceType`、`rootDirectory` 和 `pathFormat`。生成器只导出声明，不访问 AssetDatabase，也不负责解析具体资源。引用字段的存储类型必须是 `string` 或数值，Unity 资源引用必须是 `string`。
