using System.Text.Json;
using System.Text.Json.Nodes;
using VisualBridge.Metadata.Abstractions;
using VisualBridge.Metadata.Output;

namespace VisualBridge.Metadata.Registry;

/// <summary>从统一 C# 扫描模型生成 Table Catalog V1。</summary>
public sealed class TableMetadataProvider : IVisualBridgeMetadataProvider
{
    private const string ProviderIdValue = "visualbridge.table";
    private const string ModuleIdValue = "visualbridge.table";
    private const string FormatIdValue = "visualbridge.table.catalog";
    private const string SchemaIdValue = "https://visualbridge.dev/schema/visualbridge-table-catalog.schema.json";
    private const string CatalogAttribute = "VisualBridge.Runtime.VisualBridgeTableCatalogAttribute";
    private const string TableTypeAttribute = "VisualBridge.Runtime.VisualBridgeTableTypeAttribute";
    private const string TableColumnAttribute = "VisualBridge.Runtime.VisualBridgeTableColumnAttribute";
    private const string FieldAttribute = "VisualBridge.Runtime.VisualBridgeFieldAttribute";
    private const string ReferenceAttribute = "VisualBridge.Runtime.VisualBridgeReferenceAttribute";

    public MetadataProviderDescriptor Descriptor { get; } = new(
        ProviderIdValue,
        ModuleIdValue,
        MetadataVersion.CurrentApiVersion,
        new MetadataVersion(1, 0, 0),
        new[] { new MetadataFormatDescriptor(FormatIdValue, 1, SchemaIdValue) },
        new HashSet<string>(new[] { CatalogAttribute, TableTypeAttribute, TableColumnAttribute, FieldAttribute, ReferenceAttribute }, StringComparer.Ordinal));

    public MetadataProviderPlan Build(MetadataProviderContext context)
    {
        ArgumentNullException.ThrowIfNull(context);
        var diagnostics = new List<MetadataDiagnostic>();
        try
        {
            context.CancellationToken.ThrowIfCancellationRequested();
            var models = context.Types ?? Array.Empty<CSharpTypeModel>();
            var typeByName = models.ToDictionary(model => model.FullName, StringComparer.Ordinal);
            var requests = ReadCatalogRequests(context.Options, models, context.Assemblies, diagnostics);
            if (requests.Count == 0) AddError(diagnostics, "metadata.table.catalog-empty", "catalogs", "没有可生成的 Table Catalog。");

            var artifacts = new List<MetadataArtifactPlan>();
            foreach (var request in requests.OrderBy(value => value.Output, StringComparer.Ordinal))
            {
                context.CancellationToken.ThrowIfCancellationRequested();
                var catalog = BuildCatalog(context, request, models, typeByName, diagnostics);
                if (catalog is null) continue;
                string relativePath;
                try { relativePath = MetadataOutputPlanner.NormalizeRelativePath(request.Output); }
                catch (MetadataOutputException error) { AddError(diagnostics, "metadata.table.invalid-output-path", request.Output, error.Message); continue; }
                artifacts.Add(new MetadataArtifactPlan(relativePath, Descriptor.Formats[0], new JsonArtifactPayload(catalog), request.SourceIds.Count == 0 ? CollectSourceIds(context, request, models, typeByName) : request.SourceIds));
            }

            if (diagnostics.Any(diagnostic => diagnostic.Severity == MetadataDiagnosticSeverity.Error)) return new MetadataProviderPlan(Array.Empty<MetadataArtifactPlan>(), diagnostics);
            return new MetadataProviderPlan(artifacts, diagnostics);
        }
        catch (OperationCanceledException)
        {
            AddError(diagnostics, "metadata.cancelled", string.Empty, "Table Provider 构建已取消。");
            return new MetadataProviderPlan(Array.Empty<MetadataArtifactPlan>(), diagnostics);
        }
        catch (Exception error)
        {
            AddError(diagnostics, "metadata.table.failed", string.Empty, error.Message);
            return new MetadataProviderPlan(Array.Empty<MetadataArtifactPlan>(), diagnostics);
        }
    }

