using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace VisualBridge.Metadata.Registry;

/// <summary>Entity Catalog V1 的宿主无关契约校验器。</summary>
public static class EntityCatalogValidator
{
    private static readonly Regex Identifier = new("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", RegexOptions.CultureInvariant | RegexOptions.Compiled);

    public static void Validate(JsonObject catalog)
    {
        RequireKeys(catalog, "$", new[] { "formatVersion", "catalogId", "title", "source", "componentGroups", "entityTypes", "componentTypes" });
        if (catalog["formatVersion"]?.GetValue<int>() != 1) throw Invalid("formatVersion", "formatVersion 必须为 1。");
        RequireIdentifier(catalog["catalogId"], "catalogId");
        RequireText(catalog["title"], "title");
        ValidateSource(catalog["source"] as JsonObject ?? throw Invalid("source", "source 必须是对象。"));

        var groupIdentities = new HashSet<string>(StringComparer.Ordinal);
        var groups = RequireArray(catalog["componentGroups"], "componentGroups");
        foreach (var (node, index) in groups.Select((value, index) => (value, index)))
            ValidateGroup(node as JsonObject ?? throw Invalid($"componentGroups[{index}]", "组件组必须是对象。"), $"componentGroups[{index}]", groupIdentities);

        var entityIdentities = new HashSet<string>(StringComparer.Ordinal);
        var entities = RequireArray(catalog["entityTypes"], "entityTypes");
        foreach (var (node, index) in entities.Select((value, index) => (value, index)))
            ValidateEntity(node as JsonObject ?? throw Invalid($"entityTypes[{index}]", "Entity Type 必须是对象。"), $"entityTypes[{index}]", groupIdentities, entityIdentities);

        var componentIdentities = new HashSet<string>(StringComparer.Ordinal);
        var components = RequireArray(catalog["componentTypes"], "componentTypes");
        foreach (var (node, index) in components.Select((value, index) => (value, index)))
            ValidateComponent(node as JsonObject ?? throw Invalid($"componentTypes[{index}]", "Component Type 必须是对象。"), $"componentTypes[{index}]", groupIdentities, componentIdentities);
    }

    private static void ValidateGroup(JsonObject group, string path, HashSet<string> identities)
    {
        RequireKeys(group, path, new[] { "id", "title" }, new[] { "aliases" });
        var id = RequireIdentifier(group["id"], path + ".id");
        AddIdentity(identities, id, path + ".id");
        RequireText(group["title"], path + ".title");
        foreach (var alias in ReadIdentifiers(group["aliases"], path + ".aliases")) AddIdentity(identities, alias, path + ".aliases");
    }

    private static void ValidateEntity(JsonObject entity, string path, HashSet<string> groupIdentities, HashSet<string> identities)
    {
        RequireKeys(entity, path, new[] { "id", "title", "allowedComponentGroupIds", "properties" }, new[] { "aliases", "description" });
        var id = RequireIdentifier(entity["id"], path + ".id");
        AddIdentity(identities, id, path + ".id");
        RequireText(entity["title"], path + ".title");
        foreach (var alias in ReadIdentifiers(entity["aliases"], path + ".aliases")) AddIdentity(identities, alias, path + ".aliases");
        if (entity.ContainsKey("description")) RequireText(entity["description"], path + ".description");
        foreach (var groupId in ReadIdentifiers(entity["allowedComponentGroupIds"], path + ".allowedComponentGroupIds"))
            if (!groupIdentities.Contains(groupId)) throw Invalid(path + ".allowedComponentGroupIds", $"Unknown component group '{groupId}'.");
        ValidateFields(RequireArray(entity["properties"], path + ".properties"), path + ".properties");
    }

    private static void ValidateComponent(JsonObject component, string path, HashSet<string> groupIdentities, HashSet<string> identities)
    {
        RequireKeys(component, path, new[] { "id", "title", "groupId", "properties" }, new[] { "aliases", "description", "menuPath", "source" });
        var id = RequireIdentifier(component["id"], path + ".id");
        AddIdentity(identities, id, path + ".id");
        RequireText(component["title"], path + ".title");
        foreach (var alias in ReadIdentifiers(component["aliases"], path + ".aliases")) AddIdentity(identities, alias, path + ".aliases");
        if (component.ContainsKey("description")) RequireText(component["description"], path + ".description");
        var groupId = RequireIdentifier(component["groupId"], path + ".groupId");
        if (!groupIdentities.Contains(groupId)) throw Invalid(path + ".groupId", $"Unknown component group '{groupId}'.");
        if (component.ContainsKey("menuPath"))
        {
            foreach (var (segment, index) in RequireArray(component["menuPath"], path + ".menuPath").Select((value, index) => (value, index)))
                RequireText(segment, $"{path}.menuPath[{index}]");
        }
        if (component.ContainsKey("source")) ValidateTypeSource(component["source"] as JsonObject ?? throw Invalid(path + ".source", "source 必须是对象。"), path + ".source");
        ValidateFields(RequireArray(component["properties"], path + ".properties"), path + ".properties");
    }

