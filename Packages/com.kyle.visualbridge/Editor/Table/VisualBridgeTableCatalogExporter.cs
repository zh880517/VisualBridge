using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using Newtonsoft.Json.Linq;
using VisualBridge.Runtime;

namespace VisualBridge.Editor
{
    /// <summary>
    /// Table Catalog Exporter：从显式 C# Table metadata 生成确定性的 .vbtablecatalog。
    /// VS Code、MCP 和 Table Compiler 只消费生成后的 Catalog，不解析业务程序集。
    /// </summary>
    public static class VisualBridgeTableCatalogExporter
    {
        public const string ProviderId = VisualBridgeStructuredCatalogExporter.ProviderId;

        public static VisualBridgeCatalogExportResult Export(string unityProjectRoot, VisualBridgeCatalogExportMode mode)
        {
            var profile = VisualBridgeIntegrationProfileLoader.Load(unityProjectRoot);
            var plans = profile.CatalogExports
                .Where(export => export.OutputPath.EndsWith(".vbtablecatalog", StringComparison.Ordinal))
                .Select(export => BuildPlan(profile.ProjectRoot, export))
                .OrderBy(plan => plan.OutputPath, StringComparer.Ordinal)
                .ToArray();
            ValidateAuthoringProjectBindings(profile, plans);

            var outputs = new List<VisualBridgeCatalogExportOutput>(plans.Length);
            foreach (var plan in plans)
            {
                var existingBytes = File.Exists(plan.OutputPath) ? File.ReadAllBytes(plan.OutputPath) : null;
                outputs.Add(new VisualBridgeCatalogExportOutput(
                    plan.OutputPath,
                    plan.ExpectedHash,
                    existingBytes == null ? null : VisualBridgeStructuredCatalogExporter.HashBytes(existingBytes),
                    existingBytes == null || !existingBytes.SequenceEqual(plan.Bytes)));
            }

            if (mode == VisualBridgeCatalogExportMode.Generate)
            {
                for (var index = 0; index < plans.Length; index++)
                {
                    if (outputs[index].Changed)
                    {
                        VisualBridgeStructuredCatalogExporter.WriteAtomically(plans[index], outputs[index].PreviousSha256);
                    }
                }
            }

            return new VisualBridgeCatalogExportResult(mode, outputs);
        }

