using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Encodings.Web;
using VisualBridge.Metadata.Abstractions;

namespace VisualBridge.Metadata.Output;

/// <summary>用于所有 metadata provider 的确定性 JSON 和文件写入核心。</summary>
public sealed class MetadataOutputPlanner
{
    public const int ManifestFormatVersion = 1;
    public const string DefaultManifestRelativePath = ".visualbridge.metadata.manifest.json";

    public MetadataOutputPlan Plan(MetadataOutputRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        var options = request.Options ?? new MetadataOutputPlannerOptions();
        var outputRoot = Path.GetFullPath(request.OutputRoot);
        var manifestPath = NormalizeRelativePath(options.ManifestRelativePath);
        var artifacts = request.Artifacts ?? Array.Empty<MetadataArtifactPlan>();
        var seenPaths = new HashSet<string>(StringComparer.Ordinal);
        var outputs = new List<MetadataPlannedOutput>();

        foreach (var artifact in artifacts.OrderBy(value => NormalizeRelativePath(value.RelativePath), StringComparer.Ordinal))
        {
            var relativePath = NormalizeRelativePath(artifact.RelativePath);
            if (string.Equals(relativePath, manifestPath, StringComparison.Ordinal))
                throw new MetadataOutputException("metadata.output-manifest-conflict", relativePath, "输出路径不能覆盖 metadata manifest。");
            if (!seenPaths.Add(relativePath))
                throw new MetadataOutputException("metadata.duplicate-output", relativePath, $"输出路径 '{relativePath}' 被多个 artifact 使用。");

            var document = BuildArtifactDocument(request, artifact);
            var bytes = SerializeArtifact(artifact.Payload, document, options);
            var outputPath = ResolveOutputPath(outputRoot, relativePath);
            var currentHash = TryHashFile(outputPath);
            var sourceHash = document is null ? ComputeBinarySourceHash(request, artifact) : ReadSourceHash(document);
            outputs.Add(new MetadataPlannedOutput(
                relativePath,
                outputPath,
                bytes,
                HashBytes(bytes),
                sourceHash,
                currentHash,
                currentHash is null || !string.Equals(currentHash, HashBytes(bytes), StringComparison.Ordinal),
                artifact.SourceIds ?? Array.Empty<string>(),
                false));
        }

        var existingManifest = ReadManifest(outputRoot, manifestPath);
        var stale = FindStaleOutputs(outputRoot, existingManifest, seenPaths, manifestPath);
        var manifestDocument = BuildManifestDocument(
            request,
            outputs,
            options.CleanStaleOutputs
                ? stale.Where(value => value.Exists && !string.Equals(value.ExpectedHash, value.CurrentHash, StringComparison.Ordinal))
                    .ToArray()
                : stale);
        var manifestBytes = CanonicalJson.Serialize(manifestDocument, options.ArrayComparer);
        var manifestOutputPath = ResolveOutputPath(outputRoot, manifestPath);
        var manifestCurrentHash = TryHashFile(manifestOutputPath);
        outputs.Add(new MetadataPlannedOutput(
            manifestPath,
            manifestOutputPath,
            manifestBytes,
            HashBytes(manifestBytes),
            ComputeManifestSourceHash(request, outputs),
            manifestCurrentHash,
            manifestCurrentHash is null || !string.Equals(manifestCurrentHash, HashBytes(manifestBytes), StringComparison.Ordinal),
            Array.Empty<string>(),
            true));

        return new MetadataOutputPlan(
            outputRoot,
            manifestPath,
            outputs,
            stale,
            outputs.Any(value => value.Changed) || stale.Count > 0,
            options.CleanStaleOutputs);
    }

    public MetadataOutputResult Generate(
        MetadataOutputRequest request,
        Action<MetadataPlannedOutput>? beforeReplace = null,
        CancellationToken cancellationToken = default)
    {
        var plan = Plan(request);
        Apply(plan, beforeReplace, cancellationToken);
        return new MetadataOutputResult(plan, true);
    }

    /// <summary>只读取现有文件，不创建输出目录、临时文件或状态文件。</summary>
    public MetadataOutputResult Check(MetadataOutputRequest request)
    {
        var plan = Plan(request);
        return new MetadataOutputResult(plan, false);
    }

