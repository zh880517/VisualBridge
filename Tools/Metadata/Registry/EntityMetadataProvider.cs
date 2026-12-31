using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using VisualBridge.Metadata.Abstractions;
using VisualBridge.Metadata.Output;

namespace VisualBridge.Metadata.Registry;

/// <summary>从统一 C# 模型生成 Entity Catalog V1。</summary>
public sealed class EntityMetadataProvider : IVisualBridgeMetadataProvider
{
    private const string ProviderIdValue = "visualbridge.entity";
    private const string ModuleIdValue = "visualbridge.entity";
    private const string FormatIdValue = "visualbridge.entity.catalog";
    private const string SchemaIdValue = "https://visualbridge.dev/schema/visualbridge-entity-catalog.schema.json";
    private const string CatalogAttribute = "VisualBridge.Runtime.VisualBridgeEntityCatalogAttribute";
    private const string GroupAttribute = "VisualBridge.Runtime.VisualBridgeEntityComponentGroupAttribute";
    private const string EntityAttribute = "VisualBridge.Runtime.VisualBridgeEntityTypeAttribute";
    private const string ComponentAttribute = "VisualBridge.Runtime.VisualBridgeEntityComponentAttribute";
    private const string FieldAttribute = "VisualBridge.Runtime.VisualBridgeFieldAttribute";
    private const string ReferenceAttribute = "VisualBridge.Runtime.VisualBridgeReferenceAttribute";
    private static readonly Regex IdentifierPattern = new("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", RegexOptions.CultureInvariant | RegexOptions.Compiled);

    public MetadataProviderDescriptor Descriptor { get; } = new(
        ProviderIdValue,
        ModuleIdValue,
        MetadataVersion.CurrentApiVersion,
        new MetadataVersion(1, 0, 0),
        new[] { new MetadataFormatDescriptor(FormatIdValue, 1, SchemaIdValue) },
        new HashSet<string>(new[] { CatalogAttribute, GroupAttribute, EntityAttribute, ComponentAttribute, FieldAttribute, ReferenceAttribute }, StringComparer.Ordinal));

