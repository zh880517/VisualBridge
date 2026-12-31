using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using VisualBridge.Metadata.Abstractions;
using VisualBridge.Metadata.Output;

namespace VisualBridge.Metadata.Registry;

/// <summary>从统一 C# 模型生成 Graph Catalog V4。</summary>
public sealed class GraphMetadataProvider : IVisualBridgeMetadataProvider
{
    private const string ProviderIdValue = "visualbridge.graph";
    private const string ModuleIdValue = "visualbridge.graph";
    private const string FormatIdValue = "visualbridge.graph.catalog";
    private const string SchemaIdValue = "https://visualbridge.dev/schema/visualbridge-graph-catalog.schema.json";
    private const string CatalogAttribute = "VisualBridge.Runtime.VisualBridgeGraphCatalogAttribute";
    private const string DataTypeAttribute = "VisualBridge.Runtime.VisualBridgeGraphDataTypeAttribute";
    private const string GraphTypeAttribute = "VisualBridge.Runtime.VisualBridgeGraphTypeAttribute";
    private const string NodeTypeAttribute = "VisualBridge.Runtime.VisualBridgeNodeTypeAttribute";
    private const string PortAttribute = "VisualBridge.Runtime.VisualBridgePortAttribute";
    private const string DynamicPortAttribute = "VisualBridge.Runtime.VisualBridgeDynamicPortGroupAttribute";
    private const string FieldAttribute = "VisualBridge.Runtime.VisualBridgeFieldAttribute";
    private const string ReferenceAttribute = "VisualBridge.Runtime.VisualBridgeReferenceAttribute";
    private const string ConstraintAttribute = "VisualBridge.Runtime.VisualBridgeGraphNodeConstraintAttribute";
    private const string InitialNodeAttribute = "VisualBridge.Runtime.VisualBridgeGraphInitialNodeAttribute";
    private static readonly Regex IdentifierPattern = new("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", RegexOptions.CultureInvariant | RegexOptions.Compiled);
    private static readonly Regex ColorPattern = new("^#[0-9A-Fa-f]{6}$", RegexOptions.CultureInvariant | RegexOptions.Compiled);

    public MetadataProviderDescriptor Descriptor { get; } = new(
        ProviderIdValue,
        ModuleIdValue,
        MetadataVersion.CurrentApiVersion,
        new MetadataVersion(1, 0, 0),
        new[] { new MetadataFormatDescriptor(FormatIdValue, 4, SchemaIdValue) },
        new HashSet<string>(new[] { CatalogAttribute, DataTypeAttribute, GraphTypeAttribute, NodeTypeAttribute, PortAttribute, DynamicPortAttribute, FieldAttribute, ReferenceAttribute, ConstraintAttribute, InitialNodeAttribute }, StringComparer.Ordinal));

    public MetadataProviderPlan Build(MetadataProviderContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var diagnostics = new List<MetadataDiagnostic>();
        try
        {
            context.CancellationToken.ThrowIfCancellationRequested();
            var models = context.Types ?? Array.Empty<CSharpTypeModel>();
            var typeByName = models.ToDictionary(model => model.FullName, StringComparer.Ordinal);
            var requests = ReadCatalogRequests(context.Options, context.Assemblies, diagnostics);
            if (requests.Count == 0) AddError(diagnostics, "metadata.graph.catalog-empty", "catalogs", "没有可生成的 Graph Catalog。");
            var artifacts = new List<MetadataArtifactPlan>();
            foreach (var request in requests.OrderBy(value => value.Output, StringComparer.Ordinal))
            {
                context.CancellationToken.ThrowIfCancellationRequested();
                var catalog = BuildCatalog(context, request, models, typeByName, diagnostics);
                if (catalog is null) continue;
                artifacts.Add(new MetadataArtifactPlan(MetadataOutputPlanner.NormalizeRelativePath(request.Output), Descriptor.Formats[0], new JsonArtifactPayload(catalog), CollectSourceIds(context, request, models)));
            }
            if (diagnostics.Any(value => value.Severity == MetadataDiagnosticSeverity.Error)) return new MetadataProviderPlan(Array.Empty<MetadataArtifactPlan>(), diagnostics);
            return new MetadataProviderPlan(artifacts, diagnostics);
        }
        catch (OperationCanceledException)
        {
            AddError(diagnostics, "metadata.cancelled", string.Empty, "Graph Provider 构建已取消。");
            return new MetadataProviderPlan(Array.Empty<MetadataArtifactPlan>(), diagnostics);
        }
        catch (Exception error)
        {
            AddError(diagnostics, "metadata.graph.failed", string.Empty, error.Message);
            return new MetadataProviderPlan(Array.Empty<MetadataArtifactPlan>(), diagnostics);
        }
    }

