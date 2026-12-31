using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace VisualBridge.Metadata.Registry;

/// <summary>Graph Catalog V4 的宿主无关结构和引用校验器。</summary>
public static class GraphCatalogValidator
{
    private static readonly Regex Identifier = new("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", RegexOptions.CultureInvariant | RegexOptions.Compiled);

    public static void Validate(JsonObject catalog)
    {
        RequireKeys(catalog, "$", new[] { "formatVersion", "catalogId", "title", "source", "dataTypes", "graphTypes", "nodeTypes" });
        if (catalog["formatVersion"]?.GetValue<int>() != 4) throw Invalid("formatVersion", "formatVersion 必须为 4。");
        var catalogId = RequireIdentifier(catalog["catalogId"], "catalogId");
        RequireText(catalog["title"], "title");
        ValidateSource(catalog["source"] as JsonObject ?? throw Invalid("source", "source 必须是对象。"));

        var dataTypeIds = new HashSet<string>(StringComparer.Ordinal);
        var accepts = new List<(string Id, JsonArray Values)>();
        foreach (var (node, index) in RequireArray(catalog["dataTypes"], "dataTypes").Select((value, index) => (value, index)))
        {
            var path = $"dataTypes[{index}]";
            var item = node as JsonObject ?? throw Invalid(path, "Data Type 必须是对象。");
            RequireKeys(item, path, new[] { "id", "title" }, new[] { "color", "acceptsAnySource", "accepts" });
            var id = RequireIdentifier(item["id"], path + ".id");
            AddIdentity(dataTypeIds, id, path + ".id");
            RequireText(item["title"], path + ".title");
            if (item["color"] is not null && !Regex.IsMatch(item["color"]!.GetValue<string>(), "^#[0-9A-Fa-f]{6}$")) throw Invalid(path + ".color", "颜色必须是 #RRGGBB。");
            if (item["accepts"] is JsonArray values) accepts.Add((id, values));
            else if (item["accepts"] is not null) throw Invalid(path + ".accepts", "必须是数组。");
        }
        foreach (var (id, values) in accepts)
        {
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var (node, index) in values.Select((value, index) => (value, index)))
            {
                var accepted = RequireIdentifier(node, $"dataTypes.{id}.accepts[{index}]");
                if (!seen.Add(accepted)) throw Invalid($"dataTypes.{id}.accepts", "accepts 不能重复。");
                if (!dataTypeIds.Contains(accepted)) throw Invalid($"dataTypes.{id}.accepts[{index}]", $"Unknown data type '{accepted}'。");
            }
        }

