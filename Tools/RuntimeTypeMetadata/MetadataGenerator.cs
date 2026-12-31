using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using VisualBridge.Metadata.Abstractions;
using VisualBridge.Metadata.Output;

namespace VisualBridge.RuntimeTypeMetadata;

/// <summary>使用统一 C# 模型生成共享类型 metadata 和模块 sidecar。</summary>
public sealed class MetadataGenerator
{
    private const string FieldAttributeSuffix = ".VisualBridgeFieldAttribute";
    private const string ReferenceAttributeSuffix = ".VisualBridgeReferenceAttribute";
    private const string FormatId = "visualbridge.type-metadata";
    private const string SchemaId = "https://visualbridge.dev/schema/visualbridge-type-metadata.schema.json";

    public IReadOnlyList<string> Generate(string assemblyPath, string outputDirectory, string? namespaceFilter = null)
    {
        var discovery = new AssemblyDiscovery().Discover(new AssemblyDiscoveryRequest(
            new[] { assemblyPath }, Array.Empty<string>(), BaseDirectory: Directory.GetCurrentDirectory()));
        using var loaded = new MetadataAssemblyLoader().Load(discovery);
        return Generate(loaded, outputDirectory, namespaceFilter);
    }

    public IReadOnlyList<string> Generate(MetadataAssemblyLoadResult loaded, string outputDirectory, string? namespaceFilter = null, string? manifestPath = null, bool cleanStale = false)
    {
        var result = GenerateWithPlanner(loaded, outputDirectory, namespaceFilter, manifestPath, cleanStale);
        return result.Plan.Outputs.Where(output => !output.IsManifest).Select(output => output.AbsolutePath).ToArray();
    }

    public MetadataOutputResult GenerateWithPlanner(MetadataAssemblyLoadResult loaded, string outputDirectory, string? namespaceFilter = null, string? manifestPath = null, bool cleanStale = false)
    {
        var models = new MetadataModelScanner().Scan(loaded);
        var requests = BuildRequests(loaded, models, outputDirectory, namespaceFilter, manifestPath, cleanStale);
        var planner = new MetadataOutputPlanner();
        return Combine(outputDirectory, requests.Select(request => planner.Generate(request)).ToArray(), true);
    }

    public MetadataOutputResult Check(MetadataAssemblyLoadResult loaded, string outputDirectory, string? namespaceFilter = null, string? manifestPath = null)
    {
        var models = new MetadataModelScanner().Scan(loaded);
        var requests = BuildRequests(loaded, models, outputDirectory, namespaceFilter, manifestPath, false);
        var planner = new MetadataOutputPlanner();
        return Combine(outputDirectory, requests.Select(planner.Check).ToArray(), false);
    }

    /// <summary>为外部 Metadata CLI 创建共享类型和模块 sidecar 的输出请求，不写入文件。</summary>
    public IReadOnlyList<MetadataOutputRequest> CreateRequests(
        MetadataAssemblyLoadResult loaded,
        string outputDirectory,
        string? namespaceFilter = null,
        string? manifestPath = null,
        bool cleanStale = false)
    {
        ArgumentNullException.ThrowIfNull(loaded);
        var models = new MetadataModelScanner().Scan(loaded);
        return BuildRequests(loaded, models, outputDirectory, namespaceFilter, manifestPath, cleanStale);
    }