    private JsonObject? BuildCatalog(MetadataProviderContext context, CatalogRequest request, IReadOnlyList<CSharpTypeModel> models, IReadOnlyDictionary<string, CSharpTypeModel> typeByName, ICollection<MetadataDiagnostic> diagnostics)
    {
        if (!ValidateIdentifier(request.Id, diagnostics, request.Id + ".id") || string.IsNullOrWhiteSpace(request.Title))
        {
            if (string.IsNullOrWhiteSpace(request.Title)) AddError(diagnostics, "metadata.table.invalid-string", request.Id + ".title", "Catalog 标题不能为空。");
            return null;
        }

        var catalogAttributes = context.Assemblies.SelectMany(assembly => (assembly.Attributes ?? Array.Empty<CSharpAttributeData>()).Where(attribute => IsAttribute(attribute, CatalogAttribute)).Select(ReadCatalogAttribute)).Where(value => value is not null && value.Id == request.Id).Cast<CatalogAttributeData>().ToArray();
        if (catalogAttributes.Length == 0)
        {
            AddError(diagnostics, "metadata.table.catalog-missing", request.Id, $"没有程序集声明 Table Catalog '{request.Id}'。");
            return null;
        }
        if (catalogAttributes.Select(value => value.Title).Distinct(StringComparer.Ordinal).Count() != 1)
        {
            AddError(diagnostics, "metadata.table.catalog-conflict", request.Id, "同一 Catalog ID 的程序集标题不一致。");
            return null;
        }
        if (!string.Equals(catalogAttributes[0].Title, request.Title, StringComparison.Ordinal))
        {
            AddError(diagnostics, "metadata.table.title-mismatch", request.Id, "Manifest Catalog 标题与程序集 Attribute 不一致。");
            return null;
        }

        var entries = new List<(CSharpTypeModel Model, TableTypeMetadata Metadata)>();
        foreach (var model in models.OrderBy(value => value.FullName, StringComparer.Ordinal))
        {
            var attributes = model.Attributes.Where(attribute => IsAttribute(attribute, TableTypeAttribute)).ToArray();
            if (attributes.Length == 0) continue;
            if (attributes.Length != 1)
            {
                AddError(diagnostics, "metadata.table.table-type-attribute-duplicate", model.SourcePath, "TableType 类型必须只有一个 Attribute。");
                continue;
            }
            var metadata = ReadTableTypeAttribute(attributes[0], diagnostics, model.SourcePath);
            if (metadata is null || metadata.CatalogId != request.Id) continue;
            entries.Add((model, metadata));
        }
        if (entries.Count == 0)
        {
            AddError(diagnostics, "metadata.table.catalog-empty", request.Id, "Catalog 没有绑定的 Table Type。");
            return null;
        }

        var identities = new HashSet<string>(StringComparer.Ordinal);
        var tableTypes = new List<JsonObject>();
        var sourceEntries = new List<JsonObject>();
        var fieldBuilder = new StructuredMetadataProvider();
        foreach (var entry in entries.OrderBy(value => value.Metadata.Id, StringComparer.Ordinal).ThenBy(value => value.Model.FullName, StringComparer.Ordinal))
        {
            var metadata = entry.Metadata;
            if (!ValidateIdentifier(metadata.Id, diagnostics, entry.Model.SourcePath + ".id")) continue;
            if (string.IsNullOrWhiteSpace(metadata.Title)) { AddError(diagnostics, "metadata.table.invalid-string", entry.Model.SourcePath + ".title", "Table Type 标题不能为空。"); continue; }
            var aliases = NormalizeAliases(metadata.Aliases, diagnostics, entry.Model.SourcePath + ".aliases");
            if (!AddIdentities(identities, metadata.Id, aliases, diagnostics, entry.Model.SourcePath)) continue;
            if (entry.Model.Kind == CSharpTypeKind.Enum || entry.Model.IsAbstract)
            {
                AddError(diagnostics, "metadata.table.type-unsupported", entry.Model.SourcePath, "Table Type 必须是具体 class 或 struct。");
                continue;
            }
            var tableType = BuildTableType(entry.Model, metadata, aliases, typeByName, fieldBuilder, diagnostics);
            if (tableType is null) continue;
            tableTypes.Add(tableType);
            sourceEntries.Add(new JsonObject { ["typeName"] = entry.Model.FullName, ["tableType"] = tableType.DeepClone() });
        }
        if (diagnostics.Any(diagnostic => diagnostic.Severity == MetadataDiagnosticSeverity.Error)) return null;

        var snapshot = new JsonObject
        {
            ["formatVersion"] = 1,
            ["providerId"] = ProviderIdValue,
            ["catalogId"] = request.Id,
            ["title"] = request.Title,
            ["tableTypes"] = new JsonArray(sourceEntries.OrderBy(value => value["typeName"]?.GetValue<string>(), StringComparer.Ordinal).Cast<JsonNode?>().ToArray()),
        };
        var sourceHash = MetadataOutputPlanner.ComputeSemanticSourceHash(snapshot).Replace("sha256:", string.Empty, StringComparison.Ordinal);
        var result = new JsonObject
        {
            ["formatVersion"] = 1,
            ["catalogId"] = request.Id,
            ["title"] = request.Title,
            ["source"] = new JsonObject { ["status"] = "current", ["providerId"] = ProviderIdValue, ["sourceHash"] = sourceHash },
            ["tableTypes"] = new JsonArray(tableTypes.OrderBy(value => value["id"]?.GetValue<string>(), StringComparer.Ordinal).Cast<JsonNode?>().ToArray()),
        };
        try { TableCatalogValidator.Validate(result); }
        catch (Exception error) { AddError(diagnostics, "metadata.table.catalog-invalid", request.Id, error.Message); return null; }
        return result;
    }

