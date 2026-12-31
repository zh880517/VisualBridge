using System.Reflection;
using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;
using VisualBridge.Metadata.Abstractions;

namespace VisualBridge.RuntimeTypeMetadata;

/// <summary>程序集扫描的显式输入。</summary>
public sealed record AssemblyDiscoveryRequest(
    IReadOnlyList<string> AssemblyPaths,
    IReadOnlyList<string> SearchPaths,
    string? ManifestPath = null,
    string? UnityProjectPath = null,
    string? BaseDirectory = null);

/// <summary>程序集路径、身份和依赖闭包的确定性发现结果。</summary>
public sealed record AssemblyDiscoveryResult(
    IReadOnlyList<string> RootAssemblyPaths,
    IReadOnlyList<string> AssemblyPaths,
    IReadOnlyList<MetadataDiagnostic> Diagnostics,
    string BaseDirectory)
{
    public bool IsSuccess => Diagnostics.All(diagnostic => diagnostic.Severity != MetadataDiagnosticSeverity.Error);
}

/// <summary>从显式输入、Manifest 或 Unity ScriptAssemblies 发现程序集闭包。</summary>
public sealed class AssemblyDiscovery
{
    private const string FieldAttributeName = "VisualBridgeFieldAttribute";
    private const string ReferenceAttributeName = "VisualBridgeReferenceAttribute";
    private static readonly Lazy<IReadOnlySet<string>> RuntimeAssemblyNames = new(BuildRuntimeAssemblyNames);

    public AssemblyDiscoveryResult Discover(AssemblyDiscoveryRequest request)
    {
        ArgumentNullException.ThrowIfNull(request);
        var diagnostics = new List<MetadataDiagnostic>();
        var baseDirectory = NormalizeBaseDirectory(request.BaseDirectory, request.ManifestPath);
        var roots = new List<string>();
        var searchPaths = new List<string>();

        AddManifestInputs(request.ManifestPath, roots, searchPaths, diagnostics);
        AddExplicitPaths(request.AssemblyPaths, baseDirectory, roots, diagnostics, "assembly.root-not-found");
        AddSearchPaths(request.SearchPaths, baseDirectory, searchPaths, diagnostics);

        var unityProjectPath = ResolveUnityProjectPath(request.UnityProjectPath, roots, request.ManifestPath, diagnostics);
        if (unityProjectPath is not null)
        {
            var scriptAssemblies = Path.Combine(unityProjectPath, "Library", "ScriptAssemblies");
            if (!Directory.Exists(scriptAssemblies))
            {
                diagnostics.Add(Error("unity.script-assemblies-not-found", scriptAssemblies, "Unity ScriptAssemblies 目录不存在。"));
            }
            else
            {
                AddSearchDirectory(scriptAssemblies, searchPaths);
                if (roots.Count == 0)
                {
                    foreach (var candidate in Directory.EnumerateFiles(scriptAssemblies, "*.dll", SearchOption.TopDirectoryOnly)
                                 .OrderBy(path => path, StringComparer.OrdinalIgnoreCase))
                    {
                        if (ContainsVisualBridgeAttributeReference(candidate, diagnostics))
                            roots.Add(Path.GetFullPath(candidate));
                    }
                }
            }
        }

        roots = DistinctPaths(roots);
        foreach (var root in roots)
            searchPaths.Add(Path.GetDirectoryName(root)!);
        searchPaths = DistinctPaths(searchPaths);
        if (roots.Count == 0 && diagnostics.All(diagnostic => diagnostic.Severity != MetadataDiagnosticSeverity.Error))
            diagnostics.Add(Error("assembly.no-roots", baseDirectory, "没有发现可扫描的根程序集。"));

        var candidateFiles = new List<string>();
        candidateFiles.AddRange(roots);
        foreach (var directory in searchPaths)
        {
            if (!Directory.Exists(directory))
                continue;
            candidateFiles.AddRange(Directory.EnumerateFiles(directory, "*.dll", SearchOption.TopDirectoryOnly));
            candidateFiles.AddRange(Directory.EnumerateFiles(directory, "*.exe", SearchOption.TopDirectoryOnly));
        }

        var identities = ReadIdentities(candidateFiles, roots, diagnostics);
        var bySimpleName = identities
            .GroupBy(pair => pair.Identity.Name ?? string.Empty, StringComparer.OrdinalIgnoreCase)
            .ToDictionary(group => group.Key, group => group.OrderBy(pair => pair.Path, StringComparer.OrdinalIgnoreCase).ToArray(), StringComparer.OrdinalIgnoreCase);
        foreach (var rootGroup in identities
                     .Where(pair => roots.Any(root => PathsEqual(root, pair.Path)))
                     .GroupBy(pair => pair.Identity.Name ?? string.Empty, StringComparer.OrdinalIgnoreCase)
                     .Where(group => group.Count() > 1))
        {
            diagnostics.Add(Error(
                "assembly.duplicate-simple-name",
                rootGroup.First().Path,
                $"根程序集简单名 '{rootGroup.Key}' 对应多个文件: {string.Join(", ", rootGroup.Select(candidate => candidate.Path))}."));
        }
        var closure = new List<string>();
        var visitedPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var queue = new Queue<string>(roots);
        while (queue.Count > 0)
        {
            var path = queue.Dequeue();
            if (!closure.Contains(path, StringComparer.OrdinalIgnoreCase))
                closure.Add(path);
            if (!visitedPaths.Add(path))
                continue;
            var identityPair = identities.FirstOrDefault(pair => PathsEqual(pair.Path, path));
            if (identityPair.Identity is null)
                continue;
            foreach (var reference in ReadAssemblyReferences(path, diagnostics).OrderBy(reference => reference.FullName, StringComparer.Ordinal))
            {
                var name = reference.Name;
                if (IsRuntimeAssembly(name))
                    continue;
                if (!bySimpleName.TryGetValue(name, out var candidates) || candidates.Length == 0)
                {
                    diagnostics.Add(Error("assembly.dependency-missing", path, $"无法解析程序集依赖 '{reference.FullName}'."));
                    continue;
                }
                if (candidates.Length > 1)
                {
                    diagnostics.Add(Error(
                        "assembly.duplicate-simple-name",
                        path,
                        $"程序集简单名 '{name}' 对应多个文件: {string.Join(", ", candidates.Select(candidate => candidate.Path))}."));
                    continue;
                }
                if (!MatchesAssemblyIdentity(candidates[0].Identity, reference))
                {
                    diagnostics.Add(Error(
                        "assembly.dependency-version-mismatch",
                        path,
                        $"程序集依赖 '{reference.FullName}' 与候选文件 '{candidates[0].Path}' 的版本或公钥不一致。"));
                    continue;
                }
                queue.Enqueue(candidates[0].Path);
            }
        }

        var uniqueDiagnostics = diagnostics
            .GroupBy(diagnostic => $"{diagnostic.Severity}|{diagnostic.Code}|{diagnostic.Path}|{diagnostic.Message}", StringComparer.Ordinal)
            .Select(group => group.First())
            .OrderBy(diagnostic => diagnostic.Path, StringComparer.Ordinal)
            .ThenBy(diagnostic => diagnostic.Code, StringComparer.Ordinal)
            .ToArray();
        return new AssemblyDiscoveryResult(
            roots.OrderBy(path => path, StringComparer.OrdinalIgnoreCase).ToArray(),
            closure.OrderBy(path => path, StringComparer.OrdinalIgnoreCase).ToArray(),
            uniqueDiagnostics,
            baseDirectory);
    }