        private static VisualBridgeStructuredCatalogExporter.ExportPlan BuildPlan(
            string projectRoot,
            VisualBridgeResolvedCatalogExport export)
        {
            var tableTypes = new List<JObject>();
            var sourceEntries = new List<JObject>();
            var identities = new HashSet<string>(StringComparer.Ordinal);
            string catalogTitle = null;

            foreach (var registeredName in export.Types)
            {
                var type = Type.GetType(registeredName, false, false);
                if (type == null)
                {
                    throw Error("catalog.typeNotFound", registeredName, "Registered table type could not be resolved.");
                }

                VisualBridgeStructuredCatalogExporter.ValidateRootType(type, registeredName);
                var catalogMetadataMatches = type.Assembly
                    .GetCustomAttributes<VisualBridgeTableCatalogAttribute>()
                    .Where(attribute => string.Equals(attribute.CatalogId, export.CatalogId, StringComparison.Ordinal))
                    .ToArray();
                if (catalogMetadataMatches.Length == 0)
                {
                    throw Error("catalog.metadataMissing", registeredName, $"Assembly does not declare table catalog metadata for '{export.CatalogId}'.");
                }

                if (catalogMetadataMatches.Length != 1)
                {
                    throw Error("catalog.duplicateMetadata", registeredName, $"Assembly declares table catalog metadata for '{export.CatalogId}' more than once.");
                }

                var catalogMetadata = catalogMetadataMatches[0];

                catalogTitle = catalogTitle ?? catalogMetadata.Title;
                if (!string.Equals(catalogMetadata.Title, export.Title, StringComparison.Ordinal))
                {
                    throw Error("catalog.titleMismatch", registeredName, "Profile and assembly table catalog titles differ.");
                }

                var typeMetadataMatches = type.GetCustomAttributes<VisualBridgeTableTypeAttribute>().ToArray();
                if (typeMetadataMatches.Length == 0)
                {
                    throw Error("catalog.metadataMissing", registeredName, "Type does not declare VisualBridgeTableType metadata.");
                }

                if (typeMetadataMatches.Length != 1)
                {
                    throw Error("catalog.duplicateMetadata", registeredName, "Type declares duplicate VisualBridgeTableType metadata.");
                }

                var metadata = typeMetadataMatches[0];

                if (!string.Equals(metadata.CatalogId, export.CatalogId, StringComparison.Ordinal))
                {
                    throw Error("catalog.catalogIdMismatch", registeredName, "Table type metadata belongs to a different catalog.");
                }

                VisualBridgeStructuredCatalogExporter.ValidateIdentifier(metadata.Id, registeredName + ".id");
                VisualBridgeStructuredCatalogExporter.ValidateNonEmpty(metadata.Title, registeredName + ".title");
                VisualBridgeStructuredCatalogExporter.ValidateAliases(metadata.Id, metadata.Aliases, registeredName + ".aliases");
                foreach (var identity in new[] { metadata.Id }.Concat(metadata.Aliases))
                {
                    if (!identities.Add(identity))
                    {
                        throw Error("catalog.identityConflict", registeredName, $"Table type identity '{identity}' is already used.");
                    }
                }

                var tableType = BuildTableType(type, metadata, registeredName);
                tableTypes.Add(tableType);
                sourceEntries.Add(new JObject
                {
                    ["assemblyQualifiedName"] = registeredName,
                    ["tableType"] = VisualBridgeStructuredCatalogExporter.Canonicalize(tableType),
                });
            }

            if (catalogTitle == null)
            {
                throw Error("catalog.empty", export.CatalogId, "Table catalog export has no registered types.");
            }

            tableTypes.Sort((left, right) => StringComparer.Ordinal.Compare(left.Value<string>("id"), right.Value<string>("id")));
            sourceEntries.Sort((left, right) =>
            {
                var leftType = (JObject)left["tableType"];
                var rightType = (JObject)right["tableType"];
                var idComparison = StringComparer.Ordinal.Compare(leftType.Value<string>("id"), rightType.Value<string>("id"));
                return idComparison != 0
                    ? idComparison
                    : StringComparer.Ordinal.Compare(left.Value<string>("assemblyQualifiedName"), right.Value<string>("assemblyQualifiedName"));
            });

            var snapshot = new JObject
            {
                ["formatVersion"] = 1,
                ["providerId"] = ProviderId,
                ["catalogId"] = export.CatalogId,
                ["title"] = export.Title,
                ["tableTypes"] = new JArray(sourceEntries),
            };
            var snapshotBytes = VisualBridgeStructuredCatalogExporter.Utf8WithoutBom.GetBytes(
                VisualBridgeStructuredCatalogExporter.WriteCompact(VisualBridgeStructuredCatalogExporter.Canonicalize(snapshot)));
            var catalog = new JObject
            {
                ["formatVersion"] = 1,
                ["catalogId"] = export.CatalogId,
                ["title"] = export.Title,
                ["source"] = new JObject
                {
                    ["status"] = "current",
                    ["providerId"] = ProviderId,
                    ["sourceHash"] = VisualBridgeStructuredCatalogExporter.HashBytes(snapshotBytes),
                },
                ["tableTypes"] = new JArray(tableTypes),
            };

            VisualBridgeTableCatalogValidator.Validate(catalog);
            var bytes = VisualBridgeStructuredCatalogExporter.Utf8WithoutBom.GetBytes(
                VisualBridgeStructuredCatalogExporter.WriteIndented(catalog));
            return new VisualBridgeStructuredCatalogExporter.ExportPlan(
                projectRoot,
                export.OutputPath,
                bytes,
                VisualBridgeStructuredCatalogExporter.HashBytes(bytes),
                catalog);
        }

