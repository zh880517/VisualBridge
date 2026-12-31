using System.IO;
using VisualBridge.Runtime;
using Fixture.Dependency;

namespace Fixture.Root;

public sealed class RootModel
{
    static RootModel()
    {
        var marker = Environment.GetEnvironmentVariable("VB_METADATA_FIXTURE_MARKER");
        if (!string.IsNullOrWhiteSpace(marker))
            File.WriteAllText(marker, "executed");
    }

    [VisualBridgeField("value", "Value", Tag = 1)]
    public string Value = DependencyMarker.Value;
}