using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using VisualBridge.Metadata.Abstractions;
using VisualBridge.Metadata.Output;

namespace VisualBridge.RuntimeTypeMetadata;

public static class Program
{
    public static int Main(string[] args)
    {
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
            _ = new MetadataModelScanner().Scan(loaded, options.Namespace);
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

public sealed class MetadataGenerator
{
    private const string FieldAttributeName = "VisualBridge.Runtime.VisualBridgeFieldAttribute";
    private const string ReferenceAttributeName = "VisualBridge.Runtime.VisualBridgeReferenceAttribute";
    private const string ReferencePathFormatName = "VisualBridge.Runtime.VisualBridgeReferencePathFormat";

    public IReadOnlyList<string> Generate(string assemblyPath, string outputDirectory, string? namespaceFilter = null)
    {
        var request = new AssemblyDiscoveryRequest(
            new[] { assemblyPath },
            Array.Empty<string>(),
            BaseDirectory: Directory.GetCurrentDirectory());
        var discovery = new AssemblyDiscovery().Discover(request);
        using var loaded = new MetadataAssemblyLoader().Load(discovery);
        return Generate(loaded, outputDirectory, namespaceFilter);
    }

    public IReadOnlyList<string> Generate(
        MetadataAssemblyLoadResult loaded,
        string outputDirectory,
        string? namespaceFilter = null,
        string? manifestPath = null,
        bool cleanStale = false)
    {
        var result = GenerateWithPlanner(loaded, outputDirectory, namespaceFilter, manifestPath, cleanStale);
        return result.Plan.Outputs
            .Where(output => !output.IsManifest)
            .Select(output => output.AbsolutePath)
            .ToArray();
    }

    public MetadataOutputResult GenerateWithPlanner(
        MetadataAssemblyLoadResult loaded,
        string outputDirectory,
        string? namespaceFilter = null,
        string? manifestPath = null,
        bool cleanStale = false)
    {
        return new MetadataOutputPlanner().Generate(
            BuildOutputRequest(loaded, outputDirectory, namespaceFilter, manifestPath, cleanStale));
    }

    public MetadataOutputResult Check(
        MetadataAssemblyLoadResult loaded,
        string outputDirectory,
        string? namespaceFilter = null,
        string? manifestPath = null)
    {
        return new MetadataOutputPlanner().Check(
            BuildOutputRequest(loaded, outputDirectory, namespaceFilter, manifestPath, cleanStale: false));
    }

    private static MetadataOutputRequest BuildOutputRequest(
        MetadataAssemblyLoadResult loaded,
        string outputDirectory,
        string? namespaceFilter,
        string? manifestPath,
        bool cleanStale)
    {
        var types = loaded.RootAssemblies
            .SelectMany(assembly => assembly.GetTypes())
            .Where(type => !type.IsNested && (namespaceFilter is null || string.Equals(type.Namespace ?? "", namespaceFilter, StringComparison.Ordinal)))
            .Where(type => type.GetFields(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static)
                .Any(field => ReadFieldAttribute(field) is not null))
            .OrderBy(TypeId, StringComparer.Ordinal)
            .ToArray();
        if (types.Length == 0) throw new InvalidOperationException("Assembly does not contain fields with VisualBridgeFieldAttribute.");

        var artifacts = new List<MetadataArtifactPlan>();
        foreach (var group in types.GroupBy(type => type.Namespace ?? "", StringComparer.Ordinal).OrderBy(group => group.Key, StringComparer.Ordinal))
        {
            var document = BuildDocument(group.Key, group.ToArray());
            var fileName = string.IsNullOrEmpty(group.Key) ? "global.vbtypes.json" : $"{group.Key}.vbtypes.json";
            artifacts.Add(new MetadataArtifactPlan(
                fileName,
                new MetadataFormatDescriptor(
                    "visualbridge.type-metadata",
                    1,
                    "https://visualbridge.dev/schema/visualbridge-type-metadata.schema.json"),
                new JsonArtifactPayload(JsonSerializer.SerializeToNode(document) ?? new JsonObject()),
                group.Select(TypeId).ToArray()));
        }

        var sourceHash = string.IsNullOrWhiteSpace(manifestPath) || !File.Exists(manifestPath)
            ? string.Empty
            : MetadataOutputPlanner.HashBytes(File.ReadAllBytes(manifestPath));
        var source = new MetadataSourceSnapshot(
            manifestPath ?? string.Empty,
            "runtime-type-metadata",
            sourceHash,
            new Dictionary<string, string>(StringComparer.Ordinal)
            {
                ["namespace"] = namespaceFilter ?? string.Empty,
            });
        var provider = new MetadataProviderDescriptor(
            "csharp",
            "shared",
            MetadataVersion.CurrentApiVersion,
            new MetadataVersion(1, 0, 0),
            new[]
            {
                new MetadataFormatDescriptor(
                    "visualbridge.type-metadata",
                    1,
                    "https://visualbridge.dev/schema/visualbridge-type-metadata.schema.json"),
            },
            new HashSet<string>(StringComparer.Ordinal));
        return new MetadataOutputRequest(
            outputDirectory,
            source,
            provider,
            artifacts,
            new MetadataOutputPlannerOptions(CleanStaleOutputs: cleanStale),
            loaded.Snapshots);
    }

    private static Dictionary<string, object?> BuildDocument(string ns, IReadOnlyList<Type> types) => new(StringComparer.Ordinal)
    {
        ["formatVersion"] = 1,
        ["namespace"] = ns,
        ["sourceHash"] = "",
        ["types"] = types.Select(BuildType).ToList(),
    };

    private static Dictionary<string, object?> BuildType(Type type)
    {
        var fields = type.GetFields(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static)
            .Select(field => (field, metadata: ReadFieldAttribute(field)))
            .Where(pair => pair.metadata is not null)
            .Select(pair => (pair.field, metadata: pair.metadata!))
            .OrderBy(pair => pair.metadata.Tag)
            .ThenBy(pair => pair.metadata.Id, StringComparer.Ordinal)
            .Select(pair => BuildField(pair.field, pair.metadata)).ToList();
        if (fields.Any(field => (int)field["tag"]! < 0))
            throw new InvalidOperationException($"Type '{TypeId(type)}' has a field without an explicit Tag.");
        return new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["typeId"] = TypeId(type),
            ["csharpType"] = type.FullName ?? type.Name,
            ["kind"] = type.IsEnum ? "enum" : type.IsValueType ? "struct" : "class",
            ["isValueType"] = type.IsValueType,
            ["supportsDerivedTypes"] = false,
            ["allowedDerivedTypeIds"] = Array.Empty<string>(),
            ["reservedTags"] = Array.Empty<int>(),
            ["fields"] = fields,
        };
    }

    private static Dictionary<string, object?> BuildField(FieldInfo field, FieldMetadata metadata)
    {
        var result = new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["id"] = metadata.Id,
            ["name"] = metadata.Title,
            ["tag"] = metadata.Tag,
            ["type"] = BuildTypeReference(field.FieldType, metadata),
            ["editor"] = BuildEditor(metadata),
            ["defaultValue"] = ParseDefault(metadata.DefaultJson, field.FieldType),
        };
        if (metadata.Reference is not null)
        {
            ValidateReferenceStorage(field.FieldType, metadata.Reference, field.Name);
            var reference = new Dictionary<string, object?>(StringComparer.Ordinal)
            {
                ["kind"] = metadata.Reference.Kind,
                ["target"] = metadata.Reference.Target,
            };
            if (metadata.Reference.AllowMissing) reference["allowMissing"] = true;
            result["reference"] = reference;
        }

        return result;
    }