        private static JObject BuildTableType(Type type, VisualBridgeTableTypeAttribute metadata, string path)
        {
            var fields = VisualBridgeStructuredCatalogExporter.BuildFields(type, new HashSet<Type>(), path);
            var fieldInfos = type.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly)
                .Where(field => field.GetCustomAttribute<VisualBridgeFieldAttribute>() != null)
                .ToDictionary(field => field.GetCustomAttribute<VisualBridgeFieldAttribute>().Id, StringComparer.Ordinal);

            var columns = new JArray();
            foreach (var field in fields.Cast<JObject>())
            {
                var id = field.Value<string>("id");
                if (!fieldInfos.TryGetValue(id, out var fieldInfo))
                {
                    throw Error("catalog.metadataMissing", path + "." + id, "Table column requires a matching VisualBridgeField metadata field.");
                }

                var columnMetadata = fieldInfo.GetCustomAttribute<VisualBridgeTableColumnAttribute>();
                var column = (JObject)field.DeepClone();
                column["nameKey"] = columnMetadata?.NameKey ?? id;
                column["nameKeyAliases"] = new JArray((columnMetadata?.NameKeyAliases ?? Array.Empty<string>()).OrderBy(value => value, StringComparer.Ordinal));
                column["cellEncoding"] = BuildCellEncoding(column, columnMetadata, path + "." + id);
                if (VisualBridgeStructuredCatalogExporter.TryGetDictionaryTypes(fieldInfo.FieldType, out _, out _))
                {
                    column["dictionary"] = new JObject
                    {
                        ["keyFieldId"] = "key",
                        ["valueFieldId"] = "value",
                    };
                }
                columns.Add(column);
            }

            var sheetId = metadata.SheetId ?? metadata.Id;
            var sheetTitle = metadata.SheetTitle ?? metadata.Title;
            var sheetName = metadata.SheetName ?? sheetTitle;
            var keyColumnId = metadata.KeyColumnId;
            if (keyColumnId != null && !columns.Cast<JObject>().Any(column => column.Value<string>("id") == keyColumnId))
            {
                throw Error("catalog.invalidReference", path + ".keyColumnId", $"Unknown key column '{keyColumnId}'.");
            }

            var rowDisplayNamePattern = metadata.RowDisplayNamePattern
                ?? "{" + (keyColumnId ?? columns[0].Value<string>("id")) + "}";
            var sheet = new JObject
            {
                ["id"] = sheetId,
                ["aliases"] = new JArray(),
                ["title"] = sheetTitle,
                ["name"] = sheetName,
                ["rowDisplayNamePattern"] = rowDisplayNamePattern,
                ["nameAliases"] = new JArray(metadata.SheetNameAliases.OrderBy(value => value, StringComparer.Ordinal)),
                ["columns"] = columns,
            };
            if (keyColumnId != null)
            {
                sheet["keyColumnId"] = keyColumnId;
            }

            if (metadata.PartitionNamePattern != null)
            {
                var deduplicateBy = metadata.PartitionDeduplicateByColumnId ?? keyColumnId;
                if (deduplicateBy == null)
                {
                    throw Error("catalog.invalidPartition", path + ".partition", "Partition requires a deduplication column or key column.");
                }

                sheet["partition"] = new JObject
                {
                    ["namePattern"] = metadata.PartitionNamePattern,
                    ["deduplicateByColumnId"] = deduplicateBy,
                    ["duplicatePolicy"] = metadata.DuplicatePolicy.ToString().ToLowerInvariant(),
                };
            }

