using System;

namespace VisualBridge.Runtime;

[AttributeUsage(AttributeTargets.Assembly, Inherited = false)]
public sealed class VisualBridgeEntityCatalogAttribute(string catalogId, string title) : Attribute
{
    public string CatalogId { get; } = catalogId;
    public string Title { get; } = title;
}