    private JsonObject? BuildCatalog(MetadataProviderContext context, CatalogRequest request, IReadOnlyList<CSharpTypeModel> models, IReadOnlyDictionary<string, CSharpTypeModel> typeByName, ICollection<MetadataDiagnostic> diagnostics)
    {
        if (!ValidateIdentifier(request.Id, diagnostics, request.Id + ".id")) return null;
        if (string.IsNullOrWhiteSpace(request.Title)) { AddError(diagnostics, "metadata.graph.invalid-string", request.Id + ".title", "Catalog 标题不能为空。"); return null; }
        var catalogAttributes = context.Assemblies.SelectMany(assembly => (assembly.Attributes ?? Array.Empty<CSharpAttributeData>()).Where(attribute => IsAttribute(attribute, CatalogAttribute)).Select(attribute => (assembly, attribute))).Where(value => string.Equals(StringValue(value.attribute.ConstructorArguments.ElementAtOrDefault(0)), request.Id, StringComparison.Ordinal)).ToArray();
        if (catalogAttributes.Length == 0) { AddError(diagnostics, "metadata.graph.catalog-missing", request.Id, $"没有程序集声明 Graph Catalog '{request.Id}'。"); return null; }
        var titles = catalogAttributes.Select(value => StringValue(value.attribute.ConstructorArguments.ElementAtOrDefault(1))).Where(value => !string.IsNullOrWhiteSpace(value)).Distinct(StringComparer.Ordinal).ToArray();
        if (titles.Length != 1) { AddError(diagnostics, "metadata.graph.catalog-conflict", request.Id, "同一 Catalog ID 的程序集标题不一致或为空。"); return null; }
        if (!string.Equals(titles[0], request.Title, StringComparison.Ordinal)) { AddError(diagnostics, "metadata.graph.title-mismatch", request.Id, "Manifest Catalog 标题与程序集 Attribute 不一致。"); return null; }

        var graphModels = new List<(CSharpTypeModel Model, CSharpAttributeData Attribute)>();
        var nodeModels = new List<(CSharpTypeModel Model, CSharpAttributeData Attribute)>();
        foreach (var model in models.OrderBy(value => value.FullName, StringComparer.Ordinal))
        {
            var graphAttributes = model.Attributes.Where(attribute => IsAttribute(attribute, GraphTypeAttribute)).ToArray();
            var nodeAttributes = model.Attributes.Where(attribute => IsAttribute(attribute, NodeTypeAttribute)).ToArray();
            if (graphAttributes.Length > 1 || nodeAttributes.Length > 1) { AddError(diagnostics, "metadata.graph.metadata-duplicate", model.SourcePath, "类型不能重复声明 Graph metadata Attribute。"); continue; }
            if (graphAttributes.Length > 0 && nodeAttributes.Length > 0) { AddError(diagnostics, "metadata.graph.metadata-conflict", model.SourcePath, "类型不能同时声明 GraphType 和 NodeType Attribute。"); continue; }
            if (graphAttributes.Length == 1 && string.Equals(StringValue(graphAttributes[0].ConstructorArguments.ElementAtOrDefault(0)), request.Id, StringComparison.Ordinal)) graphModels.Add((model, graphAttributes[0]));
            if (nodeAttributes.Length == 1 && string.Equals(StringValue(nodeAttributes[0].ConstructorArguments.ElementAtOrDefault(0)), request.Id, StringComparison.Ordinal)) nodeModels.Add((model, nodeAttributes[0]));
        }

        var dataTypes = ReadDataTypes(context.Assemblies, request.Id, diagnostics).ToList();
        var graphTypes = new List<JsonObject>();
        var nodeTypes = new List<JsonObject>();
        var sourceGraphTypes = new List<JsonObject>();
        var sourceNodeTypes = new List<JsonObject>();
        var graphIdentities = new HashSet<string>(StringComparer.Ordinal);
        var nodeIdentities = new HashSet<string>(StringComparer.Ordinal);
        var fieldBuilder = new StructuredMetadataProvider();
        foreach (var entry in graphModels)
        {
            var node = BuildGraphType(entry.Model, entry.Attribute, request.Id, typeByName, fieldBuilder, graphIdentities, diagnostics);
            if (node is null) continue;
            graphTypes.Add(node);
            sourceGraphTypes.Add(new JsonObject { ["typeName"] = entry.Model.FullName, ["graphType"] = node.DeepClone() });
        }
        foreach (var entry in nodeModels)
        {
            var node = BuildNodeType(entry.Model, entry.Attribute, typeByName, fieldBuilder, nodeIdentities, diagnostics);
            if (node is null) continue;
            nodeTypes.Add(node);
            sourceNodeTypes.Add(new JsonObject { ["typeName"] = entry.Model.FullName, ["nodeType"] = node.DeepClone() });
        }
        if (graphModels.Count + nodeModels.Count == 0) { AddError(diagnostics, "metadata.graph.catalog-empty", request.Id, "Catalog 没有绑定的 Graph Type 或 Node Type。"); return null; }
        dataTypes.Sort((left, right) => StringComparer.Ordinal.Compare(left["id"]?.GetValue<string>(), right["id"]?.GetValue<string>()));
        graphTypes.Sort((left, right) => StringComparer.Ordinal.Compare(left["id"]?.GetValue<string>(), right["id"]?.GetValue<string>()));
        nodeTypes.Sort((left, right) => StringComparer.Ordinal.Compare(left["id"]?.GetValue<string>(), right["id"]?.GetValue<string>()));
        sourceGraphTypes.Sort((left, right) => StringComparer.Ordinal.Compare(left["graphType"]?["id"]?.GetValue<string>(), right["graphType"]?["id"]?.GetValue<string>()));
        sourceNodeTypes.Sort((left, right) => StringComparer.Ordinal.Compare(left["nodeType"]?["id"]?.GetValue<string>(), right["nodeType"]?["id"]?.GetValue<string>()));
        var snapshot = new JsonObject { ["formatVersion"] = 4, ["providerId"] = ProviderIdValue, ["catalogId"] = request.Id, ["title"] = request.Title, ["dataTypes"] = new JsonArray(dataTypes.Select(value => value.DeepClone()).ToArray()), ["graphTypes"] = new JsonArray(sourceGraphTypes.Select(value => value.DeepClone()).ToArray()), ["nodeTypes"] = new JsonArray(sourceNodeTypes.Select(value => value.DeepClone()).ToArray()) };
        var sourceHash = MetadataOutputPlanner.ComputeSemanticSourceHash(snapshot).Replace("sha256:", string.Empty, StringComparison.Ordinal);
        var result = new JsonObject { ["formatVersion"] = 4, ["catalogId"] = request.Id, ["title"] = request.Title, ["source"] = new JsonObject { ["status"] = "current", ["providerId"] = ProviderIdValue, ["sourceHash"] = sourceHash }, ["dataTypes"] = new JsonArray(dataTypes.Cast<JsonNode?>().ToArray()), ["graphTypes"] = new JsonArray(graphTypes.Cast<JsonNode?>().ToArray()), ["nodeTypes"] = new JsonArray(nodeTypes.Cast<JsonNode?>().ToArray()) };
        try { GraphCatalogValidator.Validate(result); } catch (InvalidOperationException error) { AddError(diagnostics, "metadata.graph.catalog-invalid", request.Id, error.Message); return null; }
        return result;
    }