    private JsonObject? BuildTableType(CSharpTypeModel model, TableTypeMetadata metadata, string[] aliases, IReadOnlyDictionary<string, CSharpTypeModel> typeByName, StructuredMetadataProvider fieldBuilder, ICollection<MetadataDiagnostic> diagnostics)
    {
        var properties = fieldBuilder.BuildSharedProperties(model, typeByName, diagnostics, model.SourcePath);
        if (properties is null) return null;
        var fieldsById = new Dictionary<string, CSharpFieldModel>(StringComparer.Ordinal);
        foreach (var field in model.Fields)
        {
            var fieldAttribute = field.Attributes.FirstOrDefault(attribute => IsAttribute(attribute, FieldAttribute));
            var id = fieldAttribute is null ? null : StringValue(fieldAttribute.ConstructorArguments.ElementAtOrDefault(0));
            if (id is not null) fieldsById[id] = field;
        }
        var columns = new JsonArray();
        foreach (var propertyNode in properties)
        {
            if (propertyNode is not JsonObject property || property["id"] is null) continue;
            var id = property["id"]!.GetValue<string>();
            if (!fieldsById.TryGetValue(id, out var field)) { AddError(diagnostics, "metadata.table.field-missing", model.SourcePath + "." + id, "Table 列缺少对应字段。"); continue; }
            var tableAttributes = field.Attributes.Where(attribute => IsAttribute(attribute, TableColumnAttribute)).ToArray();
            if (tableAttributes.Length > 1) { AddError(diagnostics, "metadata.table.column-attribute-duplicate", field.SourcePath, "字段必须只有一个 TableColumn Attribute。"); continue; }
            var columnMetadata = tableAttributes.Length == 1 ? ReadTableColumnAttribute(tableAttributes[0], diagnostics, field.SourcePath) : new TableColumnMetadata(null, Array.Empty<string>(), TableCellEncoding.Auto, null, TableCellEncoding.Auto, null);
            if (columnMetadata is null) continue;
            var column = (JsonObject)property.DeepClone();
            column["nameKey"] = columnMetadata.NameKey ?? id;
            column["nameKeyAliases"] = new JsonArray(columnMetadata.NameKeyAliases.OrderBy(value => value, StringComparer.Ordinal).Select(value => (JsonNode?)JsonValue.Create(value)).ToArray());
            var encoding = BuildCellEncoding(column, columnMetadata, field.SourcePath, diagnostics);
            if (encoding is null) continue;
            column["cellEncoding"] = encoding;
            if (field.TypeReference?.Kind == CSharpTypeReferenceKind.Dictionary)
                column["dictionary"] = new JsonObject { ["keyFieldId"] = "key", ["valueFieldId"] = "value" };
            columns.Add(column);
        }
        if (columns.Count == 0) { AddError(diagnostics, "metadata.table.columns-empty", model.SourcePath, "Table Sheet 至少需要一列。"); return null; }

        var sheetId = metadata.SheetId ?? metadata.Id;
        var sheetTitle = metadata.SheetTitle ?? metadata.Title;
        var sheetName = metadata.SheetName ?? sheetTitle;
        var keyColumnId = metadata.KeyColumnId;
        if (keyColumnId is not null && !columns.OfType<JsonObject>().Any(column => MatchesColumnIdentity(column, keyColumnId)))
            AddError(diagnostics, "metadata.table.invalid-reference", model.SourcePath + ".keyColumnId", $"Unknown key column '{keyColumnId}'.");
        var rowPattern = metadata.RowDisplayNamePattern ?? "{" + (keyColumnId ?? columns[0]!["id"]!.GetValue<string>()) + "}";
        var sheet = new JsonObject
        {
            ["id"] = sheetId,
            ["aliases"] = new JsonArray(),
            ["title"] = sheetTitle,
            ["name"] = sheetName,
            ["nameAliases"] = new JsonArray(metadata.SheetNameAliases.OrderBy(value => value, StringComparer.Ordinal).Select(value => (JsonNode?)JsonValue.Create(value)).ToArray()),
            ["rowDisplayNamePattern"] = rowPattern,
            ["columns"] = columns,
        };
        if (keyColumnId is not null) sheet["keyColumnId"] = keyColumnId;
        if (metadata.PartitionNamePattern is not null)
        {
            if (metadata.PartitionNamePattern.Count(value => value == '{') != 1
                || metadata.PartitionNamePattern.Count(value => value == '}') != 1
                || !metadata.PartitionNamePattern.Contains("{part}", StringComparison.Ordinal))
            {
                AddError(diagnostics, "metadata.table.invalid-partition", model.SourcePath + ".partition.namePattern", "Partition name pattern must contain exactly one '{part}' placeholder.");
                return null;
            }
            var dedup = metadata.PartitionDeduplicateByColumnId ?? keyColumnId;
            if (dedup is null) { AddError(diagnostics, "metadata.table.invalid-partition", model.SourcePath, "Partition 需要 deduplication column 或 key column。"); return null; }
            if (!columns.OfType<JsonObject>().Any(column => MatchesColumnIdentity(column, dedup)))
                AddError(diagnostics, "metadata.table.invalid-reference", model.SourcePath + ".partition.deduplicateByColumnId", $"Unknown deduplication column '{dedup}'.");
            sheet["partition"] = new JsonObject { ["namePattern"] = metadata.PartitionNamePattern, ["deduplicateByColumnId"] = dedup, ["duplicatePolicy"] = DuplicatePolicyValue(metadata.DuplicatePolicy) };
        }
        var result = new JsonObject
        {
            ["id"] = metadata.Id,
            ["title"] = metadata.Title,
            ["aliases"] = new JsonArray(aliases.Select(value => (JsonNode?)JsonValue.Create(value)).ToArray()),
            ["source"] = new JsonObject { ["providerId"] = ProviderIdValue, ["typeName"] = model.FullName },
            ["csv"] = new JsonObject { ["delimiter"] = metadata.CsvDelimiter },
            ["sheets"] = new JsonArray(sheet),
        };
        if (metadata.Description is not null) result["description"] = metadata.Description;
        return result;
    }

