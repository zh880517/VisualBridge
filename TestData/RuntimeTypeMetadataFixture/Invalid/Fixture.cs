using VisualBridge.Runtime;
namespace RuntimeTypeMetadataFixture.Invalid;
public sealed class MissingTag
{
    [VisualBridgeField("missing", "Missing")]
    public string Value = "";
}