    private static ReferenceMetadata? ReadLegacyReference(CustomAttributeData fieldAttribute, string fieldName)
    {
        string? kind = null;
        string? targetJson = null;
        var allowMissing = false;
        foreach (var named in fieldAttribute.NamedArguments)
        {
            switch (named.MemberName)
            {
                case "ReferenceKind": kind = named.TypedValue.Value?.ToString(); break;
                case "ReferenceTargetJson": targetJson = named.TypedValue.Value?.ToString(); break;
                case "AllowMissingReference": allowMissing = Convert.ToBoolean(named.TypedValue.Value); break;
            }
        }

        if (kind is null && targetJson is null && !allowMissing) return null;
        return BuildReference(kind, targetJson, allowMissing, fieldName);
    }

    private static ReferenceMetadata ReadReferenceAttribute(CustomAttributeData attribute, string fieldName)
    {
        if (attribute.ConstructorArguments.Count < 2)
            throw new InvalidOperationException($"Field '{fieldName}' has an invalid VisualBridgeReferenceAttribute.");

        var first = attribute.ConstructorArguments[0];
        var second = attribute.ConstructorArguments[1].Value?.ToString();
        var allowMissing = false;
        foreach (var named in attribute.NamedArguments)
        {
            if (named.MemberName == "AllowMissing") allowMissing = Convert.ToBoolean(named.TypedValue.Value);
            else throw new InvalidOperationException($"Field '{fieldName}' has an unknown VisualBridgeReferenceAttribute member '{named.MemberName}'.");
        }

        if (TypeFullName(first.ArgumentType) == "System.Type")
        {
            if (first.Value is not Type resourceType || string.IsNullOrWhiteSpace(second))
                throw new InvalidOperationException($"Field '{fieldName}' has an invalid Unity asset reference.");
            var pathFormat = attribute.ConstructorArguments.Count > 2
                ? ReadPathFormat(attribute.ConstructorArguments[2].Value, fieldName)
                : "fileName";
            var root = second!;
            ValidateProjectRelativeDirectory(root, fieldName + ".rootDirectory");
            var resourceTypeName = resourceType.FullName?.Replace('+', '.') ?? resourceType.Name;
            return new ReferenceMetadata(
                "unity.asset",
                new Dictionary<string, object?>(StringComparer.Ordinal)
                {
                    ["resourceType"] = resourceTypeName,
                    ["rootDirectory"] = root.Replace('\\', '/'),
                    ["pathFormat"] = pathFormat,
                },
                allowMissing,
                true);
        }

        if (TypeFullName(first.ArgumentType) != "System.String" || string.IsNullOrWhiteSpace(first.Value?.ToString()) || string.IsNullOrWhiteSpace(second))
            throw new InvalidOperationException($"Field '{fieldName}' has an invalid VisualBridgeReferenceAttribute.");
        return BuildReference(first.Value!.ToString(), second, allowMissing, fieldName);
    }

