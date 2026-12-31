using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using VisualBridge.Runtime;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace VisualBridge.Editor
{
    public static partial class VisualBridgeStructuredCompiler
    {
        private static IEnumerable<OutputPlan> BuildDocumentOutputs(
            VisualBridgeResolvedProfile profile,
            VisualBridgeAuthoringProject project,
            Registry registry,
            RoutedDocument routed,
            byte[] documentBytes,
            string documentHash,
            IReadOnlyDictionary<string, InputSnapshot> inputs)
        {
            var root = VisualBridgeIntegrationProfileLoader.ReadStrictObject(routed.FullPath, "compile.documentInvalidJson");
            RequireDocumentKeys(root, routed.RelativePath);
            if (root["formatVersion"].Type != JTokenType.Integer || root["formatVersion"].Value<long>() != 1)
            {
                throw Error("compile.documentUnsupportedVersion", routed.RelativePath + ".formatVersion", "Expected integer formatVersion 1.");
            }

            var documentId = RequireIdentifier(root["documentId"], routed.RelativePath + ".documentId");
            if (!(root["properties"] is JObject properties))
            {
                throw Error("compile.documentInvalidProperties", routed.RelativePath + ".properties", "Expected an object.");
            }

            var mappings = new List<JObject>();
            var materialized = MaterializeObject(
                routed.Route.Config.Fields,
                properties,
                "properties",
                "data",
                mappings,
                false);
            var catalogInputs = new JArray(routed.Route.Catalogs.Select(catalog => new JObject
            {
                ["catalogId"] = catalog.Root.Value<string>("catalogId"),
                ["path"] = catalog.RelativePath,
                ["sha256"] = catalog.Hash,
            }));
            var artifactRelativePath = "documents/" + project.ProjectId + "/" + routed.Route.DocumentType.Id + "/" + documentId + ".vbcompiled.json";
            var artifact = new JObject
            {
                ["formatVersion"] = 1,
                ["kind"] = ArtifactKind,
                ["projectId"] = project.ProjectId,
                ["documentTypeId"] = routed.Route.DocumentType.Id,
                ["documentId"] = documentId,
                ["configTypeId"] = routed.Route.Config.Id,
                ["inputs"] = new JObject
                {
                    ["integrationProfileSha256"] = inputs[profile.ProfilePath].Hash,
                    ["projectSha256"] = inputs[profile.AuthoringProjectPath].Hash,
                    ["document"] = new JObject
                    {
                        ["path"] = routed.RelativePath,
                        ["sha256"] = documentHash,
                    },
                    ["catalogs"] = catalogInputs,
                },
                ["data"] = materialized.Json,
            };
            var artifactBytes = Serialize(artifact);
            var artifactHash = HashBytes(artifactBytes);

            var mappingRelativePath = "mappings/" + project.ProjectId + "/" + routed.Route.DocumentType.Id + "/" + documentId + ".vbsource.json";
            var mapping = new JObject
            {
                ["formatVersion"] = 1,
                ["kind"] = MappingKind,
                ["projectId"] = project.ProjectId,
                ["documentTypeId"] = routed.Route.DocumentType.Id,
                ["documentId"] = documentId,
                ["configTypeId"] = routed.Route.Config.Id,
                ["inputs"] = new JObject
                {
                    ["integrationProfileSha256"] = inputs[profile.ProfilePath].Hash,
                    ["projectSha256"] = inputs[profile.AuthoringProjectPath].Hash,
                    ["catalogs"] = catalogInputs.DeepClone(),
                },
                ["source"] = new JObject
                {
                    ["path"] = routed.RelativePath,
                    ["sha256"] = documentHash,
                },
                ["artifact"] = new JObject
                {
                    ["path"] = artifactRelativePath,
                    ["sha256"] = artifactHash,
                },
                ["mappings"] = new JArray(mappings.OrderBy(value => value.Value<string>("artifactPath"), StringComparer.Ordinal)),
            };
            var mappingBytes = Serialize(mapping);
            return new[]
            {
                CreateOutput(profile.CompileOutputRoot, artifactRelativePath, artifactBytes, "artifact"),
                CreateOutput(profile.CompileOutputRoot, mappingRelativePath, mappingBytes, "sourceMapping"),
            };
        }

        private static MaterializedValue MaterializeObject(
            IReadOnlyList<FieldDescriptor> fields,
            JObject value,
            string sourcePath,
            string artifactPath,
            ICollection<JObject> mappings,
            bool inheritedDefault)
        {
            var json = new JObject();
            var canonical = new Dictionary<string, FieldDescriptor>(fields.ToDictionary(field => field.Id, StringComparer.Ordinal), StringComparer.Ordinal);
            var aliases = new Dictionary<string, FieldDescriptor>(StringComparer.Ordinal);
            foreach (var field in fields)
            {
                foreach (var alias in field.Aliases)
                {
                    aliases.Add(alias, field);
                }
            }

            foreach (var property in value.Properties())
            {
                if (canonical.ContainsKey(property.Name) || aliases.ContainsKey(property.Name))
                {
                    continue;
                }

                throw Error("compile.unknownField", sourcePath + "." + property.Name, $"Unknown field '{property.Name}'.");
            }

            foreach (var field in fields.OrderBy(field => field.Id, StringComparer.Ordinal))
            {
                var matches = new List<JProperty>();
                var canonicalProperty = value.Property(field.Id, StringComparison.Ordinal);
                if (canonicalProperty != null) matches.Add(canonicalProperty);
                matches.AddRange(field.Aliases
                    .Select(alias => value.Property(alias, StringComparison.Ordinal))
                    .Where(property => property != null));
                if (matches.Count > 1)
                {
                    throw Error(
                        "compile.fieldIdentityConflict",
                        sourcePath + "." + field.Id,
                        "Canonical field ID and aliases must not be present together.");
                }

                var property = matches.SingleOrDefault();
                var usesDefault = inheritedDefault || property == null;
                var token = property == null ? field.DefaultValue.DeepClone() : property.Value;
                var fieldSourcePath = sourcePath + "." + (property == null ? field.Id : property.Name);
                var fieldArtifactPath = artifactPath + "." + field.Id;
                var materialized = MaterializeValue(
                    field,
                    token,
                    fieldSourcePath,
                    fieldArtifactPath,
                    mappings,
                    usesDefault);
                json[field.Id] = materialized.Json;
                mappings.Add(new JObject
                {
                    ["sourcePath"] = fieldSourcePath,
                    ["artifactPath"] = fieldArtifactPath,
                    ["origin"] = usesDefault ? "metadataDefault" : "document",
                });
            }

            return new MaterializedValue(null, json);
        }

        private static MaterializedValue MaterializeValue(
            FieldDescriptor descriptor,
            JToken token,
            string sourcePath,
            string artifactPath,
            ICollection<JObject> mappings,
            bool inheritedDefault)
        {
            switch (descriptor.ValueType)
            {
                case "string":
                    RequireTokenType(token, JTokenType.String, sourcePath, "string");
                    if (descriptor.Options.Count != 0 && !descriptor.Options.Any(option => JToken.DeepEquals(option, token)))
                    {
                        throw Error("compile.enumValueInvalid", sourcePath, "Value is not declared by the Catalog editor options.");
                    }
                    return new MaterializedValue(null, token.DeepClone());
                case "boolean":
                    RequireTokenType(token, JTokenType.Boolean, sourcePath, "boolean");
                    return new MaterializedValue(null, token.DeepClone());
                case "number":
                    if (token.Type != JTokenType.Integer && token.Type != JTokenType.Float)
                    {
                        throw Error("compile.typeMismatch", sourcePath, "Expected a JSON number.");
                    }
                    if (descriptor.Integer && token.Type != JTokenType.Integer)
                    {
                        throw Error("compile.typeMismatch", sourcePath, "Expected an integral JSON number.");
                    }
                    return new MaterializedValue(null, token.DeepClone());
                case "array":
                    if (!(token is JArray array))
                    {
                        throw Error("compile.typeMismatch", sourcePath, "Expected an array.");
                    }

                    var jsonItems = new JArray();
                    for (var index = 0; index < array.Count; index++)
                    {
                        var item = MaterializeValue(
                            descriptor.Item,
                            array[index],
                            sourcePath + "[" + index + "]",
                            artifactPath + "[" + index + "]",
                            mappings,
                            inheritedDefault);
                        jsonItems.Add(item.Json);
                    }

                    return new MaterializedValue(null, jsonItems);
                case "object":
                    if (!(token is JObject objectValue))
                    {
                        throw Error("compile.typeMismatch", sourcePath, "Expected an object.");
                    }

                    return MaterializeObject(descriptor.Fields, objectValue, sourcePath, artifactPath, mappings, inheritedDefault);
                default:
                    throw Error("compile.catalogMetadataMismatch", sourcePath, "Unsupported Catalog valueType.");
            }
        }

        private static IReadOnlyList<FieldDescriptor> BuildFieldDescriptors(
            JArray definitions,
            string path)
        {
            var fields = new List<FieldDescriptor>();
            foreach (var token in definitions)
            {
                if (!(token is JObject definition))
                {
                    throw Error("compile.catalogMetadataMismatch", path, "Catalog field must be an object.");
                }
                var id = RequireIdentifier(definition["id"], path + ".id");
                var aliases = definition["aliases"] is JArray aliasArray
                    ? aliasArray.Values<string>().ToArray()
                    : Array.Empty<string>();
                var valueType = definition.Value<string>("valueType");
                if (string.IsNullOrEmpty(valueType))
                {
                    throw Error("compile.catalogMetadataMismatch", path + ".valueType", "Catalog field valueType is required.");
                }
                var integer = definition["editor"] is JObject editor
                    && editor["integer"] != null
                    && editor["integer"].Type == JTokenType.Boolean
                    && editor.Value<bool>("integer");
                var options = ReadEditorOptions(definition);
                var descriptor = new FieldDescriptor(valueType, id, aliases, definition["defaultValue"]?.DeepClone() ?? JValue.CreateNull(), integer, options);
                if (string.Equals(valueType, "array", StringComparison.Ordinal))
                {
                    if (!(definition["item"] is JObject itemDefinition))
                    {
                        throw Error("compile.catalogMetadataMismatch", path + ".item", "Array Catalog definition is missing item metadata.");
                    }
                    descriptor.Item = BuildValueDescriptor(itemDefinition, path + ".item");
                }
                else if (string.Equals(valueType, "object", StringComparison.Ordinal))
                {
                    if (!(definition["fields"] is JArray childFields))
                    {
                        throw Error("compile.catalogMetadataMismatch", path + ".fields", "Object Catalog definition is missing fields.");
                    }
                    descriptor.Fields = BuildFieldDescriptors(childFields, path + ".fields");
                }
                fields.Add(descriptor);
            }
            return fields.OrderBy(value => value.Id, StringComparer.Ordinal).ToArray();
        }

        private static FieldDescriptor BuildValueDescriptor(JObject definition, string path)
        {
            var valueType = definition.Value<string>("valueType");
            if (string.IsNullOrEmpty(valueType))
            {
                throw Error("compile.catalogMetadataMismatch", path + ".valueType", "Catalog field valueType is required.");
            }
            var integer = definition["editor"] is JObject editor
                && editor["integer"] != null
                && editor["integer"].Type == JTokenType.Boolean
                && editor.Value<bool>("integer");
            var descriptor = FieldDescriptor.ForValue(valueType, definition["defaultValue"]?.DeepClone() ?? JValue.CreateNull(), integer, ReadEditorOptions(definition));
            // 数组项和对象字段复用与普通字段相同的递归结构。
            if (string.Equals(valueType, "array", StringComparison.Ordinal) && definition["item"] is JObject item)
            {
                descriptor.Item = BuildValueDescriptor(item, path + ".item");
            }
            else if (string.Equals(valueType, "object", StringComparison.Ordinal) && definition["fields"] is JArray fields)
            {
                descriptor.Fields = BuildFieldDescriptors(fields, path + ".fields");
            }
            return descriptor;
        }

        private static IReadOnlyList<JToken> ReadEditorOptions(JObject definition)
        {
            if (!(definition["editor"] is JObject editor) || !(editor["options"] is JArray options))
            {
                return Array.Empty<JToken>();
            }

            return options
                .OfType<JObject>()
                .Where(option => option["value"] != null)
                .Select(option => option["value"].DeepClone())
                .ToArray();
        }

        private static OutputPlan BuildManifest(
            VisualBridgeResolvedProfile profile,
            VisualBridgeAuthoringProject project,
            IReadOnlyList<OutputPlan> outputs,
            IReadOnlyDictionary<string, InputSnapshot> inputs)
        {
            var manifest = new JObject
            {
                ["formatVersion"] = 1,
                ["kind"] = ManifestKind,
                ["projectId"] = project.ProjectId,
                ["inputs"] = new JArray(inputs.Values
                    .Select(input => new JObject
                    {
                        ["path"] = InputDisplayPath(profile, project, input.Path),
                        ["sha256"] = input.Hash,
                    })
                    .OrderBy(value => value.Value<string>("path"), StringComparer.Ordinal)),
                ["outputs"] = new JArray(outputs.OrderBy(output => output.RelativePath, StringComparer.Ordinal).Select(output => new JObject
                {
                    ["kind"] = output.Kind,
                    ["path"] = output.RelativePath,
                    ["sha256"] = output.Hash,
                })),
            };
            return CreateOutput(profile.CompileOutputRoot, "manifest.json", Serialize(manifest), "manifest");
        }

    }
}
