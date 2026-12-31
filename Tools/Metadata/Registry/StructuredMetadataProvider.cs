using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using VisualBridge.Metadata.Abstractions;
using VisualBridge.Metadata.Output;

namespace VisualBridge.Metadata.Registry;

/// <summary>Structured Catalog V1 的统一字段和类型构建器。</summary>
public sealed class StructuredMetadataProvider : IVisualBridgeMetadataProvider
{
    private const string ProviderIdValue = "visualbridge.structured";
    private const string ModuleIdValue = "visualbridge.structured";
    private const string FormatIdValue = "visualbridge.structured.catalog";
    private const string SchemaIdValue = "https://visualbridge.dev/schema/visualbridge-structured-catalog.schema.json";
    private const string CatalogAttribute = "VisualBridge.Runtime.VisualBridgeStructuredCatalogAttribute";
    private const string ConfigAttribute = "VisualBridge.Runtime.VisualBridgeStructuredConfigAttribute";
    private const string FieldAttribute = "VisualBridge.Runtime.VisualBridgeFieldAttribute";
    private const string ReferenceAttribute = "VisualBridge.Runtime.VisualBridgeReferenceAttribute";
    private static readonly Regex IdentifierPattern = new("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", RegexOptions.CultureInvariant | RegexOptions.Compiled);
    private static readonly Regex ColorPattern = new("^#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?$", RegexOptions.CultureInvariant | RegexOptions.Compiled);

    public MetadataProviderDescriptor Descriptor { get; } = new(
        ProviderIdValue,
        ModuleIdValue,
        MetadataVersion.CurrentApiVersion,
        new MetadataVersion(1, 0, 0),
        new[] { new MetadataFormatDescriptor(FormatIdValue, 1, SchemaIdValue) },
        new HashSet<string>(new[] { CatalogAttribute, ConfigAttribute, FieldAttribute, ReferenceAttribute }, StringComparer.Ordinal));

    public MetadataProviderPlan Build(MetadataProviderContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var diagnostics = new List<MetadataDiagnostic>();
        try
        {
            context.CancellationToken.ThrowIfCancellationRequested();
            var models = context.Types ?? Array.Empty<CSharpTypeModel>();
            var typeByName = models.ToDictionary(model => model.FullName, StringComparer.Ordinal);
            var catalogs = ReadCatalogRequests(context.Options, models, context.Assemblies, diagnostics);
            if (catalogs.Count == 0)
                AddError(diagnostics, "metadata.structured.catalog-empty", "catalogs", "没有可生成的 Structured Catalog。");

            var artifacts = new List<MetadataArtifactPlan>();
            foreach (var request in catalogs.OrderBy(value => value.Output, StringComparer.Ordinal))
            {
                context.CancellationToken.ThrowIfCancellationRequested();
                var catalog = BuildCatalog(context, request, models, typeByName, diagnostics);
                if (catalog is null)
                    continue;
                var relativePath = MetadataOutputPlanner.NormalizeRelativePath(request.Output);
                artifacts.Add(new MetadataArtifactPlan(
                    relativePath,
                    Descriptor.Formats[0],
                    new JsonArtifactPayload(catalog),
                    request.SourceIds.Count == 0 ? CollectSourceIds(context, request, models) : request.SourceIds));
            }

            if (diagnostics.Any(diagnostic => diagnostic.Severity == MetadataDiagnosticSeverity.Error))
                return new MetadataProviderPlan(Array.Empty<MetadataArtifactPlan>(), diagnostics);
            return new MetadataProviderPlan(artifacts, diagnostics);
        }
        catch (OperationCanceledException)
        {
            AddError(diagnostics, "metadata.cancelled", string.Empty, "Structured Provider 构建已取消。");
            return new MetadataProviderPlan(Array.Empty<MetadataArtifactPlan>(), diagnostics);
        }
        catch (Exception error)
        {
            AddError(diagnostics, "metadata.structured.failed", string.Empty, error.Message);
            return new MetadataProviderPlan(Array.Empty<MetadataArtifactPlan>(), diagnostics);
        }
    }

    private JsonObject? BuildCatalog(
        MetadataProviderContext context,
        CatalogRequest request,
        IReadOnlyList<CSharpTypeModel> models,
        IReadOnlyDictionary<string, CSharpTypeModel> typeByName,
        ICollection<MetadataDiagnostic> diagnostics)
    {
        if (!IdentifierPattern.IsMatch(request.Id))
        {
            AddError(diagnostics, "metadata.structured.invalid-identifier", request.Id, $"Catalog ID '{request.Id}' 不符合稳定标识符约束。");
            return null;
        }
        if (string.IsNullOrWhiteSpace(request.Title))
        {
            AddError(diagnostics, "metadata.structured.invalid-string", request.Id + ".title", "Catalog 标题不能为空。");
            return null;
        }

        var assemblyCatalogs = context.Assemblies
            .SelectMany(assembly => (assembly.Attributes ?? Array.Empty<CSharpAttributeData>())
                .Where(attribute => IsAttribute(attribute, CatalogAttribute))
                .Select(attribute => ReadCatalogAttribute(attribute)))
            .Where(value => value is not null)
            .Select(value => new CatalogAttributeData(value!.Id, value.Title))
            .Concat(models
                .SelectMany(model => model.Attributes.Where(attribute => IsAttribute(attribute, CatalogAttribute)))
                .Select(attribute => ReadCatalogAttribute(attribute))
                .Where(value => value is not null)
                .Select(value => new CatalogAttributeData(value!.Id, value.Title)))
            .Where(value => string.Equals(value.Id, request.Id, StringComparison.Ordinal))
            .ToArray();
        if (assemblyCatalogs.Length == 0)
        {
            AddError(diagnostics, "metadata.structured.catalog-missing", request.Id, $"没有程序集声明 Structured Catalog '{request.Id}'。");
            return null;
        }
        if (assemblyCatalogs.Select(value => value.Title).Distinct(StringComparer.Ordinal).Count() != 1)
        {
            AddError(diagnostics, "metadata.structured.catalog-conflict", request.Id, "同一 Catalog ID 的程序集标题不一致。");
            return null;
        }
        var declaredTitle = assemblyCatalogs[0].Title;
        if (!string.Equals(declaredTitle, request.Title, StringComparison.Ordinal))
        {
            AddError(diagnostics, "metadata.structured.title-mismatch", request.Id, "Manifest Catalog 标题与程序集 Attribute 不一致。");
            return null;
        }

        var configEntries = new List<(CSharpTypeModel Model, ConfigAttributeData Config)>();
        foreach (var model in models.OrderBy(value => value.FullName, StringComparer.Ordinal))
        {
            var attributes = model.Attributes.Where(attribute => IsAttribute(attribute, ConfigAttribute)).ToArray();
            if (attributes.Length == 0)
                continue;
            if (attributes.Length != 1)
            {
                AddError(diagnostics, "metadata.structured.config-attribute-duplicate", model.SourcePath, "Config 类型必须只有一个 StructuredConfig Attribute。");
                continue;
            }
            var attribute = attributes[0];
            var config = ReadConfigAttribute(attribute, diagnostics, model.SourcePath);
            if (config is null)
                continue;
            if (!string.Equals(config.CatalogId, request.Id, StringComparison.Ordinal))
                continue;
            configEntries.Add((model, config));
        }

        if (configEntries.Count == 0)
        {
            AddError(diagnostics, "metadata.structured.catalog-empty", request.Id, "Catalog 没有绑定的 Config 类型。");
            return null;
        }

        var identities = new HashSet<string>(StringComparer.Ordinal);
        var configNodes = new List<JsonObject>();
        var sourceTypes = new List<JsonObject>();
        foreach (var entry in configEntries.OrderBy(value => value.Config.Id, StringComparer.Ordinal).ThenBy(value => value.Model.FullName, StringComparer.Ordinal))
        {
            if (!ValidateIdentifier(entry.Config.Id, diagnostics, entry.Model.SourcePath + ".id"))
                continue;
            if (string.IsNullOrWhiteSpace(entry.Config.Title))
            {
                AddError(diagnostics, "metadata.structured.invalid-string", entry.Model.SourcePath + ".title", "Config 标题不能为空。");
                continue;
            }
            var aliases = NormalizeAliases(entry.Config.Aliases, diagnostics, entry.Model.SourcePath + ".aliases");
            if (!AddIdentities(identities, entry.Config.Id, aliases, diagnostics, entry.Model.SourcePath))
                continue;
            if (entry.Model.IsAbstract || entry.Model.Kind == CSharpTypeKind.Enum)
            {
                AddError(diagnostics, "metadata.structured.type-unsupported", entry.Model.SourcePath, "Config 类型必须是具体 class 或 struct。");
                continue;
            }
            if (entry.Model.BaseTypeName is not null && !string.Equals(entry.Model.BaseTypeName, "System.Object", StringComparison.Ordinal))
            {
                AddError(diagnostics, "metadata.structured.polymorphism-unsupported", entry.Model.SourcePath, "Structured Config 不支持继承类型。");
                continue;
            }

            var fields = BuildFields(entry.Model, typeByName, new HashSet<string>(StringComparer.Ordinal), diagnostics, entry.Model.SourcePath);
            if (fields is null)
                continue;
            var configNode = new JsonObject
            {
                ["id"] = entry.Config.Id,
                ["title"] = entry.Config.Title,
                ["aliases"] = new JsonArray(aliases.Select(value => (JsonNode?)JsonValue.Create(value)).ToArray()),
                ["source"] = new JsonObject { ["providerId"] = ProviderIdValue, ["typeName"] = entry.Model.FullName },
                ["properties"] = fields,
            };
            if (entry.Config.Description is not null)
            {
                if (string.IsNullOrWhiteSpace(entry.Config.Description)) AddError(diagnostics, "metadata.structured.invalid-string", entry.Model.SourcePath + ".description", "Config 描述不能为空。");
                else configNode["description"] = entry.Config.Description;
            }
            configNodes.Add(configNode);
            sourceTypes.Add(new JsonObject
            {
                ["typeName"] = entry.Model.FullName,
                ["config"] = configNode.DeepClone(),
            });
        }

        ValidateBindings(request, configNodes, diagnostics);
        if (diagnostics.Any(diagnostic => diagnostic.Severity == MetadataDiagnosticSeverity.Error))
            return null;

        var snapshot = new JsonObject
        {
            ["formatVersion"] = 1,
            ["providerId"] = ProviderIdValue,
            ["catalogId"] = request.Id,
            ["title"] = request.Title,
            ["types"] = new JsonArray(sourceTypes.OrderBy(value => value["typeName"]?.GetValue<string>(), StringComparer.Ordinal).Cast<JsonNode?>().ToArray()),
        };
        var sourceHash = MetadataOutputPlanner.ComputeSemanticSourceHash(snapshot).Replace("sha256:", string.Empty, StringComparison.Ordinal);
        var result = new JsonObject
        {
            ["formatVersion"] = 1,
            ["catalogId"] = request.Id,
            ["title"] = request.Title,
            ["source"] = new JsonObject { ["status"] = "current", ["providerId"] = ProviderIdValue, ["sourceHash"] = sourceHash },
            ["configTypes"] = new JsonArray(configNodes.OrderBy(value => value["id"]?.GetValue<string>(), StringComparer.Ordinal).Cast<JsonNode?>().ToArray()),
        };
        try
        {
            StructuredCatalogValidator.Validate(result);
        }
        catch (InvalidOperationException error)
        {
            AddError(diagnostics, "metadata.structured.catalog-invalid", request.Id, error.Message);
            return null;
        }
        return result;
    }