    public void Apply(
        MetadataOutputPlan plan,
        Action<MetadataPlannedOutput>? beforeReplace = null,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(plan);
        var changed = plan.Outputs.Where(value => value.Changed).ToArray();
        var stale = plan.StaleOutputs
            .Where(value => value.Exists
                && plan.CleanStaleOutputs
                && string.Equals(value.ExpectedHash, value.CurrentHash, StringComparison.Ordinal))
            .ToArray();
        if (changed.Length == 0 && stale.Length == 0) return;

        var temporaryFiles = new List<string>();
        var backups = new List<(string Target, string Backup, bool WasExisting)>();
        var createdTargets = new List<string>();
        try
        {
            cancellationToken.ThrowIfCancellationRequested();
            foreach (var output in changed)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var directory = Path.GetDirectoryName(output.AbsolutePath)!;
                Directory.CreateDirectory(directory);
                var temporary = Path.Combine(directory, $".{Path.GetFileName(output.AbsolutePath)}.{Guid.NewGuid():N}.tmp");
                using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None, 4096, FileOptions.WriteThrough))
                {
                    stream.Write(output.Bytes);
                    stream.Flush(flushToDisk: true);
                }
                temporaryFiles.Add(temporary);
            }

            if (changed.Length > 0) beforeReplace?.Invoke(changed[0]);
            cancellationToken.ThrowIfCancellationRequested();
            ValidateUnchanged(plan.Outputs);
            ValidateStaleUnchanged(stale);

            foreach (var output in changed)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var temporary = temporaryFiles[Array.IndexOf(changed, output)];
                var backup = Path.Combine(Path.GetDirectoryName(output.AbsolutePath)!, $".{Path.GetFileName(output.AbsolutePath)}.{Guid.NewGuid():N}.bak");
                var hadExisting = File.Exists(output.AbsolutePath);
                if (hadExisting)
                {
                    File.Copy(output.AbsolutePath, backup);
                    backups.Add((output.AbsolutePath, backup, true));
                }
                ReplaceAtomically(temporary, output.AbsolutePath, hadExisting);
                if (!hadExisting) createdTargets.Add(output.AbsolutePath);
            }

            foreach (var output in stale)
            {
                cancellationToken.ThrowIfCancellationRequested();
                var backup = Path.Combine(Path.GetDirectoryName(output.AbsolutePath)!, $".{Path.GetFileName(output.AbsolutePath)}.{Guid.NewGuid():N}.bak");
                File.Move(output.AbsolutePath, backup);
                backups.Add((output.AbsolutePath, backup, true));
            }

            foreach (var backup in backups)
                TryDeleteFile(backup.Backup);
        }
        catch
        {
            foreach (var temporary in temporaryFiles) TryDeleteFile(temporary);
            foreach (var target in createdTargets) TryDeleteFile(target);
            for (var i = backups.Count - 1; i >= 0; i--)
            {
                var backup = backups[i];
                TryDeleteFile(backup.Target);
                if (File.Exists(backup.Backup))
                {
                    try { File.Move(backup.Backup, backup.Target); }
                    catch { /* 保留原始异常，恢复失败由调用方从文件状态诊断。 */ }
                }
            }
            throw;
        }
        finally
        {
            foreach (var temporary in temporaryFiles) TryDeleteFile(temporary);
            foreach (var backup in backups) TryDeleteFile(backup.Backup);
        }
    }

    public static string ComputeSemanticSourceHash(JsonNode? semanticSnapshot, Func<string, JsonNode?, JsonNode?, int>? arrayComparer = null)
    {
        var normalized = RemoveVolatileValues(semanticSnapshot);
        var bytes = CanonicalJson.Serialize(normalized, arrayComparer);
        return HashBytes(bytes);
    }

    public static string HashBytes(ReadOnlySpan<byte> bytes) => $"sha256:{Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant()}";

    public static string NormalizeRelativePath(string path)
    {
        if (string.IsNullOrWhiteSpace(path)) throw new MetadataOutputException("metadata.invalid-output-path", path, "输出路径不能为空。");
        var normalized = path.Replace('\\', '/');
        if (normalized.StartsWith("/", StringComparison.Ordinal) || Path.IsPathFullyQualified(path))
            throw new MetadataOutputException("metadata.invalid-output-path", path, "输出路径必须是相对路径。");
        var parts = normalized.Split('/');
        if (parts.Any(part => part.Length == 0 || part is "." or "..") || normalized.Contains(":", StringComparison.Ordinal))
            throw new MetadataOutputException("metadata.invalid-output-path", path, "输出路径必须是规范的项目相对路径。");
        return normalized;
    }

    private static JsonNode? BuildArtifactDocument(MetadataOutputRequest request, MetadataArtifactPlan artifact)
    {
        if (artifact.Payload is not JsonArtifactPayload json) return null;
        var document = json.Document?.DeepClone() ?? new JsonObject();
        var semanticSnapshot = new JsonObject
        {
            ["source"] = BuildSourceSnapshot(request),
            ["provider"] = BuildProviderSnapshot(request.Provider),
            ["format"] = BuildFormatSnapshot(artifact.Format),
            ["document"] = RemoveVolatileValues(document),
        };
        var sourceHash = ComputeSemanticSourceHash(semanticSnapshot);
        if (document is not JsonObject objectDocument)
            throw new MetadataOutputException("metadata.json-root-invalid", artifact.RelativePath, "JSON artifact 根节点必须是对象。");
        objectDocument["sourceHash"] = sourceHash;
        return objectDocument;
    }

    private static byte[] SerializeArtifact(MetadataArtifactPayload payload, JsonNode? document, MetadataOutputPlannerOptions options)
    {
        return payload switch
        {
            JsonArtifactPayload => CanonicalJson.Serialize(document, options.ArrayComparer),
            BinaryArtifactPayload binary => binary.Bytes.ToArray(),
            _ => throw new MetadataOutputException("metadata.unsupported-payload", string.Empty, $"不支持 payload 类型 {payload.GetType().FullName}。"),
        };
    }

    private static string ReadSourceHash(JsonNode document) => document["sourceHash"]?.GetValue<string>() ?? throw new MetadataOutputException("metadata.source-hash-missing", string.Empty, "JSON artifact 未生成 sourceHash。");
    private static string ComputeBinarySourceHash(MetadataOutputRequest request, MetadataArtifactPlan artifact)
    {
        var snapshot = new JsonObject
        {
            ["source"] = BuildSourceSnapshot(request),
            ["provider"] = BuildProviderSnapshot(request.Provider),
            ["format"] = BuildFormatSnapshot(artifact.Format),
            ["sourceIds"] = new JsonArray((artifact.SourceIds ?? Array.Empty<string>()).OrderBy(value => value, StringComparer.Ordinal).Select(value => (JsonNode?)JsonValue.Create(value)).ToArray()),
            ["payloadHash"] = HashBytes(((BinaryArtifactPayload)artifact.Payload).Bytes.Span),
        };
        return ComputeSemanticSourceHash(snapshot);
    }

    private static JsonObject BuildManifestDocument(
        MetadataOutputRequest request,
        IReadOnlyList<MetadataPlannedOutput> outputs,
        IReadOnlyList<MetadataStaleOutput> stale)
    {
        var entries = outputs.OrderBy(value => value.RelativePath, StringComparer.Ordinal).Select(value => (JsonNode)new JsonObject
        {
            ["path"] = value.RelativePath,
            ["outputHash"] = value.OutputHash,
            ["sourceHash"] = value.SourceHash,
            ["sourceIds"] = new JsonArray(value.SourceIds.OrderBy(id => id, StringComparer.Ordinal).Select(value => (JsonNode?)JsonValue.Create(value)).ToArray()),
        }).ToArray();
        var staleEntries = stale.OrderBy(value => value.RelativePath, StringComparer.Ordinal).Select(value => (JsonNode)new JsonObject
        {
            ["path"] = value.RelativePath,
            ["outputHash"] = value.ExpectedHash,
        }).ToArray();
        return new JsonObject
        {
            ["formatVersion"] = ManifestFormatVersion,
            ["projectId"] = request.Source.ProjectId,
            ["providerId"] = request.Provider?.ProviderId,
            ["outputs"] = new JsonArray(entries),
            ["staleOutputs"] = new JsonArray(staleEntries),
        };
    }

    private static string ComputeManifestSourceHash(MetadataOutputRequest request, IReadOnlyList<MetadataPlannedOutput> outputs)
    {
        var snapshot = new JsonObject
        {
            ["source"] = BuildSourceSnapshot(request),
            ["provider"] = BuildProviderSnapshot(request.Provider),
            ["outputs"] = new JsonArray(outputs.OrderBy(value => value.RelativePath, StringComparer.Ordinal).Select(value => (JsonNode)new JsonObject
            {
                ["path"] = value.RelativePath,
                ["sourceHash"] = value.SourceHash,
                ["outputHash"] = value.OutputHash,
            }).ToArray()),
        };
        return ComputeSemanticSourceHash(snapshot);
    }

    private static JsonObject BuildSourceSnapshot(MetadataOutputRequest request)
    {
        var source = request.Source;
        var assemblies = (request.Assemblies ?? Array.Empty<CSharpAssemblySnapshot>())
            .OrderBy(value => value.RelativePath, StringComparer.Ordinal)
            .Select(value => (JsonNode)new JsonObject
            {
                ["relativePath"] = NormalizeSourcePath(value.RelativePath),
                ["assemblyName"] = value.AssemblyName,
                ["moduleVersionId"] = value.ModuleVersionId.ToString("D", CultureInfo.InvariantCulture),
                ["sha256"] = value.Sha256,
                ["assemblyReferences"] = new JsonArray(value.AssemblyReferences.OrderBy(reference => reference, StringComparer.Ordinal).Select(reference => (JsonNode?)JsonValue.Create(reference)).ToArray()),
            }).ToArray();
        var normalizedOptions = new JsonObject();
        foreach (var option in source.NormalizedOptions.OrderBy(value => value.Key, StringComparer.Ordinal))
            normalizedOptions[option.Key] = option.Value;
        return new JsonObject
        {
            ["projectId"] = source.ProjectId,
            ["sourceHash"] = source.SourceHash,
            ["options"] = RemoveVolatileValues(normalizedOptions),
            ["assemblies"] = new JsonArray(assemblies),
        };
    }

    private static string NormalizeSourcePath(string value)
    {
        if (string.IsNullOrWhiteSpace(value)) return string.Empty;
        if (Path.IsPathFullyQualified(value) || value.StartsWith("//", StringComparison.Ordinal)) return "<absolute-path>";
        return value.Replace('\\', '/');
    }

    private static JsonNode? BuildProviderSnapshot(MetadataProviderDescriptor? provider)
    {
        if (provider is null) return null;
        return new JsonObject
        {
            ["providerId"] = provider.ProviderId,
            ["moduleId"] = provider.ModuleId,
            ["metadataApiVersion"] = provider.MetadataApiVersion.ToString(),
            ["providerVersion"] = provider.ProviderVersion.ToString(),
            ["formats"] = new JsonArray(provider.Formats.OrderBy(value => value.FormatId, StringComparer.Ordinal).Select(format => (JsonNode)new JsonObject
            {
                ["formatId"] = format.FormatId,
                ["formatVersion"] = format.FormatVersion,
                ["schemaId"] = format.SchemaId,
            }).ToArray()),
            ["attributeTypeNames"] = new JsonArray(provider.AttributeTypeNames.OrderBy(value => value, StringComparer.Ordinal).Select(value => (JsonNode?)JsonValue.Create(value)).ToArray()),
        };
    }

    private static JsonObject BuildFormatSnapshot(MetadataFormatDescriptor format) => new()
    {
        ["formatId"] = format.FormatId,
        ["formatVersion"] = format.FormatVersion,
        ["schemaId"] = format.SchemaId,
    };

    private static JsonNode? RemoveVolatileValues(JsonNode? node)
    {
        if (node is null) return null;
        if (node is JsonObject obj)
        {
            var result = new JsonObject();
            foreach (var pair in obj.OrderBy(value => value.Key, StringComparer.Ordinal))
            {
                if (string.Equals(pair.Key, "sourceHash", StringComparison.OrdinalIgnoreCase)) continue;
                if (IsAbsolutePathValue(pair.Key, pair.Value)) continue;
                result[pair.Key] = RemoveVolatileValues(pair.Value);
            }
            return result;
        }
        if (node is JsonArray array)
            return new JsonArray(array.Select(RemoveVolatileValues).ToArray());
        return node.DeepClone();
    }

    private static bool IsAbsolutePathValue(string key, JsonNode? value)
    {
        if (value is not JsonValue json || !json.TryGetValue<string>(out var text) || string.IsNullOrEmpty(text)) return false;
        if (!key.Contains("path", StringComparison.OrdinalIgnoreCase) && !key.Contains("file", StringComparison.OrdinalIgnoreCase)) return false;
        return Path.IsPathFullyQualified(text) || text.StartsWith("//", StringComparison.Ordinal) || (text.Length >= 3 && char.IsAsciiLetter(text[0]) && text[1] == ':' && text[2] == '/');
    }

    private static string ResolveOutputPath(string outputRoot, string relativePath)
    {
        var full = Path.GetFullPath(Path.Combine(outputRoot, relativePath.Replace('/', Path.DirectorySeparatorChar)));
        var root = Path.GetFullPath(outputRoot).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
        if (!full.StartsWith(root, StringComparison.OrdinalIgnoreCase))
            throw new MetadataOutputException("metadata.output-path-escape", relativePath, "输出路径越过输出根目录。");
        return full;
    }

    private static string? TryHashFile(string path) => File.Exists(path) ? HashBytes(File.ReadAllBytes(path)) : null;

    private static IReadOnlyList<MetadataManifestEntry> ReadManifest(string outputRoot, string manifestPath)
    {
        var path = ResolveOutputPath(outputRoot, manifestPath);
        if (!File.Exists(path)) return Array.Empty<MetadataManifestEntry>();
        try
        {
            var root = JsonNode.Parse(File.ReadAllBytes(path)) as JsonObject
                ?? throw new InvalidDataException("manifest root is not an object");
            var entries = new List<MetadataManifestEntry>();
            foreach (var property in new[] { "outputs", "staleOutputs" })
            {
                if (root[property] is not JsonArray values) continue;
                entries.AddRange(values.OfType<JsonObject>().Select(entry => new MetadataManifestEntry(
                    NormalizeRelativePath(entry["path"]?.GetValue<string>() ?? throw new InvalidDataException("manifest output path is missing")),
                    entry["outputHash"]?.GetValue<string>() ?? string.Empty,
                    entry["sourceHash"]?.GetValue<string>() ?? string.Empty)));
            }
            return entries.GroupBy(entry => entry.RelativePath, StringComparer.Ordinal).Select(group => group.First()).ToArray();
        }
        catch (Exception error) when (error is JsonException or InvalidDataException or FormatException or InvalidOperationException or MetadataOutputException)
        {
            throw new MetadataOutputException("metadata.manifest-invalid", manifestPath, $"无法读取 metadata manifest：{error.Message}", error);
        }
    }

    private static IReadOnlyList<MetadataStaleOutput> FindStaleOutputs(string outputRoot, IReadOnlyList<MetadataManifestEntry> existing, IReadOnlySet<string> desired, string manifestPath)
    {
        return existing.Where(entry => !desired.Contains(entry.RelativePath) && !string.Equals(entry.RelativePath, manifestPath, StringComparison.Ordinal))
            .Select(entry =>
            {
                var absolute = ResolveOutputPath(outputRoot, entry.RelativePath);
                return new MetadataStaleOutput(entry.RelativePath, absolute, entry.OutputHash, TryHashFile(absolute), File.Exists(absolute));
            }).ToArray();
    }

    private static void ValidateUnchanged(IEnumerable<MetadataPlannedOutput> outputs)
    {
        foreach (var output in outputs)
        {
            var current = TryHashFile(output.AbsolutePath);
            if (!string.Equals(current, output.CurrentHash, StringComparison.Ordinal))
                throw new MetadataOutputConflictException(output.RelativePath, output.CurrentHash, current);
        }
    }

    private static void ValidateStaleUnchanged(IEnumerable<MetadataStaleOutput> outputs)
    {
        foreach (var output in outputs)
        {
            var current = TryHashFile(output.AbsolutePath);
            if (!string.Equals(current, output.CurrentHash, StringComparison.Ordinal))
                throw new MetadataOutputConflictException(output.RelativePath, output.CurrentHash, current);
        }
    }

    private static void TryDeleteFile(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); }
        catch { }
    }

    private static void ReplaceAtomically(string temporary, string target, bool targetExists)
    {
        if (!targetExists)
        {
            File.Move(temporary, target);
            return;
        }

        try
        {
            File.Replace(temporary, target, destinationBackupFileName: null, ignoreMetadataErrors: true);
        }
        catch (PlatformNotSupportedException)
        {
            File.Move(temporary, target, overwrite: true);
        }
        catch (IOException)
        {
            // 某些文件系统不支持 Replace，但同目录覆盖 Move 仍保持 rename 的原子性。
            File.Move(temporary, target, overwrite: true);
        }
    }
}

