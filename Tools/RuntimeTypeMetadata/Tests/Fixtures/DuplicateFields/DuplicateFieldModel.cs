using VisualBridge.Runtime;

namespace Fixture.DuplicateFields;

public sealed class DuplicateFieldModel
{
    [VisualBridgeField("duplicate", "First", Tag = 1)]
    public string First = string.Empty;

    [VisualBridgeField("duplicate", "Second", Tag = 2)]
    public string Second = string.Empty;
}
