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