    private static string ReadPathFormat(object? value, string fieldName)
    {
        var numeric = Convert.ToInt32(value);
        return numeric switch
        {
            0 => "fileName",
            1 => "relativePath",
            _ => throw new InvalidOperationException($"Field '{fieldName}' has an invalid {ReferencePathFormatName} value."),
        };
    }

    private static ReferenceMetadata BuildReference(string? kind, string? targetJson, bool allowMissing, string fieldName)
    {
        if (string.IsNullOrWhiteSpace(kind) || string.IsNullOrWhiteSpace(targetJson))
            throw new InvalidOperationException($"Field '{fieldName}' must declare both reference kind and target JSON.");
        if (!IsIdentifier(kind))
            throw new InvalidOperationException($"Field '{fieldName}' has an invalid reference kind '{kind}'.");
        var target = ParseObject(targetJson, fieldName + ".referenceTargetJson");
        var isUnityAsset = string.Equals(kind, "unity.asset", StringComparison.Ordinal);
        if (isUnityAsset) ValidateUnityAssetTarget(target, fieldName + ".referenceTargetJson");
        return new ReferenceMetadata(kind, target, allowMissing, isUnityAsset);
    }

    private static Dictionary<string, object?> ParseObject(string json, string path)
    {
        try
        {
            using var document = JsonDocument.Parse(json);
            if (document.RootElement.ValueKind != JsonValueKind.Object)
                throw new InvalidOperationException($"{path} must contain a JSON object.");
            return (Dictionary<string, object?>)ConvertJson(document.RootElement)!;
        }
        catch (JsonException error)
        {
            throw new InvalidOperationException($"{path} contains invalid JSON: {error.Message}");
        }
    }

