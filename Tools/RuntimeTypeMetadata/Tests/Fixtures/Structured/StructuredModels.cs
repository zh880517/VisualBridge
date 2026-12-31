using System.Collections.Generic;
using VisualBridge.Runtime;

[assembly: VisualBridgeStructuredCatalog("fixture.structured.catalog", "Fixture Structured")]

namespace Fixture.Structured;

public enum Difficulty
{
    Easy,
    Normal,
    Hard,
}

public struct Spawn
{
    [VisualBridgeField("x", "X", DefaultJson = "1.5", Editor = VisualBridgeEditorKind.Number)]
    public float X;

    [VisualBridgeField("y", "Y", DefaultJson = "2", Editor = VisualBridgeEditorKind.Number, Integer = true)]
    public int Y;
}

[VisualBridgeStructuredConfig("fixture.structured.catalog", "fixture.structured.settings", "Fixture Settings", Aliases = new[] { "fixture.settings" }, Description = "Structured metadata fixture.")]
public sealed class Settings
{
    [VisualBridgeField("count", "Count", Order = 0, DefaultJson = "3", Editor = VisualBridgeEditorKind.Number, Integer = true, Min = 1, Max = 10)]
    public int Count;

    [VisualBridgeField("name", "Name", Order = 1, DefaultJson = "\"demo\"", Editor = VisualBridgeEditorKind.Text)]
    public string Name = string.Empty;

    [VisualBridgeField("accent", "Accent", Order = 2, DefaultJson = "\"#AABBCCFF\"", Editor = VisualBridgeEditorKind.Color)]
    public string Accent = string.Empty;

    [VisualBridgeField("difficulty", "Difficulty", Order = 3, DefaultJson = "\"Normal\"")]
    public Difficulty Difficulty;

    [VisualBridgeField("spawn", "Spawn", Order = 4)]
    public Spawn Spawn;

    [VisualBridgeField("values", "Values", Order = 5, DefaultJson = "[1,2]")]
    public List<int> Values = new();

    [VisualBridgeField("lookup", "Lookup", Order = 6, DefaultJson = "[{\"key\":\"a\",\"value\":1}]")]
    public Dictionary<string, int> Lookup = new();

    [VisualBridgeField("assetId", "Asset", Order = 7, DefaultJson = "\"asset.sword\"", Editor = VisualBridgeEditorKind.Reference)]
    [VisualBridgeReference("sample.asset", "{\"scope\":\"weapons\"}")]
    public string AssetId = string.Empty;
}