        var graphTypes = RequireArray(catalog["graphTypes"], "graphTypes");
        var graphIdentities = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (node, index) in graphTypes.Select((value, index) => (value, index)))
            ValidateGraphType(node as JsonObject ?? throw Invalid($"graphTypes[{index}]", "Graph Type 必须是对象。"), $"graphTypes[{index}]", catalogId, graphIdentities);
        var nodeTypes = RequireArray(catalog["nodeTypes"], "nodeTypes");
        var nodeIdentities = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (node, index) in nodeTypes.Select((value, index) => (value, index)))
            ValidateNodeType(node as JsonObject ?? throw Invalid($"nodeTypes[{index}]", "Node Type 必须是对象。"), $"nodeTypes[{index}]", dataTypeIds, nodeIdentities);

        var graphIndex = BuildIdentityIndex(graphTypes);
        var nodeIndex = BuildIdentityIndex(nodeTypes);
        foreach (var (node, index) in graphTypes.Select((value, index) => (value, index)))
        {
            var graph = (JsonObject)node!;
            var path = $"graphTypes[{index}]";
            if (graph["allowedSubgraphTypeIds"] is JsonArray allowed)
                foreach (var (value, i) in allowed.Select((value, i) => (value, i))) RequireKnown(graphIndex, value, $"{path}.allowedSubgraphTypeIds[{i}]");
            if (graph["initialNodes"] is JsonArray initial)
                foreach (var (value, i) in initial.Select((value, i) => (value, i))) RequireKnown(nodeIndex, value!["nodeTypeId"], $"{path}.initialNodes[{i}].nodeTypeId");
            if (graph["nodeConstraints"] is JsonArray constraints)
                foreach (var (value, i) in constraints.Select((value, i) => (value, i)))
                    if (value!["selector"]?["nodeTypeIds"] is JsonArray ids)
                        foreach (var (id, j) in ids.Select((id, j) => (id, j))) RequireKnown(nodeIndex, id, $"{path}.nodeConstraints[{i}].selector.nodeTypeIds[{j}]");
            if (graph["allowedNodeSelectors"] is JsonArray selectors)
                foreach (var selector in selectors.OfType<JsonObject>())
                    if (selector["nodeTypeIds"] is JsonArray ids)
                        foreach (var id in ids) RequireKnown(nodeIndex, id, path + ".allowedNodeSelectors.nodeTypeIds");
        }
        foreach (var (node, index) in nodeTypes.Select((value, index) => (value, index)))
            if (node!["subgraph"]?["graphTypeIds"] is JsonArray ids)
                foreach (var (id, i) in ids.Select((id, i) => (id, i))) RequireKnown(graphIndex, id, $"nodeTypes[{index}].subgraph.graphTypeIds[{i}]");
    }

    private static void ValidateGraphType(JsonObject graph, string path, string catalogId, HashSet<string> identities)
    {
        RequireKeys(graph, path, new[] { "id", "title", "supportedCatalogIds", "portConnectionRules", "properties" }, new[] { "aliases", "description", "usage", "source", "allowedNodeSelectors", "nodeConstraints", "initialNodes", "allowSubgraphs", "allowedSubgraphTypeIds" });
        var id = RequireIdentifier(graph["id"], path + ".id"); AddIdentity(identities, id, path + ".id"); RequireText(graph["title"], path + ".title");
        foreach (var alias in ReadIdentifiers(graph["aliases"], path + ".aliases")) AddIdentity(identities, alias, path + ".aliases");
        if (graph["description"] is not null) RequireText(graph["description"], path + ".description");
        if (graph["usage"] is not null) RequireEnum(graph["usage"], path + ".usage", "root", "subgraph", "any");
        if (graph["source"] is JsonObject source) ValidateTypeSource(source, path + ".source");
        if (!ReadIdentifiers(graph["supportedCatalogIds"], path + ".supportedCatalogIds").Contains(catalogId, StringComparer.Ordinal)) throw Invalid(path + ".supportedCatalogIds", "必须包含所属 Catalog。");
        var rules = graph["portConnectionRules"] as JsonObject ?? throw Invalid(path + ".portConnectionRules", "必须是对象。");
        RequireKeys(rules, path + ".portConnectionRules", new[] { "input", "output" }); RequireEnum(rules["input"], path + ".portConnectionRules.input", "single", "multiple"); RequireEnum(rules["output"], path + ".portConnectionRules.output", "single", "multiple");
        if (graph["allowedNodeSelectors"] is JsonArray selectors)
            foreach (var (selectorNode, i) in selectors.Select((value, i) => (value, i))) ValidateSelector(selectorNode as JsonObject ?? throw Invalid($"{path}.allowedNodeSelectors[{i}]", "selector 必须是对象。"), $"{path}.allowedNodeSelectors[{i}]");
        if (graph["nodeConstraints"] is JsonArray constraints)
            foreach (var (constraintNode, i) in constraints.Select((value, i) => (value, i))) ValidateConstraint(constraintNode as JsonObject ?? throw Invalid($"{path}.nodeConstraints[{i}]", "constraint 必须是对象。"), $"{path}.nodeConstraints[{i}]");
        if (graph["initialNodes"] is JsonArray initial)
            foreach (var (initialNode, i) in initial.Select((value, i) => (value, i))) { var item = initialNode as JsonObject ?? throw Invalid($"{path}.initialNodes[{i}]", "initial node 必须是对象。"); RequireKeys(item, $"{path}.initialNodes[{i}]", new[] { "nodeTypeId" }, new[] { "title" }); RequireIdentifier(item["nodeTypeId"], $"{path}.initialNodes[{i}].nodeTypeId"); if (item["title"] is not null) RequireText(item["title"], $"{path}.initialNodes[{i}].title"); }
        if (graph["allowSubgraphs"] is not null && !graph["allowSubgraphs"]!.GetValue<bool>() && graph["allowedSubgraphTypeIds"] is not null) throw Invalid(path + ".allowedSubgraphTypeIds", "allowSubgraphs=false 时不能声明允许的子图类型。");
        if (graph["allowedSubgraphTypeIds"] is not null) ReadIdentifiers(graph["allowedSubgraphTypeIds"], path + ".allowedSubgraphTypeIds");
        StructuredCatalogValidator.ValidateFields(graph["properties"] as JsonArray ?? throw Invalid(path + ".properties", "properties 必须是数组。"), path + ".properties");
    }

    private static void ValidateNodeType(JsonObject node, string path, HashSet<string> dataTypeIds, HashSet<string> identities)
    {
        RequireKeys(node, path, new[] { "id", "title", "category", "ports", "properties" }, new[] { "aliases", "icon", "menuPath", "tags", "traits", "source", "subgraph", "dynamicPortGroups" });
        var id = RequireIdentifier(node["id"], path + ".id"); AddIdentity(identities, id, path + ".id"); RequireText(node["title"], path + ".title"); RequireText(node["category"], path + ".category");
        foreach (var alias in ReadIdentifiers(node["aliases"], path + ".aliases")) AddIdentity(identities, alias, path + ".aliases");
        if (node["icon"] is not null) RequireText(node["icon"], path + ".icon");
        if (node["menuPath"] is JsonArray menu) foreach (var item in menu) RequireText(item, path + ".menuPath");
        foreach (var name in new[] { "tags", "traits" }) if (node[name] is not null) ReadIdentifiers(node[name], path + "." + name);
        if (node["source"] is JsonObject source) ValidateTypeSource(source, path + ".source");
        if (node["subgraph"] is JsonObject subgraph) { RequireKeys(subgraph, path + ".subgraph", Array.Empty<string>(), new[] { "graphTypeIds" }); if (subgraph["graphTypeIds"] is not null) ReadIdentifiers(subgraph["graphTypeIds"], path + ".subgraph.graphTypeIds"); }
        var portIdentities = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (portNode, i) in RequireArray(node["ports"], path + ".ports").Select((value, i) => (value, i))) ValidatePort(portNode as JsonObject ?? throw Invalid($"{path}.ports[{i}]", "port 必须是对象。"), $"{path}.ports[{i}]", dataTypeIds, portIdentities);
        if (node["dynamicPortGroups"] is JsonArray groups)
            foreach (var (groupNode, i) in groups.Select((value, i) => (value, i))) ValidateDynamic(groupNode as JsonObject ?? throw Invalid($"{path}.dynamicPortGroups[{i}]", "dynamic port group 必须是对象。"), $"{path}.dynamicPortGroups[{i}]", dataTypeIds, portIdentities);
        if (node["subgraph"] is not null && (node["ports"]!.AsArray().OfType<JsonObject>().Any(port => port["kind"]?.GetValue<string>() == "flow") || node["dynamicPortGroups"]?.AsArray().OfType<JsonObject>().Any(group => group["port"]?["kind"]?.GetValue<string>() == "flow") == true)) throw Invalid(path + ".ports", "Subgraph node 不能声明 flow 端口。");
        StructuredCatalogValidator.ValidateFields(node["properties"] as JsonArray ?? throw Invalid(path + ".properties", "properties 必须是数组。"), path + ".properties");
    }

    private static void ValidatePort(JsonObject port, string path, HashSet<string> dataTypeIds, HashSet<string> identities)
    {
        RequireKeys(port, path, new[] { "id", "title", "kind", "direction" }, new[] { "aliases", "description", "dataTypeId", "maxConnections" });
        AddIdentity(identities, RequireIdentifier(port["id"], path + ".id"), path + ".id"); RequireText(port["title"], path + ".title"); foreach (var alias in ReadIdentifiers(port["aliases"], path + ".aliases")) AddIdentity(identities, alias, path + ".aliases");
        if (port["description"] is not null) RequireText(port["description"], path + ".description"); var kind = RequireEnum(port["kind"], path + ".kind", "flow", "data"); RequireEnum(port["direction"], path + ".direction", "input", "output");
        if (kind == "data") { var type = RequireIdentifier(port["dataTypeId"], path + ".dataTypeId"); if (!dataTypeIds.Contains(type)) throw Invalid(path + ".dataTypeId", $"Unknown data type '{type}'。"); } else if (port["dataTypeId"] is not null) throw Invalid(path + ".dataTypeId", "Flow port 不能声明 dataTypeId。");
        if (port["maxConnections"] is not null && port["maxConnections"]!.GetValue<int>() < 1) throw Invalid(path + ".maxConnections", "必须为正整数。");
    }

    private static void ValidateDynamic(JsonObject group, string path, HashSet<string> dataTypeIds, HashSet<string> identities)
    {
        RequireKeys(group, path, new[] { "id", "title", "port", "item" }, new[] { "aliases", "description", "listPortMode", "maxItems" }); AddIdentity(identities, RequireIdentifier(group["id"], path + ".id"), path + ".id"); RequireText(group["title"], path + ".title"); foreach (var alias in ReadIdentifiers(group["aliases"], path + ".aliases")) AddIdentity(identities, alias, path + ".aliases"); if (group["description"] is not null) RequireText(group["description"], path + ".description");
        var mode = group["listPortMode"]?.GetValue<string>() ?? "list"; if (mode is not ("list" or "element")) throw Invalid(path + ".listPortMode", "无效的 listPortMode。");
        var template = group["port"] as JsonObject ?? throw Invalid(path + ".port", "port 必须是对象。");
        RequireKeys(template, path + ".port", new[] { "kind", "direction" }, new[] { "dataTypeId", "maxConnections" });
        if (RequireEnum(template["kind"], path + ".port.kind", "flow", "data") != "data") throw Invalid(path + ".port.kind", "动态端口模板必须是 data。");
        RequireEnum(template["direction"], path + ".port.direction", "input", "output");
        var templateType = RequireIdentifier(template["dataTypeId"], path + ".port.dataTypeId");
        if (!dataTypeIds.Contains(templateType)) throw Invalid(path + ".port.dataTypeId", $"Unknown data type '{templateType}'。");
        if (template["maxConnections"] is not null && template["maxConnections"]!.GetValue<int>() < 1) throw Invalid(path + ".port.maxConnections", "必须为正整数。");
        if (group["item"] is not JsonObject item) throw Invalid(path + ".item", "item 必须是对象。");
        StructuredCatalogValidator.ValidateDefinition(item, path + ".item");
        if (mode == "element" && item["dataTypeId"] is not null && !string.Equals(template["dataTypeId"]?.GetValue<string>(), item["dataTypeId"]!.GetValue<string>(), StringComparison.Ordinal)) throw Invalid(path + ".port.dataTypeId", "element 模式端口类型必须与 item dataTypeId 一致。");
        if (group["maxItems"] is not null && group["maxItems"]!.GetValue<int>() < 1) throw Invalid(path + ".maxItems", "必须为正整数。");
    }

    private static void ValidateSelector(JsonObject selector, string path) { RequireKeys(selector, path, Array.Empty<string>(), new[] { "nodeTypeIds", "tags", "traits" }); if (!selector.Any()) throw Invalid(path, "selector 至少需要一个维度。"); foreach (var name in new[] { "nodeTypeIds", "tags", "traits" }) if (selector[name] is not null) ReadIdentifiers(selector[name], path + "." + name); }
    private static void ValidateConstraint(JsonObject constraint, string path) { RequireKeys(constraint, path, new[] { "id", "selector" }, new[] { "minInstances", "maxInstances" }); RequireIdentifier(constraint["id"], path + ".id"); ValidateSelector(constraint["selector"] as JsonObject ?? throw Invalid(path + ".selector", "selector 必须是对象。"), path + ".selector"); if (constraint["minInstances"] is null && constraint["maxInstances"] is null) throw Invalid(path, "constraint 至少需要 minInstances 或 maxInstances。"); if (constraint["minInstances"] is not null && constraint["minInstances"]!.GetValue<int>() < 0) throw Invalid(path + ".minInstances", "不能为负数。"); if (constraint["maxInstances"] is not null && constraint["maxInstances"]!.GetValue<int>() < 0) throw Invalid(path + ".maxInstances", "不能为负数。"); }
    private static void ValidateTypeSource(JsonObject source, string path) { RequireKeys(source, path, new[] { "providerId", "typeName" }, new[] { "assemblyName", "wrapperTypeName" }); RequireIdentifier(source["providerId"], path + ".providerId"); RequireText(source["typeName"], path + ".typeName"); }
    private static Dictionary<string, string> BuildIdentityIndex(JsonArray values) { var result = new Dictionary<string, string>(StringComparer.Ordinal); foreach (var value in values.OfType<JsonObject>()) { var id = value["id"]!.GetValue<string>(); result[id] = id; if (value["aliases"] is JsonArray aliases) foreach (var alias in aliases) result[alias!.GetValue<string>()] = id; } return result; }
    private static void RequireKnown(IReadOnlyDictionary<string, string> index, JsonNode? value, string path) { var id = RequireIdentifier(value, path); if (!index.ContainsKey(id)) throw Invalid(path, $"Unknown reference '{id}'。"); }
    private static void ValidateSource(JsonObject source) { var status = source["status"]?.GetValue<string>(); if (status is not ("current" or "unknown" or "stale")) throw Invalid("source.status", "source.status 无效。"); if (status == "current") { RequireIdentifier(source["providerId"], "source.providerId"); var hash = source["sourceHash"]?.GetValue<string>(); if (hash is null || hash.Length != 64 || hash.Any(c => !char.IsAsciiHexDigit(c) || char.IsUpper(c))) throw Invalid("source.sourceHash", "sourceHash 必须是小写 SHA-256 摘要。"); } }
    private static JsonArray RequireArray(JsonNode? value, string path) => value as JsonArray ?? throw Invalid(path, "必须是数组。");
    private static string RequireIdentifier(JsonNode? value, string path) { var text = value?.GetValue<string>() ?? throw Invalid(path, "必须是字符串。"); if (!Identifier.IsMatch(text)) throw Invalid(path, "标识符不符合约束。"); return text; }
    private static IReadOnlyList<string> ReadIdentifiers(JsonNode? value, string path) { if (value is null) return Array.Empty<string>(); var array = RequireArray(value, path); var result = new List<string>(); foreach (var (item, index) in array.Select((item, index) => (item, index))) { var id = RequireIdentifier(item, $"{path}[{index}]"); if (!result.Contains(id, StringComparer.Ordinal)) result.Add(id); else throw Invalid(path, $"标识符 '{id}' 重复。"); } return result; }
    private static void RequireText(JsonNode? value, string path) { if (string.IsNullOrWhiteSpace(value?.GetValue<string>())) throw Invalid(path, "必须是非空字符串。"); }
    private static string RequireEnum(JsonNode? value, string path, params string[] values) { var text = value?.GetValue<string>() ?? throw Invalid(path, "必须是字符串。"); if (!values.Contains(text, StringComparer.Ordinal)) throw Invalid(path, "枚举值无效。"); return text; }
    private static void AddIdentity(HashSet<string> identities, string value, string path) { if (!identities.Add(value)) throw Invalid(path, $"标识符 '{value}' 重复。"); }
    private static void RequireKeys(JsonObject value, string path, IEnumerable<string> required, IEnumerable<string>? optional = null) { var allowed = new HashSet<string>(required.Concat(optional ?? Array.Empty<string>()), StringComparer.Ordinal); foreach (var key in required) if (!value.ContainsKey(key)) throw Invalid(path + "." + key, "缺少必需字段。"); foreach (var key in value.Select(pair => pair.Key)) if (!allowed.Contains(key)) throw Invalid(path + "." + key, "包含未知字段。"); }
    private static InvalidOperationException Invalid(string path, string message) => new($"metadata.graph.catalog-invalid: {path}: {message}");
}
