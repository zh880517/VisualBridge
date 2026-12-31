using System;

namespace VisualBridge.Runtime
{
    [AttributeUsage(AttributeTargets.Field, Inherited = false)]
    public sealed class VisualBridgeTableColumnAttribute : Attribute
    {
        public VisualBridgeTableColumnAttribute(string nameKey = null)
        {
            NameKey = nameKey;
        }

        public string NameKey { get; }

        public string[] NameKeyAliases { get; set; } = Array.Empty<string>();

        public VisualBridgeTableCellEncodingKind CellEncoding { get; set; } = VisualBridgeTableCellEncodingKind.Auto;

        public string Separator { get; set; }

        public VisualBridgeTableCellEncodingKind ItemCellEncoding { get; set; } = VisualBridgeTableCellEncodingKind.Auto;

        public string ItemSeparator { get; set; }
    }

    public enum VisualBridgeTableCellEncodingKind
    {
        Auto,
        Scalar,
        Json,
        Delimited,
    }
}
