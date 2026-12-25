using VisualBridge.Runtime;
namespace RuntimeTypeMetadataFixture.InvalidValue;
public sealed class ValueTypePolymorphism
{
    [VisualBridgeField("count", "Count", Tag = 1, AllowDerivedTypes = true)]
    public int Count;
}