    private static void AddManifestInputs(
        string? manifestPath,
        List<string> roots,
        List<string> searchPaths,
        List<MetadataDiagnostic> diagnostics)
    {
        if (string.IsNullOrWhiteSpace(manifestPath))
            return;
        var fullPath = Path.GetFullPath(manifestPath);
        if (!File.Exists(fullPath))
        {
            diagnostics.Add(Error("manifest.not-found", fullPath, "Metadata Source Manifest 不存在。"));
            return;
        }
        try
        {
            using var document = JsonDocument.Parse(File.ReadAllText(fullPath));
            if (!document.RootElement.TryGetProperty("assemblies", out var assemblies) || assemblies.ValueKind != JsonValueKind.Array)
            {
                diagnostics.Add(Error("manifest.assemblies-missing", fullPath, "Metadata Source Manifest 缺少 assemblies 数组。"));
                return;
            }
            var manifestDirectory = Path.GetDirectoryName(fullPath)!;
            foreach (var assembly in assemblies.EnumerateArray())
            {
                if (!assembly.TryGetProperty("path", out var pathElement) || pathElement.ValueKind != JsonValueKind.String)
                {
                    diagnostics.Add(Error("manifest.assembly-path-missing", fullPath, "Manifest assembly 项缺少 path。"));
                    continue;
                }
                var path = ResolveManifestPath(manifestDirectory, pathElement.GetString()!);
                if (Directory.Exists(path))
                {
                    var scriptAssemblies = Path.Combine(path, "Library", "ScriptAssemblies");
                    if (Directory.Exists(scriptAssemblies))
                        searchPaths.Add(Path.GetFullPath(scriptAssemblies));
                    else
                        diagnostics.Add(Error("assembly.root-not-found", path, "Manifest 的程序集路径是目录，但没有找到 Unity Library/ScriptAssemblies。"));
                }
                else
                    roots.Add(path);

                if (assembly.TryGetProperty("searchPaths", out var pathsElement) && pathsElement.ValueKind == JsonValueKind.Array)
                {
                    foreach (var searchPath in pathsElement.EnumerateArray())
                    {
                        if (searchPath.ValueKind == JsonValueKind.String)
                            searchPaths.Add(ResolveManifestPath(manifestDirectory, searchPath.GetString()!));
                    }
                }
            }
        }
        catch (JsonException error)
        {
            diagnostics.Add(Error("manifest.invalid-json", fullPath, $"Metadata Source Manifest JSON 无效: {error.Message}"));
        }
        catch (IOException error)
        {
            diagnostics.Add(Error("manifest.read-failed", fullPath, error.Message));
        }
    }

