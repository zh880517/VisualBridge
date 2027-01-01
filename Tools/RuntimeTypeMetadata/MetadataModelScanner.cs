using System.Globalization;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using VisualBridge.Metadata.Abstractions;

namespace VisualBridge.RuntimeTypeMetadata;

/// <summary>把 MetadataLoadContext 中的类型和 Attribute 转换为只读统一模型。</summary>
public sealed class MetadataModelScanner
{
    private readonly Dictionary<Assembly, CSharpAssemblySnapshot> snapshots = new();

    /// <summary>
    /// 扫描加载结果中的根程序集。所有反射对象都来自同一个 MetadataLoadContext，不能与默认上下文的 Type 比较。
    /// </summary>
    public IReadOnlyList<CSharpTypeModel> Scan(MetadataAssemblyLoadResult loaded, string? namespaceFilter = null)
    {
        ArgumentNullException.ThrowIfNull(loaded);

        snapshots.Clear();
        foreach (var assembly in loaded.Assemblies)
        {
            var snapshot = loaded.Snapshots.FirstOrDefault(candidate =>
                string.Equals(candidate.AssemblyName, assembly.GetName().Name, StringComparison.Ordinal));
            if (snapshot is not null)
                snapshots[assembly] = snapshot;
        }

        var diagnostics = new List<MetadataDiagnostic>();
        var types = new List<Type>();
        foreach (var assembly in loaded.RootAssemblies.OrderBy(value => value.GetName().Name, StringComparer.Ordinal))
        {
            try
            {
                var candidates = assembly.GetTypes()
                    .Where(type => !type.IsGenericParameter)
                    .Where(type => namespaceFilter is null || string.Equals(type.Namespace ?? string.Empty, namespaceFilter, StringComparison.Ordinal))
                    .OrderBy(TypeIdentity, StringComparer.Ordinal)
                    .ToArray();
                types.AddRange(candidates);
            }
            catch (Exception error) when (error is ReflectionTypeLoadException or TypeLoadException or FileNotFoundException)
            {
                diagnostics.Add(Error("metadata.type-load-failed", assembly.FullName ?? string.Empty, error.Message));
            }
        }

        if (diagnostics.Count > 0)
            throw new MetadataModelScanException(diagnostics);
        if (types.Count == 0)
        {
            throw new MetadataModelScanException(new[]
            {
                Error("metadata.no-types", string.Empty, "扫描范围内没有可解析的 C# 类型。"),
            });
        }

        var typeIds = new Dictionary<Type, string>();
        foreach (var type in types)
        {
            try
            {
                typeIds[type] = GetTypeId(type);
            }
            catch (Exception error)
            {
                diagnostics.Add(Error("metadata.type-invalid", TypePath(type), error.Message));
            }
        }

        var models = new List<CSharpTypeModel>(types.Count);
        foreach (var type in types)
        {
            if (!typeIds.TryGetValue(type, out var typeId))
                continue;
            try
            {
                models.Add(BuildTypeModel(type, typeId));
            }
            catch (MetadataModelScanException error)
            {
                diagnostics.AddRange(error.Diagnostics);
            }
            catch (Exception error)
            {
                diagnostics.Add(Error("metadata.type-invalid", TypePath(type), error.Message));
            }
        }

        ValidateDuplicateFields(models, diagnostics);
        ValidateTypeCycles(types.Where(typeIds.ContainsKey).ToArray(), typeIds, diagnostics);
        if (diagnostics.Count > 0)
            throw new MetadataModelScanException(diagnostics);
        return models.OrderBy(model => model.TypeId, StringComparer.Ordinal).ToArray();
    }

