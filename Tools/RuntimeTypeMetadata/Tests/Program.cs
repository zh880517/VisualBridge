using System.Diagnostics;
using System.Text.Json;
using VisualBridge.RuntimeTypeMetadata;

namespace VisualBridge.RuntimeTypeMetadata.Tests;

internal static class Program
{
    private static readonly string RepositoryRoot = FindRepositoryRoot();
    private static readonly string RuntimeProject = Path.Combine(RepositoryRoot, "Tools", "RuntimeTypeMetadata", "RuntimeTypeMetadata.csproj");
    private static readonly string FixturesRoot = Path.Combine(RepositoryRoot, "Tools", "RuntimeTypeMetadata", "Tests", "Fixtures");

    public static int Main()
    {
        var work = Path.Combine(Path.GetTempPath(), "visualbridge-runtime-metadata-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(work);
        try
        {
            BuildFixtures();
            var rootOutput = Path.Combine(FixturesRoot, "Root", "bin", "Release", "net10.0");
            var dependencyPath = Path.Combine(rootOutput, "Fixture.Dependency.dll");
            var rootPath = Path.Combine(rootOutput, "Fixture.Root.dll");
            var runtimePath = Path.Combine(rootOutput, "VisualBridge.Runtime.dll");
            Assert(File.Exists(rootPath), "root fixture was not built");
            Assert(File.Exists(dependencyPath), "dependency fixture was not built");
            Assert(File.Exists(runtimePath), "runtime fixture was not built");

            TestMetadataOnlyLoad(rootPath, work);
            TestAssemblySnapshots(rootPath);
            TestManifestAndSearchPath(rootPath, dependencyPath, runtimePath, work);
            TestMissingDependency(rootPath, dependencyPath, work);
            TestDuplicateSimpleName(rootPath, dependencyPath, work);
            TestMissingRoot(work);
            TestInvalidArchitecture(work);
            TestUnityFallback(rootPath, dependencyPath, runtimePath, work);
            Console.WriteLine("RuntimeTypeMetadata T02 tests passed.");
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error);
            return 1;
        }
        finally
        {
            TryDelete(work);
        }
    }

    private static void TestMetadataOnlyLoad(string rootPath, string work)
    {
        var marker = Path.Combine(work, "static-constructor.marker");
        var output = Path.Combine(work, "metadata-only");
        var result = RunRuntime(new[] { "--assembly", rootPath, "--output", output, "--search-path", Path.GetDirectoryName(rootPath)! },
            new Dictionary<string, string?> { ["VB_METADATA_FIXTURE_MARKER"] = marker });
        Assert(result.ExitCode == 0, $"metadata-only load failed: {result.StandardError}");
        Assert(Directory.GetFiles(output, "*.vbtypes.json").Length > 0, "metadata output was not written");
        Assert(!File.Exists(marker), "metadata load executed the fixture static constructor");
    }

    private static void TestManifestAndSearchPath(string rootPath, string dependencyPath, string runtimePath, string work)
    {
        var input = Path.Combine(work, "manifest-input");
        var search = Path.Combine(input, "search");
        Directory.CreateDirectory(search);
        var rootCopy = Path.Combine(input, "Fixture.Root.dll");
        File.Copy(rootPath, rootCopy);
        File.Copy(dependencyPath, Path.Combine(search, "Fixture.Dependency.dll"));
        File.Copy(runtimePath, Path.Combine(search, "VisualBridge.Runtime.dll"));
        var manifest = Path.Combine(input, "VisualBridge.metadata.json");
        File.WriteAllText(manifest, """{"formatVersion":1,"assemblies":[{"path":"Fixture.Root.dll","searchPaths":["search"]}],"catalogs":[],"modules":[],"compatibility":{}}""");
        var result = RunRuntime("--manifest", manifest, "--output", Path.Combine(work, "manifest-output"));
        Assert(result.ExitCode == 0, $"manifest load failed: {result.StandardError}");
    }

