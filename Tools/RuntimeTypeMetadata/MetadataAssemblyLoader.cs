using System.Reflection;
using System.Security.Cryptography;
using System.Runtime.InteropServices;
using VisualBridge.Metadata.Abstractions;

namespace VisualBridge.RuntimeTypeMetadata;

/// <summary>一个隔离的 metadata-only 加载上下文及其快照。</summary>
public sealed class MetadataAssemblyLoadResult : IDisposable
{
    private bool disposed;

    internal MetadataAssemblyLoadResult(
        MetadataLoadContext context,
        IReadOnlyList<Assembly> assemblies,
        IReadOnlyList<Assembly> rootAssemblies,
        IReadOnlyList<CSharpAssemblySnapshot> snapshots)
    {
        Context = context;
        Assemblies = assemblies;
        RootAssemblies = rootAssemblies;
        Snapshots = snapshots;
    }

    public MetadataLoadContext Context { get; }

    public IReadOnlyList<Assembly> Assemblies { get; }

    public IReadOnlyList<Assembly> RootAssemblies { get; }

    public IReadOnlyList<CSharpAssemblySnapshot> Snapshots { get; }

    public void Dispose()
    {
        if (disposed)
            return;
        disposed = true;
        Context.Dispose();
    }
}

/// <summary>使用 PathAssemblyResolver 创建独立 MetadataLoadContext。</summary>
public sealed class MetadataAssemblyLoader
{
    public MetadataAssemblyLoadResult Load(AssemblyDiscoveryResult discovery)
    {
        ArgumentNullException.ThrowIfNull(discovery);
        if (!discovery.IsSuccess)
            throw new MetadataAssemblyException(discovery.Diagnostics);

        var inputPaths = discovery.AssemblyPaths
            .Concat(GetTrustedPlatformAssemblyPaths())
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(path => path, StringComparer.OrdinalIgnoreCase)
            .ToArray();
        MetadataLoadContext? context = null;
        try
        {
            var resolver = new PathAssemblyResolver(inputPaths);
            context = new MetadataLoadContext(resolver, typeof(object).Assembly.GetName().Name);
            var loaded = new List<Assembly>();
            foreach (var path in discovery.AssemblyPaths.OrderBy(path => path, StringComparer.OrdinalIgnoreCase))
                loaded.Add(context.LoadFromAssemblyPath(path));

            var roots = discovery.RootAssemblyPaths
                .OrderBy(path => path, StringComparer.OrdinalIgnoreCase)
                .Select(path => loaded.First(assembly => PathsEqual(assembly.Location, path)))
                .ToArray();
            var snapshots = loaded
                .Select(assembly => CreateSnapshot(assembly, discovery.BaseDirectory))
                .OrderBy(snapshot => snapshot.RelativePath, StringComparer.Ordinal)
                .ToArray();
            return new MetadataAssemblyLoadResult(context, loaded, roots, snapshots);
        }
        catch (FileNotFoundException error)
        {
            context?.Dispose();
            throw new MetadataAssemblyException(new[]
            {
                new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "assembly.dependency-missing", error.FileName ?? string.Empty, error.Message),
            }, error);
        }
        catch (BadImageFormatException error)
        {
            context?.Dispose();
            throw new MetadataAssemblyException(new[]
            {
                new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "assembly.invalid-architecture", string.Empty, error.Message),
            }, error);
        }
        catch
        {
            context?.Dispose();
            throw;
        }
    }

    private static CSharpAssemblySnapshot CreateSnapshot(Assembly assembly, string baseDirectory)
    {
        var path = Path.GetFullPath(assembly.Location);
        var relativePath = NormalizeRelativePath(Path.GetRelativePath(baseDirectory, path));
        var references = assembly.GetReferencedAssemblies()
            .Select(reference => reference.FullName ?? reference.Name ?? string.Empty)
            .OrderBy(reference => reference, StringComparer.Ordinal)
            .ToArray();
        return new CSharpAssemblySnapshot(
            relativePath,
            assembly.GetName().Name ?? string.Empty,
            assembly.ManifestModule.ModuleVersionId,
            $"sha256:{Convert.ToHexString(SHA256.HashData(File.ReadAllBytes(path))).ToLowerInvariant()}",
            references,
            MetadataModelScanner.ReadAttributes(assembly.CustomAttributes, relativePath + "::assembly:" + (assembly.FullName ?? assembly.GetName().Name ?? string.Empty)));
    }

    private static IEnumerable<string> GetTrustedPlatformAssemblyPaths()
    {
        var trusted = AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES") as string;
        if (!string.IsNullOrWhiteSpace(trusted))
            return trusted.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries);
        return Directory.EnumerateFiles(RuntimeEnvironment.GetRuntimeDirectory(), "*.dll", SearchOption.TopDirectoryOnly);
    }

    private static string NormalizeRelativePath(string path) =>
        path.Replace(Path.DirectorySeparatorChar, '/').Replace(Path.AltDirectorySeparatorChar, '/');

    private static bool PathsEqual(string left, string right) =>
        string.Equals(Path.GetFullPath(left), Path.GetFullPath(right), StringComparison.OrdinalIgnoreCase);
}

public sealed class MetadataAssemblyException : Exception
{
    public MetadataAssemblyException(IReadOnlyList<MetadataDiagnostic> diagnostics, Exception? innerException = null)
        : base("程序集 metadata 加载失败。", innerException)
    {
        Diagnostics = diagnostics;
    }

    public IReadOnlyList<MetadataDiagnostic> Diagnostics { get; }
}