    private CSharpTypeModel BuildTypeModel(Type type, string typeId)
    {
        var sourcePath = TypePath(type);
        var attributes = ReadAttributes(type.CustomAttributes, sourcePath);
        var fields = new List<CSharpFieldModel>();
        var seenFieldNames = new HashSet<string>(StringComparer.Ordinal);
        FieldInfo[] declaredFields;
        try
        {
            declaredFields = type.GetFields(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly);
        }
        catch (Exception error)
        {
            throw new MetadataModelScanException(new[] { Error("metadata.field-load-failed", sourcePath, error.Message) }, error);
        }

        foreach (var field in declaredFields.OrderBy(value => value.MetadataToken))
        {
            if (type.IsEnum)
                continue;
            if (!seenFieldNames.Add(field.Name))
                throw new MetadataModelScanException(new[] { Error("metadata.duplicate-field", sourcePath, $"字段 '{field.Name}' 重复声明。") });
            var fieldTypeId = GetTypeId(field.FieldType);
            var fieldPath = $"{sourcePath}/field:{field.Name}";
            var fieldAttributes = ReadAttributes(field.CustomAttributes, fieldPath);
            fields.Add(new CSharpFieldModel(
                GetFieldId(type, field, fieldAttributes),
                field.Name,
                typeId,
                fieldTypeId,
                fieldAttributes,
                fieldPath,
                AssemblyName(type),
                BuildTypeReference(field.FieldType),
                field.IsStatic,
                field.IsInitOnly || field.IsLiteral,
                field.IsPublic));
        }

        return new CSharpTypeModel(
            typeId,
            TypeFullName(type),
            AssemblyName(type),
            type.IsEnum ? CSharpTypeKind.Enum : type.IsValueType ? CSharpTypeKind.Struct : CSharpTypeKind.Class,
            fields.OrderBy(field => field.Id, StringComparer.Ordinal).ToArray(),
            attributes,
            sourcePath,
            type.Namespace ?? string.Empty,
            type.BaseType is null ? null : TypeFullName(type.BaseType),
            type.IsAbstract,
            type.IsEnum ? ReadEnumMembers(type) : null);
    }

    private static IReadOnlyList<CSharpEnumMemberModel> ReadEnumMembers(Type type)
    {
        return type.GetFields(BindingFlags.Public | BindingFlags.Static)
            .Where(field => field.IsLiteral && !string.Equals(field.Name, "value__", StringComparison.Ordinal))
            .OrderBy(field => field.MetadataToken)
            .Select(field => new CSharpEnumMemberModel(field.Name, EnumNumericValue(field.GetRawConstantValue())))
            .ToArray();
    }

    private CSharpTypeReferenceModel BuildTypeReference(Type type)
    {
        var kind = CSharpTypeReferenceKind.Named;
        CSharpTypeReferenceModel? element = null;
        CSharpTypeReferenceModel? key = null;
        CSharpTypeReferenceModel? value = null;
        var genericArguments = Array.Empty<CSharpTypeReferenceModel>();

        if (type.IsArray)
        {
            kind = CSharpTypeReferenceKind.Array;
            element = BuildTypeReference(type.GetElementType()!);
        }
        else if (type.IsGenericType)
        {
            var definition = TypeFullName(type.GetGenericTypeDefinition());
            var arguments = type.GetGenericArguments();
            if (string.Equals(definition, "System.Collections.Generic.List`1", StringComparison.Ordinal))
            {
                kind = CSharpTypeReferenceKind.List;
                element = BuildTypeReference(arguments[0]);
            }
            else if (string.Equals(definition, "System.Collections.Generic.HashSet`1", StringComparison.Ordinal))
            {
                kind = CSharpTypeReferenceKind.Set;
                element = BuildTypeReference(arguments[0]);
            }
            else if (string.Equals(definition, "System.Collections.Generic.Dictionary`2", StringComparison.Ordinal))
            {
                kind = CSharpTypeReferenceKind.Dictionary;
                key = BuildTypeReference(arguments[0]);
                value = BuildTypeReference(arguments[1]);
            }
            else
            {
                genericArguments = arguments.Select(BuildTypeReference).ToArray();
            }
        }

        if (kind == CSharpTypeReferenceKind.Named && IsPrimitiveType(type))
            kind = CSharpTypeReferenceKind.Primitive;

        return new CSharpTypeReferenceModel(
            GetTypeId(type),
            TypeFullName(type),
            kind,
            type.IsValueType,
            type.IsEnum,
            genericArguments,
            element,
            key,
            value);
    }