public sealed record MetadataOutputPlannerOptions(
    string ManifestRelativePath = MetadataOutputPlanner.DefaultManifestRelativePath,
    bool CleanStaleOutputs = false,
    Func<string, JsonNode?, JsonNode?, int>? ArrayComparer = null);

public sealed record MetadataOutputRequest(
    string OutputRoot,
    MetadataSourceSnapshot Source,
    MetadataProviderDescriptor? Provider,
    IReadOnlyList<MetadataArtifactPlan> Artifacts,
    MetadataOutputPlannerOptions? Options = null,
    IReadOnlyList<CSharpAssemblySnapshot>? Assemblies = null);

public sealed record MetadataPlannedOutput(
    string RelativePath,
    string AbsolutePath,
    byte[] Bytes,
    string OutputHash,
    string SourceHash,
    string? CurrentHash,
    bool Changed,
    IReadOnlyList<string> SourceIds,
    bool IsManifest);

public sealed record MetadataStaleOutput(
    string RelativePath,
    string AbsolutePath,
    string ExpectedHash,
    string? CurrentHash,
    bool Exists);

public sealed record MetadataOutputPlan(
    string OutputRoot,
    string ManifestRelativePath,
    IReadOnlyList<MetadataPlannedOutput> Outputs,
    IReadOnlyList<MetadataStaleOutput> StaleOutputs,
    bool HasDrift,
    bool CleanStaleOutputs);

