using System.Reflection;
using System.Text.Json;
using System.Security.Cryptography;
using System.Text;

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
                Console.WriteLine("Usage: RuntimeTypeMetadata --assembly <path> --output <directory> [--namespace <namespace>]");
                return 0;
            }
            _ = new MetadataGenerator().Generate(options.AssemblyPath!, options.OutputDirectory!, options.Namespace);
            return 0;
        }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }
}

internal sealed record CommandLine(string? AssemblyPath, string? OutputDirectory, string? Namespace, bool Help)
{
    public static CommandLine Parse(string[] args)
    {
        string? assembly = null, output = null, ns = null;
        var help = false;
        for (var i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--assembly": assembly = Require(args, ref i); break;
                case "--output": output = Require(args, ref i); break;
                case "--namespace": ns = Require(args, ref i); break;
                case "--help": case "-h": help = true; break;
                default: throw new ArgumentException($"Unknown option '{args[i]}'.");
            }
        }
        if (!help && (string.IsNullOrWhiteSpace(assembly) || string.IsNullOrWhiteSpace(output)))
            throw new ArgumentException("--assembly and --output are required.");
        return new CommandLine(assembly, output, ns, help);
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

    public IReadOnlyList<string> Generate(string assemblyPath, string outputDirectory, string? namespaceFilter = null)
    {
        var assembly = Assembly.LoadFrom(Path.GetFullPath(assemblyPath));
        var types = assembly.GetTypes()
            .Where(type => !type.IsNested && (namespaceFilter is null || string.Equals(type.Namespace ?? "", namespaceFilter, StringComparison.Ordinal)))
            .Where(type => type.GetFields(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static)
                .Any(field => ReadFieldAttribute(field) is not null))
            .OrderBy(TypeId, StringComparer.Ordinal)
            .ToArray();
        if (types.Length == 0) throw new InvalidOperationException("Assembly does not contain fields with VisualBridgeFieldAttribute.");
        Directory.CreateDirectory(outputDirectory);
        var outputs = new List<string>();
        foreach (var group in types.GroupBy(type => type.Namespace ?? "", StringComparer.Ordinal).OrderBy(group => group.Key, StringComparer.Ordinal))
        {
            var document = BuildDocument(group.Key, group.ToArray());
            var bytes = MetadataJson.SerializeWithHash(document);
            var fileName = string.IsNullOrEmpty(group.Key) ? "global.vbtypes.json" : $"{group.Key}.vbtypes.json";
            var path = Path.Combine(outputDirectory, fileName);
            File.WriteAllBytes(path, bytes);
            outputs.Add(path);
        }
        return outputs;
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
        return new Dictionary<string, object?>(StringComparer.Ordinal)
        {
            ["id"] = metadata.Id,
            ["name"] = metadata.Title,
            ["tag"] = metadata.Tag,
            ["type"] = BuildTypeReference(field.FieldType, metadata),
            ["editor"] = BuildEditor(metadata),
            ["defaultValue"] = ParseDefault(metadata.DefaultJson, field.FieldType),
        };
    }

