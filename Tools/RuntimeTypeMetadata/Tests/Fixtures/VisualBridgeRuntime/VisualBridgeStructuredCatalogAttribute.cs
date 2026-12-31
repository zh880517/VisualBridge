using System;

namespace VisualBridge.Runtime;

[AttributeUsage(AttributeTargets.Assembly, AllowMultiple = true)]
public sealed class VisualBridgeStructuredCatalogAttribute(string catalogId, string title) : Attribute
{
    public string CatalogId { get; } = catalogId;
    public string Title { get; } = title;
}