    private JsonObject? BuildGraphType(CSharpTypeModel model, CSharpAttributeData attribute, string catalogId, IReadOnlyDictionary<string, CSharpTypeModel> typeByName, StructuredMetadataProvider fieldBuilder, HashSet<string> identities, ICollection<MetadataDiagnostic> diagnostics)
    {
        var metadata = ReadGraphMetadata(attribute, diagnostics, model.SourcePath);
        if (metadata is null) return null;
        if (!ValidateIdentifier(metadata.Id, diagnostics, model.SourcePath + ".id") || string.IsNullOrWhiteSpace(metadata.Title)) { if (string.IsNullOrWhiteSpace(metadata.Title)) AddError(diagnostics, "metadata.graph.invalid-string", model.SourcePath + ".title", "Graph Type 标题不能为空。"); return null; }
        var aliases = NormalizeAliases(metadata.Aliases, diagnostics, model.SourcePath + ".aliases");
        if (!AddIdentities(identities, metadata.Id, aliases, diagnostics, model.SourcePath)) return null;
        if (metadata.SupportedCatalogIds.Count == 0 || !metadata.SupportedCatalogIds.Contains(catalogId, StringComparer.Ordinal)) { AddError(diagnostics, "metadata.graph.invalid-reference", model.SourcePath + ".supportedCatalogIds", "supportedCatalogIds 必须包含所属 Catalog。"); return null; }
        var supported = NormalizeIdentifiers(metadata.SupportedCatalogIds, diagnostics, model.SourcePath + ".supportedCatalogIds");
        var node = new JsonObject { ["id"] = metadata.Id, ["aliases"] = ToStringArray(aliases), ["title"] = metadata.Title, ["source"] = new JsonObject { ["providerId"] = ProviderIdValue, ["typeName"] = model.FullName }, ["supportedCatalogIds"] = ToStringArray(supported), ["portConnectionRules"] = new JsonObject { ["input"] = metadata.InputMode == "single" ? "single" : "multiple", ["output"] = metadata.OutputMode == "single" ? "single" : "multiple" }, ["properties"] = fieldBuilder.BuildSharedProperties(model, typeByName, diagnostics, model.SourcePath) ?? new JsonArray() };
        if (metadata.Description is not null) { if (string.IsNullOrWhiteSpace(metadata.Description)) AddError(diagnostics, "metadata.graph.invalid-string", model.SourcePath + ".description", "Graph Type 描述不能为空。"); else node["description"] = metadata.Description; }
        if (metadata.Usage is "root" or "subgraph") node["usage"] = metadata.Usage;
        var selector = new JsonObject();
        var allowedIds = NormalizeIdentifiers(metadata.AllowedNodeTypeIds, diagnostics, model.SourcePath + ".allowedNodeTypeIds"); if (allowedIds.Length > 0) selector["nodeTypeIds"] = ToStringArray(allowedIds);
        var tags = NormalizeIdentifiers(metadata.AllowedNodeTags, diagnostics, model.SourcePath + ".allowedNodeTags"); if (tags.Length > 0) selector["tags"] = ToStringArray(tags);
        var traits = NormalizeIdentifiers(metadata.AllowedNodeTraits, diagnostics, model.SourcePath + ".allowedNodeTraits"); if (traits.Length > 0) selector["traits"] = ToStringArray(traits);
        if (selector.Count > 0) node["allowedNodeSelectors"] = new JsonArray(selector);
        var constraints = ReadConstraints(model, diagnostics); if (constraints.Count > 0) node["nodeConstraints"] = new JsonArray(constraints.Cast<JsonNode?>().ToArray());
        var initial = ReadInitialNodes(model, diagnostics); if (initial.Count > 0) node["initialNodes"] = new JsonArray(initial.Cast<JsonNode?>().ToArray());
        if (!metadata.AllowSubgraphs) node["allowSubgraphs"] = false;
        if (metadata.AllowedSubgraphTypeIds.Count > 0) node["allowedSubgraphTypeIds"] = ToStringArray(NormalizeIdentifiers(metadata.AllowedSubgraphTypeIds, diagnostics, model.SourcePath + ".allowedSubgraphTypeIds"));
        return node;
    }