    private static void TestAssemblySnapshots(string rootPath)
    {
        var request = new AssemblyDiscoveryRequest(
            new[] { rootPath },
            new[] { Path.GetDirectoryName(rootPath)! },
            BaseDirectory: RepositoryRoot);
        var discovery = new AssemblyDiscovery().Discover(request);
        Assert(discovery.IsSuccess, $"snapshot discovery failed: {string.Join(Environment.NewLine, discovery.Diagnostics)}");
        using var loaded = new MetadataAssemblyLoader().Load(discovery);
        Assert(loaded.Snapshots.Count >= 3, "dependency closure did not produce assembly snapshots");
        var root = loaded.Snapshots.Single(snapshot => snapshot.AssemblyName == "Fixture.Root");
        Assert(root.RelativePath.Contains('/', StringComparison.Ordinal), "snapshot path was not normalized");
        Assert(root.ModuleVersionId != Guid.Empty, "snapshot MVID is empty");
        Assert(root.Sha256.StartsWith("sha256:", StringComparison.Ordinal), "snapshot hash is not SHA-256");
        Assert(root.AssemblyReferences.Any(reference => reference.StartsWith("Fixture.Dependency", StringComparison.Ordinal)), "snapshot references were not recorded");
    }

    private static void TestMissingDependency(string rootPath, string dependencyPath, string work)
    {
        var input = Path.Combine(work, "missing-input");
        Directory.CreateDirectory(input);
        var rootCopy = Path.Combine(input, "Fixture.Root.dll");
        File.Copy(rootPath, rootCopy);
        var result = RunRuntime("--assembly", rootCopy, "--output", Path.Combine(work, "missing-output"));
        Assert(result.ExitCode != 0, "missing dependency unexpectedly succeeded");
        Assert(HasDiagnosticCode(result, "dependency-missing"), $"missing dependency diagnostic absent: {result.StandardError}");
    }

    private static void TestDuplicateSimpleName(string rootPath, string dependencyPath, string work)
    {
        var input = Path.Combine(work, "duplicate-input");
        var first = Path.Combine(input, "one");
        var second = Path.Combine(input, "two");
        Directory.CreateDirectory(first);
        Directory.CreateDirectory(second);
        var rootCopy = Path.Combine(input, "Fixture.Root.dll");
        File.Copy(rootPath, rootCopy);
        File.Copy(dependencyPath, Path.Combine(first, "Fixture.Dependency.dll"));
        var alternate = Path.Combine(FixturesRoot, "AlternateDependency", "bin", "Release", "net10.0", "Fixture.Dependency.dll");
        File.Copy(alternate, Path.Combine(second, "Fixture.Dependency.dll"));
        var runtime = Path.Combine(FixturesRoot, "VisualBridgeRuntime", "bin", "Release", "net10.0", "VisualBridge.Runtime.dll");
        File.Copy(runtime, Path.Combine(first, "VisualBridge.Runtime.dll"));
        var result = RunRuntime("--assembly", rootCopy, "--output", Path.Combine(work, "duplicate-output"), "--search-path", first, "--search-path", second);
        Assert(result.ExitCode != 0, "duplicate simple name unexpectedly succeeded");
        Assert(HasDiagnosticCode(result, "duplicate-simple-name"), $"duplicate diagnostic absent: {result.StandardError}");
    }

    private static void TestMissingRoot(string work)
    {
        var result = RunRuntime("--assembly", Path.Combine(work, "does-not-exist.dll"), "--output", Path.Combine(work, "missing-root-output"));
        Assert(result.ExitCode != 0, "missing root unexpectedly succeeded");
        Assert(HasDiagnosticCode(result, "root-not-found"), $"missing root diagnostic absent: {result.StandardError}");
    }

    private static void TestInvalidArchitecture(string work)
    {
        var invalid = Path.Combine(work, "invalid.dll");
        File.WriteAllText(invalid, "this is not a managed assembly");
        var result = RunRuntime("--assembly", invalid, "--output", Path.Combine(work, "invalid-output"));
        Assert(result.ExitCode != 0, "invalid assembly unexpectedly succeeded");
        Assert(HasAnyDiagnosticCode(result, "invalid-architecture", "invalid-image"), $"invalid assembly diagnostic absent: {result.StandardError}");
    }