    private static JsonObject? BuildCellEncoding(JsonObject column, TableColumnMetadata metadata, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        var kind = metadata.CellEncoding;
        var valueType = column["valueType"]?.GetValue<string>();
        if (kind == TableCellEncoding.Auto) kind = valueType is "json" or "object" or "array" ? TableCellEncoding.Json : TableCellEncoding.Scalar;
        if (kind == TableCellEncoding.Scalar)
        {
            if (valueType is not ("string" or "number" or "boolean"))
            {
                AddError(diagnostics, "metadata.table.invalid-cell-encoding", path, "Scalar encoding 只能用于原始值。");
                return null;
            }
            return new JsonObject { ["kind"] = "scalar" };
        }
        if (kind == TableCellEncoding.Json) return new JsonObject { ["kind"] = "json" };
        if (kind != TableCellEncoding.Delimited) { AddError(diagnostics, "metadata.table.invalid-cell-encoding", path, "未知的 cell encoding。"); return null; }
        if (string.IsNullOrEmpty(metadata.Separator)) { AddError(diagnostics, "metadata.table.invalid-cell-encoding", path, "Delimited 列必须声明 separator。"); return null; }
        if (valueType is not ("array" or "object")) { AddError(diagnostics, "metadata.table.invalid-cell-encoding", path, "Delimited encoding 只能用于 array 或 object。"); return null; }
        var encoding = new JsonObject { ["kind"] = "delimited", ["separator"] = metadata.Separator };
        if (valueType == "array" && column["item"] is JsonObject item)
        {
            var itemKind = metadata.ItemCellEncoding;
            if (itemKind == TableCellEncoding.Auto) itemKind = item["valueType"]?.GetValue<string>() == "object" ? TableCellEncoding.Json : TableCellEncoding.Scalar;
            var itemEncoding = BuildItemCellEncoding(item, itemKind, metadata.ItemSeparator, path + ".item", diagnostics);
            if (itemEncoding is null) return null;
            encoding["item"] = itemEncoding;
        }
        return encoding;
    }