    private static IReadOnlyList<MetadataOutputRequest> BuildRequests(
        MetadataAssemblyLoadResult loaded,
        IReadOnlyList<CSharpTypeModel> allModels,
        string outputDirectory,
        string? namespaceFilter,
        string? manifestPath,
        bool cleanStale)
    {
        var sharedModels = ModelsForNamespace(allModels, namespaceFilter);
        if (sharedModels.Count == 0)
            throw new InvalidOperationException("Assembly does not contain fields with VisualBridgeFieldAttribute.");

        var requests = new List<MetadataOutputRequest>
        {
            CreateRequest(loaded, sharedModels, outputDirectory, "shared", manifestPath, namespaceFilter, cleanStale, BuildArtifacts(sharedModels)),
        };
        if (string.IsNullOrWhiteSpace(manifestPath)) return requests;

        var targets = ReadModuleTargets(manifestPath!);
        foreach (var group in targets.GroupBy(target => (target.OutputRoot, target.ModuleId), StringTupleComparer.Instance))
        {
            var artifacts = new List<MetadataArtifactPlan>();
            var moduleModels = new List<CSharpTypeModel>();
            foreach (var target in group)
            {
                var models = ModelsForNamespace(allModels, target.Namespace);
                if (models.Count == 0)
                    throw new MetadataOutputException("metadata.module-namespace-empty", target.Output, $"模块 '{target.ModuleId}' 没有命名空间 '{target.Namespace}' 的字段元数据。");
                moduleModels.AddRange(models);
                artifacts.Add(BuildArtifact(models, target.RelativePath));
            }
            requests.Add(CreateRequest(loaded, moduleModels.Distinct().ToArray(), group.Key.OutputRoot, group.Key.ModuleId, manifestPath, null, cleanStale, artifacts));
        }
        return requests;
    }

    private static MetadataOutputRequest CreateRequest(
        MetadataAssemblyLoadResult loaded,
        IReadOnlyList<CSharpTypeModel> models,
        string outputRoot,
        string moduleId,
        string? manifestPath,
        string? namespaceFilter,
        bool cleanStale,
        IReadOnlyList<MetadataArtifactPlan> artifacts)
    {
        var manifest = string.IsNullOrWhiteSpace(manifestPath) ? null : Path.GetFullPath(manifestPath!);
        var sourceHash = manifest is not null && File.Exists(manifest) ? MetadataOutputPlanner.HashBytes(File.ReadAllBytes(manifest)) : string.Empty;
        var source = new MetadataSourceSnapshot(manifestPath ?? string.Empty, "runtime-type-metadata", sourceHash,
            new Dictionary<string, string>(StringComparer.Ordinal) { ["namespace"] = namespaceFilter ?? string.Empty, ["moduleId"] = moduleId });
        var format = new MetadataFormatDescriptor(FormatId, 1, SchemaId);
        var provider = new MetadataProviderDescriptor("csharp", moduleId, MetadataVersion.CurrentApiVersion, new MetadataVersion(1, 0, 0), new[] { format }, new HashSet<string>(StringComparer.Ordinal));
        return new MetadataOutputRequest(outputRoot, source, provider, artifacts, new MetadataOutputPlannerOptions(CleanStaleOutputs: cleanStale), loaded.Snapshots);
    }

    private static IReadOnlyList<MetadataArtifactPlan> BuildArtifacts(IReadOnlyList<CSharpTypeModel> models)
    {
        return models.GroupBy(model => model.Namespace, StringComparer.Ordinal).OrderBy(group => group.Key, StringComparer.Ordinal)
            .Select(group => BuildArtifact(group.ToArray(), string.IsNullOrEmpty(group.Key) ? "global.vbtypes.json" : $"{group.Key}.vbtypes.json"))
            .ToArray();
    }

