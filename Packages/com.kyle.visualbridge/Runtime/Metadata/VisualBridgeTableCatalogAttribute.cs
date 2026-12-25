using System;

namespace VisualBridge.Runtime
{
    [AttributeUsage(AttributeTargets.Assembly, AllowMultiple = true)]
    public sealed class VisualBridgeTableCatalogAttribute : Attribute
    {
        public VisualBridgeTableCatalogAttribute(string catalogId, string title)
        {
            CatalogId = catalogId;
            Title = title;
        }

        public string CatalogId { get; }

        public string Title { get; }
    }
}