    private static object? ConvertJson(JsonElement value)
    {
        return value.ValueKind switch
        {
            JsonValueKind.Object => value.EnumerateObject().ToDictionary(property => property.Name, property => ConvertJson(property.Value), StringComparer.Ordinal),
            JsonValueKind.Array => value.EnumerateArray().Select(ConvertJson).ToArray(),
            JsonValueKind.String => value.GetString(),
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            JsonValueKind.Null => null,
            JsonValueKind.Number when value.TryGetInt64(out var integer) => integer,
            JsonValueKind.Number when value.TryGetDecimal(out var decimalValue) => decimalValue,
            JsonValueKind.Number => value.GetDouble(),
            _ => throw new InvalidOperationException("JSON metadata contains an unsupported value."),
        };
    }

    private static void ValidateReferenceStorage(Type fieldType, ReferenceMetadata reference, string fieldName)
    {
        if (!IsPrimitiveStorageType(fieldType))
        {
            throw new InvalidOperationException($"Field '{fieldName}' reference metadata requires a string or numeric field.");
        }
        if (reference.IsUnityAsset && TypeFullName(fieldType) != "System.String")
            throw new InvalidOperationException($"Field '{fieldName}' Unity asset references require a string field.");
    }

    private static void ValidateUnityAssetTarget(Dictionary<string, object?> target, string path)
    {
        if (!target.TryGetValue("resourceType", out var resourceType)
            || resourceType is not string resourceTypeName
            || string.IsNullOrWhiteSpace(resourceTypeName))
            throw new InvalidOperationException($"{path}.resourceType must be a non-empty type name.");
        if (!target.TryGetValue("rootDirectory", out var root) || root is not string rootDirectory)
            throw new InvalidOperationException($"{path}.rootDirectory must be a project-relative directory.");
        ValidateProjectRelativeDirectory(rootDirectory, path + ".rootDirectory");
        if (!target.TryGetValue("pathFormat", out var format)
            || format is not string pathFormat
            || pathFormat is not ("fileName" or "relativePath"))
            throw new InvalidOperationException($"{path}.pathFormat must be 'fileName' or 'relativePath'.");
    }

    private static void ValidateProjectRelativeDirectory(string value, string path)
    {
        if (string.IsNullOrWhiteSpace(value)
            || value.StartsWith('/')
            || value.Contains(':')
            || value.Contains('\\')
            || value.Contains("//", StringComparison.Ordinal)
            || value.Any(character => character < 0x20 || character == 0x7f)
            || value.Split('/').Any(segment => segment.Length == 0 || segment == ".." || segment == "." && value != "."))
        {
            throw new InvalidOperationException($"{path} must be a normalized project-relative directory.");
        }
    }

    private static bool IsIdentifier(string value)
    {
        return value.Length is > 0 and <= 128
            && char.IsAsciiLetterOrDigit(value[0])
            && value.All(character => char.IsAsciiLetterOrDigit(character) || character is '.' or '_' or '-');
    }

    private static Dictionary<string, object?> BuildTypeReference(Type type, FieldMetadata metadata)
    {
        if (type.IsArray)
            return new Dictionary<string, object?> { ["kind"] = "array", ["element"] = BuildElement(type.GetElementType()!, metadata, true) };
        if (TryDictionary(type, out var key, out var value))
            return new Dictionary<string, object?> { ["kind"] = "dictionary", ["key"] = BuildElement(key!, metadata, true), ["value"] = BuildElement(value!, metadata, true) };
        if (TryEnumerable(type, out var element))
        {
            var kind = TypeFullName(type.GetGenericTypeDefinition()).StartsWith("System.Collections.Generic.HashSet", StringComparison.Ordinal) ? "set" : "list";
            return new Dictionary<string, object?> { ["kind"] = kind, ["element"] = BuildElement(element!, metadata, true) };
        }
        return BuildElement(type, metadata, false);
    }

