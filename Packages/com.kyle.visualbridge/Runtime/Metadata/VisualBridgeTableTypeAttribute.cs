using System;

namespace VisualBridge.Runtime
{
    [AttributeUsage(AttributeTargets.Class | AttributeTargets.Struct, Inherited = false)]
    public sealed class VisualBridgeTableTypeAttribute : Attribute
    {
        public VisualBridgeTableTypeAttribute(string catalogId, string id, string title)
        {
            CatalogId = catalogId;
            Id = id;
            Title = title;
        }

        public string CatalogId { get; }

        public string Id { get; }

        public string Title { get; }

        public string[] Aliases { get; set; } = Array.Empty<string>();

        public string Description { get; set; }

        public string CsvDelimiter { get; set; } = "\t";

        public string SheetId { get; set; }

        public string SheetTitle { get; set; }

        public string SheetName { get; set; }

        public string[] SheetNameAliases { get; set; } = Array.Empty<string>();

        public string RowDisplayNamePattern { get; set; }

        public string KeyColumnId { get; set; }

        public string PartitionNamePattern { get; set; }

        public string PartitionDeduplicateByColumnId { get; set; }

        public VisualBridgeTableDuplicatePolicy DuplicatePolicy { get; set; } = VisualBridgeTableDuplicatePolicy.Error;
    }

    public enum VisualBridgeTableDuplicatePolicy
    {
        Error,
        KeepFirst,
        KeepLast,
    }
}
