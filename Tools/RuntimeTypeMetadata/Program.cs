using System.Text.Json;
using System.Text.Json.Serialization;
using VisualBridge.Metadata.Abstractions;
using VisualBridge.Metadata.Output;

namespace VisualBridge.RuntimeTypeMetadata;

public static class Program
{
    public static int Main(string[] args)
    {
        if (args.Length > 0 && string.Equals(args[0], "metadata", StringComparison.Ordinal))
        {
            if (args.Length > 1 && string.Equals(args[1], "datavisit", StringComparison.Ordinal))
            {
                var dataVisitExecution = DataVisitMetadataCli.Run(args);
                var dataVisitPayload = JsonSerializer.Serialize(dataVisitExecution.Envelope, DiagnosticJsonOptions());
                if (dataVisitExecution.ExitCode == 0 || dataVisitExecution.ExitCode == 2)
                    Console.WriteLine(dataVisitPayload);
                else
                    Console.Error.WriteLine(dataVisitPayload);
                return dataVisitExecution.ExitCode;
            }
            var execution = MetadataCli.Run(args);
            var payload = JsonSerializer.Serialize(execution.Envelope, DiagnosticJsonOptions());
            if (execution.ExitCode == 0 || execution.ExitCode == 2)
                Console.WriteLine(payload);
            else
                Console.Error.WriteLine(payload);
            return execution.ExitCode;
        }

        try
        {
            var options = CommandLine.Parse(args);
            if (options.Help)
            {
                Console.WriteLine("Usage: RuntimeTypeMetadata --assembly <path> [--assembly <path> ...] --output <directory> [--search-path <directory>] [--manifest <path>] [--unity-project <path>] [--namespace <namespace>] [--check] [--clean-stale]");
                return 0;
            }
            var request = new AssemblyDiscoveryRequest(
                options.AssemblyPaths,
                options.SearchPaths,
                options.ManifestPath,
                options.UnityProjectPath,
                Directory.GetCurrentDirectory());
            var discovery = new AssemblyDiscovery().Discover(request);
            using var loaded = new MetadataAssemblyLoader().Load(discovery);
            var generator = new MetadataGenerator();
            var result = options.Check
                ? generator.Check(loaded, options.OutputDirectory!, options.Namespace, options.ManifestPath)
                : generator.GenerateWithPlanner(loaded, options.OutputDirectory!, options.Namespace, options.ManifestPath, options.CleanStale);
            if (options.Check && !result.IsCurrent)
            {
                Console.Error.WriteLine(JsonSerializer.Serialize(new
                {
                    diagnostics = result.Plan.Outputs.Where(output => output.Changed)
                        .Select(output => new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "metadata.output-drift", output.RelativePath, "输出内容或 sourceHash 与规划结果不一致。"))
                        .Concat(result.Plan.StaleOutputs.Select(output => new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "metadata.stale-output", output.RelativePath, "发现不再由当前规划生成的旧输出。")))
                        .ToArray(),
                }, DiagnosticJsonOptions()));
                return 2;
            }
            return 0;
        }
        catch (MetadataAssemblyException error)
        {
            var payload = JsonSerializer.Serialize(
                new { diagnostics = error.Diagnostics },
                DiagnosticJsonOptions());
            Console.Error.WriteLine(payload);
            return 1;
        }
        catch (MetadataModelScanException error)
        {
            Console.Error.WriteLine(JsonSerializer.Serialize(new { diagnostics = error.Diagnostics }, DiagnosticJsonOptions()));
            return 1;
        }
        catch (MetadataOutputException error)
        {
            Console.Error.WriteLine(JsonSerializer.Serialize(new
            {
                diagnostics = new[] { new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, error.Code, error.Path, error.Message) },
            }, DiagnosticJsonOptions()));
            return 1;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(JsonSerializer.Serialize(new
            {
                diagnostics = new[]
                {
                    new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "metadata.cli-failed", string.Empty, error.Message),
                },
            }, DiagnosticJsonOptions()));
            return 1;
        }
    }

    private static JsonSerializerOptions DiagnosticJsonOptions()
    {
        var options = new JsonSerializerOptions
        {
            WriteIndented = true,
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        };
        options.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.CamelCase));
        return options;
    }
}

internal sealed record CommandLine(
    IReadOnlyList<string> AssemblyPaths,
    IReadOnlyList<string> SearchPaths,
    string? OutputDirectory,
    string? Namespace,
    string? ManifestPath,
    string? UnityProjectPath,
    bool Help,
    bool Check,
    bool CleanStale)
{
    public static CommandLine Parse(string[] args)
    {
        var assemblies = new List<string>();
        var searchPaths = new List<string>();
        string? output = null, ns = null, manifest = null, unityProject = null;
        var help = false;
        var check = false;
        var cleanStale = false;
        for (var i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--assembly": assemblies.Add(Require(args, ref i)); break;
                case "--search-path": searchPaths.Add(Require(args, ref i)); break;
                case "--output": output = Require(args, ref i); break;
                case "--namespace": ns = Require(args, ref i); break;
                case "--manifest": manifest = Require(args, ref i); break;
                case "--unity-project": unityProject = Require(args, ref i); break;
                case "--help": case "-h": help = true; break;
                case "--check": check = true; break;
                case "--clean-stale": cleanStale = true; break;
                default: throw new ArgumentException($"Unknown option '{args[i]}'.");
            }
        }
        if (!help && (assemblies.Count == 0 && string.IsNullOrWhiteSpace(manifest) && string.IsNullOrWhiteSpace(unityProject)
                      || string.IsNullOrWhiteSpace(output)))
            throw new ArgumentException("--assembly, --manifest or --unity-project and --output are required.");
        return new CommandLine(assemblies, searchPaths, output, ns, manifest, unityProject, help, check, cleanStale);
    }
    private static string Require(string[] args, ref int index)
    {
        if (++index >= args.Length || args[index].StartsWith("--", StringComparison.Ordinal))
            throw new ArgumentException($"{args[index - 1]} requires a value.");
        return args[index];
    }
}