            var result = new JObject
            {
                ["id"] = metadata.Id,
                ["title"] = metadata.Title,
                ["aliases"] = new JArray(metadata.Aliases.OrderBy(value => value, StringComparer.Ordinal)),
                ["source"] = new JObject
                {
                    ["providerId"] = ProviderId,
                    ["typeName"] = type.FullName,
                },
                ["csv"] = new JObject { ["delimiter"] = metadata.CsvDelimiter },
                ["sheets"] = new JArray(sheet),
            };
            if (metadata.Description != null)
            {
                result["description"] = metadata.Description;
            }

            return result;
        }

        private static JObject BuildCellEncoding(
            JObject column,
            VisualBridgeTableColumnAttribute metadata,
            string path)
        {
            var kind = metadata?.CellEncoding ?? VisualBridgeTableCellEncodingKind.Auto;
            if (kind == VisualBridgeTableCellEncodingKind.Auto)
            {
                var valueType = column.Value<string>("valueType");
                kind = valueType == "json" || valueType == "object" || valueType == "array"
                    ? VisualBridgeTableCellEncodingKind.Json
                    : VisualBridgeTableCellEncodingKind.Scalar;
            }

            switch (kind)
            {
                case VisualBridgeTableCellEncodingKind.Scalar:
                    return new JObject { ["kind"] = "scalar" };
                case VisualBridgeTableCellEncodingKind.Json:
                    return new JObject { ["kind"] = "json" };
                case VisualBridgeTableCellEncodingKind.Delimited:
                {
                    if (string.IsNullOrEmpty(metadata?.Separator))
                    {
                        throw Error("catalog.invalidMetadata", path + ".separator", "Delimited table columns require a non-empty separator.");
                    }

                    var delimited = new JObject
                    {
                        ["kind"] = "delimited",
                        ["separator"] = metadata.Separator,
                    };
                    if (column.Value<string>("valueType") == "array" && column["item"] is JObject item)
                    {
                        var itemKind = metadata.ItemCellEncoding;
                        if (itemKind == VisualBridgeTableCellEncodingKind.Auto)
                        {
                            itemKind = item.Value<string>("valueType") == "object"
                                ? VisualBridgeTableCellEncodingKind.Json
                                : VisualBridgeTableCellEncodingKind.Scalar;
                        }

                        delimited["item"] = BuildItemCellEncoding(item, itemKind, metadata.ItemSeparator, path + ".item");
                    }

                    return delimited;
                }
                default:
                    throw Error("catalog.invalidMetadata", path + ".cellEncoding", "Unsupported table cell encoding.");
            }
        }

        private static JObject BuildItemCellEncoding(
            JObject item,
            VisualBridgeTableCellEncodingKind kind,
            string separator,
            string path)
        {
            if (kind == VisualBridgeTableCellEncodingKind.Scalar)
            {
                return new JObject { ["kind"] = "scalar" };
            }

            if (kind == VisualBridgeTableCellEncodingKind.Json)
            {
                return new JObject { ["kind"] = "json" };
            }

            if (kind != VisualBridgeTableCellEncodingKind.Delimited || string.IsNullOrEmpty(separator))
            {
                throw Error("catalog.invalidMetadata", path + ".separator", "Delimited item encoding requires a non-empty separator.");
            }

            if (item.Value<string>("valueType") != "object" && item.Value<string>("valueType") != "array")
            {
                throw Error("catalog.invalidMetadata", path, "Delimited item encoding requires an object or array item definition.");
            }

            return new JObject
            {
                ["kind"] = "delimited",
                ["separator"] = separator,
            };
        }

        private static VisualBridgeIntegrationException Error(string code, string path, string message)
        {
            return VisualBridgeIntegrationProfileLoader.Error(code, path, message);
        }

