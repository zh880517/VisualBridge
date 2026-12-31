using System;

namespace VisualBridge.Runtime;

[AttributeUsage(AttributeTargets.Field, Inherited = false)]
public sealed class VisualBridgeFieldAttribute(string id, string title) : Attribute
{
    public string Id { get; } = id;
    public string Title { get; } = title;
    public int Tag { get; set; } = -1;
}