    private static void AddExplicitPaths(
        IEnumerable<string> paths,
        string baseDirectory,
        List<string> roots,
        List<MetadataDiagnostic> diagnostics,
        string missingCode)
    {
        foreach (var path in paths)
        {
            if (string.IsNullOrWhiteSpace(path))
                continue;
            var fullPath = Path.GetFullPath(path, baseDirectory);
            if (!File.Exists(fullPath))
                diagnostics.Add(Error(missingCode, fullPath, "根程序集不存在。"));
            else
                roots.Add(fullPath);
        }
    }

    private static void AddSearchPaths(
        IEnumerable<string> paths,
        string baseDirectory,
        List<string> searchPaths,
        List<MetadataDiagnostic> diagnostics)
    {
        foreach (var path in paths)
        {
            if (string.IsNullOrWhiteSpace(path))
                continue;
            var fullPath = Path.GetFullPath(path, baseDirectory);
            if (!Directory.Exists(fullPath))
                diagnostics.Add(Error("assembly.search-path-not-found", fullPath, "程序集搜索目录不存在。"));
            else
                searchPaths.Add(fullPath);
        }
    }

    private static string? ResolveUnityProjectPath(
        string? requested,
        IReadOnlyList<string> roots,
        string? manifestPath,
        List<MetadataDiagnostic> diagnostics)
    {
        if (!string.IsNullOrWhiteSpace(requested))
        {
            var fullPath = Path.GetFullPath(requested);
            if (!Directory.Exists(fullPath))
                diagnostics.Add(Error("unity.project-not-found", fullPath, "Unity Project 目录不存在。"));
            return fullPath;
        }
        if (roots.Count == 0 && !string.IsNullOrWhiteSpace(manifestPath))
        {
            var manifestDirectory = Path.GetDirectoryName(Path.GetFullPath(manifestPath))!;
            if (Directory.Exists(Path.Combine(manifestDirectory, "Library", "ScriptAssemblies")))
                return manifestDirectory;
        }
        return null;
    }

    private static bool ContainsVisualBridgeAttributeReference(string path, List<MetadataDiagnostic> diagnostics)
    {
        try
        {
            using var stream = File.OpenRead(path);
            using var reader = new PEReader(stream);
            if (!reader.HasMetadata)
                return false;
            var metadata = reader.GetMetadataReader();
            return metadata.TypeReferences.Any(handle =>
            {
                var type = metadata.GetTypeReference(handle);
                var name = metadata.GetString(type.Name);
                var ns = metadata.GetString(type.Namespace);
                return (name == FieldAttributeName || name == ReferenceAttributeName) && ns == "VisualBridge.Runtime";
            });
        }
        catch (BadImageFormatException error)
        {
            diagnostics.Add(Error("assembly.invalid-architecture", path, $"程序集不是当前 CLI 可读取的托管 PE 文件: {error.Message}"));
            return false;
        }
        catch (IOException error)
        {
            diagnostics.Add(Error("assembly.read-failed", path, error.Message));
            return false;
        }
    }

    private static List<(string Path, AssemblyName Identity)> ReadIdentities(
        IEnumerable<string> paths,
        IReadOnlyList<string> roots,
        List<MetadataDiagnostic> diagnostics)
    {
        var result = new List<(string Path, AssemblyName Identity)>();
        foreach (var path in DistinctPaths(paths))
        {
            try
            {
                result.Add((path, AssemblyName.GetAssemblyName(path)));
            }
            catch (BadImageFormatException error)
            {
                if (roots.Any(root => PathsEqual(root, path)))
                    diagnostics.Add(Error("assembly.invalid-architecture", path, $"程序集不是当前 CLI 可读取的托管 PE 文件: {error.Message}"));
            }
            catch (FileNotFoundException)
            {
                if (roots.Any(root => PathsEqual(root, path)))
                    diagnostics.Add(Error("assembly.root-not-found", path, "根程序集不存在。"));
            }
            catch (IOException error)
            {
                if (roots.Any(root => PathsEqual(root, path)))
                    diagnostics.Add(Error("assembly.read-failed", path, error.Message));
            }
        }
        return result;
    }