    private static Dictionary<string, object?> BuildElement(Type type, FieldMetadata metadata, bool element)
    {
        if (type.IsValueType && ((element && metadata.AllowDerivedElementTypes) || (!element && metadata.AllowDerivedTypes)))
            throw new InvalidOperationException($"Type '{PrimitiveTypeId(type)}' is a value type and cannot enable derived-type metadata.");
        var result = new Dictionary<string, object?> { ["kind"] = "named", ["typeId"] = PrimitiveTypeId(type) };
        if (!element && metadata.AllowDerivedTypes) result["allowDerivedTypes"] = true;
        if (element && metadata.AllowDerivedElementTypes) result["allowDerivedElementTypes"] = true;
        return result;
    }

    private static Dictionary<string, object?> BuildEditor(FieldMetadata metadata)
    {
        var editorKind = metadata.Reference is not null && string.Equals(metadata.Editor, "auto", StringComparison.Ordinal)
            ? "reference"
            : metadata.Editor.ToLowerInvariant();
        var editor = new Dictionary<string, object?> { ["kind"] = editorKind, ["readOnly"] = metadata.ReadOnly, ["integer"] = metadata.Integer };
        if (!double.IsNaN(metadata.Min)) editor["min"] = metadata.Min;
        if (!double.IsNaN(metadata.Max)) editor["max"] = metadata.Max;
        if (!double.IsNaN(metadata.Step)) editor["step"] = metadata.Step;
        return editor;
    }

    private static object? ParseDefault(string? json, Type type)
    {
        if (string.IsNullOrWhiteSpace(json)) return DefaultValue(type);
        using var document = JsonDocument.Parse(json);
        return JsonSerializer.Deserialize<object>(document.RootElement.GetRawText());
    }

    private static FieldMetadata? ReadFieldAttribute(FieldInfo field)
    {
        var data = field.CustomAttributes.FirstOrDefault(attribute => attribute.AttributeType.FullName == FieldAttributeName);
        if (data is null)
        {
            if (field.CustomAttributes.Any(attribute => attribute.AttributeType.FullName == ReferenceAttributeName))
                throw new InvalidOperationException($"Field '{field.Name}' must also declare VisualBridgeFieldAttribute when it declares a reference.");
            return null;
        }
        var id = data.ConstructorArguments.Count > 0 ? data.ConstructorArguments[0].Value?.ToString() : null;
        var title = data.ConstructorArguments.Count > 1 ? data.ConstructorArguments[1].Value?.ToString() : id;
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(title)) throw new InvalidOperationException($"Field '{field.Name}' has an invalid VisualBridgeFieldAttribute.");
        var result = new FieldMetadata(id, title!, -1, null, "auto", false, false, double.NaN, double.NaN, double.NaN, false, false, null);
        foreach (var named in data.NamedArguments)
        {
            result = named.MemberName switch
            {
                "Tag" => result with { Tag = Convert.ToInt32(named.TypedValue.Value) },
                "DefaultJson" => result with { DefaultJson = named.TypedValue.Value?.ToString() },
                "Editor" => result with { Editor = EditorName(named.TypedValue.Value) },
                "ReadOnly" => result with { ReadOnly = Convert.ToBoolean(named.TypedValue.Value) },
                "Integer" => result with { Integer = Convert.ToBoolean(named.TypedValue.Value) },
                "Min" => result with { Min = Convert.ToDouble(named.TypedValue.Value) },
                "Max" => result with { Max = Convert.ToDouble(named.TypedValue.Value) },
                "Step" => result with { Step = Convert.ToDouble(named.TypedValue.Value) },
                "AllowDerivedTypes" => result with { AllowDerivedTypes = Convert.ToBoolean(named.TypedValue.Value) },
                "AllowDerivedElementTypes" => result with { AllowDerivedElementTypes = Convert.ToBoolean(named.TypedValue.Value) },
                _ => result,
            };
        }

