# C# Metadata 与 Catalog

Unity Package 里的 C# Metadata Attribute 用于声明 Compiler 需要绑定的普通 `class` 或 `struct`。Structured 和 Entity Compiler 通过 Integration Profile 的 assembly-qualified 类型名读取这些声明，核对外置 Catalog 中的稳定 ID、字段和类型信息。Graph 和 Table Compiler 直接消费 Catalog 定义，不从 C# 类型重新生成 Catalog。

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

`ProjectSettings/VisualBridgeIntegration.json` 的 `catalogExports[]` 只登记项目提供的 Catalog 文件、Catalog ID 和 Structured/Entity Compiler 所需的类型名闭包。Unity 不通过这些条目写出 Catalog，也不提供 Catalog Generate 或 Catalog Check 命令。Catalog 文件必须已经存在，且通过对应 Schema 和 Unity Validator 校验。

Structured 使用 `VisualBridgeStructuredCatalog`、`VisualBridgeStructuredConfig` 和 `VisualBridgeField`。Entity 使用 assembly 级 Catalog、Component Group，以及类型级 Entity Type 和 Component。Graph 使用 Graph Type、Node Type、Port、DynamicPortGroup 等 Attribute 作为运行时和编译绑定信息。稳定身份来自 `catalogId`、`id` 和 alias，C# 全名只作为来源追踪信息。

Table Compiler 读取项目提供的 `.vbtablecatalog` 和 CSV family。Catalog 中的列、cell encoding、分区和重复键策略由外部 Authoring 工具维护。Unity V1 遇到 `.xlsx` 时报告 `table.xlsxUnsupported`。
