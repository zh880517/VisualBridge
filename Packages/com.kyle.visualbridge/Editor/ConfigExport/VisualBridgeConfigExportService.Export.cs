using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace VisualBridge.Editor.ConfigExport
{
    public sealed partial class VisualBridgeConfigExportService
    {
        private sealed class TypePlan
        {
            public TypePlan(string catalogId, string typeName, JObject definition)
            {
                CatalogId = catalogId;
                TypeName = typeName;
                Definition = definition;
            }

            public string CatalogId { get; }
            public string TypeName { get; }
            public JObject Definition { get; }
        }

        private sealed class ParsedConfig
        {
            public ParsedConfig(ConfigInfo info, JObject json, TypePlan type)
            {
                Info = info;
                Json = json;
                Type = type;
            }

            public ConfigInfo Info { get; }
            public JObject Json { get; }
            public TypePlan Type { get; }
        }

        public ExportResult Export(ExportRequest request)
        {
            if (request == null)
                throw new ArgumentNullException(nameof(request));
            if (request.Writer == null)
                throw new ArgumentNullException(nameof(request.Writer));
            if (request.Callbacks == null)
                throw new ArgumentNullException(nameof(request.Callbacks));

            request.Callbacks.OnExportBegin(request);
            var diagnostics = new List<Diagnostic>();
            var exported = new List<ConfigInfo>();
            var module = FindModule(request.ModuleId);
            if (module == null)
            {
                diagnostics.Add(new Diagnostic("config.moduleUnknown", $"Unknown module '{request.ModuleId}'.", request.ModuleId));
                var unknownResult = new ExportResult(exported, diagnostics);
                request.Callbacks.OnExportEnd(unknownResult);
                return unknownResult;
            }

            var moduleInfo = QueryModules().Modules.First(value => value.Id == module.Id);
            if (moduleInfo.PathStatus != PathStatus.Valid)
            {
                if (moduleInfo.PathDiagnostic != null)
                    diagnostics.Add(moduleInfo.PathDiagnostic);
                var invalidResult = new ExportResult(exported, diagnostics);
                request.Callbacks.OnExportEnd(invalidResult);
                return invalidResult;
            }

            request.Callbacks.OnModuleBegin(moduleInfo);
            var available = QueryConfigs(module.Id);
            diagnostics.AddRange(available.Diagnostics);
            var byId = available.Configs.ToDictionary(value => value.ConfigId, StringComparer.Ordinal);
            var selected = SelectConfigs(request.ConfigIds, available.Configs, byId, diagnostics);
            if (request.ConfigIds != null)
            {
                foreach (var configId in request.ConfigIds.Where(value => value == null || !byId.ContainsKey(value)))
                {
                    var diagnostic = diagnostics.Last(value => value.Code == "config.unknownId" && string.Equals(value.Path, configId, StringComparison.Ordinal));
                    request.Callbacks.OnConfigSkipped(new ConfigInfo(module.Id, configId, string.Empty), diagnostic);
                }
            }
            if (selected.Count == 0)
                return FinishExport(request, moduleInfo, exported, diagnostics);
            var plans = LoadModuleTypes(module, selected, diagnostics);
            if (plans == null)
                return FinishExport(request, moduleInfo, exported, diagnostics);

            var parsed = new List<ParsedConfig>(selected.Count);
            foreach (var config in selected)
            {
                try
                {
                    var path = VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, config.RelativePath, config.RelativePath);
                    var json = VisualBridgeIntegrationProfileLoader.ReadStrictObject(path, "config.invalidJson");
                    var type = ResolveTypePlan(config, json, plans);
                    parsed.Add(new ParsedConfig(config, json, type));
                }
                catch (VisualBridgeIntegrationException exception)
                {
                    var diagnostic = ToDiagnostic(exception, config.RelativePath);
                    diagnostics.Add(diagnostic);
                    request.Callbacks.OnConfigSkipped(config, diagnostic);
                    request.Callbacks.OnConfigEnd(config);
                }
            }

            // 先完成全部配置解析，再开始任何 Writer/Callbacks Visitor 事件。
            foreach (var config in parsed)
            {
                request.Callbacks.OnConfigBegin(config.Info);
                request.Writer.BeginConfig(new VisualBridgeExportContext(
                    config.Info.ModuleId,
                    config.Info.ConfigId,
                    config.Info.RelativePath));
                EmitType(request.Writer, config.Type, config.Json, VisualBridgeTypeMode.Static, null);
                request.Writer.EndConfig();
                var bytes = request.Writer.ToBytes();
                request.Callbacks.OnConfigWritten(config.Info, bytes);
                request.Callbacks.OnConfigEnd(config.Info);
                exported.Add(config.Info);
            }

            return FinishExport(request, moduleInfo, exported, diagnostics);
        }

        public ExportResult Export(
            string moduleId,
            IVisualBridgeConfigExportCallbacks callbacks,
            IReadOnlyList<string> configIds = null)
        {
            if (callbacks == null)
                throw new ArgumentNullException(nameof(callbacks));
            var writer = VisualBridgeConfigModuleIntegrationDiscovery.CreateWriter(moduleId);
            return Export(new ExportRequest(writer, callbacks, moduleId, configIds));
        }

        public ExportResult Export(VisualBridgeExportRequest request)
        {
            if (request == null)
                throw new ArgumentNullException(nameof(request));
            return Export(new ExportRequest(request.Writer, request.Callbacks, request.ModuleId, request.ConfigIds));
        }

        public ExportResult Write(ExportRequest request) => Export(request);

        private ExportResult FinishExport(
            ExportRequest request,
            ModuleInfo module,
            List<ConfigInfo> exported,
            List<Diagnostic> diagnostics)
        {
            var result = new ExportResult(exported, diagnostics);
            request.Callbacks.OnModuleEnd(module);
            request.Callbacks.OnExportEnd(result);
            return result;
        }

        private static IReadOnlyList<ConfigInfo> SelectConfigs(
            IReadOnlyList<string> requested,
            IReadOnlyList<ConfigInfo> available,
            IReadOnlyDictionary<string, ConfigInfo> byId,
            List<Diagnostic> diagnostics)
        {
            if (requested == null)
                return available.OrderBy(value => value.RelativePath, StringComparer.Ordinal).ToArray();
            if (requested.Count == 0)
                return Array.Empty<ConfigInfo>();

            var selected = new List<ConfigInfo>(requested.Count);
            foreach (var configId in requested)
            {
                if (configId != null && byId.TryGetValue(configId, out var config))
                {
                    selected.Add(config);
                }
                else
                {
                    diagnostics.Add(new Diagnostic("config.unknownId", $"Unknown configuration ID '{configId}'.", configId));
                }
            }

            return selected;
        }

        private IReadOnlyDictionary<string, TypePlan> LoadModuleTypes(
            VisualBridgeAuthoringModule module,
            IReadOnlyList<ConfigInfo> configs,
            List<Diagnostic> diagnostics)
        {
            var plans = new Dictionary<string, TypePlan>(StringComparer.Ordinal);
            var moduleDefinition = ReadOptionalModuleDefinition(module, diagnostics);
            if (moduleDefinition == null && diagnostics.Any(value => value.Code.StartsWith("config.module", StringComparison.Ordinal)))
                return null;
            var presetDefinitions = ReadOptionalPresetDefinitions(module, diagnostics);
            if (presetDefinitions == null)
                return null;

            foreach (var documentType in project.DocumentTypes)
            {
                var editorId = module.Id.Contains(".") ? module.Id.Substring(module.Id.LastIndexOf('.') + 1) : module.Id;
                if (!string.Equals(documentType.Editor, module.Id, StringComparison.Ordinal)
                    && !string.Equals(documentType.Editor, editorId, StringComparison.Ordinal))
                    continue;
                foreach (var catalogRelative in documentType.Catalogs)
                {
                    JObject catalog;
                    try
                    {
                        var catalogPath = VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, catalogRelative, catalogRelative);
                        catalog = VisualBridgeIntegrationProfileLoader.ReadStrictObject(catalogPath, "config.moduleDefinitionInvalidJson");
                    }
                    catch (VisualBridgeIntegrationException exception)
                    {
                        diagnostics.Add(ToDiagnostic(exception, catalogRelative));
                        return null;
                    }

                    var catalogId = catalog.Value<string>("catalogId") ?? string.Empty;
                    var definitions = catalog["configTypes"] as JArray;
                    if (definitions == null)
                    {
                        diagnostics.Add(new Diagnostic("config.moduleDefinitionInvalid", "Catalog is missing configTypes.", catalogRelative));
                        return null;
                    }

                    foreach (var token in definitions.OfType<JObject>())
                    {
                        var id = token.Value<string>("id");
                        if (!string.IsNullOrWhiteSpace(id))
                            plans[id] = new TypePlan(catalogId, token.Value<string>("typeName") ?? id, token);
                    }
                }
            }

            if (moduleDefinition != null)
                AddTypeDefinitions(moduleDefinition, plans);
            foreach (var preset in presetDefinitions)
                AddTypeDefinitions(preset, plans);
            return plans;
        }

        private JObject ReadOptionalModuleDefinition(VisualBridgeAuthoringModule module, List<Diagnostic> diagnostics)
        {
            var relative = FirstString(module.Options, "definition", "moduleDefinition", "moduleDefinitionPath");
            if (string.IsNullOrWhiteSpace(relative))
                return null;
            try
            {
                var path = VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, NormalizeRelativePath(relative), "$.modules.options.definition");
                return VisualBridgeIntegrationProfileLoader.ReadStrictObject(path, "config.moduleDefinitionInvalidJson");
            }
            catch (VisualBridgeIntegrationException exception)
            {
                diagnostics.Add(ToDiagnostic(exception, relative));
                return null;
            }
        }

        private IReadOnlyList<JObject> ReadOptionalPresetDefinitions(VisualBridgeAuthoringModule module, List<Diagnostic> diagnostics)
        {
            var token = module.Options?["presetTypes"] ?? module.Options?["presets"];
            if (token == null)
                return Array.Empty<JObject>();
            var paths = token.Type == JTokenType.String
                ? new[] { token.Value<string>() }
                : token is JArray array && array.All(value => value.Type == JTokenType.String)
                    ? array.Select(value => value.Value<string>()).ToArray()
                    : null;
            if (paths == null)
            {
                diagnostics.Add(new Diagnostic("config.presetTypesInvalid", "Expected a preset type JSON path or string array.", "$.modules.options.presetTypes"));
                return null;
            }

            var result = new List<JObject>(paths.Length);
            foreach (var relative in paths)
            {
                try
                {
                    var path = VisualBridgeAuthoringProjectParser.ResolveInsideProject(project, NormalizeRelativePath(relative), "$.modules.options.presetTypes");
                    result.Add(VisualBridgeIntegrationProfileLoader.ReadStrictObject(path, "config.presetTypesInvalidJson"));
                }
                catch (VisualBridgeIntegrationException exception)
                {
                    diagnostics.Add(ToDiagnostic(exception, relative));
                    return null;
                }
            }
            return result;
        }

        private static void AddTypeDefinitions(JObject definition, Dictionary<string, TypePlan> plans)
        {
            var values = definition["configTypes"] as JArray ?? definition["types"] as JArray ?? definition["presets"] as JArray;
            if (values == null)
                return;
            var catalogId = definition.Value<string>("catalogId") ?? string.Empty;
            foreach (var token in values.OfType<JObject>())
            {
                var id = token.Value<string>("id") ?? token.Value<string>("configId");
                if (!string.IsNullOrWhiteSpace(id))
                    plans[id] = new TypePlan(catalogId, token.Value<string>("typeName") ?? id, token);
            }
        }

        private static TypePlan ResolveTypePlan(ConfigInfo config, JObject json, IReadOnlyDictionary<string, TypePlan> plans)
        {
            var typeId = json.Value<string>("configTypeId") ?? json.Value<string>("typeId") ?? config.ConfigId;
            if (plans.TryGetValue(typeId, out var plan))
                return plan;
            return new TypePlan(
                json.Value<string>("catalogId") ?? string.Empty,
                json.Value<string>("typeName") ?? typeId,
                new JObject { ["id"] = typeId, ["properties"] = InferProperties(json) });
        }

        private static JArray InferProperties(JObject json)
        {
            var values = json["properties"] as JObject ?? json["data"] as JObject ?? json;
            var result = new JArray();
            foreach (var property in values.Properties().Where(value => value.Name != "formatVersion" && value.Name != "documentId" && value.Name != "configId" && value.Name != "configTypeId" && value.Name != "typeId" && value.Name != "typeName"))
            {
                result.Add(new JObject { ["id"] = property.Name, ["valueType"] = InferValueType(property.Value) });
            }
            return result;
        }

        private static string InferValueType(JToken value)
        {
            if (value.Type == JTokenType.Array) return "array";
            if (value.Type == JTokenType.Object) return "object";
            if (value.Type == JTokenType.Boolean) return "bool";
            if (value.Type == JTokenType.Integer || value.Type == JTokenType.Float) return "number";
            return "string";
        }

        private void EmitType(IVisualBridgeConfigWriter writer, TypePlan plan, JObject json, VisualBridgeTypeMode mode, string actualTypeName)
        {
            writer.BeginType(new VisualBridgeTypeContext(
                mode,
                plan.CatalogId,
                plan.TypeName,
                plan.CatalogId,
                actualTypeName ?? plan.TypeName));
            var values = json["properties"] as JObject ?? json["data"] as JObject ?? json;
            var fields = plan.Definition["properties"] as JArray ?? plan.Definition["fields"] as JArray;
            var descriptors = BuildFieldDescriptors(fields, values, plan.CatalogId);
            foreach (var descriptor in descriptors)
                EmitField(writer, descriptor, values[descriptor.Name]);
            writer.EndType();
        }

        private sealed class FieldDescriptor
        {
            public string Name;
            public uint Tag;
            public uint Flag;
            public string ValueType;
            public string DataTypeId;
            public bool Required;
            public JObject Definition;
            public string CatalogId;
        }

        private static IReadOnlyList<FieldDescriptor> BuildFieldDescriptors(JArray fields, JObject values, string catalogId)
        {
            var result = new List<FieldDescriptor>();
            if (fields != null)
            {
                uint fallback = 1;
                foreach (var token in fields.OfType<JObject>())
                {
                    var name = token.Value<string>("id") ?? token.Value<string>("name");
                    if (string.IsNullOrWhiteSpace(name)) continue;
                    result.Add(new FieldDescriptor
                    {
                        Name = name,
                        Tag = ReadUInt(token, "tag", "fieldIndex") ?? fallback,
                        Flag = ReadUInt(token, "flag") ?? 0,
                        ValueType = token.Value<string>("valueType") ?? "string",
                        DataTypeId = token.Value<string>("dataTypeId"),
                        Required = token.Value<bool?>("required") ?? false,
                        Definition = token,
                        CatalogId = catalogId,
                    });
                    fallback++;
                }
            }
            else
            {
                uint tag = 1;
                foreach (var value in values.Properties())
                    result.Add(new FieldDescriptor { Name = value.Name, Tag = tag++, ValueType = InferValueType(value.Value), CatalogId = catalogId });
            }
            return result.OrderBy(value => value.Tag).ToArray();
        }

        private void EmitField(IVisualBridgeConfigWriter writer, FieldDescriptor field, JToken value)
        {
            var state = value == null ? VisualBridgeFieldState.Omitted : value.Type == JTokenType.Null ? VisualBridgeFieldState.Null : VisualBridgeFieldState.Value;
            var context = new VisualBridgeValueContext(field.Tag, field.Name, field.Flag, state);
            if (state == VisualBridgeFieldState.Omitted)
            {
                if (field.Required)
                    throw Error("config.requiredFieldMissing", field.Name, "Required field is missing.");
                return;
            }
            if (state == VisualBridgeFieldState.Null)
            {
                if (IsContainer(field.ValueType))
                {
                    writer.BeginContainer(new VisualBridgeContainerContext(ToContainerKind(field.ValueType), context));
                    writer.EndContainer();
                }
                else
                {
                    writer.WriteNull(context);
                }
                return;
            }
            EmitValue(writer, field, context, value);
        }

        private void EmitValue(IVisualBridgeConfigWriter writer, FieldDescriptor field, VisualBridgeValueContext context, JToken value)
        {
            switch (field.ValueType)
            {
                case "object":
                case "struct":
                case "dynamic":
                    EmitType(writer, new TypePlan(field.CatalogId, field.DataTypeId ?? field.Name, field.Definition ?? new JObject { ["properties"] = InferProperties(value as JObject ?? new JObject()) }), value as JObject ?? new JObject(), field.ValueType == "dynamic" ? VisualBridgeTypeMode.Dynamic : VisualBridgeTypeMode.Static, (value as JObject)?.Value<string>("typeName"));
                    return;
                case "array":
                case "list":
                    var array = value as JArray ?? throw Error("config.invalidContainer", field.Name, "Expected an array.");
                    writer.BeginContainer(new VisualBridgeContainerContext(
                        field.ValueType == "list" ? VisualBridgeContainerKind.List : VisualBridgeContainerKind.Array,
                        context));
                    var item = CreateItemDescriptor(field);
                    for (var index = 0; index < array.Count; index++)
                        EmitElement(writer, item, context with { Index = index }, array[index]);
                    writer.EndContainer();
                    return;
                case "dictionary":
                    var dictionary = value as JObject ?? throw Error("config.invalidContainer", field.Name, "Expected an object dictionary.");
                    writer.BeginContainer(new VisualBridgeContainerContext(VisualBridgeContainerKind.Dictionary, context));
                    var dictionaryItem = CreateItemDescriptor(field);
                    foreach (var entry in dictionary.Properties().OrderBy(value => value.Name, StringComparer.Ordinal))
                    {
                        var keyContext = context with { EntryKind = VisualBridgeContainerEntryKind.Key, State = VisualBridgeFieldState.Value };
                        writer.WriteString(keyContext, entry.Name);
                        EmitElement(writer, dictionaryItem, context with { EntryKind = VisualBridgeContainerEntryKind.Value }, entry.Value);
                    }
                    writer.EndContainer();
                    return;
                case "hashset":
                    var set = value as JArray ?? throw Error("config.invalidContainer", field.Name, "Expected an array hash set.");
                    writer.BeginContainer(new VisualBridgeContainerContext(VisualBridgeContainerKind.HashSet, context));
                    var setItem = CreateItemDescriptor(field);
                    foreach (var entry in set.OrderBy(value => value.ToString(), StringComparer.Ordinal))
                        EmitElement(writer, setItem, context, entry);
                    writer.EndContainer();
                    return;
                default:
                    EmitScalar(writer, field, context, value);
                    return;
            }
        }

        private void EmitElement(IVisualBridgeConfigWriter writer, FieldDescriptor field, VisualBridgeValueContext context, JToken value)
        {
            if (value == null || value.Type == JTokenType.Null)
            {
                writer.WriteNull(context with { State = value == null ? VisualBridgeFieldState.Omitted : VisualBridgeFieldState.Null });
                return;
            }
            EmitScalarOrNested(writer, field, context with { State = VisualBridgeFieldState.Value }, value);
        }

        private static FieldDescriptor CreateItemDescriptor(FieldDescriptor field)
        {
            var definition = field.Definition?["item"] as JObject;
            return definition == null
                ? field
                : new FieldDescriptor
                {
                    Name = field.Name,
                    Tag = field.Tag,
                    Flag = field.Flag,
                    ValueType = definition.Value<string>("valueType") ?? "string",
                    DataTypeId = definition.Value<string>("dataTypeId"),
                    Required = definition.Value<bool?>("required") ?? false,
                    Definition = definition,
                    CatalogId = field.CatalogId,
                };
        }

        private static bool IsContainer(string valueType)
        {
            return string.Equals(valueType, "array", StringComparison.OrdinalIgnoreCase)
                || string.Equals(valueType, "list", StringComparison.OrdinalIgnoreCase)
                || string.Equals(valueType, "dictionary", StringComparison.OrdinalIgnoreCase)
                || string.Equals(valueType, "hashset", StringComparison.OrdinalIgnoreCase);
        }

        private static VisualBridgeContainerKind ToContainerKind(string valueType)
        {
            if (string.Equals(valueType, "list", StringComparison.OrdinalIgnoreCase)) return VisualBridgeContainerKind.List;
            if (string.Equals(valueType, "dictionary", StringComparison.OrdinalIgnoreCase)) return VisualBridgeContainerKind.Dictionary;
            if (string.Equals(valueType, "hashset", StringComparison.OrdinalIgnoreCase)) return VisualBridgeContainerKind.HashSet;
            return VisualBridgeContainerKind.Array;
        }

        private void EmitScalarOrNested(IVisualBridgeConfigWriter writer, FieldDescriptor field, VisualBridgeValueContext context, JToken value)
        {
            if (value.Type == JTokenType.Object)
            {
                EmitType(writer, new TypePlan(field.CatalogId, field.DataTypeId ?? field.Name, field.Definition ?? new JObject()), (JObject)value, VisualBridgeTypeMode.Static, null);
                return;
            }
            EmitScalar(writer, field, context, value);
        }

        private static void EmitScalar(IVisualBridgeConfigWriter writer, FieldDescriptor field, VisualBridgeValueContext context, JToken value)
        {
            var type = (field.DataTypeId ?? field.ValueType ?? string.Empty).ToLowerInvariant();
            if (field.ValueType == "bool" || value.Type == JTokenType.Boolean) { writer.WriteBool(context, value.Value<bool>()); return; }
            if (field.ValueType == "string" || value.Type == JTokenType.String && !type.Contains("enum")) { writer.WriteString(context, value.Value<string>()); return; }
            if (field.ValueType == "enum" || type.Contains("enum")) { writer.WriteEnum(context, new VisualBridgeEnumValue(field.DataTypeId ?? field.Name, value.Type == JTokenType.Integer ? value.Value<ulong>() : 0, false)); return; }
            if (type == "byte") { writer.WriteByte(context, value.Value<byte>()); return; }
            if (type == "sbyte") { writer.WriteSByte(context, value.Value<sbyte>()); return; }
            if (type == "short" || type == "int16") { writer.WriteInt16(context, value.Value<short>()); return; }
            if (type == "ushort" || type == "uint16") { writer.WriteUInt16(context, value.Value<ushort>()); return; }
            if (type == "uint" || type == "uint32") { writer.WriteUInt32(context, value.Value<uint>()); return; }
            if (type == "long" || type == "int64") { writer.WriteInt64(context, value.Value<long>()); return; }
            if (type == "ulong" || type == "uint64") { writer.WriteUInt64(context, value.Value<ulong>()); return; }
            if (type == "float") { writer.WriteFloat(context, value.Value<float>()); return; }
            if (type == "double") { writer.WriteDouble(context, value.Value<double>()); return; }
            if (value.Type == JTokenType.Integer) { writer.WriteInt64(context, value.Value<long>()); return; }
            if (value.Type == JTokenType.Float) { writer.WriteDouble(context, value.Value<double>()); return; }
            writer.WriteString(context, value.ToString());
        }

        private static uint? ReadUInt(JObject value, params string[] names)
        {
            foreach (var name in names)
            {
                var token = value[name];
                if (token != null && token.Type == JTokenType.Integer)
                    return token.Value<uint>();
            }
            return null;
        }
    }
}