    public MetadataProviderPlan Build(MetadataProviderContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var diagnostics = new List<MetadataDiagnostic>();
        try
        {
            context.CancellationToken.ThrowIfCancellationRequested();
            var models = context.Types ?? Array.Empty<CSharpTypeModel>();
            var typeByName = models.ToDictionary(model => model.FullName, StringComparer.Ordinal);
            var requests = ReadCatalogRequests(context.Options, context.Assemblies, models, diagnostics);
            if (requests.Count == 0)
                AddError(diagnostics, "metadata.entity.catalog-empty", "catalogs", "没有可生成的 Entity Catalog。");

            var artifacts = new List<MetadataArtifactPlan>();
            foreach (var request in requests.OrderBy(value => value.Output, StringComparer.Ordinal))
            {
                context.CancellationToken.ThrowIfCancellationRequested();
                var catalog = BuildCatalog(context, request, models, typeByName, diagnostics);
                if (catalog is null) continue;
                artifacts.Add(new MetadataArtifactPlan(
                    MetadataOutputPlanner.NormalizeRelativePath(request.Output),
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
            AddError(diagnostics, "metadata.cancelled", string.Empty, "Entity Provider 构建已取消。");
            return new MetadataProviderPlan(Array.Empty<MetadataArtifactPlan>(), diagnostics);
        }
        catch (Exception error)
        {
            AddError(diagnostics, "metadata.entity.failed", string.Empty, error.Message);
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
        if (!ValidateIdentifier(request.Id, diagnostics, request.Id + ".id")) return null;
        if (string.IsNullOrWhiteSpace(request.Title))
        {
            AddError(diagnostics, "metadata.entity.invalid-string", request.Id + ".title", "Catalog 标题不能为空。");
            return null;
        }

        var catalogAttributes = context.Assemblies
            .SelectMany(assembly => (assembly.Attributes ?? Array.Empty<CSharpAttributeData>()).Where(attribute => IsAttribute(attribute, CatalogAttribute)).Select(attribute => (Assembly: assembly, Attribute: attribute)))
            .Where(value => string.Equals(StringValue(value.Attribute.ConstructorArguments.ElementAtOrDefault(0)), request.Id, StringComparison.Ordinal))
            .ToArray();
        if (catalogAttributes.Length == 0)
        {
            AddError(diagnostics, "metadata.entity.catalog-missing", request.Id, $"没有程序集声明 Entity Catalog '{request.Id}'。");
            return null;
        }
        foreach (var duplicate in catalogAttributes.GroupBy(value => value.Assembly.RelativePath, StringComparer.Ordinal).Where(group => group.Count() > 1))
            AddError(diagnostics, "metadata.entity.metadata-duplicate", duplicate.Key, $"程序集重复声明 Entity Catalog '{request.Id}'。");
        var titles = catalogAttributes.Select(value => StringValue(value.Attribute.ConstructorArguments.ElementAtOrDefault(1))).Where(value => !string.IsNullOrWhiteSpace(value)).Distinct(StringComparer.Ordinal).ToArray();
        if (titles.Length != 1)
        {
            AddError(diagnostics, "metadata.entity.catalog-conflict", request.Id, "同一 Catalog ID 的程序集标题不一致或为空。");
            return null;
        }
        if (!string.Equals(titles[0], request.Title, StringComparison.Ordinal))
        {
            AddError(diagnostics, "metadata.entity.title-mismatch", request.Id, "Manifest Catalog 标题与程序集 Attribute 不一致。");
            return null;
        }

        var groupIdentities = new HashSet<string>(StringComparer.Ordinal);
        var groups = new List<JsonObject>();
        foreach (var value in context.Assemblies
            .SelectMany(assembly => (assembly.Attributes ?? Array.Empty<CSharpAttributeData>()).Where(attribute => IsAttribute(attribute, GroupAttribute)).Select(attribute => (Assembly: assembly, Attribute: attribute)))
            .Where(value => string.Equals(StringValue(value.Attribute.ConstructorArguments.ElementAtOrDefault(0)), request.Id, StringComparison.Ordinal))
            .OrderBy(value => value.Assembly.RelativePath, StringComparer.Ordinal))
        {
            var path = value.Assembly.RelativePath + "::" + GroupAttribute;
            var id = StringValue(value.Attribute.ConstructorArguments.ElementAtOrDefault(1));
            var title = StringValue(value.Attribute.ConstructorArguments.ElementAtOrDefault(2));
            if (!ValidateIdentifier(id, diagnostics, path + ".id")) continue;
            if (string.IsNullOrWhiteSpace(title))
            {
                AddError(diagnostics, "metadata.entity.invalid-string", path + ".title", "组件组标题不能为空。");
                continue;
            }
            var aliases = NormalizeAliases(ReadAliases(value.Attribute, diagnostics, path), diagnostics, path + ".aliases");
            if (!AddIdentities(groupIdentities, id!, aliases, diagnostics, path)) continue;
            groups.Add(new JsonObject
            {
                ["id"] = id,
                ["title"] = title,
                ["aliases"] = ToStringArray(aliases),
            });
        }

        var entityIdentities = new HashSet<string>(StringComparer.Ordinal);
        var componentIdentities = new HashSet<string>(StringComparer.Ordinal);
        var entityTypes = new List<JsonObject>();
        var componentTypes = new List<JsonObject>();
        var sourceEntities = new List<JsonObject>();
        var sourceComponents = new List<JsonObject>();
        var fieldBuilder = new StructuredMetadataProvider();

        foreach (var model in models.OrderBy(value => value.FullName, StringComparer.Ordinal))
        {
            var entityAttributes = model.Attributes.Where(attribute => IsAttribute(attribute, EntityAttribute)).ToArray();
            var componentAttributes = model.Attributes.Where(attribute => IsAttribute(attribute, ComponentAttribute)).ToArray();
            if (entityAttributes.Length == 0 && componentAttributes.Length == 0) continue;
            var path = model.SourcePath;
            if (entityAttributes.Length > 1 || componentAttributes.Length > 1)
            {
                AddError(diagnostics, "metadata.entity.metadata-duplicate", path, "类型不能重复声明同一种 Entity metadata Attribute。");
                continue;
            }
            if (entityAttributes.Length > 0 && componentAttributes.Length > 0)
            {
                AddError(diagnostics, "metadata.entity.metadata-conflict", path, "类型不能同时声明 EntityType 和 EntityComponent Attribute。");
                continue;
            }
            var attribute = entityAttributes.Length == 1 ? entityAttributes[0] : componentAttributes[0];
            var metadataCatalogId = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0));
            if (!string.Equals(metadataCatalogId, request.Id, StringComparison.Ordinal)) continue;
            if (model.IsAbstract || model.Kind == CSharpTypeKind.Enum)
            {
                AddError(diagnostics, "metadata.entity.type-unsupported", path, "Entity 类型和 Component 类型不能是 abstract 或 enum。");
                continue;
            }

            var properties = fieldBuilder.BuildSharedProperties(model, typeByName, diagnostics, path);
            if (properties is null) continue;
            if (entityAttributes.Length == 1)
            {
                var metadata = ReadEntityMetadata(attribute, diagnostics, path);
                if (metadata is null) continue;
                if (!ValidateIdentifier(metadata.Id, diagnostics, path + ".id") || string.IsNullOrWhiteSpace(metadata.Title))
                {
                    if (string.IsNullOrWhiteSpace(metadata.Title)) AddError(diagnostics, "metadata.entity.invalid-string", path + ".title", "Entity Type 标题不能为空。");
                    continue;
                }
                var aliases = NormalizeAliases(metadata.Aliases, diagnostics, path + ".aliases");
                if (!AddIdentities(entityIdentities, metadata.Id, aliases, diagnostics, path)) continue;
                var allowedGroups = NormalizeIdentifiers(metadata.AllowedGroups, diagnostics, path + ".allowedComponentGroupIds");
                if (allowedGroups.Any(group => !groupIdentities.Contains(group)))
                {
                    foreach (var group in allowedGroups.Where(group => !groupIdentities.Contains(group)))
                        AddError(diagnostics, "metadata.entity.unknown-group", path + ".allowedComponentGroupIds", $"Unknown component group '{group}'.");
                    continue;
                }
                var node = new JsonObject
                {
                    ["id"] = metadata.Id,
                    ["title"] = metadata.Title,
                    ["aliases"] = ToStringArray(aliases),
                    ["allowedComponentGroupIds"] = ToStringArray(allowedGroups.OrderBy(value => value, StringComparer.Ordinal)),
                    ["properties"] = properties,
                };
                if (metadata.Description is not null)
                {
                    if (string.IsNullOrWhiteSpace(metadata.Description)) AddError(diagnostics, "metadata.entity.invalid-string", path + ".description", "Entity Type 描述不能为空。");
                    else node["description"] = metadata.Description;
                }
                entityTypes.Add(node);
                sourceEntities.Add(new JsonObject { ["typeName"] = model.FullName, ["entityType"] = node.DeepClone() });
            }
            else
            {
                var metadata = ReadComponentMetadata(attribute, diagnostics, path);
                if (metadata is null) continue;
                if (!ValidateIdentifier(metadata.Id, diagnostics, path + ".id") || string.IsNullOrWhiteSpace(metadata.Title))
                {
                    if (string.IsNullOrWhiteSpace(metadata.Title)) AddError(diagnostics, "metadata.entity.invalid-string", path + ".title", "Component Type 标题不能为空。");
                    continue;
                }
                var aliases = NormalizeAliases(metadata.Aliases, diagnostics, path + ".aliases");
                if (!AddIdentities(componentIdentities, metadata.Id, aliases, diagnostics, path)) continue;
                if (!ValidateIdentifier(metadata.GroupId, diagnostics, path + ".groupId") || !groupIdentities.Contains(metadata.GroupId))
                {
                    if (metadata.GroupId is not null && !groupIdentities.Contains(metadata.GroupId)) AddError(diagnostics, "metadata.entity.unknown-group", path + ".groupId", $"Unknown component group '{metadata.GroupId}'.");
                    continue;
                }
                var menuPath = NormalizeMenuPath(metadata.MenuPath, diagnostics, path + ".menuPath");
                var node = new JsonObject
                {
                    ["id"] = metadata.Id,
                    ["title"] = metadata.Title,
                    ["aliases"] = ToStringArray(aliases),
                    ["groupId"] = metadata.GroupId,
                    ["menuPath"] = ToStringArray(menuPath),
                    ["source"] = new JsonObject { ["providerId"] = ProviderIdValue, ["typeName"] = model.FullName },
                    ["properties"] = properties,
                };
                if (metadata.Description is not null)
                {
                    if (string.IsNullOrWhiteSpace(metadata.Description)) AddError(diagnostics, "metadata.entity.invalid-string", path + ".description", "Component Type 描述不能为空。");
                    else node["description"] = metadata.Description;
                }
                componentTypes.Add(node);
                sourceComponents.Add(new JsonObject { ["typeName"] = model.FullName, ["componentType"] = node.DeepClone() });
            }
        }

        if (entityTypes.Count == 0 && componentTypes.Count == 0)
        {
            AddError(diagnostics, "metadata.entity.catalog-empty", request.Id, "Catalog 没有绑定的 Entity Type 或 Component Type。");
            return null;
        }

        ValidateBindings(request, entityTypes, componentTypes, diagnostics);
        if (diagnostics.Any(diagnostic => diagnostic.Severity == MetadataDiagnosticSeverity.Error)) return null;

        groups.Sort((left, right) => StringComparer.Ordinal.Compare(left["id"]?.GetValue<string>(), right["id"]?.GetValue<string>()));
        entityTypes.Sort((left, right) => StringComparer.Ordinal.Compare(left["id"]?.GetValue<string>(), right["id"]?.GetValue<string>()));
        componentTypes.Sort((left, right) => StringComparer.Ordinal.Compare(left["id"]?.GetValue<string>(), right["id"]?.GetValue<string>()));
        sourceEntities.Sort((left, right) => StringComparer.Ordinal.Compare(left["entityType"]?["id"]?.GetValue<string>(), right["entityType"]?["id"]?.GetValue<string>()));
        sourceComponents.Sort((left, right) => StringComparer.Ordinal.Compare(left["componentType"]?["id"]?.GetValue<string>(), right["componentType"]?["id"]?.GetValue<string>()));
        var snapshot = new JsonObject
        {
            ["formatVersion"] = 1,
            ["providerId"] = ProviderIdValue,
            ["catalogId"] = request.Id,
            ["title"] = request.Title,
            ["componentGroups"] = new JsonArray(groups.Select(value => value.DeepClone()).ToArray()),
            ["entityTypes"] = new JsonArray(sourceEntities.Select(value => value.DeepClone()).ToArray()),
            ["componentTypes"] = new JsonArray(sourceComponents.Select(value => value.DeepClone()).ToArray()),
        };
        var sourceHash = MetadataOutputPlanner.ComputeSemanticSourceHash(snapshot).Replace("sha256:", string.Empty, StringComparison.Ordinal);
        var result = new JsonObject
        {
            ["formatVersion"] = 1,
            ["catalogId"] = request.Id,
            ["title"] = request.Title,
            ["source"] = new JsonObject { ["status"] = "current", ["providerId"] = ProviderIdValue, ["sourceHash"] = sourceHash },
            ["componentGroups"] = new JsonArray(groups.Cast<JsonNode?>().ToArray()),
            ["entityTypes"] = new JsonArray(entityTypes.Cast<JsonNode?>().ToArray()),
            ["componentTypes"] = new JsonArray(componentTypes.Cast<JsonNode?>().ToArray()),
        };
        try
        {
            EntityCatalogValidator.Validate(result);
        }
        catch (InvalidOperationException error)
        {
            AddError(diagnostics, "metadata.entity.catalog-invalid", request.Id, error.Message);
            return null;
        }
        return result;
    }

    private static void ValidateBindings(CatalogRequest request, IReadOnlyList<JsonObject> entities, IReadOnlyList<JsonObject> components, ICollection<MetadataDiagnostic> diagnostics)
    {
        if (!request.BindingSpecified) return;
        if (request.DocumentTypes.Count == 0)
        {
            foreach (var entity in entities) AddError(diagnostics, "metadata.entity.document-type-missing", entity["id"]!.GetValue<string>(), $"Entity Type '{entity["id"]!.GetValue<string>()}' 没有 Entity Document Type 绑定。");
            foreach (var component in components) AddError(diagnostics, "metadata.entity.document-type-missing", component["id"]!.GetValue<string>(), $"Component Type '{component["id"]!.GetValue<string>()}' 没有 Entity Document Type 绑定。");
            return;
        }
        var entityIndex = BuildIdentityIndex(entities);
        var componentIndex = BuildIdentityIndex(components);
        var entityCounts = entities.ToDictionary(value => value["id"]!.GetValue<string>(), _ => 0, StringComparer.Ordinal);
        var componentCounts = components.ToDictionary(value => value["id"]!.GetValue<string>(), _ => 0, StringComparer.Ordinal);
        var hasExplicitTypeBinding = false;
        foreach (var documentType in request.DocumentTypes)
        {
            if (!string.Equals(documentType.Editor, "entity", StringComparison.Ordinal) || !documentType.CatalogIds.Contains(request.Id, StringComparer.Ordinal)) continue;
            var explicitEntities = documentType.EntityTypeIds;
            var explicitComponents = documentType.ComponentTypeIds;
            if (explicitEntities.Count > 0 || explicitComponents.Count > 0) hasExplicitTypeBinding = true;
            if (explicitEntities.Count == 0 && explicitComponents.Count == 0 && !string.IsNullOrWhiteSpace(documentType.TypeId))
            {
                if (entityIndex.ContainsKey(documentType.TypeId!)) explicitEntities = new[] { documentType.TypeId! };
                else if (componentIndex.ContainsKey(documentType.TypeId!)) explicitComponents = new[] { documentType.TypeId! };
                else AddError(diagnostics, "metadata.entity.document-type-unbound", documentType.Id, $"Document Type '{documentType.Id}' 未绑定到 Entity 或 Component Type。");
            }
            foreach (var identity in explicitEntities)
            {
                if (!entityIndex.TryGetValue(identity, out var id)) AddError(diagnostics, "metadata.entity.document-type-unbound", documentType.Id, $"Document Type '{documentType.Id}' 未绑定到 Entity Type '{identity}'。");
                else entityCounts[id]++;
            }
            foreach (var identity in explicitComponents)
            {
                if (!componentIndex.TryGetValue(identity, out var id)) AddError(diagnostics, "metadata.entity.document-type-unbound", documentType.Id, $"Document Type '{documentType.Id}' 未绑定到 Component Type '{identity}'。");
                else componentCounts[id]++;
            }
        }
        if (!hasExplicitTypeBinding) return;
        foreach (var pair in entityCounts)
        {
            if (pair.Value == 0) AddError(diagnostics, "metadata.entity.document-type-missing", pair.Key, $"Entity Type '{pair.Key}' 没有唯一 Entity Document Type 绑定。");
            if (pair.Value > 1) AddError(diagnostics, "metadata.entity.document-type-ambiguous", pair.Key, $"Entity Type '{pair.Key}' 被多个 Entity Document Type 绑定。");
        }
        foreach (var pair in componentCounts)
        {
            if (pair.Value == 0) AddError(diagnostics, "metadata.entity.document-type-missing", pair.Key, $"Component Type '{pair.Key}' 没有唯一 Entity Document Type 绑定。");
            if (pair.Value > 1) AddError(diagnostics, "metadata.entity.document-type-ambiguous", pair.Key, $"Component Type '{pair.Key}' 被多个 Entity Document Type 绑定。");
        }
    }

    private static Dictionary<string, string> BuildIdentityIndex(IEnumerable<JsonObject> values)
    {
        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var value in values)
        {
            var id = value["id"]!.GetValue<string>();
            result[id] = id;
            if (value["aliases"] is JsonArray aliases)
                foreach (var alias in aliases.Select(item => item!.GetValue<string>())) result[alias] = id;
        }
        return result;
    }

    private static IReadOnlyList<string> CollectSourceIds(MetadataProviderContext context, CatalogRequest request, IReadOnlyList<CSharpTypeModel> models)
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var assembly in context.Assemblies)
        {
            var attributes = assembly.Attributes ?? Array.Empty<CSharpAttributeData>();
            if (attributes.Any(attribute => IsAttribute(attribute, CatalogAttribute) && string.Equals(StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)), request.Id, StringComparison.Ordinal))
                || attributes.Any(attribute => IsAttribute(attribute, GroupAttribute) && string.Equals(StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)), request.Id, StringComparison.Ordinal)))
                ids.Add(assembly.RelativePath);
        }
        var typeByName = models.ToDictionary(model => model.FullName, StringComparer.Ordinal);
        var pending = new Queue<CSharpTypeModel>(models.Where(model => model.Attributes.Any(attribute =>
            (IsAttribute(attribute, EntityAttribute) || IsAttribute(attribute, ComponentAttribute))
            && string.Equals(StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)), request.Id, StringComparison.Ordinal))));
        var visited = new HashSet<string>(StringComparer.Ordinal);
        while (pending.Count > 0)
        {
            var model = pending.Dequeue();
            if (!visited.Add(model.FullName)) continue;
            ids.Add(model.SourcePath);
            foreach (var field in model.Fields.Where(field => field.Attributes.Any(attribute => IsAttribute(attribute, FieldAttribute))))
            {
                ids.Add(field.SourcePath);
                foreach (var typeName in ReferencedTypeNames(field.TypeReference))
                    if (typeByName.TryGetValue(typeName, out var referenced)) pending.Enqueue(referenced);
            }
        }
        return ids.OrderBy(value => value, StringComparer.Ordinal).ToArray();
    }

    private static IEnumerable<string> ReferencedTypeNames(CSharpTypeReferenceModel? reference)
    {
        if (reference is null) yield break;
        if (reference.Kind is CSharpTypeReferenceKind.Named && !string.IsNullOrWhiteSpace(reference.TypeName)) yield return reference.TypeName;
        foreach (var argument in reference.GenericArguments)
            foreach (var typeName in ReferencedTypeNames(argument)) yield return typeName;
        foreach (var nested in new[] { reference.Element, reference.Key, reference.Value })
            foreach (var typeName in ReferencedTypeNames(nested)) yield return typeName;
    }

    private static IReadOnlyList<CatalogRequest> ReadCatalogRequests(IReadOnlyDictionary<string, JsonElement> options, IReadOnlyList<CSharpAssemblySnapshot> assemblies, IReadOnlyList<CSharpTypeModel> models, ICollection<MetadataDiagnostic> diagnostics)
    {
        var requests = new List<CatalogRequest>();
        if (options.TryGetValue("catalogs", out var catalogs) && catalogs.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in catalogs.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object)
                {
                    AddError(diagnostics, "metadata.entity.options-invalid", "catalogs", "catalog 配置必须是对象。");
                    continue;
                }
                var id = StringProperty(item, "id") ?? StringProperty(item, "catalogId");
                var title = StringProperty(item, "title");
                var output = StringProperty(item, "output") ?? StringProperty(item, "outputPath");
                if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(title) || string.IsNullOrWhiteSpace(output))
                {
                    AddError(diagnostics, "metadata.entity.options-invalid", "catalogs", "catalog 配置需要 id、title 和 output。");
                    continue;
                }
                if (!output.EndsWith(".vbentitycatalog", StringComparison.Ordinal))
                {
                    AddError(diagnostics, "metadata.entity.output-extension", output, "Entity Catalog 输出必须使用 .vbentitycatalog 扩展名。");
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
                var resolvedOutput = output ?? id + ".vbentitycatalog";
                if (!resolvedOutput.EndsWith(".vbentitycatalog", StringComparison.Ordinal)) AddError(diagnostics, "metadata.entity.output-extension", resolvedOutput, "Entity Catalog 输出必须使用 .vbentitycatalog 扩展名。");
                else requests.Add(new CatalogRequest(id!, title!, resolvedOutput, options.TryGetValue("documentTypes", out var documentTypes) ? ReadDocumentTypes(documentTypes) : Array.Empty<DocumentTypeBinding>(), Array.Empty<string>(), options.ContainsKey("documentTypes")));
            }
            else
            {
                var discovered = assemblies.SelectMany(assembly => (assembly.Attributes ?? Array.Empty<CSharpAttributeData>()).Where(attribute => IsAttribute(attribute, CatalogAttribute)))
                    .Concat(models.SelectMany(model => model.Attributes.Where(attribute => IsAttribute(attribute, CatalogAttribute))))
                    .Select(attribute => (Id: StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)), Title: StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1))))
                    .Where(value => !string.IsNullOrWhiteSpace(value.Id))
                    .GroupBy(value => value.Id, StringComparer.Ordinal)
                    .Select(group => group.First())
                    .OrderBy(value => value.Id, StringComparer.Ordinal);
                foreach (var catalog in discovered) requests.Add(new CatalogRequest(catalog.Id!, catalog.Title ?? catalog.Id!, catalog.Id! + ".vbentitycatalog", Array.Empty<DocumentTypeBinding>(), Array.Empty<string>(), false));
            }
        }
        foreach (var duplicate in requests.GroupBy(value => value.Output, StringComparer.Ordinal).Where(group => group.Count() > 1)) AddError(diagnostics, "metadata.entity.duplicate-output", duplicate.Key, "多个 Entity Catalog 使用了同一输出路径。");
        foreach (var duplicate in requests.GroupBy(value => value.Id, StringComparer.Ordinal).Where(group => group.Count() > 1)) AddError(diagnostics, "metadata.entity.duplicate-catalog", duplicate.Key, "同一 Catalog ID 不能绑定多个输出。");
        return requests;
    }

    private static IReadOnlyList<DocumentTypeBinding> ReadDocumentTypes(JsonElement value)
    {
        if (value.ValueKind != JsonValueKind.Array) return Array.Empty<DocumentTypeBinding>();
        return value.EnumerateArray().Where(item => item.ValueKind == JsonValueKind.Object).Select(item =>
        {
            var id = StringProperty(item, "id") ?? string.Empty;
            var editor = StringProperty(item, "editor") ?? "entity";
            var typeId = StringProperty(item, "typeId");
            var entityIds = ReadStringArray(item, "entityTypeIds").Concat(OneString(item, "entityTypeId")).Distinct(StringComparer.Ordinal).ToArray();
            var componentIds = ReadStringArray(item, "componentTypeIds").Concat(OneString(item, "componentTypeId")).Distinct(StringComparer.Ordinal).ToArray();
            var catalogIds = new List<string>();
            if (item.TryGetProperty("catalogId", out var catalogId) && catalogId.ValueKind == JsonValueKind.String) catalogIds.Add(catalogId.GetString()!);
            if (item.TryGetProperty("catalog", out var catalog) && catalog.ValueKind == JsonValueKind.String) catalogIds.Add(catalog.GetString()!);
            if (item.TryGetProperty("catalogs", out var catalogs) && catalogs.ValueKind == JsonValueKind.Array) catalogIds.AddRange(catalogs.EnumerateArray().Where(node => node.ValueKind == JsonValueKind.String).Select(node => node.GetString()!));
            return new DocumentTypeBinding(id, editor, typeId, entityIds, componentIds, catalogIds.Distinct(StringComparer.Ordinal).ToArray());
        }).ToArray();
    }

    private static IReadOnlyList<DocumentTypeBinding> ReadCatalogDocumentTypes(JsonElement catalog) =>
        catalog.TryGetProperty("documentTypes", out var value) ? ReadDocumentTypes(value) : Array.Empty<DocumentTypeBinding>();

    private static IEnumerable<string> OneString(JsonElement item, string name) => StringProperty(item, name) is { } value ? new[] { value } : Array.Empty<string>();
    private static IEnumerable<string> ReadStringArray(JsonElement item, string name) => item.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.Array ? value.EnumerateArray().Where(node => node.ValueKind == JsonValueKind.String).Select(node => node.GetString()!) : Array.Empty<string>();
    private static string? StringOption(IReadOnlyDictionary<string, JsonElement> options, string name) => options.TryGetValue(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    private static string? StringProperty(JsonElement value, string name) => value.TryGetProperty(name, out var property) && property.ValueKind == JsonValueKind.String ? property.GetString() : null;

    private static EntityMetadata? ReadEntityMetadata(CSharpAttributeData attribute, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        if (!ValidateNamedArguments(attribute, new[] { "Aliases", "Description", "AllowedComponentGroupIds" }, diagnostics, path)) return null;
        var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1));
        var title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(2));
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(title)) { AddError(diagnostics, "metadata.entity.attribute-invalid", path, "EntityType Attribute 的构造参数无效。"); return null; }
        var aliases = ReadNamedStringArray(attribute, "Aliases", diagnostics, path);
        var groups = ReadNamedStringArray(attribute, "AllowedComponentGroupIds", diagnostics, path);
        var description = ReadNamedString(attribute, "Description", diagnostics, path);
        return new EntityMetadata(id!, title!, aliases, groups, description);
    }

    private static ComponentMetadata? ReadComponentMetadata(CSharpAttributeData attribute, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        if (!ValidateNamedArguments(attribute, new[] { "Aliases", "Description", "MenuPath" }, diagnostics, path)) return null;
        var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1));
        var title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(2));
        var groupId = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(3));
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(title) || string.IsNullOrWhiteSpace(groupId)) { AddError(diagnostics, "metadata.entity.attribute-invalid", path, "EntityComponent Attribute 的构造参数无效。"); return null; }
        var aliases = ReadNamedStringArray(attribute, "Aliases", diagnostics, path);
        var menuPath = ReadNamedStringArray(attribute, "MenuPath", diagnostics, path);
        var description = ReadNamedString(attribute, "Description", diagnostics, path);
        return new ComponentMetadata(id!, title!, groupId!, aliases, menuPath, description);
    }

    private static string[] ReadAliases(CSharpAttributeData attribute, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        ValidateNamedArguments(attribute, new[] { "Aliases" }, diagnostics, path);
        return ReadNamedStringArray(attribute, "Aliases", diagnostics, path);
    }

    private static bool ValidateNamedArguments(CSharpAttributeData attribute, IEnumerable<string> allowed, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        var valid = true;
        foreach (var name in attribute.NamedArguments.Keys)
        {
            if (allowed.Contains(name, StringComparer.Ordinal)) continue;
            AddError(diagnostics, "metadata.entity.attribute-unknown", path, $"Attribute 命名参数 '{name}' 不受支持。");
            valid = false;
        }
        return valid;
    }

    private static string[] ReadNamedStringArray(CSharpAttributeData attribute, string name, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        if (!attribute.NamedArguments.TryGetValue(name, out var value) || value is NullMetadataValue) return Array.Empty<string>();
        if (value is not ArrayMetadataValue array || array.Values.Any(item => item is not StringMetadataValue)) { AddError(diagnostics, "metadata.entity.attribute-invalid", path, $"Attribute 参数 '{name}' 必须是字符串数组。"); return Array.Empty<string>(); }
        return array.Values.Cast<StringMetadataValue>().Select(item => item.Value).ToArray();
    }

    private static string? ReadNamedString(CSharpAttributeData attribute, string name, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        if (!attribute.NamedArguments.TryGetValue(name, out var value) || value is NullMetadataValue) return null;
        var text = StringValue(value);
        if (text is null) AddError(diagnostics, "metadata.entity.attribute-invalid", path, $"Attribute 参数 '{name}' 必须是字符串。");
        return text;
    }

    private static string[] NormalizeAliases(IEnumerable<string> values, ICollection<MetadataDiagnostic> diagnostics, string path) => NormalizeIdentifiers(values, diagnostics, path).OrderBy(value => value, StringComparer.Ordinal).ToArray();
    private static string[] NormalizeIdentifiers(IEnumerable<string> values, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        var result = new List<string>();
        foreach (var value in values)
        {
            if (!ValidateIdentifier(value, diagnostics, path)) continue;
            if (!result.Contains(value, StringComparer.Ordinal)) result.Add(value);
            else AddError(diagnostics, "metadata.entity.identity-conflict", path, $"标识符 '{value}' 重复。");
        }
        return result.ToArray();
    }

    private static string[] NormalizeMenuPath(IEnumerable<string> values, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        var result = new List<string>();
        foreach (var value in values)
        {
            if (string.IsNullOrWhiteSpace(value)) AddError(diagnostics, "metadata.entity.invalid-string", path, "menuPath 不能包含空字符串。");
            else result.Add(value);
        }
        return result.ToArray();
    }

    private static bool AddIdentities(HashSet<string> identities, string id, IEnumerable<string> aliases, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        var values = new[] { id }.Concat(aliases).ToArray();
        var valid = true;
        foreach (var value in values)
            if (!identities.Add(value)) { AddError(diagnostics, "metadata.entity.identity-conflict", path, $"标识符 '{value}' 已经被使用。"); valid = false; }
        return valid;
    }

    private static bool ValidateIdentifier(string? value, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        if (value is not null && IdentifierPattern.IsMatch(value)) return true;
        AddError(diagnostics, "metadata.entity.invalid-identifier", path, "标识符不符合稳定标识符约束。");
        return false;
    }

    private static bool IsAttribute(CSharpAttributeData attribute, string fullName) => string.Equals(attribute.AttributeTypeName, fullName, StringComparison.Ordinal) || attribute.AttributeTypeName.EndsWith("." + fullName.Split('.').Last(), StringComparison.Ordinal) || attribute.AttributeTypeName.EndsWith(fullName, StringComparison.Ordinal);
    private static string? StringValue(MetadataValue? value) => value switch { StringMetadataValue text => text.Value, EnumMetadataValue enumValue => enumValue.MemberName, TypeMetadataValue type => type.TypeName, _ => null };
    private static JsonArray ToStringArray(IEnumerable<string> values) => new(values.Select(value => (JsonNode?)JsonValue.Create(value)).ToArray());
    private static void AddError(ICollection<MetadataDiagnostic> diagnostics, string code, string path, string message) => diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, code, path, message));

    private sealed record CatalogRequest(string Id, string Title, string Output, IReadOnlyList<DocumentTypeBinding> DocumentTypes, IReadOnlyList<string> SourceIds, bool BindingSpecified);
    private sealed record DocumentTypeBinding(string Id, string Editor, string? TypeId, IReadOnlyList<string> EntityTypeIds, IReadOnlyList<string> ComponentTypeIds, IReadOnlyList<string> CatalogIds);
    private sealed record EntityMetadata(string Id, string Title, IReadOnlyList<string> Aliases, IReadOnlyList<string> AllowedGroups, string? Description);
    private sealed record ComponentMetadata(string Id, string Title, string GroupId, IReadOnlyList<string> Aliases, IReadOnlyList<string> MenuPath, string? Description);
}
