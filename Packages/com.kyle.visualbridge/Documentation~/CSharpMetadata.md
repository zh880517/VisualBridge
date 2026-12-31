# C# Metadata 与 Catalog

Unity Package 里的 C# Metadata Attribute 用于声明外部 Metadata CLI 生成共享 metadata 和四域 Catalog 的语义来源。Unity Compiler、VS Code 和 MCP 只消费项目提供的生成物。Structured 和 Entity 在迁移期间只检查 Catalog source 状态，不在 Unity Editor 中加载业务程序集或重新生成 Catalog。Graph 和 Table 直接消费外部 Catalog 定义。

```csharp
[assembly: VisualBridgeStructuredCatalog("sample.game", "Game")]

[VisualBridgeStructuredConfig("sample.game", "sample.settings", "Settings")]
public sealed class GameSettings
{
    [VisualBridgeField("maxPlayers", "Max Players", Order = 0,
        DefaultJson = "5", Editor = VisualBridgeEditorKind.Number, Integer = true,
        Min = 1, Max = 10)]
    public int MaxPlayers;
}
```

`Config/VisualBridge.metadata.json` 由 Metadata CLI 负责程序集扫描、Catalog 生成和 sourceHash。`Config/VisualBridge.vbproject` 的 `documentTypes[].catalogs` 是 Unity Compiler、VS Code 和 MCP 读取 Catalog 的唯一绑定入口。旧版 `ProjectSettings/VisualBridgeIntegration.json` 中的 `catalogExports[]` 仅作为迁移期兼容登记，不再驱动 C# 反射或 Catalog 生成。Unity 不通过这些条目写出 Catalog，也不提供 Catalog Generate 或 Catalog Check 命令。Catalog 文件必须已经存在，且通过对应 Schema 和 Unity Validator 校验。

Structured 使用 `VisualBridgeStructuredCatalog`、`VisualBridgeStructuredConfig` 和 `VisualBridgeField`。Entity 使用 assembly 级 Catalog、Component Group，以及类型级 Entity Type 和 Component。Graph 使用 Graph Type、Node Type、Port、DynamicPortGroup 等 Attribute 作为运行时和编译绑定信息。稳定身份来自 `catalogId`、`id` 和 alias，C# 全名只作为来源追踪信息。

Table Compiler 读取项目提供的 `.vbtablecatalog` 和 CSV family。Catalog 中的列、cell encoding、分区和重复键策略由外部 Authoring 工具维护。Unity V1 遇到 `.xlsx` 时报告 `table.xlsxUnsupported`。

## 字段引用元数据

需要供插件或模块建立索引的字段可以额外声明 `VisualBridgeReferenceAttribute`。Table、Entity、Graph 和项目扩展引用的目标由 JSON 对象描述：

```csharp
[VisualBridgeField("skill", "Skill", Tag = 1)]
[VisualBridgeReference("table.row", "{\"tableTypeId\":\"game.skills\"}")]
public string Skill;
```

Unity 资源引用使用资源类型、Unity Project 相对根目录和保存格式：

```csharp
[VisualBridgeField("icon", "Icon", Tag = 2)]
[VisualBridgeReference(typeof(UnityEngine.Sprite), "Assets/Game/Icons", VisualBridgeReferencePathFormat.RelativePath)]
public string Icon;
```

`FileName` 保存文件名，`RelativePath` 保存相对于 `rootDirectory` 的路径。`Tools/RuntimeTypeMetadata` 会把这些声明写入 `.vbtypes.json` 的字段 `reference`，资源目标使用 `kind: "unity.asset"`、`resourceType`、`rootDirectory` 和 `pathFormat`。Unity Editor 的 AssetDatabase 索引会进一步校验真实资源类型，并写入 `Library/VisualBridge/Compiled/unity-asset-index.json`。VS Code 读取该索引的资源 Location 进行跳转。