        private static void ValidateAuthoringProjectBindings(
            VisualBridgeResolvedProfile profile,
            IReadOnlyList<VisualBridgeStructuredCatalogExporter.ExportPlan> plans)
        {
            if (plans.Count == 0)
            {
                return;
            }

            var project = VisualBridgeAuthoringProjectParser.Parse(profile.AuthoringProjectPath);
            var pathComparer = Path.DirectorySeparatorChar == '\\' ? StringComparer.OrdinalIgnoreCase : StringComparer.Ordinal;
            var plansByPath = plans.ToDictionary(plan => Path.GetFullPath(plan.OutputPath), pathComparer);
            var bindings = new Dictionary<VisualBridgeStructuredCatalogExporter.ExportPlan, Dictionary<string, List<string>>>();
            var globalIdentities = new Dictionary<string, string>(StringComparer.Ordinal);

            foreach (var plan in plans)
            {
                var perType = new Dictionary<string, List<string>>(StringComparer.Ordinal);
                foreach (var tableType in ((JArray)plan.Catalog["tableTypes"]).Cast<JObject>())
                {
                    var id = tableType.Value<string>("id");
                    perType.Add(id, new List<string>());
                    foreach (var identity in new[] { id }.Concat(((JArray)tableType["aliases"]).Values<string>()))
                    {
                        if (!globalIdentities.TryAdd(identity, plan.OutputPath))
                        {
                            throw Error("profile.catalogIdentityConflict", plan.OutputPath, $"Table Type identity '{identity}' is exported more than once.");
                        }
                    }
                }

                bindings.Add(plan, perType);
            }

            foreach (var documentType in project.DocumentTypes.Where(value => value.Editor == "table"))
            {
                foreach (var relativeCatalog in documentType.Catalogs)
                {
                    var catalogPath = VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, relativeCatalog, documentType.Id + ".catalogs");
                    if (!plansByPath.TryGetValue(catalogPath, out var plan))
                    {
                        continue;
                    }

                    var matches = ((JArray)plan.Catalog["tableTypes"])
                        .Cast<JObject>()
                        .Where(tableType => string.Equals(tableType.Value<string>("id"), documentType.Id, StringComparison.Ordinal)
                            || ((JArray)tableType["aliases"]).Values<string>().Contains(documentType.Id, StringComparer.Ordinal))
                        .ToArray();
                    if (matches.Length == 0)
                    {
                        throw Error("profile.catalogDocumentTypeUnbound", documentType.Id, $"Table Document Type does not resolve to a Table Type in Unity-owned Catalog '{relativeCatalog}'.");
                    }

                    if (matches.Length != 1)
                    {
                        throw Error("profile.catalogDocumentTypeAmbiguous", documentType.Id, $"Table Document Type resolves to multiple Table Types in Unity-owned Catalog '{relativeCatalog}'.");
                    }

                    bindings[plan][matches[0].Value<string>("id")].Add(documentType.Id);
                }
            }

            foreach (var plan in plans)
            {
                var relative = VisualBridgeStructuredCatalogExporter.MakeRelativePath(project.RootPath, plan.OutputPath);
                if (relative.StartsWith("../", StringComparison.Ordinal)
                    || !project.DocumentTypes.Any(documentType => documentType.Editor == "table"
                        && documentType.Catalogs.Any(catalog => pathComparer.Equals(
                            VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, catalog, documentType.Id + ".catalogs"),
                            plan.OutputPath))))
                {
                    throw Error("profile.catalogNotDeclared", plan.OutputPath, "Export output is not declared by a Table Document Type.");
                }

                foreach (var tableType in bindings[plan])
                {
                    if (tableType.Value.Count != 1)
                    {
                        throw Error(
                            tableType.Value.Count == 0 ? "profile.tableTypeDocumentTypeMissing" : "profile.tableTypeDocumentTypeAmbiguous",
                            tableType.Key,
                            tableType.Value.Count == 0
                                ? $"Exported Table Type is not covered by a Table Document Type that declares Catalog '{relative}'."
                                : "Exported Table Type is covered by multiple Table Document Types: " + string.Join(", ", tableType.Value.OrderBy(value => value, StringComparer.Ordinal)));
                    }
                }
            }
        }
    }
}
