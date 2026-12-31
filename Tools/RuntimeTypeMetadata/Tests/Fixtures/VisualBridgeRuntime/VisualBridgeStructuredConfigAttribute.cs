using System;

namespace VisualBridge.Runtime;

[AttributeUsage(AttributeTargets.Class | AttributeTargets.Struct)]
public sealed class VisualBridgeStructuredConfigAttribute(string catalogId, string id, string title) : Attribute
{
    public string CatalogId { get; } = catalogId;
    public string Id { get; } = id;
    public string Title { get; } = title;
    public string[] Aliases { get; set; } = Array.Empty<string>();
    public string? Description { get; set; }
}