    private static void TestUnityFallback(string rootPath, string dependencyPath, string runtimePath, string work)
    {
        var project = Path.Combine(work, "UnityFixture");
        var scriptAssemblies = Path.Combine(project, "Library", "ScriptAssemblies");
        Directory.CreateDirectory(scriptAssemblies);
        File.Copy(rootPath, Path.Combine(scriptAssemblies, "Fixture.Root.dll"));
        File.Copy(dependencyPath, Path.Combine(scriptAssemblies, "Fixture.Dependency.dll"));
        File.Copy(runtimePath, Path.Combine(scriptAssemblies, "VisualBridge.Runtime.dll"));
        var result = RunRuntime("--unity-project", project, "--output", Path.Combine(work, "unity-output"));
        Assert(result.ExitCode == 0, $"Unity fallback failed: {result.StandardError}");
        Assert(Directory.GetFiles(Path.Combine(work, "unity-output"), "*.vbtypes.json").Length > 0, "Unity fallback produced no metadata");
    }

    private static void BuildFixtures()
    {
        foreach (var project in new[]
        {
            Path.Combine(FixturesRoot, "VisualBridgeRuntime", "VisualBridge.Runtime.csproj"),
            Path.Combine(FixturesRoot, "Dependency", "Fixture.Dependency.csproj"),
            Path.Combine(FixturesRoot, "AlternateDependency", "Fixture.Dependency.csproj"),
            Path.Combine(FixturesRoot, "Root", "Fixture.Root.csproj"),
        })
        {
            var result = RunProcess("dotnet", new[] { "build", project, "--configuration", "Release", "--nologo", "--verbosity", "quiet" }, RepositoryRoot, null);
            Assert(result.ExitCode == 0, $"fixture build failed for {project}: {result.StandardError}");
        }
    }

    private static ProcessResult RunRuntime(params string[] arguments)
    {
        return RunRuntime(arguments, null);
    }

    private static ProcessResult RunRuntime(string[] arguments, IDictionary<string, string?>? environment)
    {
        var command = new List<string> { "run", "--project", RuntimeProject, "--no-restore", "--" };
        command.AddRange(arguments);
        return RunProcess("dotnet", command, RepositoryRoot, environment);
    }

    private static ProcessResult RunProcess(string fileName, IEnumerable<string> arguments, string workingDirectory, IDictionary<string, string?>? environment)
    {
        var startInfo = new ProcessStartInfo(fileName)
        {
            WorkingDirectory = workingDirectory,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
            CreateNoWindow = true,
        };
        foreach (var argument in arguments)
            startInfo.ArgumentList.Add(argument);
        if (environment is not null)
            foreach (var pair in environment)
                startInfo.Environment[pair.Key] = pair.Value;
        using var process = Process.Start(startInfo) ?? throw new InvalidOperationException($"Unable to start {fileName}.");
        var output = process.StandardOutput.ReadToEnd();
        var error = process.StandardError.ReadToEnd();
        process.WaitForExit();
        return new ProcessResult(process.ExitCode, output, error);
    }

    private static bool HasDiagnosticCode(ProcessResult result, string code) =>
        result.StandardError.Contains(code, StringComparison.OrdinalIgnoreCase)
        || result.StandardOutput.Contains(code, StringComparison.OrdinalIgnoreCase);

    private static bool HasAnyDiagnosticCode(ProcessResult result, params string[] codes) => codes.Any(code => HasDiagnosticCode(result, code));

    private static string FindRepositoryRoot()
    {
        var current = Directory.GetCurrentDirectory();
        while (!File.Exists(Path.Combine(current, "package.json")))
        {
            var parent = Directory.GetParent(current)?.FullName;
            if (parent is null)
                throw new InvalidOperationException("Unable to locate repository root.");
            current = parent;
        }
        return current;
    }

    private static void Assert(bool condition, string message)
    {
        if (!condition)
            throw new InvalidOperationException(message);
    }

    private static void TryDelete(string path)
    {
        try
        {
            if (Directory.Exists(path)) Directory.Delete(path, recursive: true);
        }
        catch
        {
            // 临时目录清理失败不应掩盖测试结果。
        }
    }

    private sealed record ProcessResult(int ExitCode, string StandardOutput, string StandardError);
}
