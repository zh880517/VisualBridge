using System;

namespace VisualBridge.Runtime;

[AttributeUsage(AttributeTargets.Field)]
public sealed class VisualBridgeReferenceAttribute(string kind, string targetJson) : Attribute
{
    public string Kind { get; } = kind;
    public string TargetJson { get; } = targetJson;
    public bool AllowMissing { get; set; }
}
