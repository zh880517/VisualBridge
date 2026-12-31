using VisualBridge.Metadata.Abstractions;

namespace Fixture.MetadataProvider;

public sealed class ValidProvider : IVisualBridgeMetadataProvider
{
    public static bool BuildCalled { get; private set; }

    public MetadataProviderDescriptor Descriptor => new(
        "fixture.provider",
        "fixture.module",
        MetadataVersion.CurrentApiVersion,
        new MetadataVersion(1, 0, 0),
        new[] { new MetadataFormatDescriptor("fixture.catalog", 1, "https://example.invalid/schema/fixture.json") },
        new HashSet<string>(new[] { "Fixture.Provider.Attribute" }, StringComparer.Ordinal));

    public MetadataProviderPlan Build(MetadataProviderContext context)
    {
        BuildCalled = true;
        throw new InvalidOperationException("ValidProvider.Build should not execute during registration tests.");
    }
}
