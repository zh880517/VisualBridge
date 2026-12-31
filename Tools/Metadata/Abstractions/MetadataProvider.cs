using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;

namespace VisualBridge.Metadata.Abstractions;

/// <summary>Metadata provider 的稳定入口。</summary>
public interface IVisualBridgeMetadataProvider
{
    MetadataProviderDescriptor Descriptor { get; }

    MetadataProviderPlan Build(MetadataProviderContext context);
}

/// <summary>Metadata API 或 provider 实现的语义版本。</summary>
public readonly record struct MetadataVersion(int Major, int Minor, int Patch)
{
    public static MetadataVersion CurrentApiVersion { get; } = new(1, 0, 0);

    public override string ToString() => $"{Major}.{Minor}.{Patch}";
}

public sealed record MetadataProviderDescriptor(
    string ProviderId,
    string ModuleId,
    MetadataVersion MetadataApiVersion,
    MetadataVersion ProviderVersion,
    IReadOnlyList<MetadataFormatDescriptor> Formats,
    IReadOnlySet<string> AttributeTypeNames);

public sealed record MetadataFormatDescriptor(
    string FormatId,
    int FormatVersion,
    string SchemaId);

public sealed record MetadataProviderContext(
    MetadataSourceSnapshot Source,
    IReadOnlyList<CSharpAssemblySnapshot> Assemblies,
    IReadOnlyList<CSharpTypeModel> Types,
    IReadOnlyDictionary<string, JsonElement> Options,
    string OutputRoot,
    CancellationToken CancellationToken);

public sealed record MetadataProviderPlan(
    IReadOnlyList<MetadataArtifactPlan> Artifacts,
    IReadOnlyList<MetadataDiagnostic> Diagnostics);

public sealed record MetadataArtifactPlan(
    string RelativePath,
    MetadataFormatDescriptor Format,
    MetadataArtifactPayload Payload,
    IReadOnlyList<string> SourceIds);

[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(JsonArtifactPayload), "json")]
[JsonDerivedType(typeof(BinaryArtifactPayload), "binary")]
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public abstract record MetadataArtifactPayload;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record JsonArtifactPayload(
    [property: JsonPropertyName("document")] JsonNode Document) : MetadataArtifactPayload;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record BinaryArtifactPayload(
    [property: JsonPropertyName("contentType")] string ContentType,
    [property: JsonPropertyName("bytes")] ReadOnlyMemory<byte> Bytes) : MetadataArtifactPayload;

public enum MetadataDiagnosticSeverity
{
    Info,
    Warning,
    Error,
}

public sealed record MetadataDiagnostic(
    MetadataDiagnosticSeverity Severity,
    string Code,
    string Path,
    string Message);