    private static bool IsPrimitiveType(Type type) => TypeFullName(type) is
        "System.String" or "System.Boolean" or "System.Byte" or "System.SByte"
        or "System.Int16" or "System.UInt16" or "System.Int32" or "System.UInt32"
        or "System.Int64" or "System.UInt64" or "System.Single" or "System.Double"
        or "System.Decimal" or "System.Char";

    internal static IReadOnlyList<CSharpAttributeData> ReadAttributes(IEnumerable<CustomAttributeData> attributes, string targetPath)
    {
        CustomAttributeData[] ordered;
        try
        {
            ordered = attributes.OrderBy(value => TypeFullName(value.AttributeType), StringComparer.Ordinal).ToArray();
        }
        catch (Exception error)
        {
            throw new MetadataModelScanException(new[]
            {
                Error("metadata.attribute-invalid", targetPath, $"Attribute 元数据无法枚举: {error.Message}"),
            }, error);
        }
        var result = new List<CSharpAttributeData>(ordered.Length);
        foreach (var attribute in ordered)
        {
            try
            {
                var constructorArguments = attribute.ConstructorArguments.Select(ConvertArgument).ToArray();
                var namedArguments = new Dictionary<string, MetadataValue>(StringComparer.Ordinal);
                foreach (var named in attribute.NamedArguments.OrderBy(value => value.MemberName, StringComparer.Ordinal))
                {
                    if (!namedArguments.TryAdd(named.MemberName, ConvertArgument(named.TypedValue)))
                        throw new InvalidOperationException($"Attribute '{TypeFullName(attribute.AttributeType)}' has duplicate named argument '{named.MemberName}'.");
                }
                result.Add(new CSharpAttributeData(
                    TypeFullName(attribute.AttributeType),
                    constructorArguments,
                    namedArguments,
                    targetPath));
            }
            catch (Exception error)
            {
                throw new MetadataModelScanException(new[]
                {
                    Error("metadata.attribute-invalid", targetPath, $"Attribute '{TypeFullName(attribute.AttributeType)}' 无法读取: {error.Message}"),
                }, error);
            }
        }
        return result;
    }

    private static MetadataValue ConvertArgument(CustomAttributeTypedArgument argument)
    {
        if (argument.Value is null)
            return new NullMetadataValue();
        if (argument.ArgumentType.IsArray)
        {
            if (argument.Value is not IEnumerable<CustomAttributeTypedArgument> values)
                throw new InvalidOperationException("Attribute array 参数的元数据形状无效。");
            return new ArrayMetadataValue(values.Select(ConvertArgument).ToArray());
        }
        if (argument.ArgumentType.IsEnum)
        {
            var numericValue = EnumNumericValue(argument.Value);
            var memberName = argument.ArgumentType.GetEnumName(argument.Value) ?? numericValue.ToString(CultureInfo.InvariantCulture);
            return new EnumMetadataValue(TypeFullName(argument.ArgumentType), memberName, numericValue, GetTypeId(argument.ArgumentType));
        }
        if (IsType(argument.ArgumentType, "System.Type"))
        {
            if (argument.Value is not Type type)
                throw new InvalidOperationException("typeof 参数的元数据值不是 Type。");
            return new TypeMetadataValue(TypeFullName(type), GetTypeId(type));
        }
        if (argument.Value is CustomAttributeTypedArgument nested)
            return ConvertArgument(nested);
        if (argument.Value is string or char)
            return new StringMetadataValue(Convert.ToString(argument.Value, CultureInfo.InvariantCulture) ?? string.Empty);
        if (argument.Value is bool boolean)
            return new BooleanMetadataValue(boolean);
        if (IsNumber(argument.Value))
            return new NumberMetadataValue(Convert.ToDouble(argument.Value, CultureInfo.InvariantCulture));
        if (argument.Value is Type typeValue)
            return new TypeMetadataValue(TypeFullName(typeValue), GetTypeId(typeValue));
        throw new InvalidOperationException($"不支持 Attribute 参数类型 '{argument.Value.GetType().FullName}'.");
    }

