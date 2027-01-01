using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.Json.Nodes;
using VisualBridge.Metadata.Abstractions;

namespace VisualBridge.RuntimeTypeMetadata;

internal static class DataVisitMetadataCli
{
    public static DataVisitMetadataExecution Run(IReadOnlyList<string> arguments)
    {
        if (arguments.Count > 2 && string.Equals(arguments[2], "codegen", StringComparison.Ordinal))
            return DataVisitCodeGenerator.Run(arguments);
        try
        {
            var command = Parse(arguments);
            var discovery = new AssemblyDiscovery().Discover(new AssemblyDiscoveryRequest(command.Assemblies, command.SearchPaths, UnityProjectPath: command.UnityProject, BaseDirectory: Directory.GetCurrentDirectory()));
            if (!discovery.IsSuccess)
                return Failed(command.Name, discovery.Diagnostics);
            using var loaded = new MetadataAssemblyLoader().Load(discovery);
            var models = new MetadataModelScanner().Scan(loaded, command.Namespace);
            var wireIds = command.Ledger is null ? null : ReadWireIds(command.Ledger);
            var scan = new DataVisitMetadataScanner().Scan(models, wireIds, command.Namespace);
            var diagnostics = scan.Diagnostics.ToList();
            if (wireIds is not null)
            {
                foreach (var type in scan.Types.Where(type => type.WireTypeId is null))
                    diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.ledger-type-missing", type.TypeKey, "ledger 中缺少 active wireTypeId。"));
            }
            diagnostics = Sort(diagnostics).ToList();
            var document = DataVisitMetadataScanner.ToJson(scan with { Diagnostics = diagnostics });
            var schemaHash = DataVisitMetadataScanner.SchemaHash(document);
            var output = command.Output is null ? string.Empty : Path.GetFullPath(command.Output);
            var status = command.Name == "inspect" ? "inspected" : "planned";
            if (diagnostics.Any(value => value.Severity == MetadataDiagnosticSeverity.Error))
                return new DataVisitMetadataExecution(1, Envelope(command.Name, "failed", output, schemaHash, scan.Types, diagnostics));
            if (command.Name == "generate")
            {
                Directory.CreateDirectory(Path.GetDirectoryName(output)!);
                File.WriteAllText(output, document.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + Environment.NewLine);
                status = "generated";
            }
            else if (command.Name == "check")
            {
                var expected = document.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + Environment.NewLine;
                if (!File.Exists(output) || !string.Equals(File.ReadAllText(output), expected, StringComparison.Ordinal))
                {
                    diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.output-drift", output, "DataVisit metadata 输出与当前 metadata-only 规划不一致。"));
                    return new DataVisitMetadataExecution(2, Envelope(command.Name, "drift", output, schemaHash, scan.Types, Sort(diagnostics)));
                }
                status = "current";
            }
            return new DataVisitMetadataExecution(0, Envelope(command.Name, status, output, schemaHash, scan.Types, diagnostics));
        }
        catch (MetadataAssemblyException error)
        {
            return Failed("datavisit", error.Diagnostics);
        }
        catch (MetadataModelScanException error)
        {
            return Failed("datavisit", error.Diagnostics);
        }
        catch (DataVisitMetadataCliException error)
        {
            return Failed(error.Command, new[] { new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, error.Code, error.Path, error.Message) });
        }
        catch (Exception error)
        {
            return Failed("datavisit", new[] { new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.cli-failed", string.Empty, error.Message) });
        }
    }

    private static IReadOnlyDictionary<string, int> ReadWireIds(string path)
    {
        if (!File.Exists(path))
            throw new DataVisitMetadataCliException("datavisit", "datavisit.ledger-not-found", path, "DataVisit ledger 不存在。");
        using var document = JsonDocument.Parse(File.ReadAllBytes(path));
        var result = new Dictionary<string, int>(StringComparer.Ordinal);
        if (!document.RootElement.TryGetProperty("catalogs", out var catalogs) || catalogs.ValueKind != JsonValueKind.Array)
            throw new DataVisitMetadataCliException("datavisit", "datavisit.ledger-invalid", path, "DataVisit ledger 缺少 catalogs 数组。");
        foreach (var catalog in catalogs.EnumerateArray())
        {
            if (!catalog.TryGetProperty("types", out var types) || types.ValueKind != JsonValueKind.Array)
                throw new DataVisitMetadataCliException("datavisit", "datavisit.ledger-invalid", path, "DataVisit ledger catalog 缺少 types 数组。");
            foreach (var type in types.EnumerateArray())
            {
                if (!type.TryGetProperty("typeKey", out var key) || !type.TryGetProperty("wireTypeId", out var id))
                    throw new DataVisitMetadataCliException("datavisit", "datavisit.ledger-invalid", path, "DataVisit ledger type 缺少 typeKey 或 wireTypeId。");
                if (type.TryGetProperty("status", out var status) && string.Equals(status.GetString(), "reserved", StringComparison.Ordinal))
                    continue;
                if (!result.TryAdd(key.GetString() ?? string.Empty, id.GetInt32()))
                    throw new DataVisitMetadataCliException("datavisit", "datavisit.ledger-duplicate-key", path, "DataVisit ledger 存在重复 active typeKey。");
            }
        }
        return result;
    }

    private static DataVisitMetadataCommand Parse(IReadOnlyList<string> arguments)
    {
        if (arguments.Count < 3 || arguments[0] != "metadata" || arguments[1] != "datavisit" || arguments[2] is not ("generate" or "check" or "inspect"))
            throw new DataVisitMetadataCliException("datavisit", "datavisit.usage", string.Empty, "用法：metadata datavisit <generate|check|inspect> --assembly <path> [--search-path <path>] [--ledger <path>] [--output <path>]。");
        var assemblies = new List<string>(); var searchPaths = new List<string>(); string? ledger = null, output = null, unityProject = null, ns = null;
        for (var index = 3; index < arguments.Count; index++)
        {
            var value = arguments[index] switch
            {
                "--assembly" => assemblies,
                "--search-path" => searchPaths,
                _ => null,
            };
            if (value is not null)
            {
                if (++index >= arguments.Count) throw new DataVisitMetadataCliException("datavisit", "datavisit.usage", arguments[index - 1], "选项缺少值。");
                value.Add(arguments[index]); continue;
            }
            if (index + 1 >= arguments.Count) throw new DataVisitMetadataCliException("datavisit", "datavisit.usage", arguments[index], "选项缺少值。");
            switch (arguments[index])
            {
                case "--ledger": ledger = arguments[++index]; break;
                case "--output": output = arguments[++index]; break;
                case "--unity-project": unityProject = arguments[++index]; break;
                case "--namespace": ns = arguments[++index]; break;
                default: throw new DataVisitMetadataCliException("datavisit", "datavisit.usage", arguments[index], "未知选项。");
            }
        }
        if (assemblies.Count == 0 && string.IsNullOrWhiteSpace(unityProject))
            throw new DataVisitMetadataCliException("datavisit", "datavisit.assembly-required", string.Empty, "必须提供 --assembly 或 --unity-project。");
        if (arguments[2] != "inspect" && string.IsNullOrWhiteSpace(output))
            throw new DataVisitMetadataCliException("datavisit", "datavisit.output-required", string.Empty, "generate/check 必须提供 --output。");
        return new DataVisitMetadataCommand(arguments[2], assemblies, searchPaths, ledger, output, unityProject, ns);
    }

    private static DataVisitMetadataExecution Failed(string command, IReadOnlyList<MetadataDiagnostic> diagnostics) => new(1, Envelope(command, "failed", string.Empty, string.Empty, Array.Empty<DataVisitMetadataType>(), Sort(diagnostics)));

    private static DataVisitMetadataEnvelope Envelope(string command, string status, string output, string schemaHash, IReadOnlyList<DataVisitMetadataType> types, IReadOnlyList<MetadataDiagnostic> diagnostics) => new(command, status, output, schemaHash, types, diagnostics);
    private static IReadOnlyList<MetadataDiagnostic> Sort(IEnumerable<MetadataDiagnostic> diagnostics) => diagnostics.OrderBy(value => value.Severity).ThenBy(value => value.Code, StringComparer.Ordinal).ThenBy(value => value.Path, StringComparer.Ordinal).ToArray();

    private sealed record DataVisitMetadataCommand(string Name, IReadOnlyList<string> Assemblies, IReadOnlyList<string> SearchPaths, string? Ledger, string? Output, string? UnityProject, string? Namespace);
}

internal sealed class DataVisitMetadataCliException : Exception
{
    public DataVisitMetadataCliException(string command, string code, string path, string message) : base(message) { Command = command; Code = code; Path = path; }
    public string Command { get; }
    public string Code { get; }
    public string Path { get; }
}

internal sealed record DataVisitMetadataExecution(int ExitCode, DataVisitMetadataEnvelope Envelope);

internal sealed record DataVisitMetadataEnvelope(
    string Command,
    string Status,
    string Output,
    string SchemaHash,
    IReadOnlyList<DataVisitMetadataType> Types,
    IReadOnlyList<MetadataDiagnostic> Diagnostics);