    private static JsonObject? BuildItemCellEncoding(JsonObject item, TableCellEncoding kind, string? separator, string path, ICollection<MetadataDiagnostic> diagnostics)
    {
        if (kind == TableCellEncoding.Scalar)
        {
            if (item["valueType"]?.GetValue<string>() is not ("string" or "number" or "boolean"))
            {
                AddError(diagnostics, "metadata.table.invalid-cell-encoding", path, "Scalar item encoding 只能用于原始值。");
                return null;
            }
            return new JsonObject { ["kind"] = "scalar" };
        }
        if (kind == TableCellEncoding.Json) return new JsonObject { ["kind"] = "json" };
        if (kind != TableCellEncoding.Delimited || string.IsNullOrEmpty(separator)) { AddError(diagnostics, "metadata.table.invalid-cell-encoding", path, "Delimited item encoding 必须声明 separator。"); return null; }
        var valueType = item["valueType"]?.GetValue<string>();
        if (valueType is not ("object" or "array")) { AddError(diagnostics, "metadata.table.invalid-cell-encoding", path, "Delimited item encoding 需要 object 或 array。"); return null; }
        return new JsonObject { ["kind"] = "delimited", ["separator"] = separator };
    }

    private static IReadOnlyList<string> CollectSourceIds(
        MetadataProviderContext context,
        CatalogRequest request,
        IReadOnlyList<CSharpTypeModel> models,
        IReadOnlyDictionary<string, CSharpTypeModel> typeByName)
    {
        var ids = new HashSet<string>(StringComparer.Ordinal);
        foreach (var assembly in context.Assemblies) if ((assembly.Attributes ?? Array.Empty<CSharpAttributeData>()).Any(attribute => IsAttribute(attribute, CatalogAttribute) && StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)) == request.Id)) ids.Add(assembly.RelativePath);
        var visitedTypes = new HashSet<string>(StringComparer.Ordinal);
        foreach (var model in models)
        {
            var table = model.Attributes.FirstOrDefault(attribute => IsAttribute(attribute, TableTypeAttribute) && StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0)) == request.Id);
            if (table is null) continue;
            CollectModel(model);
        }
        return ids.OrderBy(value => value, StringComparer.Ordinal).ToArray();

        void CollectModel(CSharpTypeModel model)
        {
            if (!visitedTypes.Add(model.FullName)) return;
            ids.Add(model.SourcePath);
            foreach (var field in model.Fields.Where(field => field.Attributes.Any(attribute => IsAttribute(attribute, FieldAttribute))))
            {
                ids.Add(field.SourcePath);
                CollectReference(field.TypeReference);
            }
        }

        void CollectReference(CSharpTypeReferenceModel? reference)
        {
            if (reference is null) return;
            if (reference.Kind == CSharpTypeReferenceKind.Named && typeByName.TryGetValue(reference.TypeName, out var model)) CollectModel(model);
            CollectReference(reference.Element);
            CollectReference(reference.Key);
            CollectReference(reference.Value);
        }
    }

    private static IReadOnlyList<CatalogRequest> ReadCatalogRequests(IReadOnlyDictionary<string, JsonElement> options, IReadOnlyList<CSharpTypeModel> models, IReadOnlyList<CSharpAssemblySnapshot> assemblies, ICollection<MetadataDiagnostic> diagnostics)
    {
        var result = new List<CatalogRequest>();
        if (options.TryGetValue("catalogs", out var catalogs) && catalogs.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in catalogs.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object) { AddError(diagnostics, "metadata.table.options-invalid", "catalogs", "catalog 配置必须是对象。"); continue; }
                var id = StringProperty(item, "id") ?? StringProperty(item, "catalogId");
                var catalogTitle = StringProperty(item, "title");
                var catalogOutput = StringProperty(item, "output") ?? StringProperty(item, "outputPath");
                if (id is null || catalogTitle is null || catalogOutput is null) { AddError(diagnostics, "metadata.table.options-invalid", "catalogs", "catalog 配置需要 id、title 和 output。"); continue; }
                if (!catalogOutput.EndsWith(".vbtablecatalog", StringComparison.Ordinal)) { AddError(diagnostics, "metadata.table.output-extension", catalogOutput, "Table Catalog 输出必须使用 .vbtablecatalog 扩展名。"); continue; }
                result.Add(new CatalogRequest(id, catalogTitle, catalogOutput, Array.Empty<string>()));
            }
            AddDuplicateRequestDiagnostics(result, diagnostics);
            return result;
        }
        if (options.TryGetValue("catalogId", out var catalogId) && options.TryGetValue("title", out var titleOption) && options.TryGetValue("output", out var outputOption))
        {
            var id = catalogId.ValueKind == JsonValueKind.String ? catalogId.GetString() : null;
            var text = titleOption.ValueKind == JsonValueKind.String ? titleOption.GetString() : null;
            var path = outputOption.ValueKind == JsonValueKind.String ? outputOption.GetString() : null;
            if (id is not null && text is not null && path is not null)
            {
                if (!path.EndsWith(".vbtablecatalog", StringComparison.Ordinal)) AddError(diagnostics, "metadata.table.output-extension", path, "Table Catalog 输出必须使用 .vbtablecatalog 扩展名。");
                else result.Add(new CatalogRequest(id, text, path, Array.Empty<string>()));
            }
            else AddError(diagnostics, "metadata.table.options-invalid", "catalog", "catalog 配置需要字符串 catalogId、title 和 output。");
            return result;
        }
        foreach (var attribute in assemblies.SelectMany(assembly => assembly.Attributes ?? Array.Empty<CSharpAttributeData>()).Where(attribute => IsAttribute(attribute, CatalogAttribute)))
        {
            var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0));
            var text = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1));
            if (id is not null && text is not null) result.Add(new CatalogRequest(id, text, id + ".vbtablecatalog", Array.Empty<string>()));
        }
        return result.GroupBy(value => value.Id, StringComparer.Ordinal).Select(value => value.First()).ToArray();
    }

    private static void AddDuplicateRequestDiagnostics(IReadOnlyList<CatalogRequest> requests, ICollection<MetadataDiagnostic> diagnostics)
    {
        foreach (var duplicate in requests.GroupBy(value => value.Output, StringComparer.Ordinal).Where(group => group.Count() > 1))
            AddError(diagnostics, "metadata.table.duplicate-output", duplicate.Key, "多个 Table Catalog 使用了同一输出路径。");
        foreach (var duplicate in requests.GroupBy(value => value.Id, StringComparer.Ordinal).Where(group => group.Count() > 1))
            AddError(diagnostics, "metadata.table.duplicate-catalog", duplicate.Key, "同一 Table Catalog ID 重复配置。");
    }

    private static CatalogAttributeData? ReadCatalogAttribute(CSharpAttributeData attribute)
    {
        var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0));
        var title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1));
        return id is null || title is null ? null : new CatalogAttributeData(id, title);
    }

    private static TableTypeMetadata? ReadTableTypeAttribute(CSharpAttributeData attribute, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        ValidateNamedArguments(attribute, new[] { "Aliases", "Description", "CsvDelimiter", "SheetId", "SheetTitle", "SheetName", "SheetNameAliases", "RowDisplayNamePattern", "KeyColumnId", "PartitionNamePattern", "PartitionDeduplicateByColumnId", "DuplicatePolicy" }, diagnostics, path);
        var catalogId = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0));
        var id = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(1));
        var title = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(2));
        if (catalogId is null || id is null || title is null) { AddError(diagnostics, "metadata.table.attribute-invalid", path, "TableType Attribute 构造参数无效。"); return null; }
        var duplicatePolicy = EnumName(attribute.NamedArguments, "DuplicatePolicy") ?? "Error";
        if (duplicatePolicy is not ("Error" or "KeepFirst" or "KeepLast")) AddError(diagnostics, "metadata.table.attribute-invalid", path + ".DuplicatePolicy", "DuplicatePolicy 必须是 Error、KeepFirst 或 KeepLast。");
        return new TableTypeMetadata(catalogId, id, title, StringArray(attribute.NamedArguments, "Aliases"), StringValue(attribute.NamedArguments, "Description"), StringValue(attribute.NamedArguments, "CsvDelimiter") ?? "\t", StringValue(attribute.NamedArguments, "SheetId"), StringValue(attribute.NamedArguments, "SheetTitle"), StringValue(attribute.NamedArguments, "SheetName"), StringArray(attribute.NamedArguments, "SheetNameAliases"), StringValue(attribute.NamedArguments, "RowDisplayNamePattern"), StringValue(attribute.NamedArguments, "KeyColumnId"), StringValue(attribute.NamedArguments, "PartitionNamePattern"), StringValue(attribute.NamedArguments, "PartitionDeduplicateByColumnId"), duplicatePolicy);
    }

    private static TableColumnMetadata? ReadTableColumnAttribute(CSharpAttributeData attribute, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        ValidateNamedArguments(attribute, new[] { "NameKeyAliases", "CellEncoding", "Separator", "ItemCellEncoding", "ItemSeparator" }, diagnostics, path);
        var nameKey = StringValue(attribute.ConstructorArguments.ElementAtOrDefault(0));
        var aliases = StringArray(attribute.NamedArguments, "NameKeyAliases");
        var kind = ParseEncoding(attribute.NamedArguments, "CellEncoding", TableCellEncoding.Auto, diagnostics, path);
        var itemKind = ParseEncoding(attribute.NamedArguments, "ItemCellEncoding", TableCellEncoding.Auto, diagnostics, path);
        return new TableColumnMetadata(nameKey, aliases, kind, StringValue(attribute.NamedArguments, "Separator"), itemKind, StringValue(attribute.NamedArguments, "ItemSeparator"));
    }

    private static TableCellEncoding ParseEncoding(IReadOnlyDictionary<string, MetadataValue> values, string name, TableCellEncoding fallback, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        if (!values.TryGetValue(name, out var value)) return fallback;
        var text = value switch { EnumMetadataValue enumValue => enumValue.MemberName, StringMetadataValue stringValue => stringValue.Value, _ => null };
        return text?.ToLowerInvariant() switch { "auto" => TableCellEncoding.Auto, "scalar" => TableCellEncoding.Scalar, "json" => TableCellEncoding.Json, "delimited" => TableCellEncoding.Delimited, _ => InvalidEncoding(diagnostics, path, name) };
    }

    private static TableCellEncoding InvalidEncoding(ICollection<MetadataDiagnostic> diagnostics, string path, string name) { AddError(diagnostics, "metadata.table.attribute-invalid", path, $"未知的 {name} 编码。"); return TableCellEncoding.Auto; }
    private static string? EnumName(IReadOnlyDictionary<string, MetadataValue> values, string name) => values.TryGetValue(name, out var value) && value is EnumMetadataValue enumValue ? enumValue.MemberName : values.TryGetValue(name, out value) && value is StringMetadataValue stringValue ? stringValue.Value : null;
    private static string DuplicatePolicyValue(string value) => value switch
    {
        "KeepFirst" => "keepFirst",
        "KeepLast" => "keepLast",
        _ => "error",
    };
    private static bool MatchesColumnIdentity(JsonObject column, string identity) => string.Equals(column["id"]?.GetValue<string>(), identity, StringComparison.Ordinal)
        || column["aliases"] is JsonArray aliases && aliases.Any(value => string.Equals(value?.GetValue<string>(), identity, StringComparison.Ordinal));
    private static string? StringValue(MetadataValue? value) => value is StringMetadataValue text ? text.Value : null;
    private static string? StringValue(IReadOnlyDictionary<string, MetadataValue> values, string name) => values.TryGetValue(name, out var value) ? StringValue(value) : null;
    private static string[] StringArray(IReadOnlyDictionary<string, MetadataValue> values, string name) => values.TryGetValue(name, out var value) && value is ArrayMetadataValue array ? array.Values.OfType<StringMetadataValue>().Select(item => item.Value).ToArray() : Array.Empty<string>();
    private static string? StringProperty(JsonElement value, string name) => value.TryGetProperty(name, out var property) && property.ValueKind == JsonValueKind.String ? property.GetString() : null;
    private static bool IsAttribute(CSharpAttributeData attribute, string name) => string.Equals(attribute.AttributeTypeName, name, StringComparison.Ordinal);
    private static string[] NormalizeAliases(string[] aliases, ICollection<MetadataDiagnostic> diagnostics, string path) { var result = aliases.Distinct(StringComparer.Ordinal).OrderBy(value => value, StringComparer.Ordinal).ToArray(); foreach (var alias in aliases) ValidateIdentifier(alias, diagnostics, path); if (result.Length != aliases.Length) AddError(diagnostics, "metadata.table.identity-conflict", path, "alias 不能重复。"); return result; }
    private static void ValidateNamedArguments(CSharpAttributeData attribute, IEnumerable<string> supported, ICollection<MetadataDiagnostic> diagnostics, string path)
    {
        var supportedSet = supported.ToHashSet(StringComparer.Ordinal);
        foreach (var name in attribute.NamedArguments.Keys)
            if (!supportedSet.Contains(name)) AddError(diagnostics, "metadata.table.attribute-unknown", path, $"不支持的 Attribute 命名参数 '{name}'。");
    }
    private static bool AddIdentities(ISet<string> identities, string id, IEnumerable<string> aliases, ICollection<MetadataDiagnostic> diagnostics, string path) { var ok = identities.Add(id); foreach (var alias in aliases) if (!identities.Add(alias)) { AddError(diagnostics, "metadata.table.identity-conflict", path, $"标识符 '{alias}' 重复。"); ok = false; } if (!ok && identities.Contains(id)) AddError(diagnostics, "metadata.table.identity-conflict", path, $"标识符 '{id}' 重复。"); return ok; }
    private static bool ValidateIdentifier(string value, ICollection<MetadataDiagnostic> diagnostics, string path) { if (!System.Text.RegularExpressions.Regex.IsMatch(value, "^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", System.Text.RegularExpressions.RegexOptions.CultureInvariant)) { AddError(diagnostics, "metadata.table.invalid-identifier", path, "标识符无效。"); return false; } return true; }
    private static void AddError(ICollection<MetadataDiagnostic> diagnostics, string code, string path, string message) => diagnostics.Add(new MetadataDiagnostic(MetadataDiagnosticSeverity.Error, code, path, message));

    private sealed record CatalogRequest(string Id, string Title, string Output, IReadOnlyList<string> SourceIds);
    private sealed record CatalogAttributeData(string Id, string Title);
    private sealed record TableTypeMetadata(string CatalogId, string Id, string Title, string[] Aliases, string? Description, string CsvDelimiter, string? SheetId, string? SheetTitle, string? SheetName, string[] SheetNameAliases, string? RowDisplayNamePattern, string? KeyColumnId, string? PartitionNamePattern, string? PartitionDeduplicateByColumnId, string DuplicatePolicy);
    private sealed record TableColumnMetadata(string? NameKey, string[] NameKeyAliases, TableCellEncoding CellEncoding, string? Separator, TableCellEncoding ItemCellEncoding, string? ItemSeparator);
    private enum TableCellEncoding { Auto, Scalar, Json, Delimited }
}