    private static bool IsType(Type type, string fullName) => string.Equals(TypeFullName(type), fullName, StringComparison.Ordinal);

    private static long EnumNumericValue(object? value) => value switch
    {
        byte number => number,
        sbyte number => number,
        short number => number,
        ushort number => number,
        int number => number,
        uint number => number,
        long number => number,
        ulong number => unchecked((long)number),
        _ => throw new InvalidOperationException("枚举 Attribute 参数的底层值不是整数。"),
    };

    private static bool IsNumber(object value) => value is byte or sbyte or short or ushort or int or uint or long or ulong or float or double;

    private static void ValidateDuplicateFields(IEnumerable<CSharpTypeModel> models, ICollection<MetadataDiagnostic> diagnostics)
    {
        foreach (var model in models)
        {
            var logicalIds = model.Fields.Select(field =>
            {
                var fieldAttribute = field.Attributes.FirstOrDefault(attribute =>
                    attribute.AttributeTypeName.EndsWith(".VisualBridgeFieldAttribute", StringComparison.Ordinal)
                    || string.Equals(attribute.AttributeTypeName, "VisualBridgeFieldAttribute", StringComparison.Ordinal));
                return fieldAttribute?.ConstructorArguments.FirstOrDefault() is StringMetadataValue value
                    ? value.Value
                    : field.Id;
            });
            var duplicateIds = logicalIds.GroupBy(value => value, StringComparer.Ordinal).Where(group => group.Count() > 1);
            foreach (var duplicate in duplicateIds)
                diagnostics.Add(Error("metadata.duplicate-field", model.SourcePath, $"字段 ID '{duplicate.Key}' 重复。"));
        }
    }

    private void ValidateTypeCycles(IReadOnlyList<Type> types, IReadOnlyDictionary<Type, string> typeIds, ICollection<MetadataDiagnostic> diagnostics)
    {
        var edges = types.ToDictionary(
            type => typeIds[type],
            type => (type.IsEnum
                ? Array.Empty<FieldInfo>()
                : type.GetFields(BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance | BindingFlags.Static | BindingFlags.DeclaredOnly))
                .SelectMany(field => ReferencedTypes(field.FieldType))
                .Where(typeIds.ContainsKey)
                .Select(referenced => typeIds[referenced])
                .Distinct(StringComparer.Ordinal)
                .ToArray(),
            StringComparer.Ordinal);
        var visiting = new HashSet<string>(StringComparer.Ordinal);
        var visited = new HashSet<string>(StringComparer.Ordinal);
        foreach (var type in types)
            Visit(typeIds[type], edges, visiting, visited, diagnostics, TypePath(type));
    }

    private static IEnumerable<Type> ReferencedTypes(Type type)
    {
        if (type.IsArray || type.IsByRef || type.IsPointer)
        {
            if (type.GetElementType() is Type element)
                foreach (var nested in ReferencedTypes(element))
                    yield return nested;
            yield break;
        }
        if (type.IsGenericType)
        {
            foreach (var argument in type.GetGenericArguments())
                foreach (var nested in ReferencedTypes(argument))
                    yield return nested;
        }
        if (!type.IsGenericParameter)
            yield return type.IsGenericType ? type.GetGenericTypeDefinition() : type;
    }