        var referenceAttribute = field.CustomAttributes
            .Where(attribute => attribute.AttributeType.FullName == ReferenceAttributeName)
            .ToArray();
        if (referenceAttribute.Length > 1)
            throw new InvalidOperationException($"Field '{field.Name}' declares multiple VisualBridgeReferenceAttribute instances.");
        var legacyReference = ReadLegacyReference(data, field.Name);
        if (referenceAttribute.Length == 1)
        {
            if (legacyReference is not null)
                throw new InvalidOperationException($"Field '{field.Name}' declares reference metadata twice.");
            result = result with { Reference = ReadReferenceAttribute(referenceAttribute[0], field.Name) };
        }
        else
            result = result with { Reference = legacyReference };
        if (result.Reference is null && string.Equals(result.Editor, "reference", StringComparison.Ordinal))
            throw new InvalidOperationException($"Field '{field.Name}' uses the Reference editor without reference metadata.");
        if (result.Reference is not null
            && !string.Equals(result.Editor, "auto", StringComparison.Ordinal)
            && !string.Equals(result.Editor, "reference", StringComparison.Ordinal))
            throw new InvalidOperationException($"Field '{field.Name}' reference metadata requires the Reference editor or Auto editor.");
        return result;
    }

    private static string TypeId(Type type) => PrimitiveTypeId(type);
    private static string EditorName(object? value)
    {
        var name = value switch
        {
            0 => "auto", 1 => "text", 2 => "multiline", 3 => "number", 4 => "checkbox",
            5 => "select", 6 => "color", 7 => "reference", 8 => "json", _ => value?.ToString() ?? "auto",
        };
        return name.ToLowerInvariant();
    }
    private static string PrimitiveTypeId(Type type)
    {
        return TypeFullName(type) switch
        {
            "System.String" => "string",
            "System.Boolean" => "bool",
            "System.Byte" => "byte",
            "System.SByte" => "sbyte",
            "System.Int16" => "short",
            "System.UInt16" => "ushort",
            "System.Int32" => "int",
            "System.UInt32" => "uint",
            "System.Int64" => "long",
            "System.UInt64" => "ulong",
            "System.Single" => "float",
            "System.Double" => "double",
            "System.Decimal" => "decimal",
            _ => TypeFullName(type),
        };
    }

    private static bool TryEnumerable(Type type, out Type? element)
    {
        var genericName = type.IsGenericType ? TypeFullName(type.GetGenericTypeDefinition()) : null;
        element = genericName is not null
            && (genericName.StartsWith("System.Collections.Generic.List", StringComparison.Ordinal)
                || genericName.StartsWith("System.Collections.Generic.HashSet", StringComparison.Ordinal))
            ? type.GetGenericArguments()[0]
            : null;
        return element is not null;
    }
    private static bool TryDictionary(Type type, out Type? key, out Type? value)
    {
        key = value = null;
        if (!type.IsGenericType || !TypeFullName(type.GetGenericTypeDefinition()).StartsWith("System.Collections.Generic.Dictionary", StringComparison.Ordinal)) return false;
        var args = type.GetGenericArguments(); key = args[0]; value = args[1]; return true;
    }

    private static string TypeFullName(Type type) => type.FullName?.Replace('+', '.') ?? type.Name;

    private static bool IsPrimitiveStorageType(Type type)
    {
        return TypeFullName(type) is
            "System.String" or "System.Byte" or "System.SByte" or "System.Int16" or "System.UInt16"
            or "System.Int32" or "System.UInt32" or "System.Int64" or "System.UInt64"
            or "System.Single" or "System.Double" or "System.Decimal";
    }

    private static object? DefaultValue(Type type)
    {
        return TypeFullName(type) switch
        {
            "System.Boolean" => false,
            "System.Byte" => (byte)0,
            "System.SByte" => (sbyte)0,
            "System.Int16" => (short)0,
            "System.UInt16" => (ushort)0,
            "System.Int32" => 0,
            "System.UInt32" => 0U,
            "System.Int64" => 0L,
            "System.UInt64" => 0UL,
            "System.Single" => 0F,
            "System.Double" => 0D,
            "System.Decimal" => 0M,
            _ => null,
        };
    }

    private sealed record FieldMetadata(string Id, string Title, int Tag, string? DefaultJson, string Editor, bool ReadOnly, bool Integer, double Min, double Max, double Step, bool AllowDerivedTypes, bool AllowDerivedElementTypes, ReferenceMetadata? Reference);

    private sealed record ReferenceMetadata(string Kind, Dictionary<string, object?> Target, bool AllowMissing, bool IsUnityAsset);
}