    private JsonObject? BuildNodeType(CSharpTypeModel model, CSharpAttributeData attribute, IReadOnlyDictionary<string, CSharpTypeModel> typeByName, StructuredMetadataProvider fieldBuilder, HashSet<string> identities, ICollection<MetadataDiagnostic> diagnostics)
    {
        var metadata = ReadNodeMetadata(attribute, diagnostics, model.SourcePath);
        if (metadata is null) return null;
        if (!ValidateIdentifier(metadata.Id, diagnostics, model.SourcePath + ".id") || string.IsNullOrWhiteSpace(metadata.Title) || string.IsNullOrWhiteSpace(metadata.Category)) { if (string.IsNullOrWhiteSpace(metadata.Title)) AddError(diagnostics, "metadata.graph.invalid-string", model.SourcePath + ".title", "Node Type 标题不能为空。"); if (string.IsNullOrWhiteSpace(metadata.Category)) AddError(diagnostics, "metadata.graph.invalid-string", model.SourcePath + ".category", "Node Type category 不能为空。"); return null; }
        if (metadata.Description is not null) AddError(diagnostics, "metadata.graph.invalid-metadata", model.SourcePath + ".description", "Graph Catalog V4 的 Node Type 不支持 description。");
        var aliases = NormalizeAliases(metadata.Aliases, diagnostics, model.SourcePath + ".aliases"); if (!AddIdentities(identities, metadata.Id, aliases, diagnostics, model.SourcePath)) return null;
        var ports = new List<JsonObject>(); var groups = new List<JsonObject>(); var portIdentities = new HashSet<string>(StringComparer.Ordinal);
        foreach (var field in model.Fields.OrderBy(value => value.Id, StringComparer.Ordinal).ThenBy(value => value.Name, StringComparer.Ordinal))
        {
            var portAttribute = FindAttributes(field.Attributes, PortAttribute); var groupAttribute = FindAttributes(field.Attributes, DynamicPortAttribute); var fieldAttribute = FindAttribute(field.Attributes, FieldAttribute);
            if ((portAttribute is not null || groupAttribute is not null) && fieldAttribute is not null) { AddError(diagnostics, "metadata.graph.metadata-conflict", field.SourcePath, "字段不能同时声明 Port/DynamicPortGroup 和 Field。"); continue; }
            if (portAttribute is not null && groupAttribute is not null) { AddError(diagnostics, "metadata.graph.metadata-duplicate", field.SourcePath, "字段不能同时声明 Port 和 DynamicPortGroup。"); continue; }
            if ((portAttribute is not null || groupAttribute is not null) && (field.IsStatic || field.IsReadOnly)) { AddError(diagnostics, "metadata.graph.static-field", field.SourcePath, "Graph 端口字段不能是 static 或 readonly。"); continue; }
            if (portAttribute is not null) { var port = BuildPort(field, portAttribute, portIdentities, diagnostics); if (port is not null) ports.Add(port); }
            if (groupAttribute is not null) { var group = BuildDynamicPortGroup(field, groupAttribute, typeByName, fieldBuilder, portIdentities, diagnostics); if (group is not null) groups.Add(group); }
        }
        var node = new JsonObject { ["id"] = metadata.Id, ["aliases"] = ToStringArray(aliases), ["title"] = metadata.Title, ["category"] = metadata.Category, ["menuPath"] = ToStringArray(metadata.MenuPath), ["tags"] = ToStringArray(NormalizeIdentifiers(metadata.Tags, diagnostics, model.SourcePath + ".tags")), ["traits"] = ToStringArray(NormalizeIdentifiers(metadata.Traits, diagnostics, model.SourcePath + ".traits")), ["source"] = new JsonObject { ["providerId"] = ProviderIdValue, ["typeName"] = model.FullName }, ["ports"] = new JsonArray(ports.Cast<JsonNode?>().ToArray()), ["properties"] = fieldBuilder.BuildSharedProperties(model, typeByName, diagnostics, model.SourcePath) ?? new JsonArray() };
        if (metadata.Icon is not null) { if (string.IsNullOrWhiteSpace(metadata.Icon)) AddError(diagnostics, "metadata.graph.invalid-string", model.SourcePath + ".icon", "icon 不能为空。"); else node["icon"] = metadata.Icon; }
        if (metadata.SubgraphGraphTypeIds.Count > 0) node["subgraph"] = new JsonObject { ["graphTypeIds"] = ToStringArray(NormalizeIdentifiers(metadata.SubgraphGraphTypeIds, diagnostics, model.SourcePath + ".subgraphGraphTypeIds")) };
        if (groups.Count > 0) node["dynamicPortGroups"] = new JsonArray(groups.Cast<JsonNode?>().ToArray());
        return node;
    }