    private static void Visit(string typeId, IReadOnlyDictionary<string, string[]> edges, ISet<string> visiting, ISet<string> visited, ICollection<MetadataDiagnostic> diagnostics, string sourcePath)
    {
        if (visited.Contains(typeId))
            return;
        if (!visiting.Add(typeId))
        {
            diagnostics.Add(Error("metadata.type-cycle", sourcePath, $"类型 '{typeId}' 的字段引用形成循环。"));
            return;
        }
        if (edges.TryGetValue(typeId, out var next))
            foreach (var child in next)
                Visit(child, edges, visiting, visited, diagnostics, sourcePath);
        visiting.Remove(typeId);
        visited.Add(typeId);
    }

    private static string GetTypeId(Type type)
    {
        var identity = TypeIdentity(type);
        var digest = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(identity))).ToLowerInvariant();
        return $"type:{digest}";
    }

    private static string GetFieldId(Type declaringType, FieldInfo field, IReadOnlyList<CSharpAttributeData> attributes)
    {
        var visualBridgeField = attributes.FirstOrDefault(attribute =>
            attribute.AttributeTypeName.EndsWith(".VisualBridgeFieldAttribute", StringComparison.Ordinal)
            || string.Equals(attribute.AttributeTypeName, "VisualBridgeFieldAttribute", StringComparison.Ordinal));
        if (visualBridgeField?.ConstructorArguments.FirstOrDefault() is StringMetadataValue explicitId
            && !string.IsNullOrWhiteSpace(explicitId.Value))
            return explicitId.Value;
        var identity = $"{TypeIdentity(declaringType)}|field:{field.MetadataToken:x8}";
        var digest = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(identity))).ToLowerInvariant();
        return $"field:{digest}";
    }

    private string TypePath(Type type)
    {
        var assembly = type.Assembly;
        var assemblyPath = snapshots.TryGetValue(assembly, out var snapshot)
            ? snapshot.RelativePath
            : $"assemblies/{AssemblyName(type)}.dll";
        return $"{assemblyPath}::type:{TypeFullName(type)}";
    }

    private static string TypeIdentity(Type type)
    {
        if (type.IsArray)
            return $"array:{type.GetArrayRank()}:{TypeIdentity(type.GetElementType()!)}";
        if (type.IsByRef)
            return $"byref:{TypeIdentity(type.GetElementType()!)}";
        if (type.IsPointer)
            return $"pointer:{TypeIdentity(type.GetElementType()!)}";
        if (type.IsGenericParameter)
        {
            var owner = type.DeclaringType is not null ? TypeIdentity(type.DeclaringType) : type.DeclaringMethod?.Name ?? "method";
            return $"generic-parameter:{owner}:{type.GenericParameterPosition}";
        }
        var definition = type.IsGenericType ? type.GetGenericTypeDefinition() : type;
        var assembly = definition.Assembly.GetName().Name ?? string.Empty;
        var token = definition.MetadataToken.ToString("x8", CultureInfo.InvariantCulture);
        var identity = $"{assembly}|token:{token}|name:{TypeFullName(definition)}";
        if (type.IsGenericType && !type.IsGenericTypeDefinition)
            identity += "<" + string.Join(",", type.GetGenericArguments().Select(TypeIdentity)) + ">";
        return identity;
    }

    private static string TypeFullName(Type type) => type.FullName?.Replace('+', '.') ?? type.Name;

    private static string AssemblyName(Type type) => type.Assembly.GetName().Name ?? string.Empty;

    private static MetadataDiagnostic Error(string code, string path, string message) =>
        new(MetadataDiagnosticSeverity.Error, code, path, message);
}

public sealed class MetadataModelScanException : Exception
{
    public MetadataModelScanException(IReadOnlyList<MetadataDiagnostic> diagnostics, Exception? innerException = null)
        : base("C# metadata 模型扫描失败。", innerException)
    {
        Diagnostics = diagnostics;
    }

    public IReadOnlyList<MetadataDiagnostic> Diagnostics { get; }
}
