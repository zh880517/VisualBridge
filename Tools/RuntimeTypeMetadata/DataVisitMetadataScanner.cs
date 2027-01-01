using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using VisualBridge.Metadata.Abstractions;

namespace VisualBridge.RuntimeTypeMetadata;

public sealed record DataVisitMetadataField(
    string FieldKey,
    string Name,
    int FieldIndex,
    uint Tag,
    bool IsDynamic,
    string Shape,
    string TypeName,
    string SourcePath);

public sealed record DataVisitMetadataType(
    string CatalogKey,
    byte CatalogId,
    string TypeKey,
    string ClrName,
    CSharpTypeKind Kind,
    int? WireTypeId,
    IReadOnlyList<DataVisitMetadataField> Fields,
    string SourcePath);

public sealed record DataVisitMetadataScanResult(
    IReadOnlyList<DataVisitMetadataType> Types,
    IReadOnlyList<MetadataDiagnostic> Diagnostics)
{
    public bool IsSuccess => Diagnostics.All(diagnostic => diagnostic.Severity != MetadataDiagnosticSeverity.Error);
}

/// <summary>从 CSharpTypeModel 提取 DataVisit 形状，不加载或执行目标程序集。</summary>
public sealed class DataVisitMetadataScanner
{
    public DataVisitMetadataScanResult Scan(
        IReadOnlyList<CSharpTypeModel> models,
        IReadOnlyDictionary<string, int>? wireIds = null,
        string? namespaceFilter = null)
    {
        var diagnostics = new List<MetadataDiagnostic>();
        var result = new List<DataVisitMetadataType>();
        foreach (var model in models.OrderBy(value => value.FullName, StringComparer.Ordinal))
        {
            if (namespaceFilter is not null && !string.Equals(model.Namespace, namespaceFilter, StringComparison.Ordinal))
                continue;
            var typeKey = StringArgument(model.Attributes, "DataVisitTypeIdAttribute");
            var catalog = CatalogArgument(model.Attributes);
            var visitFields = model.Fields
                .Where(field => field.Attributes.Any(attribute => IsAttribute(attribute, "VisitFieldAttribute") || IsAttribute(attribute, "VisitDynamicFieldAttribute") || IsAttribute(attribute, "VisualBridgeFieldAttribute")))
                .OrderBy(field => field.Name, StringComparer.Ordinal)
                .ToArray();
            if (typeKey is null && visitFields.Length == 0 && catalog is null)
                continue;
            if (typeKey is null)
            {
                typeKey = "metadata:" + model.FullName;
                diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Warning, "datavisit.type-key-missing", model.SourcePath, "类型未声明 DataVisitTypeIdAttribute，当前使用临时 key，后续必须补充显式 key。"));
            }
            if (catalog is null)
            {
                diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.catalog-missing", model.SourcePath, "DataVisit 类型必须声明 DataVisitCatalogAttribute companion。"));
                continue;
            }
            var fields = new List<DataVisitMetadataField>();
            var fieldIndices = new HashSet<int>();
            var tags = new HashSet<uint>();
            foreach (var field in visitFields)
            {
                var visit = field.Attributes.FirstOrDefault(attribute => IsAttribute(attribute, "VisitFieldAttribute") || IsAttribute(attribute, "VisitDynamicFieldAttribute") || IsAttribute(attribute, "VisualBridgeFieldAttribute"));
                var fieldIndexValue = IntegerArgument(visit, 0);
                if (fieldIndexValue is null)
                    diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.field-index-missing", field.SourcePath, "DataVisit 字段必须显式声明稳定 fieldIndex。"));
                var fieldIndex = checked((int)(fieldIndexValue ?? 0));
                if (fieldIndex <= 0)
                    diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.field-index-invalid", field.SourcePath, "DataVisit fieldIndex 必须是正整数。"));
                var tag = IntegerArgument(visit, 1) is long constructorTag
                    ? checked((uint)constructorTag)
                    : NamedInteger(visit, "Tag") is long namedTag && namedTag >= 0 ? checked((uint)namedTag) : 0u;
                var isDynamic = field.Attributes.Any(attribute => IsAttribute(attribute, "VisitDynamicFieldAttribute"));
                if (isDynamic && !SupportsDynamicShape(field.TypeReference))
                    diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.dynamic-shape-invalid", field.SourcePath, "动态字段必须是可实例化 class 或其 class 容器。"));
                if (!fieldIndices.Add(fieldIndex))
                    diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.field-index-conflict", field.SourcePath, $"字段 index {fieldIndex} 重复。"));
                if (tag != 0 && !tags.Add(tag))
                    diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.field-tag-conflict", field.SourcePath, $"字段 tag {tag} 重复。"));
                if (!field.IsPublic || field.IsStatic || field.IsReadOnly)
                    diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.field-not-public-instance", field.SourcePath, "DataVisit 字段必须是可写的 public instance field。"));
                fields.Add(new DataVisitMetadataField(
                    FieldKey: StringArgument(field.Attributes, "VisualBridgeFieldAttribute") ?? field.Name,
                    Name: field.Name,
                    FieldIndex: fieldIndex,
                    Tag: tag,
                    IsDynamic: isDynamic,
                    Shape: Shape(field.TypeReference),
                    TypeName: field.TypeReference?.TypeName ?? string.Empty,
                    SourcePath: field.SourcePath));
            }
            int? wireId = wireIds is not null && wireIds.TryGetValue(typeKey, out var id) ? id : null;
            result.Add(new DataVisitMetadataType(catalog.Value.Key, catalog.Value.Id, typeKey, model.FullName, model.Kind, wireId, fields.OrderBy(field => field.FieldIndex).ThenBy(field => field.Name, StringComparer.Ordinal).ToArray(), model.SourcePath));
        }
        var duplicateKeys = result.GroupBy(value => value.TypeKey, StringComparer.Ordinal).Where(group => group.Count() > 1);
        foreach (var duplicate in duplicateKeys)
            diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.duplicate-type-key", duplicate.Key, "DataVisit typeKey 重复。"));
        foreach (var group in result.GroupBy(value => value.CatalogKey, StringComparer.Ordinal))
            if (group.Select(value => value.CatalogId).Distinct().Count() > 1)
                diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.catalog-id-conflict", group.Key, "同一 Catalog key 使用了多个 catalogId。"));
        foreach (var group in result.GroupBy(value => value.CatalogId))
            if (group.Select(value => value.CatalogKey).Distinct(StringComparer.Ordinal).Count() > 1)
                diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, "datavisit.catalog-id-conflict", group.Key.ToString(CultureInfo.InvariantCulture), "多个 Catalog key 复用了同一个 catalogId。"));
        return new DataVisitMetadataScanResult(result.OrderBy(value => value.CatalogKey, StringComparer.Ordinal).ThenBy(value => value.TypeKey, StringComparer.Ordinal).ToArray(), Sort(diagnostics));
    }

    public static JsonObject ToJson(DataVisitMetadataScanResult result)
    {
        var types = new JsonArray();
        foreach (var type in result.Types)
        {
            var fields = new JsonArray();
            foreach (var field in type.Fields)
                fields.Add(new JsonObject { ["fieldKey"] = field.FieldKey, ["name"] = field.Name, ["fieldIndex"] = field.FieldIndex, ["tag"] = field.Tag, ["isDynamic"] = field.IsDynamic, ["shape"] = field.Shape, ["typeName"] = field.TypeName });
            types.Add(new JsonObject
            {
                ["catalogKey"] = type.CatalogKey,
                ["catalogId"] = type.CatalogId,
                ["typeKey"] = type.TypeKey,
                ["clrName"] = type.ClrName,
                ["kind"] = type.Kind.ToString().ToLowerInvariant(),
                ["wireTypeId"] = type.WireTypeId,
                ["fields"] = fields,
            });
        }
        return new JsonObject { ["formatVersion"] = 1, ["types"] = types };
    }

    public static string SchemaHash(JsonObject document)
    {
        var bytes = Encoding.UTF8.GetBytes(document.ToJsonString(new JsonSerializerOptions { WriteIndented = false }));
        return "sha256:" + Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
    }

    private static (string Key, byte Id)? CatalogArgument(IReadOnlyList<CSharpAttributeData> attributes)
    {
        var attribute = attributes.FirstOrDefault(value => IsAttribute(value, "DataVisitCatalogAttribute"));
        if (attribute is null || attribute.ConstructorArguments.Count < 2 || attribute.ConstructorArguments[0] is not StringMetadataValue key || attribute.ConstructorArguments[1] is not NumberMetadataValue id || id.Value < 1 || id.Value > 255)
            return null;
        return (key.Value, (byte)id.Value);
    }

    private static string? StringArgument(IReadOnlyList<CSharpAttributeData> attributes, string name)
    {
        var attribute = attributes.FirstOrDefault(value => IsAttribute(value, name));
        return attribute is null ? null : StringArgument(attribute, 0) ?? NamedString(attribute, "Id");
    }

    private static string? StringArgument(CSharpAttributeData? attribute, int index) => attribute?.ConstructorArguments.ElementAtOrDefault(index) is StringMetadataValue value ? value.Value : null;
    private static long? IntegerArgument(CSharpAttributeData? attribute, int index) => attribute?.ConstructorArguments.ElementAtOrDefault(index) is NumberMetadataValue value ? Convert.ToInt64(value.Value, CultureInfo.InvariantCulture) : null;
    private static long? NamedInteger(CSharpAttributeData? attribute, string name) => attribute?.NamedArguments.TryGetValue(name, out var value) == true && value is NumberMetadataValue number ? Convert.ToInt64(number.Value, CultureInfo.InvariantCulture) : null;
    private static string? NamedString(CSharpAttributeData? attribute, string name) => attribute?.NamedArguments.TryGetValue(name, out var value) == true && value is StringMetadataValue text ? text.Value : null;
    private static bool IsAttribute(CSharpAttributeData attribute, string name) => attribute.AttributeTypeName.EndsWith("." + name, StringComparison.Ordinal) || string.Equals(attribute.AttributeTypeName, name, StringComparison.Ordinal);
    private static string Shape(CSharpTypeReferenceModel? reference) => reference is null ? "unknown" : reference.Kind switch
    {
        CSharpTypeReferenceKind.Array => "array",
        CSharpTypeReferenceKind.List => "list",
        CSharpTypeReferenceKind.Set => "set",
        CSharpTypeReferenceKind.Dictionary => "dictionary",
        CSharpTypeReferenceKind.Primitive => "primitive",
        _ when reference.IsEnum => "enum",
        _ when reference.IsValueType => "struct",
        _ => "class",
    };
    private static bool SupportsDynamicShape(CSharpTypeReferenceModel? reference)
    {
        if (reference is null) return false;
        if (reference.Kind == CSharpTypeReferenceKind.Named) return !reference.IsValueType && !reference.IsEnum;
        if (reference.Kind == CSharpTypeReferenceKind.Array || reference.Kind == CSharpTypeReferenceKind.List || reference.Kind == CSharpTypeReferenceKind.Set)
            return SupportsDynamicShape(reference.Element);
        if (reference.Kind == CSharpTypeReferenceKind.Dictionary)
            return SupportsDynamicShape(reference.Value);
        return false;
    }
    private static IReadOnlyList<MetadataDiagnostic> Sort(IEnumerable<MetadataDiagnostic> diagnostics) => diagnostics.OrderBy(value => value.Severity).ThenBy(value => value.Code, StringComparer.Ordinal).ThenBy(value => value.Path, StringComparer.Ordinal).ToArray();
}