    private static void ValidateFields(JsonArray fields, string path)
    {
        var identities = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (node, index) in fields.Select((value, index) => (value, index)))
        {
            var field = node as JsonObject ?? throw Invalid($"{path}[{index}]", "字段必须是对象。");
            var fieldPath = $"{path}[{index}]";
            RequireKeys(field, fieldPath, new[] { "id", "title", "valueType", "defaultValue" }, new[] { "aliases", "description", "dataTypeId", "editor", "fields", "item", "reference" });
            var id = RequireIdentifier(field["id"], fieldPath + ".id");
            AddIdentity(identities, id, fieldPath + ".id");
            RequireText(field["title"], fieldPath + ".title");
            foreach (var alias in ReadIdentifiers(field["aliases"], fieldPath + ".aliases")) AddIdentity(identities, alias, fieldPath + ".aliases");
            if (field.ContainsKey("description")) RequireText(field["description"], fieldPath + ".description");
            if (field.ContainsKey("dataTypeId")) RequireIdentifier(field["dataTypeId"], fieldPath + ".dataTypeId");
            ValidateDefinition(field, fieldPath);
        }
    }

    private static void ValidateDefinition(JsonObject definition, string path)
    {
        var valueType = definition["valueType"]?.GetValue<string>() ?? throw Invalid(path + ".valueType", "必须是字符串。");
        if (valueType is not ("string" or "number" or "boolean" or "object" or "array" or "json")) throw Invalid(path + ".valueType", "valueType 无效。");
        if (valueType == "object")
        {
            if (definition.ContainsKey("item")) throw Invalid(path + ".item", "object 不允许 item。");
            ValidateFields(RequireArray(definition["fields"], path + ".fields"), path + ".fields");
        }
        else if (valueType == "array")
        {
            if (definition.ContainsKey("fields")) throw Invalid(path + ".fields", "array 不允许 fields。");
            var item = definition["item"] as JsonObject ?? throw Invalid(path + ".item", "array 必须包含 item。");
            ValidateValueDefinition(item, path + ".item");
        }
        else if (definition.ContainsKey("fields") || definition.ContainsKey("item"))
        {
            throw Invalid(path, "标量字段不允许 fields 或 item。");
        }

        if (definition.ContainsKey("editor")) ValidateEditor(definition["editor"] as JsonObject ?? throw Invalid(path + ".editor", "editor 必须是对象。"), path + ".editor");
        if (definition.ContainsKey("reference")) ValidateReference(definition["reference"] as JsonObject ?? throw Invalid(path + ".reference", "reference 必须是对象。"), path + ".reference");
    }

    private static void ValidateValueDefinition(JsonObject definition, string path)
    {
        RequireKeys(definition, path, new[] { "valueType", "defaultValue" }, new[] { "dataTypeId", "editor", "fields", "item", "reference" });
        var valueType = definition["valueType"]?.GetValue<string>() ?? throw Invalid(path + ".valueType", "必须是字符串。");
        if (valueType is not ("string" or "number" or "boolean" or "object" or "array" or "json")) throw Invalid(path + ".valueType", "valueType 无效。");
        if (definition.ContainsKey("dataTypeId")) RequireIdentifier(definition["dataTypeId"], path + ".dataTypeId");
        if (valueType == "object")
        {
            if (definition.ContainsKey("item")) throw Invalid(path + ".item", "object 不允许 item。");
            ValidateFields(RequireArray(definition["fields"], path + ".fields"), path + ".fields");
        }
        else if (valueType == "array")
        {
            if (definition.ContainsKey("fields")) throw Invalid(path + ".fields", "array 不允许 fields。");
            ValidateValueDefinition(definition["item"] as JsonObject ?? throw Invalid(path + ".item", "array 必须包含 item。"), path + ".item");
        }
        else if (definition.ContainsKey("fields") || definition.ContainsKey("item")) throw Invalid(path, "标量字段不允许 fields 或 item。");
        if (definition.ContainsKey("editor")) ValidateEditor(definition["editor"] as JsonObject ?? throw Invalid(path + ".editor", "editor 必须是对象。"), path + ".editor");
        if (definition.ContainsKey("reference")) ValidateReference(definition["reference"] as JsonObject ?? throw Invalid(path + ".reference", "reference 必须是对象。"), path + ".reference");
    }

    private static void ValidateEditor(JsonObject editor, string path)
    {
        RequireKeys(editor, path, new[] { "kind" }, new[] { "readOnly", "integer", "min", "max", "step", "options" });
        var kind = editor["kind"]?.GetValue<string>();
        if (kind is not ("text" or "multiline" or "number" or "checkbox" or "select" or "color" or "reference" or "json")) throw Invalid(path + ".kind", "editor kind 无效。");
        if (editor.ContainsKey("options") && kind != "select") throw Invalid(path + ".options", "只有 select editor 允许 options。");
        if (kind == "select")
        {
            var options = RequireArray(editor["options"], path + ".options");
            if (options.Count == 0) throw Invalid(path + ".options", "select editor 至少需要一个 option。");
            foreach (var (node, index) in options.Select((value, index) => (value, index)))
            {
                var option = node as JsonObject ?? throw Invalid($"{path}.options[{index}]", "option 必须是对象。");
                RequireKeys(option, $"{path}.options[{index}]", new[] { "title", "value" });
                RequireText(option["title"], $"{path}.options[{index}].title");
            }
        }
    }

    private static void ValidateReference(JsonObject reference, string path)
    {
        RequireKeys(reference, path, new[] { "kind", "target" }, new[] { "allowMissing" });
        RequireIdentifier(reference["kind"], path + ".kind");
        if (reference["target"] is not JsonObject) throw Invalid(path + ".target", "reference target 必须是对象。");
    }

    private static void ValidateSource(JsonObject source)
    {
        var status = source["status"]?.GetValue<string>();
        if (status is not ("current" or "unknown" or "stale")) throw Invalid("source.status", "source.status 无效。");
        if (status == "unknown")
        {
            RequireKeys(source, "source", new[] { "status" });
        }
        else if (status == "current")
        {
            RequireKeys(source, "source", new[] { "status", "providerId", "sourceHash" });
            RequireIdentifier(source["providerId"], "source.providerId");
            RequireHash(source["sourceHash"], "source.sourceHash");
        }
        else if (status == "stale")
        {
            RequireKeys(source, "source", new[] { "status", "providerId", "sourceHash", "currentSourceHash" });
            RequireIdentifier(source["providerId"], "source.providerId");
            RequireHash(source["sourceHash"], "source.sourceHash");
            RequireHash(source["currentSourceHash"], "source.currentSourceHash");
            if (source["sourceHash"]!.GetValue<string>() == source["currentSourceHash"]!.GetValue<string>()) throw Invalid("source", "stale sourceHash 必须与 currentSourceHash 不同。");
        }
    }

    private static void ValidateTypeSource(JsonObject source, string path)
    {
        RequireKeys(source, path, new[] { "providerId", "typeName" });
        RequireIdentifier(source["providerId"], path + ".providerId");
        RequireText(source["typeName"], path + ".typeName");
    }

    private static JsonArray RequireArray(JsonNode? value, string path) => value as JsonArray ?? throw Invalid(path, "必须是数组。");

    private static string RequireIdentifier(JsonNode? value, string path)
    {
        var text = value?.GetValue<string>() ?? throw Invalid(path, "必须是字符串。");
        if (!Identifier.IsMatch(text)) throw Invalid(path, "标识符不符合约束。");
        return text;
    }

    private static IReadOnlyList<string> ReadIdentifiers(JsonNode? value, string path)
    {
        if (value is null) return Array.Empty<string>();
        var array = RequireArray(value, path);
        var result = new List<string>();
        foreach (var (node, index) in array.Select((item, index) => (item, index)))
        {
            var identifier = RequireIdentifier(node, $"{path}[{index}]");
            if (!result.Contains(identifier, StringComparer.Ordinal)) result.Add(identifier);
            else throw Invalid(path, $"标识符 '{identifier}' 重复。");
        }
        return result;
    }

    private static void RequireText(JsonNode? value, string path)
    {
        if (string.IsNullOrWhiteSpace(value?.GetValue<string>())) throw Invalid(path, "必须是非空字符串。");
    }

    private static void RequireHash(JsonNode? value, string path)
    {
        var hash = value?.GetValue<string>();
        if (hash is null || hash.Length != 64 || hash.Any(character => !char.IsAsciiHexDigit(character) || char.IsUpper(character))) throw Invalid(path, "必须是小写 SHA-256 摘要。");
    }

    private static void AddIdentity(HashSet<string> identities, string identity, string path)
    {
        if (!identities.Add(identity)) throw Invalid(path, $"标识符 '{identity}' 重复。");
    }

    private static void RequireKeys(JsonObject value, string path, IEnumerable<string> required, IEnumerable<string>? optional = null)
    {
        var allowed = new HashSet<string>(required.Concat(optional ?? Array.Empty<string>()), StringComparer.Ordinal);
        foreach (var key in required)
            if (!value.ContainsKey(key)) throw Invalid(path + "." + key, "缺少必需字段。");
        foreach (var key in value.Select(pair => pair.Key))
            if (!allowed.Contains(key)) throw Invalid(path + "." + key, "包含未知字段。");
    }

    private static InvalidOperationException Invalid(string path, string message) => new($"metadata.entity.catalog-invalid: {path}: {message}");
}
