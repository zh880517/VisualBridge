# C# Metadata 与 Catalog

Catalog 扫描显式 VisualBridge Attribute 标注的普通 C# `class` 或 `struct`。扫描只读取类型和字段元数据，不执行构造函数、静态初始化或运行时业务代码。`ScriptableObject` 不参与扫描。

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

Structured 使用 `VisualBridgeStructuredCatalog`、`VisualBridgeStructuredConfig` 和 `VisualBridgeField`。Entity 使用 assembly 级 Catalog、Component Group，以及类型级 Entity Type 和 Component。Graph 使用 Graph Type、Node Type、Port、DynamicPortGroup 等 Attribute。稳定身份来自 `catalogId`、`id` 和 alias，C# 全名只作为 source 追踪信息。

`VisualBridgeIntegration.json` 的 `catalogExports[].types` 需要填写允许扫描的 assembly-qualified 类型。执行 Catalog Generate 后，再用 Check 检查 drift。发现 drift 时保留诊断并重新 Generate，不要手工修改派生 Catalog。

Table 使用 assembly 级 `VisualBridgeTableCatalog`、类型级 `VisualBridgeTableType`，以及和 `VisualBridgeField` 配合使用的字段级 `VisualBridgeTableColumn`。Table Exporter 生成 `.vbtablecatalog`，VS Code、MCP 和 Unity Table Compiler 只读取生成产物。

EasyConfig 的 `Dictionary<TKey, TValue>` 映射为一个物理列中的 entry 数组。每个 entry 是带 `key` 和 `value` 字段的 object。`DictionarySeparatorAttribute(element, keyValue)` 对应 `VisualBridgeTableColumn` 的 `Separator`、`ItemSeparator` 和两个 `Delimited` encoding。这样仍然保持一列对应一个字段。动态列表不展开为重复物理列，当前按普通单列字段处理。

```csharp
[assembly: VisualBridgeTableCatalog("sample.game.tables", "Game Tables")]

[VisualBridgeTableType(
    "sample.game.tables",
    "sample.skills",
    "Skills",
    SheetId = "skills",
    SheetName = "Skills",
    RowDisplayNamePattern = "{id}_{name}",
    KeyColumnId = "id",
    PartitionNamePattern = "Skills_{part}")]
public sealed class SkillRow
{
    [VisualBridgeField("id", "ID", DefaultJson = "1", Editor = VisualBridgeEditorKind.Number, Integer = true)]
    [VisualBridgeTableColumn("Id")]
    public int Id;

    [VisualBridgeField("name", "Name", DefaultJson = "\"\"", Editor = VisualBridgeEditorKind.Text)]
    [VisualBridgeTableColumn("Name")]
    public string Name;
}
```