    private static void ValidateBindings(CatalogRequest request, IReadOnlyList<JsonObject> configs, ICollection<MetadataDiagnostic> diagnostics)
    {
        var byIdentity = configs.SelectMany(config =>
        {
            var id = config["id"]!.GetValue<string>();
            var aliases = (config["aliases"] as JsonArray)?.Select(value => value!.GetValue<string>()) ?? Array.Empty<string>();
            return new[] { (Identity: id, Id: id) }.Concat(aliases.Select(alias => (Identity: alias, Id: id)));
        }).ToDictionary(value => value.Identity, value => value.Id, StringComparer.Ordinal);
        var counts = configs.ToDictionary(config => config["id"]!.GetValue<string>(), _ => 0, StringComparer.Ordinal);
        foreach (var documentType in request.DocumentTypes)
        {
            if (!string.Equals(documentType.Editor, "structured", StringComparison.Ordinal)) continue;
            if (!documentType.CatalogIds.Contains(request.Id, StringComparer.Ordinal)) continue;
            var identity = documentType.ConfigTypeId ?? documentType.Id;
            if (!byIdentity.TryGetValue(identity, out var configId))
            {
                AddError(diagnostics, "metadata.structured.document-type-unbound", documentType.Id, $"Document Type '{documentType.Id}' 未绑定到 Catalog Config。");
                continue;
            }
            counts[configId]++;
        }
        foreach (var pair in counts)
        {
            if (pair.Value == 0) AddError(diagnostics, "metadata.structured.document-type-missing", pair.Key, $"Config Type '{pair.Key}' 没有唯一 Structured Document Type 绑定。");
            if (pair.Value > 1) AddError(diagnostics, "metadata.structured.document-type-ambiguous", pair.Key, $"Config Type '{pair.Key}' 被多个 Structured Document Type 绑定。");
        }
    }

