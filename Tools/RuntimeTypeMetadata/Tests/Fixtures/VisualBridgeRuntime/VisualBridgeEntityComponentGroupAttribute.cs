using System;

namespace VisualBridge.Runtime;

[AttributeUsage(AttributeTargets.Assembly, AllowMultiple = true, Inherited = false)]
public sealed class VisualBridgeEntityComponentGroupAttribute(string catalogId, string id, string title) : Attribute
{
    public string CatalogId { get; } = catalogId;
    public string Id { get; } = id;
    public string Title { get; } = title;
    public string[] Aliases { get; set; } = Array.Empty<string>();
}
