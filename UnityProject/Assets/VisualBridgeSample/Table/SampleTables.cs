using System.Collections.Generic;
using VisualBridge.Runtime;

[assembly: VisualBridgeTableCatalog("sample.unity.table", "Unity Gameplay Tables")]

namespace VisualBridge.Sample
{
    [VisualBridgeTableType(
        "sample.unity.table",
        "sample.unity.skills",
        "Skills",
        SheetId = "skills",
        SheetTitle = "Skills",
        SheetName = "Skills",
        RowDisplayNamePattern = "{id}_{name}",
        KeyColumnId = "id",
        PartitionNamePattern = "Skills_{part}",
        PartitionDeduplicateByColumnId = "id",
        DuplicatePolicy = VisualBridgeTableDuplicatePolicy.Error)]
    public sealed class SkillTableRow
    {
        [VisualBridgeField(
            "id",
            "ID",
            Order = 0,
            DefaultJson = "1",
            Editor = VisualBridgeEditorKind.Number,
            Integer = true,
            Min = 1)]
        [VisualBridgeTableColumn("Id")]
        public int Id;

        [VisualBridgeField(
            "name",
            "Name",
            Order = 1,
            DefaultJson = "\"Skill\"",
            Editor = VisualBridgeEditorKind.Text)]
        [VisualBridgeTableColumn("Name")]
        public string Name;

        [VisualBridgeField(
            "power",
            "Power",
            Order = 2,
            DefaultJson = "0",
            Editor = VisualBridgeEditorKind.Number,
            Integer = true,
            Min = 0)]
        [VisualBridgeTableColumn("Power")]
        public int Power;

        [VisualBridgeField(
            "costs",
            "Costs",
            Order = 3,
            DataTypeId = "dictionary.int.int",
            DefaultJson = "[]")]
        [VisualBridgeTableColumn(
            "Costs",
            CellEncoding = VisualBridgeTableCellEncodingKind.Delimited,
            Separator = ";",
            ItemCellEncoding = VisualBridgeTableCellEncodingKind.Delimited,
            ItemSeparator = "|")]
        public Dictionary<int, int> Costs;
    }
}
