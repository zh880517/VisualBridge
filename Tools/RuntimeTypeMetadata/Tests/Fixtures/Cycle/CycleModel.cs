using VisualBridge.Runtime;

namespace Fixture.Cycle;

public sealed class CycleNode
{
    [VisualBridgeField("next", "Next", Tag = 1)]
    public CycleNode? Next;
}