    private static IReadOnlyList<string> CollectSourceIds(MetadataProviderContext context, CatalogRequest request, IReadOnlyList<CSharpTypeModel> models)
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var assembly in context.Assemblies)
        {
            if ((assembly.Attributes ?? Array.Empty<CSharpAttributeData>()).Any(attribute => IsAttribute(attribute, CatalogAttribute)
                && string.Equals(StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)), request.Id, StringComparison.Ordinal)))
                ids.Add(assembly.RelativePath);
        }
        foreach (var model in models)
        {
            var config = FindAttribute(model.Attributes, ConfigAttribute);
            if (config is null || !string.Equals(StringValue(config.ConstructorArguments.ElementAtOrDefault(0)), request.Id, StringComparison.Ordinal)) continue;
            ids.Add(model.SourcePath);
            foreach (var field in model.Fields.Where(field => field.Attributes.Any(attribute => IsAttribute(attribute, FieldAttribute)))) ids.Add(field.SourcePath);
        }
        return ids.OrderBy(value => value, StringComparer.Ordinal).ToArray();
    }

    private JsonArray? BuildFields(
        CSharpTypeModel model,
        IReadOnlyDictionary<string, CSharpTypeModel> typeByName,
        ISet<string> stack,
        ICollection<MetadataDiagnostic> diagnostics,
        string path)
    {
        if (!stack.Add(model.FullName))
        {
            AddError(diagnostics, "metadata.structured.type-cycle", path, $"类型 '{model.FullName}' 形成递归循环。");
            return null;
        }
        try
        {
            var fields = new List<(CSharpFieldModel Field, FieldMetadata Metadata)>();
            foreach (var field in model.Fields)
            {
                var fieldAttribute = field.Attributes.Where(attribute => IsAttribute(attribute, FieldAttribute)).ToArray();
                var referenceAttribute = field.Attributes.FirstOrDefault(attribute => IsAttribute(attribute, ReferenceAttribute));
                if (fieldAttribute.Length > 0 && field.IsStatic)
                {
                    AddError(diagnostics, "metadata.structured.static-field", field.SourcePath, "Annotated static fields are unsupported。");
                    continue;
                }
                if (fieldAttribute.Length > 0 && field.IsReadOnly)
                {
                    AddError(diagnostics, "metadata.structured.readonly-field", field.SourcePath, "Annotated readonly fields are unsupported。");
                    continue;
                }
                if (fieldAttribute.Length == 0)
                {
                    if (referenceAttribute is not null)
                        AddError(diagnostics, "metadata.structured.reference-without-field", field.SourcePath, "声明 Reference Attribute 的字段也必须声明 Field Attribute。");
                    continue;
                }
                if (fieldAttribute.Length != 1)
                {
                    AddError(diagnostics, "metadata.structured.field-attribute-duplicate", field.SourcePath, "字段必须只有一个 Field Attribute。");
                    continue;
                }
                var metadata = ReadFieldMetadata(field, fieldAttribute[0], referenceAttribute, diagnostics);
                if (metadata is not null) fields.Add((field, metadata));
            }
            var identities = new HashSet<string>(StringComparer.Ordinal);
            var result = new JsonArray();
            foreach (var entry in fields.OrderBy(value => value.Metadata.Order).ThenBy(value => value.Metadata.Id, StringComparer.Ordinal))
            {
                var fieldPath = path + "." + entry.Field.Name;
                if (!ValidateIdentifier(entry.Metadata.Id, diagnostics, fieldPath + ".id")) continue;
                if (string.IsNullOrWhiteSpace(entry.Metadata.Title))
                {
                    AddError(diagnostics, "metadata.structured.invalid-string", fieldPath + ".title", "字段标题不能为空。");
                    continue;
                }
                var aliases = NormalizeAliases(entry.Metadata.Aliases, diagnostics, fieldPath + ".aliases");
                if (!AddIdentities(identities, entry.Metadata.Id, aliases, diagnostics, fieldPath)) continue;
                var definition = BuildValue(entry.Field.TypeReference, entry.Metadata, typeByName, stack, diagnostics, fieldPath, true);
                if (definition is null) continue;
                var fieldNode = new JsonObject
                {
                    ["id"] = entry.Metadata.Id,
                    ["title"] = entry.Metadata.Title,
                    ["aliases"] = new JsonArray(aliases.Select(value => (JsonNode?)JsonValue.Create(value)).ToArray()),
                };
                if (entry.Metadata.Description is not null)
                {
                    if (string.IsNullOrWhiteSpace(entry.Metadata.Description)) AddError(diagnostics, "metadata.structured.invalid-string", fieldPath + ".description", "字段描述不能为空。");
                    else fieldNode["description"] = entry.Metadata.Description;
                }
                foreach (var pair in definition) fieldNode[pair.Key] = pair.Value?.DeepClone();
                result.Add(fieldNode);
            }
            return result;
        }
        finally
        {
            stack.Remove(model.FullName);
        }
    }

    /// <summary>
    /// 供同一 Registry 程序集中的领域 Provider 复用字段和类型递归构建逻辑。
    /// </summary>
    internal JsonArray? BuildSharedProperties(
        CSharpTypeModel model,
        IReadOnlyDictionary<string, CSharpTypeModel> typeByName,
        ICollection<MetadataDiagnostic> diagnostics,
        string path)
    {
        return BuildFields(model, typeByName, new HashSet<string>(StringComparer.Ordinal), diagnostics, path);
    }

    /// <summary>供 Graph 动态端口 item 复用统一的 CLR 值定义构建逻辑。</summary>
    internal JsonObject? BuildSharedValueDefinition(
        CSharpTypeReferenceModel? type,
        IReadOnlyDictionary<string, CSharpTypeModel> typeByName,
        ICollection<MetadataDiagnostic> diagnostics,
        string path,
        string? dataTypeId = null)
    {
        var metadata = FieldMetadata.Nested with { DataTypeId = dataTypeId };
        return BuildValue(type, metadata, typeByName, new HashSet<string>(StringComparer.Ordinal), diagnostics, path, false);
    }

    private JsonObject? BuildValue(
        CSharpTypeReferenceModel? type,
        FieldMetadata metadata,
        IReadOnlyDictionary<string, CSharpTypeModel> typeByName,
        ISet<string> stack,
        ICollection<MetadataDiagnostic> diagnostics,
        string path,
        bool includeFieldMetadata)
    {
        if (type is null)
        {
            AddError(diagnostics, "metadata.structured.type-missing", path, "字段缺少类型形状。");
            return null;
        }
        if (type.Kind is CSharpTypeReferenceKind.Array or CSharpTypeReferenceKind.List or CSharpTypeReferenceKind.Set)
        {
            if (type.Element is null) { AddError(diagnostics, "metadata.structured.type-invalid", path, "集合缺少元素类型。"); return null; }
            var item = BuildValue(type.Element, FieldMetadata.Nested, typeByName, stack, diagnostics, path + "[]", true);
            if (item is null) return null;
            var collectionDefault = ParseDefault(metadata.DefaultJson, () => new JsonArray(), path, diagnostics);
            if (collectionDefault is not JsonArray array) { AddError(diagnostics, "metadata.structured.invalid-default", path, "集合默认值必须是数组。"); return null; }
            foreach (var value in array) if (!ValidateValueAgainstDefinition(value, item, path + ".defaultValue", diagnostics)) return null;
            if (!ValidateNestedMetadata(metadata, path, diagnostics)) return null;
            return new JsonObject { ["valueType"] = "array", ["dataTypeId"] = metadata.DataTypeId ?? "array", ["defaultValue"] = Canonicalize(array), ["item"] = item };
        }
        if (type.Kind == CSharpTypeReferenceKind.Dictionary)
        {
            if (type.Key is null || type.Value is null) { AddError(diagnostics, "metadata.structured.type-invalid", path, "Dictionary 缺少 key/value 类型。"); return null; }
            var key = BuildValue(type.Key, FieldMetadata.Nested, typeByName, stack, diagnostics, path + "{key}", true);
            var value = BuildValue(type.Value, FieldMetadata.Nested, typeByName, stack, diagnostics, path + "{value}", true);
            if (key is null || value is null) return null;
            var item = new JsonObject
            {
                ["valueType"] = "object", ["dataTypeId"] = "dictionary.entry",
                ["defaultValue"] = new JsonObject { ["key"] = key["defaultValue"]?.DeepClone(), ["value"] = value["defaultValue"]?.DeepClone() },
                ["fields"] = new JsonArray(SyntheticField("key", "Key", key), SyntheticField("value", "Value", value)),
            };
            var dictionaryDefault = ParseDefault(metadata.DefaultJson, () => new JsonArray(), path, diagnostics);
            if (dictionaryDefault is not JsonArray array) { AddError(diagnostics, "metadata.structured.invalid-default", path, "Dictionary 默认值必须是 key/value 数组。"); return null; }
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var valueNode in array)
            {
                if (!ValidateValueAgainstDefinition(valueNode, item, path + ".defaultValue", diagnostics)) return null;
                if (valueNode is not JsonObject objectNode || objectNode["key"] is null || objectNode["key"]!.GetValueKind() == JsonValueKind.Null)
                { AddError(diagnostics, "metadata.structured.invalid-dictionary-key", path, "Dictionary key 不能为空。"); return null; }
                var keyText = CanonicalJson.Stringify(objectNode["key"]);
                if (!seen.Add(keyText)) { AddError(diagnostics, "metadata.structured.duplicate-dictionary-key", path, "Dictionary 默认值包含重复 key。"); return null; }
            }
            if (!ValidateNestedMetadata(metadata, path, diagnostics)) return null;
            return new JsonObject { ["valueType"] = "array", ["dataTypeId"] = metadata.DataTypeId ?? "dictionary", ["defaultValue"] = Canonicalize(array), ["item"] = item };
        }

        var primitive = PrimitiveType(type.TypeName);
        if (primitive is "string" or "char")
        {
            if (primitive == "char") { AddError(diagnostics, "metadata.structured.type-unsupported", path, "char 类型不受支持。"); return null; }
            var stringDefault = ParseDefault(metadata.DefaultJson, () => JsonValue.Create(string.Empty), path, diagnostics);
            if (stringDefault is not JsonValue json || !json.TryGetValue<string>(out _)) { AddError(diagnostics, "metadata.structured.invalid-default", path, "字符串默认值必须是字符串。"); return null; }
            if (!ValidateScalarMetadata(metadata, "string", stringDefault, path, diagnostics)) return null;
            var result = new JsonObject { ["valueType"] = "string", ["dataTypeId"] = metadata.DataTypeId ?? "string", ["defaultValue"] = Canonicalize(stringDefault) };
            AddEditorAndReference(result, metadata, "string", false, null, path, diagnostics, includeFieldMetadata);
            return result;
        }
        if (primitive == "bool")
        {
            var boolDefault = ParseDefault(metadata.DefaultJson, () => JsonValue.Create(false), path, diagnostics);
            if (boolDefault is not JsonValue json || !json.TryGetValue<bool>(out _)) { AddError(diagnostics, "metadata.structured.invalid-default", path, "布尔默认值必须是布尔值。"); return null; }
            if (!ValidateScalarMetadata(metadata, "boolean", boolDefault, path, diagnostics)) return null;
            var result = new JsonObject { ["valueType"] = "boolean", ["dataTypeId"] = metadata.DataTypeId ?? "bool", ["defaultValue"] = Canonicalize(boolDefault) };
            AddEditorAndReference(result, metadata, "boolean", false, null, path, diagnostics, includeFieldMetadata);
            return result;
        }
        if (IsNumber(primitive))
        {
            var numberDefault = ParseDefault(metadata.DefaultJson, () => JsonValue.Create(0), path, diagnostics);
            if (numberDefault is not JsonValue json || !TryGetNumber(json, out var number)) { AddError(diagnostics, "metadata.structured.invalid-default", path, "数字默认值必须是有限 JSON 数字。"); return null; }
            var integral = IsIntegral(primitive);
            if (integral && Math.Truncate(number) != number) { AddError(diagnostics, "metadata.structured.invalid-default", path, "整数类型默认值必须是整数。"); return null; }
            if (!ValidateNumberMetadata(metadata, number, integral, primitive, path, diagnostics)) return null;
            var result = new JsonObject { ["valueType"] = "number", ["dataTypeId"] = metadata.DataTypeId ?? primitive, ["defaultValue"] = NormalizeNumber(number, integral) };
            AddEditorAndReference(result, metadata, "number", integral, null, path, diagnostics, includeFieldMetadata);
            return result;
        }

        if (type.IsEnum)
        {
            if (!typeByName.TryGetValue(type.TypeName, out var enumModel)) { AddError(diagnostics, "metadata.structured.enum-missing", path, $"枚举类型 '{type.TypeName}' 未在扫描模型中找到。"); return null; }
            var members = enumModel.EnumMembers ?? Array.Empty<CSharpEnumMemberModel>();
            if (members.Count == 0) { AddError(diagnostics, "metadata.structured.enum-empty", path, "枚举必须包含命名成员。"); return null; }
            var enumDefault = ParseDefault(metadata.DefaultJson, () => null, path, diagnostics);
            if (enumDefault is not JsonValue defaultJson || !defaultJson.TryGetValue<string>(out var defaultName) || members.All(member => member.Name != defaultName))
            { AddError(diagnostics, "metadata.structured.enum-default-required", path, "枚举字段必须提供有效的成员名默认值。"); return null; }
            if (metadata.Editor is not (EditorKind.Auto or EditorKind.Select)) { AddError(diagnostics, "metadata.structured.invalid-editor", path, "枚举只支持 Auto 或 Select 编辑器。"); return null; }
            if (metadata.Integer || metadata.Reference is not null || HasRange(metadata)) { AddError(diagnostics, "metadata.structured.invalid-metadata", path, "枚举不支持数值范围或引用元数据。"); return null; }
            var options = new JsonArray(members.OrderBy(member => member.Name, StringComparer.Ordinal).Select(member => (JsonNode?)new JsonObject { ["title"] = member.Name, ["value"] = member.Name }).ToArray());
            var result = new JsonObject { ["valueType"] = "string", ["dataTypeId"] = metadata.DataTypeId ?? type.TypeName, ["defaultValue"] = defaultName, ["editor"] = new JsonObject { ["kind"] = "select", ["readOnly"] = metadata.ReadOnly, ["integer"] = false, ["options"] = options } };
            return result;
        }

        if (string.Equals(type.TypeName, "System.Text.Json.JsonElement", StringComparison.Ordinal) || string.Equals(type.TypeName, "System.Object", StringComparison.Ordinal))
        {
            var jsonDefault = ParseDefault(metadata.DefaultJson, () => JsonValue.Create((string?)null), path, diagnostics);
            if (!ValidateJson(jsonDefault, path, diagnostics)) return null;
            if (!ValidateNestedMetadata(metadata, path, diagnostics)) return null;
            var result = new JsonObject { ["valueType"] = "json", ["dataTypeId"] = metadata.DataTypeId ?? "json", ["defaultValue"] = jsonDefault?.DeepClone() };
            if (includeFieldMetadata && metadata.Editor != EditorKind.Auto) result["editor"] = new JsonObject { ["kind"] = EditorName(metadata.Editor), ["readOnly"] = metadata.ReadOnly, ["integer"] = false };
            return result;
        }

        if (!typeByName.TryGetValue(type.TypeName, out var objectModel))
        {
            AddError(diagnostics, "metadata.structured.type-missing", path, $"类型 '{type.TypeName}' 未在扫描模型中找到。");
            return null;
        }
        if (objectModel.Kind == CSharpTypeKind.Enum || objectModel.IsAbstract)
        {
            AddError(diagnostics, "metadata.structured.type-unsupported", path, $"类型 '{type.TypeName}' 不能作为 Structured object。");
            return null;
        }
        if (!ValidateNestedMetadata(metadata, path, diagnostics)) return null;
        var fields = BuildFields(objectModel, typeByName, stack, diagnostics, path);
        if (fields is null) return null;
        var defaultValue = ParseDefault(metadata.DefaultJson, () => BuildObjectDefault(fields), path, diagnostics);
        if (defaultValue is not JsonObject objectDefault || !ValidateValueAgainstDefinition(defaultValue, new JsonObject { ["valueType"] = "object", ["fields"] = fields.DeepClone() }, path + ".defaultValue", diagnostics)) return null;
        return new JsonObject { ["valueType"] = "object", ["dataTypeId"] = metadata.DataTypeId ?? type.TypeName, ["defaultValue"] = Canonicalize(objectDefault), ["fields"] = fields };
    }

    private static IReadOnlyList<CatalogRequest> ReadCatalogRequests(
        IReadOnlyDictionary<string, JsonElement> options,
        IReadOnlyList<CSharpTypeModel> models,
        IReadOnlyList<CSharpAssemblySnapshot> assemblies,
        ICollection<MetadataDiagnostic> diagnostics)
    {
        var requests = new List<CatalogRequest>();
        if (options.TryGetValue("catalogs", out var catalogs) && catalogs.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in catalogs.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object)
                {
                    AddError(diagnostics, "metadata.structured.options-invalid", "catalogs", "catalog 配置必须是对象。");
                    continue;
                }

                var id = StringProperty(item, "id") ?? StringProperty(item, "catalogId");
                var title = StringProperty(item, "title");
                var output = StringProperty(item, "output") ?? StringProperty(item, "outputPath");
                if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(title) || string.IsNullOrWhiteSpace(output))
                {
                    AddError(diagnostics, "metadata.structured.options-invalid", "catalogs", "catalog 配置需要 id、title 和 output。");
                    continue;
                }

                if (!output.EndsWith(".vbstructuredcatalog", StringComparison.Ordinal))
                {
                    AddError(diagnostics, "metadata.structured.output-extension", output, "Structured Catalog 输出必须使用 .vbstructuredcatalog 扩展名。");
                    continue;
                }

                requests.Add(new CatalogRequest(id!, title!, output!, ReadCatalogDocumentTypes(item), Array.Empty<string>(), item.TryGetProperty("documentTypes", out _)));
            }
        }
        else
        {
            var id = StringOption(options, "catalogId") ?? StringOption(options, "id");
            var title = StringOption(options, "title");
            var output = StringOption(options, "output") ?? StringOption(options, "outputPath");
            if (!string.IsNullOrWhiteSpace(id) && !string.IsNullOrWhiteSpace(title))
            {
                var resolvedOutput = output ?? (id + ".vbstructuredcatalog");
                if (!resolvedOutput.EndsWith(".vbstructuredcatalog", StringComparison.Ordinal))
                    AddError(diagnostics, "metadata.structured.output-extension", resolvedOutput, "Structured Catalog 输出必须使用 .vbstructuredcatalog 扩展名。");
                else requests.Add(new CatalogRequest(id!, title!, resolvedOutput,
                    options.TryGetValue("documentTypes", out var documentTypes) ? ReadDocumentTypes(documentTypes) : Array.Empty<DocumentTypeBinding>(),
                    Array.Empty<string>(), options.ContainsKey("documentTypes")));
            }
            else
            {
                // 直接使用 Provider 时允许从扫描模型发现所有 Catalog。CLI 编排可通过 options 明确输出路径。
                var discoveredCatalogs = assemblies.SelectMany(assembly => (assembly.Attributes ?? Array.Empty<CSharpAttributeData>()).Where(attribute => IsAttribute(attribute, CatalogAttribute)))
                    .Concat(models.SelectMany(model => model.Attributes.Where(attribute => IsAttribute(attribute, CatalogAttribute))));
                foreach (var catalog in discoveredCatalogs
                    .Select(attribute => new { Id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)), Title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1)) })
                    .Where(value => !string.IsNullOrWhiteSpace(value.Id))
                    .GroupBy(value => value.Id, StringComparer.Ordinal)
                    .Select(group => group.First())
                    .OrderBy(value => value.Id, StringComparer.Ordinal))
                {
                    requests.Add(new CatalogRequest(catalog.Id!, catalog.Title ?? catalog.Id!, catalog.Id! + ".vbstructuredcatalog", Array.Empty<DocumentTypeBinding>(), Array.Empty<string>()));
                }
            }
        }

        var duplicates = requests.GroupBy(value => value.Output, StringComparer.Ordinal).Where(group => group.Count() > 1);
        foreach (var duplicate in duplicates)
            AddError(diagnostics, "metadata.structured.duplicate-output", duplicate.Key, "多个 Structured Catalog 使用了同一输出路径。");
        return requests;
    }

    private static IReadOnlyList<DocumentTypeBinding> ReadDocumentTypes(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Array) return Array.Empty<DocumentTypeBinding>();
        return value.EnumerateArray().Where(item => item.ValueKind == JsonValueKind.Object).Select(item =>
        {
            var id = StringProperty(item, "id") ?? string.Empty;
            var editor = StringProperty(item, "editor") ?? "structured";
            var configTypeId = StringProperty(item, "configTypeId") ?? StringProperty(item, "typeId");
            var catalogIds = new List<string>();
            if (item.TryGetProperty("catalogId", out var catalogId) && catalogId.ValueKind == JsonValueKind.String)
                catalogIds.Add(catalogId.GetString()!);
            if (item.TryGetProperty("catalog", out var catalog) && catalog.ValueKind == JsonValueKind.String)
                catalogIds.Add(catalog.GetString()!);
            if (item.TryGetProperty("catalogs", out var catalogs) && catalogs.ValueKind == JsonValueKind.Array)
                catalogIds.AddRange(catalogs.EnumerateArray().Where(value => value.ValueKind == JsonValueKind.String).Select(value => value.GetString()!));
            return new DocumentTypeBinding(id, editor, configTypeId, catalogIds.Distinct(StringComparer.Ordinal).ToArray());
        }).ToArray();
    }

    private static IReadOnlyList<DocumentTypeBinding> ReadCatalogDocumentTypes(JsonElement catalog)
    {
        return catalog.TryGetProperty("documentTypes", out var value) ? ReadDocumentTypes(value) : Array.Empty<DocumentTypeBinding>();
    }

    private static string? StringOption(IReadOnlyDictionary<string, JsonElement> options, string name) =>
        options.TryGetValue(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private static string? StringProperty(JsonElement value, string name) =>
        value.TryGetProperty(name, out var property) && property.ValueKind == JsonValueKind.String ? property.GetString() : null;

    private static CSharpAttributeData? FindAttribute(IEnumerable<CSharpAttributeData> attributes, string name) =>
        attributes.FirstOrDefault(attribute => IsAttribute(attribute, name));

    private static bool IsAttribute(CSharpAttributeData attribute, string fullName) =>
        string.Equals(attribute.AttributeTypeName, fullName, StringComparison.Ordinal)
        || attribute.AttributeTypeName.EndsWith("." + fullName.Split('.').Last(), StringComparison.Ordinal)
        || attribute.AttributeTypeName.EndsWith(fullName, StringComparison.Ordinal);

    private static CatalogAttributeData? ReadCatalogAttribute(CSharpAttributeData attribute)
    {
        var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0));
        var title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1));
        return string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(title) ? null : new CatalogAttributeData(id!, title!);
    }

    private static ConfigAttributeData? ReadConfigAttribute(CSharpAttributeData attribute, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0));
        var configId = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1));
        var title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(2));
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(configId) || string.IsNullOrWhiteSpace(title))
        {
            AddError(diagnostics, "metadata.structured.attribute-invalid", path, "StructuredConfig Attribute 的构造参数无效。");
            return null;
        }
        var aliases = StringArray(attribute.NamedArguments.TryGetValue("Aliases", out var aliasesValue) ? aliasesValue : null);
        var description = StringValue(attribute.NamedArguments.TryGetValue("Description", out var descriptionValue) ? descriptionValue : null);
        return new ConfigAttributeData(id!, configId!, title!, aliases, description);
    }

    private static FieldMetadata? ReadFieldMetadata(
        CSharpFieldModel field,
        CSharpAttributeData attribute,
        CSharpAttributeData? referenceAttribute,
        ICollection<MetadataDiagnostic> diagnostics)
    {
        var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0));
        var title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1));
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(title))
        {
            AddError(diagnostics, "metadata.structured.attribute-invalid", field.SourcePath, "Field Attribute 的构造参数无效。");
            return null;
        }
        var metadata = new FieldMetadata(id!, title!, Array.Empty<string>());
        foreach (var pair in attribute.NamedArguments)
        {
            try
            {
                switch (pair.Key)
                {
                    case "Aliases": metadata = metadata with { Aliases = StringArray(pair.Value) }; break;
                    case "Description": metadata = metadata with { Description = StringValue(pair.Value) }; break;
                    case "Order": metadata = metadata with { Order = IntValue(pair.Value) }; break;
                    case "DataTypeId": metadata = metadata with { DataTypeId = StringValue(pair.Value) }; break;
                    case "DefaultJson": metadata = metadata with { DefaultJson = StringValue(pair.Value) }; break;
                    case "Editor": metadata = metadata with { Editor = ReadEditor(pair.Value) }; break;
                    case "ReadOnly": metadata = metadata with { ReadOnly = BoolValue(pair.Value) }; break;
                    case "Integer": metadata = metadata with { Integer = BoolValue(pair.Value) }; break;
                    case "Min": metadata = metadata with { Min = DoubleValue(pair.Value) }; break;
                    case "Max": metadata = metadata with { Max = DoubleValue(pair.Value) }; break;
                    case "Step": metadata = metadata with { Step = DoubleValue(pair.Value) }; break;
                    case "ReferenceKind": metadata = metadata with { ReferenceKind = StringValue(pair.Value) }; break;
                    case "ReferenceTargetJson": metadata = metadata with { ReferenceTargetJson = StringValue(pair.Value) }; break;
                    case "AllowMissingReference": metadata = metadata with { AllowMissingReference = BoolValue(pair.Value) }; break;
                    case "AllowDerivedTypes":
                    case "AllowDerivedElementTypes":
                    case "Tag":
                        break;
                    default:
                        AddError(diagnostics, "metadata.structured.attribute-unknown", field.SourcePath, $"Field Attribute 命名参数 '{pair.Key}' 不受支持。");
                        break;
                }
            }
            catch (Exception error)
            {
                AddError(diagnostics, "metadata.structured.attribute-invalid", field.SourcePath, error.Message);
            }
        }
        if (referenceAttribute is not null)
        {
            if (metadata.ReferenceKind is not null || metadata.ReferenceTargetJson is not null)
            {
                AddError(diagnostics, "metadata.structured.reference-duplicate", field.SourcePath, "字段不能同时使用两种引用声明。");
            }
            else
            {
                var reference = ReadReferenceAttribute(referenceAttribute, field.SourcePath, diagnostics);
                if (reference is not null) metadata = metadata with { Reference = reference };
            }
        }
        if (metadata.ReferenceKind is not null || metadata.ReferenceTargetJson is not null)
        {
            if (string.IsNullOrWhiteSpace(metadata.ReferenceKind) || string.IsNullOrWhiteSpace(metadata.ReferenceTargetJson))
                AddError(diagnostics, "metadata.structured.invalid-reference", field.SourcePath, "引用需要同时声明 kind 和 target。");
            else
            {
                var target = ParseJson(metadata.ReferenceTargetJson!, field.SourcePath + ".referenceTargetJson", diagnostics);
                if (target is not JsonObject)
                    AddError(diagnostics, "metadata.structured.invalid-reference", field.SourcePath, "引用 target 必须是 JSON 对象。");
                else metadata = metadata with { Reference = new ReferenceMetadata(metadata.ReferenceKind!, (JsonObject)target, metadata.AllowMissingReference) };
            }
        }
        return metadata;
    }

    private static ReferenceMetadata? ReadReferenceAttribute(CSharpAttributeData attribute, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        if (attribute.ConstructorArguments.Count < 2)
        {
            AddError(diagnostics, "metadata.structured.invalid-reference", path, "Reference Attribute 参数不足。");
            return null;
        }
        var kind = StringValue(attribute.ConstructorArguments[0]);
        var targetJson = StringValue(attribute.ConstructorArguments[1]);
        if (string.IsNullOrWhiteSpace(kind) || string.IsNullOrWhiteSpace(targetJson))
        {
            AddError(diagnostics, "metadata.structured.invalid-reference", path, "Reference Attribute kind 或 target 无效。");
            return null;
        }
        var target = ParseJson(targetJson!, path + ".target", diagnostics);
        if (target is not JsonObject objectTarget)
        {
            AddError(diagnostics, "metadata.structured.invalid-reference", path, "Reference target 必须是 JSON 对象。");
            return null;
        }
        var allowMissing = BoolValue(attribute.NamedArguments.TryGetValue("AllowMissing", out var value) ? value : null);
        return new ReferenceMetadata(kind!, objectTarget, allowMissing);
    }

    private static string[] StringArray(MetadataValue? value)
    {
        if (value is NullMetadataValue or null) return Array.Empty<string>();
        if (value is not ArrayMetadataValue array || array.Values.Any(item => item is not StringMetadataValue)) throw new InvalidOperationException("字符串数组 Attribute 参数无效。");
        return array.Values.Cast<StringMetadataValue>().Select(item => item.Value).ToArray();
    }

    private static string? StringValue(MetadataValue? value) => value switch
    {
        StringMetadataValue text => text.Value,
        EnumMetadataValue enumValue => enumValue.MemberName,
        TypeMetadataValue type => type.TypeName,
        _ => null,
    };

    private static bool BoolValue(MetadataValue? value) => value is BooleanMetadataValue boolean && boolean.Value;

    private static int IntValue(MetadataValue? value) => value switch
    {
        NumberMetadataValue number => checked((int)number.Value),
        EnumMetadataValue enumValue => checked((int)enumValue.NumericValue),
        _ => throw new InvalidOperationException("整数 Attribute 参数无效。"),
    };

    private static double DoubleValue(MetadataValue? value) => value is NumberMetadataValue number && double.IsFinite(number.Value)
        ? number.Value
        : throw new InvalidOperationException("数值 Attribute 参数无效。");

    private static EditorKind ReadEditor(MetadataValue value) => StringValue(value)?.ToLowerInvariant() switch
    {
        null when value is EnumMetadataValue enumValue => enumValue.MemberName.ToLowerInvariant() switch
        {
            "auto" => EditorKind.Auto, "text" => EditorKind.Text, "multiline" => EditorKind.Multiline,
            "number" => EditorKind.Number, "checkbox" => EditorKind.Checkbox, "select" => EditorKind.Select,
            "color" => EditorKind.Color, "reference" => EditorKind.Reference, "json" => EditorKind.Json,
            _ => throw new InvalidOperationException("未知的 Structured Editor。"),
        },
        "auto" => EditorKind.Auto, "text" => EditorKind.Text, "multiline" => EditorKind.Multiline,
        "number" => EditorKind.Number, "checkbox" => EditorKind.Checkbox, "select" => EditorKind.Select,
        "color" => EditorKind.Color, "reference" => EditorKind.Reference, "json" => EditorKind.Json,
        _ => throw new InvalidOperationException("未知的 Structured Editor。"),
    };

    private static JsonNode? ParseJson(string? text, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        if (string.IsNullOrWhiteSpace(text)) return null;
        try { return JsonNode.Parse(text); }
        catch (JsonException error)
        {
            AddError(diagnostics, "metadata.structured.invalid-json", path, $"JSON 默认值无法解析：{error.Message}");
            return null;
        }
    }

    private static JsonNode? ParseDefault(string? text, Func<JsonNode?> fallback, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        if (string.IsNullOrWhiteSpace(text)) return fallback();
        return ParseJson(text, path + ".defaultJson", diagnostics);
    }

    private static bool ValidateScalarMetadata(FieldMetadata metadata, string valueType, JsonNode? defaultValue, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        if (metadata.DataTypeId is not null && !IdentifierPattern.IsMatch(metadata.DataTypeId))
            AddError(diagnostics, "metadata.structured.invalid-identifier", path + ".dataTypeId", "dataTypeId 不符合稳定标识符约束。");
        var editor = metadata.Editor;
        var compatible = editor == EditorKind.Auto || editor == EditorKind.Json
            || valueType == "string" && editor is EditorKind.Text or EditorKind.Multiline or EditorKind.Color or EditorKind.Reference
            || valueType == "number" && editor is EditorKind.Number or EditorKind.Reference
            || valueType == "boolean" && editor == EditorKind.Checkbox;
        if (!compatible && editor != EditorKind.Select)
            AddError(diagnostics, "metadata.structured.invalid-editor", path, $"Editor '{EditorName(editor)}' 与 {valueType} 不兼容。");
        if ((metadata.Integer || HasRange(metadata)) && valueType != "number")
            AddError(diagnostics, "metadata.structured.invalid-editor", path, "整数和范围元数据只能用于 number。");
        if ((metadata.Integer || HasRange(metadata)) && editor == EditorKind.Auto)
            AddError(diagnostics, "metadata.structured.invalid-editor", path, "数值范围元数据需要 Number editor。");
        if (editor == EditorKind.Color && defaultValue is JsonValue color && color.TryGetValue<string>(out var text) && !ColorPattern.IsMatch(text))
            AddError(diagnostics, "metadata.structured.invalid-color-default", path, "Color 默认值必须是 #RRGGBB 或 #RRGGBBAA。");
        return !HasError(diagnostics, path);
    }

    private static bool ValidateNumberMetadata(FieldMetadata metadata, double number, bool integral, string primitive, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        ValidateScalarMetadata(metadata, "number", JsonValue.Create(number), path, diagnostics);
        foreach (var bound in new[] { metadata.Min, metadata.Max, metadata.Step })
            if (!double.IsNaN(bound) && !double.IsFinite(bound)) AddError(diagnostics, "metadata.structured.invalid-number", path, "数值范围必须是有限数。");
        if (integral)
        {
            if (!double.IsNaN(metadata.Min) && Math.Truncate(metadata.Min) != metadata.Min) AddError(diagnostics, "metadata.structured.invalid-editor", path, "整数范围必须是整数。");
            if (!double.IsNaN(metadata.Max) && Math.Truncate(metadata.Max) != metadata.Max) AddError(diagnostics, "metadata.structured.invalid-editor", path, "整数范围必须是整数。");
            if (!double.IsNaN(metadata.Step) && Math.Truncate(metadata.Step) != metadata.Step) AddError(diagnostics, "metadata.structured.invalid-editor", path, "整数步长必须是整数。");
        }
        else if (metadata.Integer)
        {
            AddError(diagnostics, "metadata.structured.invalid-editor", path, "浮点字段不能声明 Integer=true。");
        }
        var bounds = primitive switch
        {
            "byte" => ((double)byte.MinValue, (double)byte.MaxValue),
            "sbyte" => ((double)sbyte.MinValue, (double)sbyte.MaxValue),
            "short" => ((double)short.MinValue, (double)short.MaxValue),
            "ushort" => ((double)ushort.MinValue, (double)ushort.MaxValue),
            "int" => ((double)int.MinValue, (double)int.MaxValue),
            "uint" => ((double)uint.MinValue, (double)uint.MaxValue),
            "long" => ((double)long.MinValue, (double)long.MaxValue),
            "ulong" => (0d, (double)ulong.MaxValue),
            _ => (double.NaN, double.NaN),
        };
        if (!double.IsNaN(bounds.Item1) && (!double.IsNaN(metadata.Min) && metadata.Min < bounds.Item1 || !double.IsNaN(metadata.Max) && metadata.Max > bounds.Item2))
            AddError(diagnostics, "metadata.structured.invalid-editor", path, "编辑器范围超出 CLR 数值类型范围。");
        if (!double.IsNaN(metadata.Min) && !double.IsNaN(metadata.Max) && metadata.Min > metadata.Max)
            AddError(diagnostics, "metadata.structured.invalid-editor", path, "min 不能大于 max。");
        if (!double.IsNaN(metadata.Step) && metadata.Step <= 0) AddError(diagnostics, "metadata.structured.invalid-editor", path, "step 必须大于零。");
        if ((!double.IsNaN(metadata.Min) && number < metadata.Min) || (!double.IsNaN(metadata.Max) && number > metadata.Max))
            AddError(diagnostics, "metadata.structured.invalid-default", path, "默认值超出声明的范围。");
        return !HasError(diagnostics, path);
    }

    private static bool ValidateNestedMetadata(FieldMetadata metadata, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        if (metadata.Editor != EditorKind.Auto || metadata.ReadOnly || metadata.Integer || HasRange(metadata) || metadata.Reference is not null || metadata.ReferenceKind is not null || metadata.ReferenceTargetJson is not null || metadata.AllowMissingReference)
            AddError(diagnostics, "metadata.structured.invalid-editor", path, "对象和集合字段不能声明标量编辑器元数据。");
        return !HasError(diagnostics, path);
    }

    private static bool HasRange(FieldMetadata metadata) => metadata.Integer || !double.IsNaN(metadata.Min) || !double.IsNaN(metadata.Max) || !double.IsNaN(metadata.Step);

    private static void AddEditorAndReference(JsonObject result, FieldMetadata metadata, string valueType, bool inferredInteger, JsonArray? options, string path, ICollection<MetadataDiagnostic> diagnostics, bool includeFieldMetadata)
    {
        if (!includeFieldMetadata && !(valueType == "number" && metadata.Editor == EditorKind.Auto)) return;
        if (metadata.Reference is not null && metadata.Editor is not (EditorKind.Auto or EditorKind.Reference))
            AddError(diagnostics, "metadata.structured.invalid-reference", path, "引用字段只能使用 Auto 或 Reference editor。");
        if (metadata.Reference is null && metadata.Editor == EditorKind.Reference)
            AddError(diagnostics, "metadata.structured.invalid-reference", path, "Reference editor 需要引用元数据。");
        var kind = metadata.Reference is not null ? "reference" : metadata.Editor switch
        {
            EditorKind.Auto when valueType == "number" => "number",
            EditorKind.Auto when metadata.ReadOnly && valueType == "string" => "text",
            EditorKind.Auto when metadata.ReadOnly && valueType == "boolean" => "checkbox",
            EditorKind.Auto => string.Empty,
            _ => EditorName(metadata.Editor),
        };
        if (metadata.Editor == EditorKind.Select && options is null)
            AddError(diagnostics, "metadata.structured.invalid-editor", path, "Select editor 需要枚举或选项。");
        if (string.IsNullOrEmpty(kind)) return;
        if (kind is "text" or "multiline" or "color" && valueType != "string" || kind == "checkbox" && valueType != "boolean" || kind == "number" && valueType != "number" || kind == "reference" && valueType is not ("string" or "number"))
            AddError(diagnostics, "metadata.structured.invalid-editor", path, $"Editor '{kind}' 与 {valueType} 不兼容。");
        var editor = new JsonObject { ["kind"] = kind, ["readOnly"] = metadata.ReadOnly, ["integer"] = metadata.Integer || inferredInteger };
        if (!double.IsNaN(metadata.Min)) editor["min"] = NumberNode(metadata.Min);
        if (!double.IsNaN(metadata.Max)) editor["max"] = NumberNode(metadata.Max);
        if (!double.IsNaN(metadata.Step)) editor["step"] = NumberNode(metadata.Step);
        if (options is not null) editor["options"] = options;
        result["editor"] = editor;
        if (metadata.Reference is not null)
        {
            var reference = new JsonObject { ["kind"] = metadata.Reference.Kind, ["target"] = Canonicalize(metadata.Reference.Target) };
            if (metadata.Reference.AllowMissing) reference["allowMissing"] = true;
            result["reference"] = reference;
        }
    }

    private static JsonNode NumberNode(double value) => value >= long.MinValue && value <= long.MaxValue && Math.Truncate(value) == value ? JsonValue.Create((long)value)! : JsonValue.Create(value)!;

    private static string EditorName(EditorKind editor) => editor switch
    {
        EditorKind.Auto => "auto", EditorKind.Text => "text", EditorKind.Multiline => "multiline", EditorKind.Number => "number",
        EditorKind.Checkbox => "checkbox", EditorKind.Select => "select", EditorKind.Color => "color", EditorKind.Reference => "reference", EditorKind.Json => "json", _ => "auto",
    };

    private static bool ValidateValueAgainstDefinition(JsonNode? value, JsonObject definition, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        var valueType = definition["valueType"]?.GetValue<string>();
        var valid = valueType switch
        {
            "string" => value is JsonValue stringValue && stringValue.TryGetValue<string>(out _),
            "boolean" => value is JsonValue boolValue && boolValue.TryGetValue<bool>(out _),
            "number" => value is JsonValue numberValue && TryGetNumber(numberValue, out var number) && double.IsFinite(number),
            "json" => ValidateJson(value, path, diagnostics),
            "object" => value is JsonObject objectValue && ValidateObjectDefault(objectValue, definition["fields"] as JsonArray, path, diagnostics),
            "array" => value is JsonArray arrayValue && ValidateArrayDefault(arrayValue, definition["item"] as JsonObject, path, diagnostics),
            _ => false,
        };
        if (!valid) AddError(diagnostics, "metadata.structured.invalid-default", path, $"默认值与 valueType '{valueType}' 不匹配。");
        return valid;
    }

    private static bool ValidateObjectDefault(JsonObject value, JsonArray? fields, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        if (fields is null) return false;
        var definitions = fields.OfType<JsonObject>().ToDictionary(field => field["id"]!.GetValue<string>(), StringComparer.Ordinal);
        foreach (var property in value)
        {
            if (!definitions.TryGetValue(property.Key, out var definition)) { AddError(diagnostics, "metadata.structured.invalid-default", path + "." + property.Key, "对象默认值包含未知字段。"); return false; }
            if (!ValidateValueAgainstDefinition(property.Value, definition, path + "." + property.Key, diagnostics)) return false;
        }
        foreach (var definition in definitions.Keys)
            if (!value.ContainsKey(definition)) { AddError(diagnostics, "metadata.structured.invalid-default", path + "." + definition, "对象默认值缺少字段。"); return false; }
        return true;
    }

    private static bool ValidateArrayDefault(JsonArray value, JsonObject? item, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        if (item is null) return false;
        foreach (var element in value)
            if (!ValidateValueAgainstDefinition(element, item, path + "[]", diagnostics)) return false;
        return true;
    }

    private static bool ValidateJson(JsonNode? value, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        if (value is JsonValue scalar)
        {
            if (scalar.TryGetValue<double>(out var number) && !double.IsFinite(number)) { AddError(diagnostics, "metadata.structured.invalid-json", path, "JSON 不能包含非有限数。"); return false; }
            return true;
        }
        if (value is JsonArray array) return array.All(item => ValidateJson(item, path, diagnostics));
        if (value is JsonObject obj) return obj.All(item => ValidateJson(item.Value, path, diagnostics));
        return true;
    }

    private static bool TryGetNumber(JsonValue value, out double number)
    {
        if (value.TryGetValue<double>(out number)) return true;
        if (value.TryGetValue<float>(out var single)) { number = single; return true; }
        if (value.TryGetValue<decimal>(out var decimalValue)) { number = (double)decimalValue; return true; }
        if (value.TryGetValue<int>(out var integer32)) { number = integer32; return true; }
        if (value.TryGetValue<uint>(out var unsigned32)) { number = unsigned32; return true; }
        if (value.TryGetValue<long>(out var integer)) { number = integer; return true; }
        if (value.TryGetValue<ulong>(out var unsigned64)) { number = unsigned64; return true; }
        number = 0; return false;
    }

    private static JsonNode? NormalizeNumber(double number, bool integral) => integral ? JsonValue.Create((long)number) : JsonValue.Create(number);

    private static JsonObject SyntheticField(string id, string title, JsonObject definition) => new JsonObject
    {
        ["id"] = id, ["title"] = title, ["aliases"] = new JsonArray(),
        ["valueType"] = definition["valueType"]?.DeepClone(), ["defaultValue"] = definition["defaultValue"]?.DeepClone(),
        ["dataTypeId"] = definition["dataTypeId"]?.DeepClone(), ["editor"] = definition["editor"]?.DeepClone(),
        ["reference"] = definition["reference"]?.DeepClone(), ["fields"] = definition["fields"]?.DeepClone(), ["item"] = definition["item"]?.DeepClone(),
    };

    private static JsonNode BuildObjectDefault(JsonArray fields)
    {
        var result = new JsonObject();
        foreach (var field in fields.OfType<JsonObject>()) result[field["id"]!.GetValue<string>()] = field["defaultValue"]?.DeepClone();
        return result;
    }

    private static JsonNode Canonicalize(JsonNode value)
    {
        if (value is JsonObject obj)
        {
            var result = new JsonObject();
            foreach (var pair in obj.OrderBy(pair => pair.Key, StringComparer.Ordinal)) result[pair.Key] = pair.Value is null ? null : Canonicalize(pair.Value);
            return result;
        }
        if (value is JsonArray array) return new JsonArray(array.Select(item => item is null ? null : Canonicalize(item)).ToArray());
        return value.DeepClone();
    }

    private static string PrimitiveType(string typeName) => typeName switch
    {
        "System.String" => "string", "System.Boolean" => "bool", "System.Byte" => "byte", "System.SByte" => "sbyte",
        "System.Int16" => "short", "System.UInt16" => "ushort", "System.Int32" => "int", "System.UInt32" => "uint",
        "System.Int64" => "long", "System.UInt64" => "ulong", "System.Single" => "float", "System.Double" => "double",
        "System.Decimal" => "decimal", "System.Char" => "char", _ => typeName,
    };

    private static bool IsNumber(string primitive) => primitive is "byte" or "sbyte" or "short" or "ushort" or "int" or "uint" or "long" or "ulong" or "float" or "double" or "decimal";
    private static bool IsIntegral(string primitive) => primitive is "byte" or "sbyte" or "short" or "ushort" or "int" or "uint" or "long" or "ulong";

    private static bool ValidateIdentifier(string value, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        if (!IdentifierPattern.IsMatch(value)) { AddError(diagnostics, "metadata.structured.invalid-identifier", path, "标识符不符合约束。"); return false; }
        return true;
    }

    private static string[] NormalizeAliases(string[] aliases, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        var result = aliases.Distinct(StringComparer.Ordinal).OrderBy(value => value, StringComparer.Ordinal).ToArray();
        foreach (var alias in aliases) ValidateIdentifier(alias, diagnostics, path);
        if (result.Length != aliases.Length) AddError(diagnostics, "metadata.structured.identity-conflict", path, "alias 不能重复。");
        return result;
    }

    private static bool AddIdentities(HashSet<string> identities, string id, IEnumerable<string> aliases, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        var ok = identities.Add(id);
        foreach (var alias in aliases) if (!identities.Add(alias)) { AddError(diagnostics, "metadata.structured.identity-conflict", path, $"标识符 '{alias}' 重复。"); ok = false; }
        if (!ok) AddError(diagnostics, "metadata.structured.identity-conflict", path, $"标识符 '{id}' 重复。");
        return ok;
    }

    private static bool HasError(IEnumerable<MetadataDiagnostic> diagnostics, string path) => diagnostics.Any(diagnostic => diagnostic.Severity == MetadataDiagnosticSeverity.Error && diagnostic.Path.StartsWith(path, StringComparison.Ordinal));
    private static void AddError(ICollection<MetadataDiagnostic> diagnostics, string code, string path, string message) => diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, code, path, message));

    private sealed record CatalogRequest(string Id, string Title, string Output, IReadOnlyList<DocumentTypeBinding> DocumentTypes, IReadOnlyList<string> SourceIds, bool BindingSpecified = false);
    private sealed record DocumentTypeBinding(string Id, string Editor, string? ConfigTypeId, IReadOnlyList<string> CatalogIds);
    private sealed record CatalogAttributeData(string? Id, string? Title, string AssemblyName = "", string SourcePath = "");
    private sealed record ConfigAttributeData(string CatalogId, string Id, string Title, string[] Aliases, string? Description);
    private sealed record ReferenceMetadata(string Kind, JsonObject Target, bool AllowMissing);
    private sealed record FieldMetadata(
        string Id,
        string Title,
        string[] Aliases = null!,
        string? Description = null,
        int Order = 0,
        string? DataTypeId = null,
        string? DefaultJson = null,
        EditorKind Editor = EditorKind.Auto,
        bool ReadOnly = false,
        bool Integer = false,
        double Min = double.NaN,
        double Max = double.NaN,
        double Step = double.NaN,
        string? ReferenceKind = null,
        string? ReferenceTargetJson = null,
        bool AllowMissingReference = false,
        ReferenceMetadata? Reference = null)
    {
        public static FieldMetadata Nested { get; } = new("", "", Array.Empty<string>());
    }

    private enum EditorKind { Auto, Text, Multiline, Number, Checkbox, Select, Color, Reference, Json }
}
