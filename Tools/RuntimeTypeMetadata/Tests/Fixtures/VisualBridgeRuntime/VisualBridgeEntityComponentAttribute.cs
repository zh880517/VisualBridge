using System;

namespace VisualBridge.Runtime;

[AttributeUsage(AttributeTargets.Class | AttributeTargets.Struct, Inherited = false)]
public sealed class VisualBridgeEntityComponentAttribute(string catalogId, string id, string title, string groupId) : Attribute
{
    public string CatalogId { get; } = catalogId;
    public string Id { get; } = id;
    public string Title { get; } = title;
    public string GroupId { get; } = groupId;
    public string[] Aliases { get; set; } = Array.Empty<string>();
    public string Description { get; set; } = string.Empty;
    public string[] MenuPath { get; set; } = Array.Empty<string>();
}