    private static bool IsRuntimeAssembly(string name) => RuntimeAssemblyNames.Value.Contains(name);

    private static IReadOnlySet<string> BuildRuntimeAssemblyNames()
    {
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "System.Private.CoreLib",
            "System.Runtime",
            "netstandard",
        };
        foreach (var path in Directory.EnumerateFiles(RuntimeEnvironment.GetRuntimeDirectory(), "*.dll", SearchOption.TopDirectoryOnly))
        {
            try
            {
                var name = AssemblyName.GetAssemblyName(path).Name;
                if (!string.IsNullOrWhiteSpace(name))
                    names.Add(name);
            }
            catch (BadImageFormatException)
            {
            }
            catch (IOException)
            {
            }
        }
        return names;
    }

    private static IReadOnlyList<AssemblyReferenceIdentity> ReadAssemblyReferences(string path, List<MetadataDiagnostic> diagnostics)
    {
        try
        {
            using var stream = File.OpenRead(path);
            using var reader = new PEReader(stream);
            if (!reader.HasMetadata)
                return Array.Empty<AssemblyReferenceIdentity>();
            var metadata = reader.GetMetadataReader();
            return metadata.AssemblyReferences
                .Select(handle =>
                {
                    var reference = metadata.GetAssemblyReference(handle);
                    var name = metadata.GetString(reference.Name);
                    var tokenBytes = metadata.GetBlobBytes(reference.PublicKeyOrToken);
                    var token = (reference.Flags & AssemblyFlags.PublicKey) != 0
                        ? Convert.ToHexString(SHA1.HashData(tokenBytes).TakeLast(8).Reverse().ToArray()).ToLowerInvariant()
                        : Convert.ToHexString(tokenBytes).ToLowerInvariant();
                    return new AssemblyReferenceIdentity(
                        name,
                        reference.Version,
                        token,
                        $"{name}, Version={reference.Version}, Culture=neutral, PublicKeyToken={(string.IsNullOrEmpty(token) ? "null" : token)}");
                })
                .Where(reference => !string.IsNullOrWhiteSpace(reference.Name))
                .DistinctBy(reference => reference.FullName, StringComparer.Ordinal)
                .ToArray();
        }
        catch (BadImageFormatException error)
        {
            diagnostics.Add(Error("assembly.invalid-architecture", path, $"程序集引用无法读取: {error.Message}"));
            return Array.Empty<AssemblyReferenceIdentity>();
        }
        catch (IOException error)
        {
            diagnostics.Add(Error("assembly.read-failed", path, error.Message));
            return Array.Empty<AssemblyReferenceIdentity>();
        }
    }

    private static bool MatchesAssemblyIdentity(AssemblyName candidate, AssemblyReferenceIdentity reference)
    {
        if (!string.Equals(candidate.Name, reference.Name, StringComparison.OrdinalIgnoreCase))
            return false;
        if (candidate.Version is not null && reference.Version is not null && candidate.Version != reference.Version)
            return false;
        var candidateToken = candidate.GetPublicKeyToken();
        var candidateTokenText = candidateToken is null || candidateToken.Length == 0
            ? string.Empty
            : Convert.ToHexString(candidateToken).ToLowerInvariant();
        return string.Equals(candidateTokenText, reference.PublicKeyToken == "null" ? string.Empty : reference.PublicKeyToken, StringComparison.OrdinalIgnoreCase);
    }

    private sealed record AssemblyReferenceIdentity(string Name, Version? Version, string PublicKeyToken, string FullName);

    private static string NormalizeBaseDirectory(string? requested, string? manifestPath)
    {
        if (!string.IsNullOrWhiteSpace(requested))
            return Path.GetFullPath(requested);
        if (!string.IsNullOrWhiteSpace(manifestPath))
            return Path.GetDirectoryName(Path.GetFullPath(manifestPath))!;
        return Directory.GetCurrentDirectory();
    }

    private static string ResolveManifestPath(string manifestDirectory, string path) => Path.GetFullPath(path, manifestDirectory);

    private static void AddSearchDirectory(string path, List<string> searchPaths) => searchPaths.Add(Path.GetFullPath(path));

    private static List<string> DistinctPaths(IEnumerable<string> paths) =>
        paths.Select(Path.GetFullPath).Distinct(StringComparer.OrdinalIgnoreCase).OrderBy(path => path, StringComparer.OrdinalIgnoreCase).ToList();

    private static bool PathsEqual(string left, string right) =>
        string.Equals(Path.GetFullPath(left), Path.GetFullPath(right), StringComparison.OrdinalIgnoreCase);

    private static MetadataDiagnostic Error(string code, string path, string message) =>
        new(MetadataDiagnosticSeverity.Error, code, path, message);
}