    private JsonObject? BuildPort(CSharpFieldModel field, CSharpAttributeData attribute, HashSet<string> identities, ICollection<MetadataDiagnostic> diagnostics)
    {
        ValidateNamedArguments(attribute, new[] { "Aliases", "Description", "DataTypeId", "MaxConnections" }, diagnostics, field.SourcePath);
        var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)); var title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1));
        if (!ValidateIdentifier(id, diagnostics, field.SourcePath + ".id") || string.IsNullOrWhiteSpace(title)) { if (string.IsNullOrWhiteSpace(title)) AddError(diagnostics, "metadata.graph.invalid-string", field.SourcePath + ".title", "端口标题不能为空。"); return null; }
        var aliases = NormalizeAliases(ReadNamedStringArray(attribute, "Aliases", diagnostics, field.SourcePath), diagnostics, field.SourcePath + ".aliases"); if (!AddIdentities(identities, id!, aliases, diagnostics, field.SourcePath)) return null;
        var kind = EnumName(attribute.ConstructorArguments.ElementAtOrDefault(2)); var direction = EnumName(attribute.ConstructorArguments.ElementAtOrDefault(3)); var dataTypeId = ReadNamedString(attribute, "DataTypeId"); var maxConnections = ReadNamedIntOrZero(attribute, "MaxConnections");
        if (kind is not ("Flow" or "Data")) AddError(diagnostics, "metadata.graph.attribute-invalid", field.SourcePath, "Port kind 无效。");
        if (direction is not ("Input" or "Output")) AddError(diagnostics, "metadata.graph.attribute-invalid", field.SourcePath, "Port direction 无效。");
        var result = new JsonObject { ["id"] = id, ["aliases"] = ToStringArray(aliases), ["title"] = title, ["kind"] = string.Equals(kind, "Data", StringComparison.OrdinalIgnoreCase) ? "data" : "flow", ["direction"] = string.Equals(direction, "Input", StringComparison.OrdinalIgnoreCase) ? "input" : "output" };
        var description = ReadNamedString(attribute, "Description"); if (description is not null) { if (string.IsNullOrWhiteSpace(description)) AddError(diagnostics, "metadata.graph.invalid-string", field.SourcePath + ".description", "端口描述不能为空。"); else result["description"] = description; }
        if (result["kind"]!.GetValue<string>() == "data")
        {
            var inferred = dataTypeId ?? InferDataTypeId(field.TypeReference, field.SourcePath, diagnostics);
            if (!string.IsNullOrWhiteSpace(inferred)) result["dataTypeId"] = inferred;
        }
        else if (dataTypeId is not null) AddError(diagnostics, "metadata.graph.invalid-metadata", field.SourcePath + ".dataTypeId", "Flow 端口不能声明 DataTypeId。");
        if (maxConnections > 0) result["maxConnections"] = maxConnections;
        return result;
    }

    private JsonObject? BuildDynamicPortGroup(CSharpFieldModel field, CSharpAttributeData attribute, IReadOnlyDictionary<string, CSharpTypeModel> typeByName, StructuredMetadataProvider fieldBuilder, HashSet<string> identities, ICollection<MetadataDiagnostic> diagnostics)
    {
        ValidateNamedArguments(attribute, new[] { "Aliases", "Description", "ListPortMode", "DataTypeId", "MaxItems" }, diagnostics, field.SourcePath);
        var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)); var title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1));
        if (!ValidateIdentifier(id, diagnostics, field.SourcePath + ".id") || string.IsNullOrWhiteSpace(title)) { if (string.IsNullOrWhiteSpace(title)) AddError(diagnostics, "metadata.graph.invalid-string", field.SourcePath + ".title", "动态端口组标题不能为空。"); return null; }
        var aliases = NormalizeAliases(ReadNamedStringArray(attribute, "Aliases", diagnostics, field.SourcePath), diagnostics, field.SourcePath + ".aliases"); if (!AddIdentities(identities, id!, aliases, diagnostics, field.SourcePath)) return null;
        if (field.TypeReference is null || field.TypeReference.Kind != CSharpTypeReferenceKind.List || field.TypeReference.Element is null) { AddError(diagnostics, "metadata.graph.invalid-metadata", field.SourcePath, "动态端口组字段必须是 List<T>。"); return null; }
        var item = fieldBuilder.BuildSharedValueDefinition(field.TypeReference.Element, typeByName, diagnostics, field.SourcePath + ".item"); if (item is null) return null;
        var mode = EnumName(attribute.NamedArguments.TryGetValue("ListPortMode", out var modeValue) ? modeValue : null); if (string.IsNullOrWhiteSpace(mode)) mode = "List";
        if (mode is not ("List" or "Element")) AddError(diagnostics, "metadata.graph.attribute-invalid", field.SourcePath, "ListPortMode 无效。");
        var explicitDataTypeId = ReadNamedString(attribute, "DataTypeId"); var itemDataTypeId = item["dataTypeId"]?.GetValue<string>(); var templateDataTypeId = explicitDataTypeId;
        if (string.Equals(mode, "List", StringComparison.OrdinalIgnoreCase)) { if (templateDataTypeId is null) { AddError(diagnostics, "metadata.graph.invalid-metadata", field.SourcePath + ".DataTypeId", "List 模式动态端口组必须声明 DataTypeId。"); return null; } }
        else { templateDataTypeId ??= itemDataTypeId; if (templateDataTypeId is null) { AddError(diagnostics, "metadata.graph.invalid-metadata", field.SourcePath + ".DataTypeId", "Element 模式动态端口组无法推导 DataTypeId。"); return null; } }
        var description = ReadNamedString(attribute, "Description"); var direction = EnumName(attribute.ConstructorArguments.ElementAtOrDefault(2)); var maxItems = ReadNamedIntOrZero(attribute, "MaxItems");
        var result = new JsonObject { ["id"] = id, ["aliases"] = ToStringArray(aliases), ["title"] = title, ["port"] = new JsonObject { ["kind"] = "data", ["direction"] = string.Equals(direction, "Input", StringComparison.OrdinalIgnoreCase) ? "input" : "output", ["dataTypeId"] = templateDataTypeId }, ["item"] = item };
        if (description is not null) { if (string.IsNullOrWhiteSpace(description)) AddError(diagnostics, "metadata.graph.invalid-string", field.SourcePath + ".description", "动态端口组描述不能为空。"); else result["description"] = description; }
        if (!string.Equals(mode, "List", StringComparison.OrdinalIgnoreCase)) result["listPortMode"] = "element";
        if (maxItems > 0) result["maxItems"] = maxItems;
        return result;
    }

    private static IReadOnlyList<JsonObject> ReadDataTypes(IEnumerable<CSharpAssemblySnapshot> assemblies, string catalogId, ICollection<MetadataDiagnostic> diagnostics)
    {
        var result = new List<JsonObject>(); var identities = new HashSet<string>(StringComparer.Ordinal);
        foreach (var assembly in assemblies.OrderBy(value => value.RelativePath, StringComparer.Ordinal))
            foreach (var attribute in (assembly.Attributes ?? Array.Empty<CSharpAttributeData>()).Where(value => IsAttribute(value, DataTypeAttribute)))
            {
                var path = assembly.RelativePath + "::" + DataTypeAttribute; var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)); var title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1));
                ValidateNamedArguments(attribute, new[] { "Color", "AcceptsAnySource", "Accepts" }, diagnostics, path);
                if (!ValidateIdentifier(id, diagnostics, path + ".id") || string.IsNullOrWhiteSpace(title)) { if (string.IsNullOrWhiteSpace(title)) AddError(diagnostics, "metadata.graph.invalid-string", path + ".title", "Data Type 标题不能为空。"); continue; }
                if (!identities.Add(id!)) { AddError(diagnostics, "metadata.graph.identity-conflict", path + ".id", $"Data Type '{id}' 重复。"); continue; }
                var node = new JsonObject { ["id"] = id, ["title"] = title };
                var color = ReadNamedString(attribute, "Color"); if (color is not null) { if (!ColorPattern.IsMatch(color)) AddError(diagnostics, "metadata.graph.invalid-color", path + ".color", "颜色必须是 #RRGGBB。"); else node["color"] = color; }
                if (ReadNamedBool(attribute, "AcceptsAnySource")) node["acceptsAnySource"] = true;
                var accepts = NormalizeIdentifiers(ReadNamedStringArray(attribute, "Accepts", diagnostics, path), diagnostics, path + ".accepts"); if (accepts.Length > 0) node["accepts"] = ToStringArray(accepts);
                result.Add(node);
            }
        return result;
    }

    private static GraphMetadata? ReadGraphMetadata(CSharpAttributeData attribute, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        ValidateNamedArguments(attribute, new[] { "Aliases", "Description", "Usage", "SupportedCatalogIds", "PortConnectionInput", "PortConnectionOutput", "AllowedNodeTypeIds", "AllowedNodeTags", "AllowedNodeTraits", "AllowSubgraphs", "AllowedSubgraphTypeIds" }, diagnostics, path);
        var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1)); var title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(2)); if (id is null || title is null) { AddError(diagnostics, "metadata.graph.attribute-invalid", path, "GraphType Attribute 构造参数无效。"); return null; }
        var result = new GraphMetadata(id, title, ReadNamedStringArray(attribute, "Aliases", diagnostics, path), ReadNamedString(attribute, "Description"), EnumName(attribute.NamedArguments.TryGetValue("Usage", out var usage) ? usage : null) ?? "Any", ReadNamedStringArray(attribute, "SupportedCatalogIds", diagnostics, path), EnumName(attribute.NamedArguments.TryGetValue("PortConnectionInput", out var input) ? input : null) ?? "Multiple", EnumName(attribute.NamedArguments.TryGetValue("PortConnectionOutput", out var output) ? output : null) ?? "Multiple", ReadNamedStringArray(attribute, "AllowedNodeTypeIds", diagnostics, path), ReadNamedStringArray(attribute, "AllowedNodeTags", diagnostics, path), ReadNamedStringArray(attribute, "AllowedNodeTraits", diagnostics, path), !attribute.NamedArguments.TryGetValue("AllowSubgraphs", out var allow) || ReadBool(allow), ReadNamedStringArray(attribute, "AllowedSubgraphTypeIds", diagnostics, path));
        if (result.Usage is not ("Root" or "Subgraph" or "Any")) AddError(diagnostics, "metadata.graph.attribute-invalid", path, "Graph Usage 无效。");
        if (result.InputMode is not ("Single" or "Multiple") || result.OutputMode is not ("Single" or "Multiple")) AddError(diagnostics, "metadata.graph.attribute-invalid", path, "Graph port connection mode 无效。");
        return result;
    }

    private static NodeMetadata? ReadNodeMetadata(CSharpAttributeData attribute, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        ValidateNamedArguments(attribute, new[] { "Aliases", "Description", "Icon", "MenuPath", "Tags", "Traits", "SubgraphGraphTypeIds" }, diagnostics, path);
        var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1)); var title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(2)); var category = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(3)); if (id is null || title is null || category is null) { AddError(diagnostics, "metadata.graph.attribute-invalid", path, "NodeType Attribute 构造参数无效。"); return null; }
        return new NodeMetadata(id, title, category, ReadNamedStringArray(attribute, "Aliases", diagnostics, path), ReadNamedString(attribute, "Description"), ReadNamedString(attribute, "Icon"), ReadNamedStringArray(attribute, "MenuPath", diagnostics, path), ReadNamedStringArray(attribute, "Tags", diagnostics, path), ReadNamedStringArray(attribute, "Traits", diagnostics, path), ReadNamedStringArray(attribute, "SubgraphGraphTypeIds", diagnostics, path));
    }

    private static List<JsonObject> ReadConstraints(CSharpTypeModel model, ICollection<MetadataDiagnostic> diagnostics)
    {
        var result = new List<JsonObject>(); var identities = new HashSet<string>(StringComparer.Ordinal);
        foreach (var attribute in model.Attributes.Where(value => IsAttribute(value, ConstraintAttribute)))
        {
            var path = model.SourcePath + ".nodeConstraint"; var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)); var nodeTypeId = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1)); if (!ValidateIdentifier(id, diagnostics, path + ".id") || !ValidateIdentifier(nodeTypeId, diagnostics, path + ".nodeTypeId")) continue; if (!identities.Add(id!)) { AddError(diagnostics, "metadata.graph.identity-conflict", path, $"Node constraint '{id}' 重复。"); continue; }
            ValidateNamedArguments(attribute, new[] { "MinInstances", "MaxInstances" }, diagnostics, path);
            var selector = new JsonObject { ["nodeTypeIds"] = new JsonArray((JsonNode?)nodeTypeId) }; var node = new JsonObject { ["id"] = id, ["selector"] = selector }; var min = ReadNamedInt(attribute, "MinInstances"); var max = ReadNamedInt(attribute, "MaxInstances"); if (min >= 0) node["minInstances"] = min; if (max >= 0) node["maxInstances"] = max; if (min < 0 && max < 0) AddError(diagnostics, "metadata.graph.invalid-metadata", path, "约束至少需要 minInstances 或 maxInstances。"); if (min >= 0 && max >= 0 && min > max) AddError(diagnostics, "metadata.graph.invalid-metadata", path, "minInstances 不能大于 maxInstances。"); result.Add(node);
        }
        return result.OrderBy(value => value["id"]!.GetValue<string>(), StringComparer.Ordinal).ToList();
    }

    private static List<JsonObject> ReadInitialNodes(CSharpTypeModel model, ICollection<MetadataDiagnostic> diagnostics)
    {
        var result = new List<JsonObject>(); foreach (var attribute in model.Attributes.Where(value => IsAttribute(value, InitialNodeAttribute))) { var path = model.SourcePath + ".initialNode"; ValidateNamedArguments(attribute, new[] { "Title" }, diagnostics, path); var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)); if (!ValidateIdentifier(id, diagnostics, path + ".nodeTypeId")) continue; var node = new JsonObject { ["nodeTypeId"] = id }; var title = ReadNamedString(attribute, "Title"); if (title is not null) { if (string.IsNullOrWhiteSpace(title)) AddError(diagnostics, "metadata.graph.invalid-string", path + ".title", "初始节点标题不能为空。"); else node["title"] = title; } result.Add(node); } return result.OrderBy(value => value["nodeTypeId"]!.GetValue<string>(), StringComparer.Ordinal).ToList();
    }

    private static IReadOnlyList<CatalogRequest> ReadCatalogRequests(IReadOnlyDictionary<string, JsonElement> options, IReadOnlyList<CSharpAssemblySnapshot> assemblies, ICollection<MetadataDiagnostic> diagnostics)
    {
        var result = new List<CatalogRequest>();
        if (options.TryGetValue("catalogs", out var catalogs) && catalogs.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in catalogs.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object) { AddError(diagnostics, "metadata.graph.options-invalid", "catalogs", "catalog 配置必须是对象。"); continue; }
                var id = StringProperty(item, "id") ?? StringProperty(item, "catalogId"); var title = StringProperty(item, "title"); var output = StringProperty(item, "output") ?? StringProperty(item, "outputPath");
                if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(title) || string.IsNullOrWhiteSpace(output)) { AddError(diagnostics, "metadata.graph.options-invalid", "catalogs", "catalog 配置需要 id、title 和 output。"); continue; }
                if (!output.EndsWith(".vbgraphcatalog", StringComparison.Ordinal)) { AddError(diagnostics, "metadata.graph.output-extension", output, "Graph Catalog 输出必须使用 .vbgraphcatalog 扩展名。"); continue; }
                result.Add(new CatalogRequest(id!, title!, output!));
            }
        }
        else
        {
            var id = StringOption(options, "catalogId") ?? StringOption(options, "id"); var title = StringOption(options, "title"); var output = StringOption(options, "output") ?? StringOption(options, "outputPath");
            if (!string.IsNullOrWhiteSpace(id) && !string.IsNullOrWhiteSpace(title)) { var resolved = output ?? id + ".vbgraphcatalog"; if (!resolved.EndsWith(".vbgraphcatalog", StringComparison.Ordinal)) AddError(diagnostics, "metadata.graph.output-extension", resolved, "Graph Catalog 输出必须使用 .vbgraphcatalog 扩展名。"); else result.Add(new CatalogRequest(id!, title!, resolved)); }
            else
            {
                foreach (var group in assemblies.SelectMany(assembly => (assembly.Attributes ?? Array.Empty<CSharpAttributeData>()).Where(value => IsAttribute(value, CatalogAttribute))).Select(value => new { Id = StringValue(value.ConstructorArguments.ElementAtOrDefault(0)), Title = StringValue(value.ConstructorArguments.ElementAtOrDefault(1)) }).Where(value => !string.IsNullOrWhiteSpace(value.Id)).GroupBy(value => value.Id!, StringComparer.Ordinal).OrderBy(value => value.Key, StringComparer.Ordinal)) result.Add(new CatalogRequest(group.Key, group.First().Title ?? group.Key, group.Key + ".vbgraphcatalog"));
            }
        }
        foreach (var duplicate in result.GroupBy(value => value.Output, StringComparer.Ordinal).Where(value => value.Count() > 1)) AddError(diagnostics, "metadata.graph.duplicate-output", duplicate.Key, "多个 Graph Catalog 使用了同一输出路径。");
        foreach (var duplicate in result.GroupBy(value => value.Id, StringComparer.Ordinal).Where(value => value.Count() > 1)) AddError(diagnostics, "metadata.graph.duplicate-catalog", duplicate.Key, "同一 Graph Catalog ID 重复配置。");
        return result;
    }

    private static IReadOnlyList<string> CollectSourceIds(MetadataProviderContext context, CatalogRequest request, IReadOnlyList<CSharpTypeModel> models)
    {
        var ids = new HashSet<string>(StringComparer.Ordinal); foreach (var assembly in context.Assemblies) if ((assembly.Attributes ?? Array.Empty<CSharpAttributeData>()).Any(attribute => (IsAttribute(attribute, CatalogAttribute) || IsAttribute(attribute, DataTypeAttribute)) && (IsAttribute(attribute, DataTypeAttribute) || string.Equals(StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)), request.Id, StringComparison.Ordinal)))) ids.Add(assembly.RelativePath);
        foreach (var model in models.Where(value => value.Attributes.Any(attribute => (IsAttribute(attribute, GraphTypeAttribute) || IsAttribute(attribute, NodeTypeAttribute)) && string.Equals(StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)), request.Id, StringComparison.Ordinal)))) { ids.Add(model.SourcePath); foreach (var field in model.Fields.Where(field => field.Attributes.Any(attribute => IsAttribute(attribute, FieldAttribute) || IsAttribute(attribute, PortAttribute) || IsAttribute(attribute, DynamicPortAttribute)))) ids.Add(field.SourcePath); }
        return ids.OrderBy(value => value, StringComparer.Ordinal).ToArray();
    }

    private static CSharpAttributeData? FindAttribute(IEnumerable<CSharpAttributeData> attributes, string name) => attributes.FirstOrDefault(value => IsAttribute(value, name));
    private static CSharpAttributeData? FindAttributes(IEnumerable<CSharpAttributeData> attributes, string name) => attributes.FirstOrDefault(value => IsAttribute(value, name));
    private static bool IsAttribute(CSharpAttributeData attribute, string fullName) => string.Equals(attribute.AttributeTypeName, fullName, StringComparison.Ordinal) || attribute.AttributeTypeName.EndsWith("." + fullName.Split('.').Last(), StringComparison.Ordinal) || attribute.AttributeTypeName.EndsWith(fullName, StringComparison.Ordinal);
    private static string? StringValue(MetadataValue? value) => value switch { StringMetadataValue text => text.Value, EnumMetadataValue enumValue => enumValue.MemberName, TypeMetadataValue type => type.TypeName, _ => null };
    private static string? ReadNamedString(CSharpAttributeData attribute, string name) => attribute.NamedArguments.TryGetValue(name, out var value) ? StringValue(value) : null;
    private static void ValidateNamedArguments(CSharpAttributeData attribute, IEnumerable<string> supported, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        var allowed = new HashSet<string>(supported, StringComparer.Ordinal);
        foreach (var name in attribute.NamedArguments.Keys)
            if (!allowed.Contains(name)) AddError(diagnostics, "metadata.graph.attribute-unknown", path, $"Attribute 命名参数 '{name}' 不受支持。");
    }
    private static string[] ReadNamedStringArray(CSharpAttributeData attribute, string name, ICollection<MetadataDiagnostic> diagnostics, string path) { if (!attribute.NamedArguments.TryGetValue(name, out var value) || value is NullMetadataValue) return Array.Empty<string>(); if (value is not ArrayMetadataValue array || array.Values.Any(item => StringValue(item) is null)) { AddError(diagnostics, "metadata.graph.attribute-invalid", path, $"Attribute 参数 '{name}' 必须是字符串数组。"); return Array.Empty<string>(); } return array.Values.Select(item => StringValue(item)!).ToArray(); }
    private static bool ReadNamedBool(CSharpAttributeData attribute, string name) => attribute.NamedArguments.TryGetValue(name, out var value) && ReadBool(value);
    private static bool ReadBool(MetadataValue value) => value is BooleanMetadataValue boolean && boolean.Value;
    private static int ReadNamedInt(CSharpAttributeData attribute, string name) { if (!attribute.NamedArguments.TryGetValue(name, out var value)) return -1; return value switch { NumberMetadataValue number => (int)number.Value, EnumMetadataValue enumValue => (int)enumValue.NumericValue, _ => -1 }; }
    private static int ReadNamedIntOrZero(CSharpAttributeData attribute, string name) { if (!attribute.NamedArguments.TryGetValue(name, out var value)) return 0; return value switch { NumberMetadataValue number => (int)number.Value, EnumMetadataValue enumValue => (int)enumValue.NumericValue, _ => 0 }; }
    private static string? EnumName(MetadataValue? value) => value switch { EnumMetadataValue enumValue => enumValue.MemberName, StringMetadataValue text => text.Value, _ => null };
    private static string[] NormalizeAliases(IEnumerable<string> values, ICollection<MetadataDiagnostic> diagnostics, string path) => NormalizeIdentifiers(values, diagnostics, path);
    private static string[] NormalizeIdentifiers(IEnumerable<string> values, ICollection<MetadataDiagnostic> diagnostics, string path) { var result = new List<string>(); foreach (var value in values) { if (!ValidateIdentifier(value, diagnostics, path)) continue; if (!result.Contains(value, StringComparer.Ordinal)) result.Add(value); else AddError(diagnostics, "metadata.graph.identity-conflict", path, $"标识符 '{value}' 重复。"); } return result.OrderBy(value => value, StringComparer.Ordinal).ToArray(); }
    private static bool AddIdentities(HashSet<string> identities, string id, IEnumerable<string> aliases, ICollection<MetadataDiagnostic> diagnostics, string path) { var valid = true; foreach (var value in new[] { id }.Concat(aliases)) if (!identities.Add(value)) { AddError(diagnostics, "metadata.graph.identity-conflict", path, $"标识符 '{value}' 已被使用。"); valid = false; } return valid; }
    private static bool ValidateIdentifier(string? value, ICollection<MetadataDiagnostic> diagnostics, string path) { if (value is not null && IdentifierPattern.IsMatch(value)) return true; AddError(diagnostics, "metadata.graph.invalid-identifier", path, "标识符不符合稳定标识符约束。"); return false; }
    private static JsonArray ToStringArray(IEnumerable<string> values) => new(values.Select(value => (JsonNode?)JsonValue.Create(value)).ToArray());
    private static string? StringOption(IReadOnlyDictionary<string, JsonElement> options, string name) => options.TryGetValue(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;
    private static string? StringProperty(JsonElement value, string name) => value.TryGetProperty(name, out var property) && property.ValueKind == JsonValueKind.String ? property.GetString() : null;
    private static string? InferDataTypeId(CSharpTypeReferenceModel? type, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        var result = type?.TypeName switch { "System.Int32" => "int", "System.Single" => "float", "System.Double" => "double", "System.String" => "string", "System.Boolean" => "bool", "System.Byte" => "byte", "System.SByte" => "sbyte", "System.Int16" => "short", "System.UInt16" => "ushort", "System.Int64" => "long", "System.UInt32" => "uint", "System.UInt64" => "ulong", "System.Decimal" => "decimal", _ => null };
        if (result is null) AddError(diagnostics, "metadata.graph.invalid-port-data-type", path, $"无法从 CLR 类型 '{type?.TypeName}' 推导 DataTypeId。");
        return result;
    }
    private static void AddError(ICollection<MetadataDiagnostic> diagnostics, string code, string path, string message) => diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, code, path, message));

    private sealed record CatalogRequest(string Id, string Title, string Output);
    private sealed record GraphMetadata(string Id, string Title, IReadOnlyList<string> Aliases, string? Description, string Usage, IReadOnlyList<string> SupportedCatalogIds, string InputMode, string OutputMode, IReadOnlyList<string> AllowedNodeTypeIds, IReadOnlyList<string> AllowedNodeTags, IReadOnlyList<string> AllowedNodeTraits, bool AllowSubgraphs, IReadOnlyList<string> AllowedSubgraphTypeIds);
    private sealed record NodeMetadata(string Id, string Title, string Category, IReadOnlyList<string> Aliases, string? Description, string? Icon, IReadOnlyList<string> MenuPath, IReadOnlyList<string> Tags, IReadOnlyList<string> Traits, IReadOnlyList<string> SubgraphGraphTypeIds);
}
