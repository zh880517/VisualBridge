using System.Collections.Generic;
using VisualBridge.Runtime;

namespace Fixture.AttributeModel;

public enum FixtureMode
{
    First = 1,
    Second = 2,
}

[AttributeUsage(AttributeTargets.Class | AttributeTargets.Field, AllowMultiple = false)]
public sealed class UnknownFixtureAttribute(string name, Type? target, FixtureMode mode, string?[]? tags) : Attribute
{
    public string Name { get; } = name;
    public Type? Target { get; } = target;
    public FixtureMode Mode { get; } = mode;
    public string?[]? Tags { get; } = tags;
    public string? Note { get; set; }
}

[Serializable]
[Obsolete("fixture", false)]
[UnknownFixture("class", typeof(Dictionary<string, int>), FixtureMode.Second, ["one", null], Note = "extra")]
public sealed class AttributeFixtureModel
{
    [VisualBridgeField("value", "Value", Tag = 1)]
    [UnknownFixture("field", null, FixtureMode.First, null)]
    public string Value = string.Empty;

    [VisualBridgeField("count", "Count", Tag = 2)]
    public int Count;
}

public class DerivedFixtureBase
{
    [VisualBridgeField("base", "Base", Tag = 1)]
    public string Base = string.Empty;
}

public sealed class DerivedFixtureModel : DerivedFixtureBase
{
    [VisualBridgeField("values", "Values", Tag = 2)]
    public List<int> Values = new();

    [VisualBridgeField("lookup", "Lookup", Tag = 3)]
    public Dictionary<string, int> Lookup = new();

    [VisualBridgeField("set", "Set", Tag = 4)]
    public HashSet<int> Set = new();

    [VisualBridgeField("array", "Array", Tag = 5)]
    public int[] Array = System.Array.Empty<int>();

    public sealed class NestedFixtureModel
    {
        [VisualBridgeField("nested", "Nested", Tag = 1)]
        public string Nested = string.Empty;
    }
}