public sealed record MetadataOutputResult(MetadataOutputPlan Plan, bool Generated)
{
    public bool IsCurrent => !Plan.HasDrift;
}

public sealed record MetadataManifestEntry(string RelativePath, string OutputHash, string SourceHash);

public class MetadataOutputException : Exception
{
    public MetadataOutputException(string code, string path, string message, Exception? innerException = null) : base(message, innerException)
    {
        Code = code;
        Path = path;
    }

    public string Code { get; }
    public string Path { get; }
}

public sealed class MetadataOutputConflictException : MetadataOutputException
{
    public MetadataOutputConflictException(string path, string? expectedHash, string? actualHash)
        : base("metadata.output-conflict", path, $"输出 '{path}' 在规划后发生变化。expected={expectedHash ?? "missing"}, actual={actualHash ?? "missing"}")
    {
        ExpectedHash = expectedHash;
        ActualHash = actualHash;
    }

    public string? ExpectedHash { get; }
    public string? ActualHash { get; }
}

public static class CanonicalJson
{
    public static byte[] Serialize(JsonNode? value, Func<string, JsonNode?, JsonNode?, int>? arrayComparer = null)
    {
        var normalized = Normalize(value, string.Empty, arrayComparer);
        var options = new JsonSerializerOptions
        {
            WriteIndented = true,
            Encoder = JavaScriptEncoder.Default,
        };
        var bytes = JsonSerializer.SerializeToUtf8Bytes(normalized, options);
        var text = Encoding.UTF8.GetString(bytes).Replace("\r\n", "\n", StringComparison.Ordinal).Replace("\r", "\n", StringComparison.Ordinal);
        return Encoding.UTF8.GetBytes(text + "\n");
    }

    public static string Stringify(JsonNode? value, Func<string, JsonNode?, JsonNode?, int>? arrayComparer = null) => Encoding.UTF8.GetString(Serialize(value, arrayComparer));

    private static JsonNode? Normalize(JsonNode? value, string path, Func<string, JsonNode?, JsonNode?, int>? arrayComparer)
    {
        if (value is null) return null;
        if (value is JsonObject obj)
        {
            var result = new JsonObject();
            foreach (var pair in obj.OrderBy(entry => entry.Key, StringComparer.Ordinal))
                result[pair.Key] = Normalize(pair.Value, path + "/" + pair.Key, arrayComparer);
            return result;
        }
        if (value is JsonArray array)
        {
            var values = array.Select(item => Normalize(item, path + "/*", arrayComparer)).ToList();
            if (arrayComparer is null)
                values.Sort((left, right) => string.CompareOrdinal(Encoding.UTF8.GetString(Serialize(left)), Encoding.UTF8.GetString(Serialize(right))));
            else
                values.Sort((left, right) => arrayComparer(path, left, right));
            return new JsonArray(values.ToArray());
        }
        return value.DeepClone();
    }
}