    private static Dictionary<string, object?> BuildTypeReference(Type type, FieldMetadata metadata)
    {
        if (type.IsArray)
            return new Dictionary<string, object?> { ["kind"] = "array", ["element"] = BuildElement(type.GetElementType()!, metadata, true) };
        if (TryDictionary(type, out var key, out var value))
            return new Dictionary<string, object?> { ["kind"] = "dictionary", ["key"] = BuildElement(key!, metadata, true), ["value"] = BuildElement(value!, metadata, true) };
        if (TryEnumerable(type, out var element))
        {
            var kind = type.GetGenericTypeDefinition() == typeof(HashSet<>) ? "set" : "list";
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
        var editor = new Dictionary<string, object?> { ["kind"] = metadata.Editor.ToLowerInvariant(), ["readOnly"] = metadata.ReadOnly, ["integer"] = metadata.Integer };
        if (!double.IsNaN(metadata.Min)) editor["min"] = metadata.Min;
        if (!double.IsNaN(metadata.Max)) editor["max"] = metadata.Max;
        if (!double.IsNaN(metadata.Step)) editor["step"] = metadata.Step;
        return editor;
    }

    private static object? ParseDefault(string? json, Type type)
    {
        if (string.IsNullOrWhiteSpace(json)) return type.IsValueType ? Activator.CreateInstance(type) : null;
        using var document = JsonDocument.Parse(json);
        return JsonSerializer.Deserialize<object>(document.RootElement.GetRawText());
    }

    private static FieldMetadata? ReadFieldAttribute(FieldInfo field)
    {
        var data = field.CustomAttributes.FirstOrDefault(attribute => attribute.AttributeType.FullName == FieldAttributeName);
        if (data is null) return null;
        var id = data.ConstructorArguments.Count > 0 ? data.ConstructorArguments[0].Value?.ToString() : null;
        var title = data.ConstructorArguments.Count > 1 ? data.ConstructorArguments[1].Value?.ToString() : id;
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(title)) throw new InvalidOperationException($"Field '{field.Name}' has an invalid VisualBridgeFieldAttribute.");
        var result = new FieldMetadata(id, title!, -1, null, "auto", false, false, double.NaN, double.NaN, double.NaN, false, false);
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
    private static string PrimitiveTypeId(Type type) => type switch
    {
        _ when type == typeof(string) => "string", _ when type == typeof(bool) => "bool", _ when type == typeof(byte) => "byte",
        _ when type == typeof(sbyte) => "sbyte", _ when type == typeof(short) => "short", _ when type == typeof(ushort) => "ushort",
        _ when type == typeof(int) => "int", _ when type == typeof(uint) => "uint", _ when type == typeof(long) => "long",
        _ when type == typeof(ulong) => "ulong", _ when type == typeof(float) => "float", _ when type == typeof(double) => "double",
        _ when type == typeof(decimal) => "decimal", _ => type.FullName?.Replace('+', '.') ?? type.Name,
    };

    private static bool TryEnumerable(Type type, out Type? element)
    {
        element = type.IsGenericType && (type.GetGenericTypeDefinition() == typeof(List<>) || type.GetGenericTypeDefinition() == typeof(HashSet<>)) ? type.GetGenericArguments()[0] : null;
        return element is not null;
    }
    private static bool TryDictionary(Type type, out Type? key, out Type? value)
    {
        key = value = null;
        if (!type.IsGenericType || type.GetGenericTypeDefinition() != typeof(Dictionary<,>)) return false;
        var args = type.GetGenericArguments(); key = args[0]; value = args[1]; return true;
    }

    private sealed record FieldMetadata(string Id, string Title, int Tag, string? DefaultJson, string Editor, bool ReadOnly, bool Integer, double Min, double Max, double Step, bool AllowDerivedTypes, bool AllowDerivedElementTypes);
}

internal static class MetadataJson
{
    public static byte[] SerializeWithHash(Dictionary<string, object?> document)
    {
        var hashInput = new Dictionary<string, object?>(document, StringComparer.Ordinal);
        hashInput.Remove("sourceHash");
        var canonical = JsonSerializer.Serialize(Sort(hashInput));
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonical))).ToLowerInvariant();
        document["sourceHash"] = $"sha256:{hash}";
        var pretty = JsonSerializer.Serialize(Sort(document), new JsonSerializerOptions { WriteIndented = true }) + "\n";
        return Encoding.UTF8.GetBytes(pretty);
    }
    private static object? Sort(object? value)
    {
        if (value is Dictionary<string, object?> dictionary)
            return dictionary.OrderBy(pair => pair.Key, StringComparer.Ordinal).ToDictionary(pair => pair.Key, pair => Sort(pair.Value), StringComparer.Ordinal);
        if (value is IEnumerable<Dictionary<string, object?>> list) return list.Select(Sort).ToArray();
        if (value is IEnumerable<object?> values && value is not string) return values.Select(Sort).ToArray();
        return value;
    }
}
