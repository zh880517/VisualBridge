using System.Text.Json.Serialization;

namespace VisualBridge.Metadata.Abstractions;

public sealed record MetadataSourceSnapshot(
    string ManifestPath,
    string ProjectId,
    string SourceHash,
    IReadOnlyDictionary<string, string> NormalizedOptions);

public sealed record CSharpAssemblySnapshot(
    string RelativePath,
    string AssemblyName,
    Guid ModuleVersionId,
    string Sha256,
    IReadOnlyList<string> AssemblyReferences);

public sealed record CSharpTypeModel(
    string TypeId,
    string FullName,
    string AssemblyName,
    CSharpTypeKind Kind,
    IReadOnlyList<CSharpFieldModel> Fields,
    IReadOnlyList<CSharpAttributeData> Attributes,
    string SourcePath = "",
    string Namespace = "",
    string? BaseTypeName = null,
    bool IsAbstract = false);

public sealed record CSharpFieldModel(
    string Id,
    string Name,
    string DeclaringTypeId,
    string TypeId,
    IReadOnlyList<CSharpAttributeData> Attributes,
    string SourcePath = "",
    string AssemblyName = "",
    CSharpTypeReferenceModel? TypeReference = null);

/// <summary>MetadataLoadContext 中字段类型的稳定形状，不暴露运行时反射对象。</summary>
public sealed record CSharpTypeReferenceModel(
    string TypeId,
    string TypeName,
    CSharpTypeReferenceKind Kind,
    bool IsValueType,
    bool IsEnum,
    IReadOnlyList<CSharpTypeReferenceModel> GenericArguments,
    CSharpTypeReferenceModel? Element = null,
    CSharpTypeReferenceModel? Key = null,
    CSharpTypeReferenceModel? Value = null);

public enum CSharpTypeReferenceKind
{
    Named,
    Primitive,
    Array,
    List,
    Set,
    Dictionary,
}

public sealed record CSharpAttributeData(
    string AttributeTypeName,
    IReadOnlyList<MetadataValue> ConstructorArguments,
    IReadOnlyDictionary<string, MetadataValue> NamedArguments,
    string TargetPath);

public enum CSharpTypeKind
{
    Class,
    Struct,
    Enum,
}

/// <summary>
/// Provider 可读取的规范化 Attribute 值。这里不暴露运行时 Assembly、Type 或 FieldInfo。
/// </summary>
[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(StringMetadataValue), "string")]
[JsonDerivedType(typeof(NumberMetadataValue), "number")]
[JsonDerivedType(typeof(BooleanMetadataValue), "boolean")]
[JsonDerivedType(typeof(EnumMetadataValue), "enum")]
[JsonDerivedType(typeof(TypeMetadataValue), "type")]
[JsonDerivedType(typeof(ArrayMetadataValue), "array")]
[JsonDerivedType(typeof(NullMetadataValue), "null")]
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public abstract record MetadataValue;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record StringMetadataValue(
    [property: JsonPropertyName("value")] string Value) : MetadataValue;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record NumberMetadataValue(
    [property: JsonPropertyName("value")] double Value) : MetadataValue;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record BooleanMetadataValue(
    [property: JsonPropertyName("value")] bool Value) : MetadataValue;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record EnumMetadataValue(
    [property: JsonPropertyName("typeName")] string TypeName,
    [property: JsonPropertyName("memberName")] string MemberName,
    [property: JsonPropertyName("numericValue")] long NumericValue,
    [property: JsonPropertyName("typeId"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string TypeId = "") : MetadataValue;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record TypeMetadataValue(
    [property: JsonPropertyName("typeName")] string TypeName,
    [property: JsonPropertyName("typeId"), JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingDefault)] string TypeId = "") : MetadataValue;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record ArrayMetadataValue(
    [property: JsonPropertyName("values")] IReadOnlyList<MetadataValue> Values) : MetadataValue;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record NullMetadataValue : MetadataValue;