    private static MetadataArtifactPlan BuildArtifact(IReadOnlyList<CSharpTypeModel> models, string relativePath)
    {
        var ordered = models.OrderBy(model => OutputTypeId(model), StringComparer.Ordinal).ToArray();
        var document = new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["formatVersion"] = 1,
            ["namespace"] = ordered[0].Namespace,
            ["sourceHash"] = "",
            ["types"] = ordered.Select(model => BuildType(model, ordered.Where(candidate => string.Equals(candidate.BaseTypeName, model.FullName, StringComparison.Ordinal)).Select(OutputTypeId).OrderBy(value => value, StringComparer.Ordinal).ToArray())).ToList(),
        };
        var format = new MetadataFormatDescriptor(FormatId, 1, SchemaId);
        return new MetadataArtifactPlan(relativePath, format, new JsonArtifactPayload(JsonSerializer.SerializeToNode(document) ?? new JsonObject()), ordered.Select(OutputTypeId).ToArray());
    }

    private static IReadOnlyList<CSharpTypeModel> ModelsForNamespace(IReadOnlyList<CSharpTypeModel> models, string? namespaceFilter)
    {
        var candidates = models.Where(model => namespaceFilter is null || string.Equals(model.Namespace, namespaceFilter, StringComparison.Ordinal)).ToArray();
        var selected = candidates.Where(HasMetadataFields).ToList();
        foreach (var candidate in candidates.Where(model => !HasMetadataFields(model)))
        {
            if (selected.Any(model => IsDerivedFrom(model, candidate.FullName, candidates))) selected.Add(candidate);
        }
        return selected.OrderBy(OutputTypeId, StringComparer.Ordinal).ToArray();
    }

    private static bool IsDerivedFrom(CSharpTypeModel type, string baseName, IReadOnlyList<CSharpTypeModel> candidates)
    {
        var current = type.BaseTypeName;
        var seen = new HashSet<string>(StringComparer.Ordinal);
        while (!string.IsNullOrWhiteSpace(current) && seen.Add(current))
        {
            if (string.Equals(current, baseName, StringComparison.Ordinal)) return true;
            current = candidates.FirstOrDefault(candidate => string.Equals(candidate.FullName, current, StringComparison.Ordinal))?.BaseTypeName;
        }
        return false;
    }

    private static bool HasMetadataFields(CSharpTypeModel model) => model.Fields.Any(field => FindAttribute(field.Attributes, FieldAttributeSuffix) is not null);

    private static Dictionary<string, object?> BuildType(CSharpTypeModel type, IReadOnlyList<string> derivedTypeIds)
    {
        var fields = type.Fields.Select(field => (field, metadata: ReadFieldAttribute(field))).Where(pair => pair.metadata is not null)
            .Select(pair => (pair.field, metadata: pair.metadata!)).OrderBy(pair => pair.metadata.Tag).ThenBy(pair => pair.metadata.Id, StringComparer.Ordinal)
            .Select(pair => BuildField(pair.field, pair.metadata)).ToList();
        if (fields.Any(field => (int)field["tag"]! < 0)) throw new InvalidOperationException($"Type '{OutputTypeId(type)}' has a field without an explicit Tag.");
        return new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["typeId"] = OutputTypeId(type), ["csharpType"] = type.FullName,
            ["kind"] = type.Kind switch { CSharpTypeKind.Enum => "enum", CSharpTypeKind.Struct => "struct", _ => "class" },
            ["isValueType"] = type.Kind is CSharpTypeKind.Struct or CSharpTypeKind.Enum,
            ["supportsDerivedTypes"] = derivedTypeIds.Count > 0, ["allowedDerivedTypeIds"] = derivedTypeIds,
            ["reservedTags"] = Array.Empty<int>(), ["fields"] = fields,
        };
    }

    private static Dictionary<string, object?> BuildField(CSharpFieldModel field, FieldMetadata metadata)
    {
        var result = new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["id"] = metadata.Id, ["name"] = metadata.Title, ["tag"] = metadata.Tag,
            ["type"] = BuildTypeReference(metadata.TypeReference, metadata, false), ["editor"] = BuildEditor(metadata),
            ["defaultValue"] = ParseDefault(metadata.DefaultJson, metadata.TypeReference),
        };
        if (metadata.Reference is not null)
        {
            ValidateReferenceStorage(metadata.TypeReference, metadata.Reference, field.Name);
            var reference = new Dictionary<string, object?>(StringComparer.Ordinal) { ["kind"] = metadata.Reference.Kind, ["target"] = metadata.Reference.Target };
            if (metadata.Reference.AllowMissing) reference["allowMissing"] = true;
            result["reference"] = reference;
        }
        return result;
    }

    private static Dictionary<string, object?> BuildTypeReference(CSharpTypeReferenceModel type, FieldMetadata metadata, bool element) => type.Kind switch
    {
        CSharpTypeReferenceKind.Array => new() { ["kind"] = "array", ["element"] = BuildTypeReference(type.Element!, metadata, true) },
        CSharpTypeReferenceKind.List => new() { ["kind"] = "list", ["element"] = BuildTypeReference(type.Element!, metadata, true) },
        CSharpTypeReferenceKind.Set => new() { ["kind"] = "set", ["element"] = BuildTypeReference(type.Element!, metadata, true) },
        CSharpTypeReferenceKind.Dictionary => new() { ["kind"] = "dictionary", ["key"] = BuildTypeReference(type.Key!, metadata, true), ["value"] = BuildTypeReference(type.Value!, metadata, true) },
        _ => BuildNamedTypeReference(type, metadata, element),
    };

    private static Dictionary<string, object?> BuildNamedTypeReference(CSharpTypeReferenceModel type, FieldMetadata metadata, bool element)
    {
        if (type.IsValueType && ((element && metadata.AllowDerivedElementTypes) || (!element && metadata.AllowDerivedTypes)))
            throw new InvalidOperationException($"Type '{OutputTypeId(type)}' is a value type and cannot enable derived-type metadata.");
        var result = new Dictionary<string, object?> { ["kind"] = "named", ["typeId"] = OutputTypeId(type) };
        if (!element && metadata.AllowDerivedTypes) result["allowDerivedTypes"] = true;
        if (element && metadata.AllowDerivedElementTypes) result["allowDerivedElementTypes"] = true;
        return result;
    }

    private static Dictionary<string, object?> BuildEditor(FieldMetadata metadata)
    {
        var editorKind = metadata.Reference is not null && metadata.Editor == "auto" ? "reference" : metadata.Editor.ToLowerInvariant();
        var result = new Dictionary<string, object?> { ["kind"] = editorKind, ["readOnly"] = metadata.ReadOnly, ["integer"] = metadata.Integer };
        if (!double.IsNaN(metadata.Min)) result["min"] = metadata.Min;
        if (!double.IsNaN(metadata.Max)) result["max"] = metadata.Max;
        if (!double.IsNaN(metadata.Step)) result["step"] = metadata.Step;
        return result;
    }

    private static object? ParseDefault(string? json, CSharpTypeReferenceModel type)
    {
        if (string.IsNullOrWhiteSpace(json)) return PrimitiveTypeId(type) switch
        {
            "bool" => false, "byte" => (byte)0, "sbyte" => (sbyte)0, "short" => (short)0, "ushort" => (ushort)0,
            "int" => 0, "uint" => 0U, "long" => 0L, "ulong" => 0UL, "float" => 0F, "double" => 0D, "decimal" => 0M, _ => null,
        };
        try { return JsonNode.Parse(json); }
        catch (JsonException error) { throw new InvalidOperationException($"DefaultJson contains invalid JSON: {error.Message}"); }
    }

    private static FieldMetadata? ReadFieldAttribute(CSharpFieldModel field)
    {
        var attribute = FindAttribute(field.Attributes, FieldAttributeSuffix);
        if (attribute is null)
        {
            if (field.Attributes.Any(value => value.AttributeTypeName.EndsWith(ReferenceAttributeSuffix, StringComparison.Ordinal))) throw new InvalidOperationException($"Field '{field.Name}' must also declare VisualBridgeFieldAttribute when it declares a reference.");
            return null;
        }
        var id = StringValue(attribute.ConstructorArguments.FirstOrDefault());
        var title = StringValue(attribute.ConstructorArguments.Skip(1).FirstOrDefault()) ?? id;
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(title)) throw new InvalidOperationException($"Field '{field.Name}' has an invalid VisualBridgeFieldAttribute.");
        var result = new FieldMetadata(id!, title!, -1, null, "auto", false, false, double.NaN, double.NaN, double.NaN, false, false, field.TypeReference ?? throw new InvalidOperationException($"Field '{field.Name}' has no type shape."), null);
        foreach (var named in attribute.NamedArguments)
        {
            result = named.Key switch
            {
                "Tag" => result with { Tag = IntValue(named.Value) }, "DefaultJson" => result with { DefaultJson = StringValue(named.Value) },
                "Editor" => result with { Editor = EditorName(named.Value) }, "ReadOnly" => result with { ReadOnly = BoolValue(named.Value) },
                "Integer" => result with { Integer = BoolValue(named.Value) }, "Min" => result with { Min = DoubleValue(named.Value) },
                "Max" => result with { Max = DoubleValue(named.Value) }, "Step" => result with { Step = DoubleValue(named.Value) },
                "AllowDerivedTypes" => result with { AllowDerivedTypes = BoolValue(named.Value) }, "AllowDerivedElementTypes" => result with { AllowDerivedElementTypes = BoolValue(named.Value) }, _ => result,
            };
        }
        var references = field.Attributes.Where(value => value.AttributeTypeName.EndsWith(ReferenceAttributeSuffix, StringComparison.Ordinal)).ToArray();
        if (references.Length > 1) throw new InvalidOperationException($"Field '{field.Name}' declares multiple VisualBridgeReferenceAttribute instances.");
        var legacy = ReadLegacyReference(attribute, field.Name);
        result = result with { Reference = references.Length == 1 ? (legacy is null ? ReadReferenceAttribute(references[0], field.Name) : throw new InvalidOperationException($"Field '{field.Name}' declares reference metadata twice.")) : legacy };
        if (result.Reference is null && result.Editor == "reference") throw new InvalidOperationException($"Field '{field.Name}' uses the Reference editor without reference metadata.");
        if (result.Reference is not null && result.Editor is not ("auto" or "reference")) throw new InvalidOperationException($"Field '{field.Name}' reference metadata requires the Reference editor or Auto editor.");
        return result;
    }

    private static ReferenceMetadata? ReadLegacyReference(CSharpAttributeData attribute, string fieldName)
    {
        var kind = StringValue(GetNamed(attribute, "ReferenceKind")); var target = StringValue(GetNamed(attribute, "ReferenceTargetJson")); var allowMissing = BoolValue(GetNamed(attribute, "AllowMissingReference"));
        return kind is null && target is null && !allowMissing ? null : BuildReference(kind, target, allowMissing, fieldName);
    }

    private static ReferenceMetadata ReadReferenceAttribute(CSharpAttributeData attribute, string fieldName)
    {
        if (attribute.ConstructorArguments.Count < 2) throw new InvalidOperationException($"Field '{fieldName}' has an invalid VisualBridgeReferenceAttribute.");
        var first = attribute.ConstructorArguments[0]; var second = StringValue(attribute.ConstructorArguments[1]); var allowMissing = BoolValue(GetNamed(attribute, "AllowMissing"));
        if (first is TypeMetadataValue resourceType)
        {
            if (string.IsNullOrWhiteSpace(second)) throw new InvalidOperationException($"Field '{fieldName}' has an invalid Unity asset reference.");
            var pathFormat = attribute.ConstructorArguments.Count > 2 ? ReadPathFormat(attribute.ConstructorArguments[2], fieldName) : "fileName";
            ValidateProjectRelativeDirectory(second!, fieldName + ".rootDirectory");
            return new ReferenceMetadata("unity.asset", new Dictionary<string, object?>(StringComparer.Ordinal) { ["resourceType"] = resourceType.TypeName.Replace('+', '.'), ["rootDirectory"] = second!.Replace('\\', '/'), ["pathFormat"] = pathFormat }, allowMissing, true);
        }
        if (first is not StringMetadataValue kind || string.IsNullOrWhiteSpace(kind.Value) || string.IsNullOrWhiteSpace(second)) throw new InvalidOperationException($"Field '{fieldName}' has an invalid VisualBridgeReferenceAttribute.");
        return BuildReference(kind.Value, second, allowMissing, fieldName);
    }

    private static string ReadPathFormat(MetadataValue value, string fieldName)
    {
        var numeric = value switch { EnumMetadataValue enumValue => enumValue.NumericValue, NumberMetadataValue number => (long)number.Value, _ => -1 };
        return numeric switch { 0 => "fileName", 1 => "relativePath", _ => throw new InvalidOperationException($"Field '{fieldName}' has an invalid VisualBridgeReferencePathFormat value.") };
    }

    private static ReferenceMetadata BuildReference(string? kind, string? targetJson, bool allowMissing, string fieldName)
    {
        if (string.IsNullOrWhiteSpace(kind) || string.IsNullOrWhiteSpace(targetJson) || !IsIdentifier(kind)) throw new InvalidOperationException($"Field '{fieldName}' has invalid reference metadata.");
        try
        {
            var parsed = JsonNode.Parse(targetJson);
            if (parsed is not JsonObject target) throw new InvalidOperationException($"Field '{fieldName}' reference target must be a JSON object.");
            var values = target.ToDictionary(pair => pair.Key, pair => JsonNodeToObject(pair.Value), StringComparer.Ordinal);
            var unity = kind == "unity.asset";
            if (unity) ValidateUnityAssetTarget(values, fieldName + ".referenceTargetJson");
            return new ReferenceMetadata(kind, values, allowMissing, unity);
        }
        catch (JsonException error) { throw new InvalidOperationException($"Field '{fieldName}' reference target contains invalid JSON: {error.Message}"); }
    }

    private static object? JsonNodeToObject(JsonNode? value)
    {
        if (value is null) return null;
        if (value is JsonObject obj) return obj.ToDictionary(pair => pair.Key, pair => JsonNodeToObject(pair.Value), StringComparer.Ordinal);
        if (value is JsonArray array) return array.Select(JsonNodeToObject).ToArray();
        if (value is JsonValue scalar)
        {
            if (scalar.TryGetValue<string>(out var text)) return text;
            if (scalar.TryGetValue<bool>(out var boolean)) return boolean;
            if (scalar.TryGetValue<long>(out var integer)) return integer;
            if (scalar.TryGetValue<decimal>(out var decimalValue)) return decimalValue;
            if (scalar.TryGetValue<double>(out var doubleValue)) return doubleValue;
        }
        return value.ToJsonString();
    }

    private static void ValidateReferenceStorage(CSharpTypeReferenceModel type, ReferenceMetadata reference, string fieldName)
    {
        if (type.Kind != CSharpTypeReferenceKind.Primitive || PrimitiveTypeId(type) is "bool" or "char") throw new InvalidOperationException($"Field '{fieldName}' reference metadata requires a string or numeric field.");
        if (reference.IsUnityAsset && PrimitiveTypeId(type) != "string") throw new InvalidOperationException($"Field '{fieldName}' Unity asset references require a string field.");
    }

    private static void ValidateUnityAssetTarget(Dictionary<string, object?> target, string path)
    {
        if (!target.TryGetValue("resourceType", out var resourceType) || resourceType is not string resourceTypeName || string.IsNullOrWhiteSpace(resourceTypeName)) throw new InvalidOperationException($"{path}.resourceType must be a non-empty type name.");
        if (!target.TryGetValue("rootDirectory", out var root) || root is not string rootDirectory) throw new InvalidOperationException($"{path}.rootDirectory must be a project-relative directory.");
        ValidateProjectRelativeDirectory(rootDirectory, path + ".rootDirectory");
        if (!target.TryGetValue("pathFormat", out var format) || format is not string pathFormat || pathFormat is not ("fileName" or "relativePath")) throw new InvalidOperationException($"{path}.pathFormat must be 'fileName' or 'relativePath'.");
    }

    private static void ValidateProjectRelativeDirectory(string value, string path)
    {
        if (string.IsNullOrWhiteSpace(value) || value.StartsWith('/') || value.Contains(':') || value.Contains('\\') || value.Contains("//", StringComparison.Ordinal) || value.Any(character => character < 0x20 || character == 0x7f) || value.Split('/').Any(segment => segment.Length == 0 || segment == ".." || segment == "." && value != ".")) throw new InvalidOperationException($"{path} must be a normalized project-relative directory.");
    }

    private static bool IsIdentifier(string value) => value.Length is > 0 and <= 128 && char.IsAsciiLetterOrDigit(value[0]) && value.All(character => char.IsAsciiLetterOrDigit(character) || character is '.' or '_' or '-');
    private static string OutputTypeId(CSharpTypeModel model) => PrimitiveTypeId(model.FullName);
    private static string OutputTypeId(CSharpTypeReferenceModel model) => PrimitiveTypeId(model.TypeName);
    private static string PrimitiveTypeId(CSharpTypeReferenceModel model) => PrimitiveTypeId(model.TypeName);
    private static string PrimitiveTypeId(string typeName) => typeName switch { "System.String" => "string", "System.Boolean" => "bool", "System.Byte" => "byte", "System.SByte" => "sbyte", "System.Int16" => "short", "System.UInt16" => "ushort", "System.Int32" => "int", "System.UInt32" => "uint", "System.Int64" => "long", "System.UInt64" => "ulong", "System.Single" => "float", "System.Double" => "double", "System.Decimal" => "decimal", _ => typeName };
    private static string EditorName(MetadataValue? value) => value switch { EnumMetadataValue enumValue => enumValue.MemberName.ToLowerInvariant(), StringMetadataValue text => text.Value.ToLowerInvariant(), NumberMetadataValue number => number.Value switch { 0 => "auto", 1 => "text", 2 => "multiline", 3 => "number", 4 => "checkbox", 5 => "select", 6 => "color", 7 => "reference", 8 => "json", _ => number.Value.ToString(CultureInfo.InvariantCulture) }, _ => "auto" };
    private static CSharpAttributeData? FindAttribute(IEnumerable<CSharpAttributeData> attributes, string suffix) => attributes.FirstOrDefault(attribute => attribute.AttributeTypeName.EndsWith(suffix, StringComparison.Ordinal) || attribute.AttributeTypeName == suffix.TrimStart('.'));
    private static MetadataValue? GetNamed(CSharpAttributeData attribute, string name) => attribute.NamedArguments.TryGetValue(name, out var value) ? value : null;
    private static string? StringValue(MetadataValue? value) => value switch { StringMetadataValue text => text.Value, EnumMetadataValue enumValue => enumValue.MemberName, TypeMetadataValue type => type.TypeName, _ => null };
    private static bool BoolValue(MetadataValue? value) => value is BooleanMetadataValue boolean && boolean.Value;
    private static int IntValue(MetadataValue? value) => value switch { NumberMetadataValue number => Convert.ToInt32(number.Value, CultureInfo.InvariantCulture), EnumMetadataValue enumValue => Convert.ToInt32(enumValue.NumericValue, CultureInfo.InvariantCulture), _ => throw new InvalidOperationException("Metadata value is not an integer.") };
    private static double DoubleValue(MetadataValue? value) => value is NumberMetadataValue number ? number.Value : throw new InvalidOperationException("Metadata value is not a number.");

    private static IReadOnlyList<ModuleMetadataTarget> ReadModuleTargets(string manifestPath)
    {
        var full = Path.GetFullPath(manifestPath);
        if (!File.Exists(full)) throw new MetadataOutputException("metadata.manifest-not-found", full, "Metadata source manifest does not exist.");
        using var document = JsonDocument.Parse(File.ReadAllBytes(full));
        if (!document.RootElement.TryGetProperty("modules", out var modules) || modules.ValueKind != JsonValueKind.Array) return Array.Empty<ModuleMetadataTarget>();
        var result = new List<ModuleMetadataTarget>();
        foreach (var module in modules.EnumerateArray())
        {
            var id = module.GetProperty("id").GetString() ?? throw new InvalidDataException("Metadata module id is missing.");
            if (!module.TryGetProperty("typeMetadata", out var entries) || entries.ValueKind != JsonValueKind.Array) continue;
            foreach (var entry in entries.EnumerateArray())
            {
                var ns = entry.GetProperty("namespace").GetString() ?? throw new InvalidDataException("Metadata module namespace is missing.");
                var output = entry.GetProperty("output").GetString() ?? throw new InvalidDataException("Metadata module output is missing.");
                ValidateNamespace(ns, $"modules.{id}.typeMetadata.namespace");
                result.Add(ResolveModuleOutput(id, ns, output, manifestPath));
            }
        }
        return result;
    }

    private static ModuleMetadataTarget ResolveModuleOutput(string moduleId, string ns, string output, string manifestPath)
    {
        var normalized = MetadataOutputPlanner.NormalizeRelativePath(output);
        var projectRoot = Path.GetDirectoryName(Path.GetFullPath(manifestPath))!;
        if (Path.GetFileName(projectRoot).Equals("Config", StringComparison.OrdinalIgnoreCase)) projectRoot = Path.GetDirectoryName(projectRoot)!;
        var full = Path.GetFullPath(Path.Combine(projectRoot, normalized.Replace('/', Path.DirectorySeparatorChar)));
        var prefix = projectRoot.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
        if (!full.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw new MetadataOutputException("metadata.module-output-outside-project", output, "模块 metadata 输出必须位于项目根目录内。");
        var marker = $"{Path.DirectorySeparatorChar}Meta{Path.DirectorySeparatorChar}modules{Path.DirectorySeparatorChar}{moduleId}{Path.DirectorySeparatorChar}";
        var index = full.IndexOf(marker, StringComparison.OrdinalIgnoreCase);
        if (index < 0 || !full.EndsWith(".vbtypes.json", StringComparison.OrdinalIgnoreCase)) throw new MetadataOutputException("metadata.module-output-invalid", output, $"模块 metadata 输出必须位于 Meta/modules/{moduleId} 下并使用 .vbtypes.json 扩展名。");
        var root = full[..index];
        return new ModuleMetadataTarget(moduleId, ns, output, root, full[(index + 1)..].Replace(Path.DirectorySeparatorChar, '/'));
    }

    private static void ValidateNamespace(string value, string path)
    {
        var valid = value.Length <= 128;
        if (value.Length > 0) valid &= char.IsAsciiLetter(value[0]) || value[0] == '_';
        valid &= value.All(character => char.IsAsciiLetterOrDigit(character) || character is '_' or '.');
        if (!valid) throw new MetadataOutputException("metadata.invalid-namespace", path, "namespace 必须是 C# 标识符路径，global namespace 使用空字符串。");
    }

    private static MetadataOutputResult Combine(string outputDirectory, IReadOnlyList<MetadataOutputResult> results, bool generated)
    {
        var outputs = results.SelectMany(result => result.Plan.Outputs).ToArray(); var stale = results.SelectMany(result => result.Plan.StaleOutputs).ToArray();
        return new MetadataOutputResult(new MetadataOutputPlan(Path.GetFullPath(outputDirectory), MetadataOutputPlanner.DefaultManifestRelativePath, outputs, stale, outputs.Any(output => output.Changed) || stale.Length > 0, results.Any(result => result.Plan.CleanStaleOutputs)), generated);
    }

    private sealed record FieldMetadata(string Id, string Title, int Tag, string? DefaultJson, string Editor, bool ReadOnly, bool Integer, double Min, double Max, double Step, bool AllowDerivedTypes, bool AllowDerivedElementTypes, CSharpTypeReferenceModel TypeReference, ReferenceMetadata? Reference);
    private sealed record ReferenceMetadata(string Kind, Dictionary<string, object?> Target, bool AllowMissing, bool IsUnityAsset);
    private sealed record ModuleMetadataTarget(string ModuleId, string Namespace, string Output, string OutputRoot, string RelativePath);
    private sealed class StringTupleComparer : IEqualityComparer<(string OutputRoot, string ModuleId)>
    {
        public static readonly StringTupleComparer Instance = new();
        public bool Equals((string OutputRoot, string ModuleId) x, (string OutputRoot, string ModuleId) y) => string.Equals(x.OutputRoot, y.OutputRoot, StringComparison.OrdinalIgnoreCase) && string.Equals(x.ModuleId, y.ModuleId, StringComparison.Ordinal);
        public int GetHashCode((string OutputRoot, string ModuleId) value) => HashCode.Combine(StringComparer.OrdinalIgnoreCase.GetHashCode(value.OutputRoot), StringComparer.Ordinal.GetHashCode(value.ModuleId));
    }
}
