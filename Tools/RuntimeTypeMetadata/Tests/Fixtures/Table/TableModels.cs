using System.Collections.Generic;
using System.Text.Json;
using VisualBridge.Runtime;

[assembly: VisualBridgeTableCatalog("fixture.table.catalog", "Fixture Tables")]

namespace Fixture.Table;

public struct Reward
{
    [VisualBridgeField("itemId", "Item ID", DefaultJson = "0", Editor = VisualBridgeEditorKind.Number, Integer = true)]
    public int ItemId;

    [VisualBridgeField("count", "Count", DefaultJson = "1", Editor = VisualBridgeEditorKind.Number, Integer = true, Min = 1)]
    public int Count;
}

[VisualBridgeTableType(
    "fixture.table.catalog",
    "fixture.table.skills",
    "Skills",
    Aliases = new[] { "legacy.table.skills" },
    Description = "Fixture table metadata.",
    CsvDelimiter = "\t",
    SheetId = "skills",
    SheetTitle = "Skills",
    SheetName = "Skills",
    SheetNameAliases = new[] { "SkillRows" },
    RowDisplayNamePattern = "{id}_{name}",
    KeyColumnId = "id",
    PartitionNamePattern = "Skills_{part}",
    PartitionDeduplicateByColumnId = "id",
    DuplicatePolicy = VisualBridgeTableDuplicatePolicy.KeepFirst)]
public sealed class SkillRow
{
    [VisualBridgeField("id", "ID", Order = 0, DefaultJson = "1", Editor = VisualBridgeEditorKind.Number, Integer = true, Min = 1)]
    [VisualBridgeTableColumn("Id", NameKeyAliases = new[] { "SkillId" }, CellEncoding = VisualBridgeTableCellEncodingKind.Scalar)]
    public int Id;

    [VisualBridgeField("name", "Name", Order = 1, DefaultJson = "\"Skill\"", Editor = VisualBridgeEditorKind.Text)]
    [VisualBridgeTableColumn("Name")]
    public string Name = string.Empty;

    [VisualBridgeField("tags", "Tags", Order = 2, DefaultJson = "[]")]
    [VisualBridgeTableColumn("Tags", CellEncoding = VisualBridgeTableCellEncodingKind.Delimited, Separator = ";")]
    public List<string> Tags = new();

    [VisualBridgeField("rewards", "Rewards", Order = 3, DefaultJson = "[]")]
    [VisualBridgeTableColumn("Rewards", CellEncoding = VisualBridgeTableCellEncodingKind.Delimited, Separator = ";", ItemCellEncoding = VisualBridgeTableCellEncodingKind.Delimited, ItemSeparator = "|")]
    public List<Reward> Rewards = new();

    [VisualBridgeField("metadata", "Metadata", Order = 4, DefaultJson = "{}")]
    [VisualBridgeTableColumn("Metadata", CellEncoding = VisualBridgeTableCellEncodingKind.Json)]
    public JsonElement Metadata;

    [VisualBridgeField("lookup", "Lookup", Order = 5, DefaultJson = "[]", DataTypeId = "dictionary.int.string")]
    [VisualBridgeTableColumn("Lookup", CellEncoding = VisualBridgeTableCellEncodingKind.Delimited, Separator = ";", ItemCellEncoding = VisualBridgeTableCellEncodingKind.Delimited, ItemSeparator = "|")]
    public Dictionary<int, string> Lookup = new();
}
