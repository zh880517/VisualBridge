using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace VisualBridge.Metadata.Registry;

/// <summary>Structured Catalog V1 的宿主无关契约校验器。</summary>
public static class StructuredCatalogValidator
{
    private static readonly Regex Identifier = new("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", RegexOptions.CultureInvariant | RegexOptions.Compiled);

    public static void Validate(JsonObject catalog)
    {
        if (catalog["formatVersion"]?.GetValue<int>() != 1) throw Invalid("formatVersion", "formatVersion 必须为 1。");
        RequireIdentifier(catalog["catalogId"], "catalogId");
        RequireText(catalog["title"], "title");
        var source = catalog["source"] as JsonObject ?? throw Invalid("source", "source 必须是对象。");
        RequireText(source["status"], "source.status");
        if (source["status"]!.GetValue<string>() == "current") { RequireIdentifier(source["providerId"], "source.providerId"); RequireHash(source["sourceHash"], "source.sourceHash"); }
        var configs = catalog["configTypes"] as JsonArray ?? throw Invalid("configTypes", "configTypes 必须是数组。");
        var identities = new HashSet<string>(StringComparer.Ordinal);
        foreach (var config in configs.OfType<JsonObject>())
        {
            var id = RequireIdentifier(config["id"], "configTypes.id"); AddIdentity(identities, id, "configTypes.id"); RequireText(config["title"], "configTypes.title");
            foreach (var alias in ReadIdentifiers(config["aliases"], "configTypes.aliases")) AddIdentity(identities, alias, "configTypes.aliases");
            ValidateFields(config["properties"] as JsonArray ?? throw Invalid("configTypes.properties", "properties 必须是数组。"), "configTypes.properties");
        }
    }

    internal static void ValidateFields(JsonArray fields, string path)
    {
        var identities = new HashSet<string>(StringComparer.Ordinal);
        foreach (var field in fields.OfType<JsonObject>())
        {
            var id = RequireIdentifier(field["id"], path + ".id"); AddIdentity(identities, id, path + ".id"); RequireText(field["title"], path + ".title");
            foreach (var alias in ReadIdentifiers(field["aliases"], path + ".aliases")) AddIdentity(identities, alias, path + ".aliases");
            ValidateDefinition(field, path + "." + id);
        }
    }

    internal static void ValidateDefinition(JsonObject definition, string path)
    {
        var valueType = definition["valueType"]?.GetValue<string>() ?? throw Invalid(path, "缺少 valueType。");
        if (!new[] { "string", "number", "boolean", "object", "array", "json" }.Contains(valueType, StringComparer.Ordinal)) throw Invalid(path, "valueType 无效。");
        if (!definition.ContainsKey("defaultValue")) throw Invalid(path, "缺少 defaultValue。");
        if (definition["editor"] is JsonObject editor && editor["kind"]?.GetValue<string>() == "select" && editor["options"] is not JsonArray) throw Invalid(path + ".editor.options", "Select editor 需要 options。");
        if (definition["reference"] is JsonObject reference) { RequireIdentifier(reference["kind"], path + ".reference.kind"); if (reference["target"] is not JsonObject || valueType is not ("string" or "number")) throw Invalid(path + ".reference", "引用 target 或存储类型无效。"); }
        if (valueType == "object") ValidateFields(definition["fields"] as JsonArray ?? throw Invalid(path + ".fields", "object 需要 fields。"), path + ".fields");
        else if (valueType == "array") ValidateDefinition(definition["item"] as JsonObject ?? throw Invalid(path + ".item", "array 需要 item。"), path + ".item");
    }

    private static string RequireIdentifier(JsonNode? value, string path) { var text = value?.GetValue<string>() ?? throw Invalid(path, "必须是字符串。"); if (!Identifier.IsMatch(text)) throw Invalid(path, "标识符不符合约束。"); return text; }
    private static IReadOnlyList<string> ReadIdentifiers(JsonNode? value, string path) { var array = value as JsonArray ?? throw Invalid(path, "必须是数组。"); var result = new List<string>(); foreach (var item in array) { var id = RequireIdentifier(item, path); if (!result.Contains(id, StringComparer.Ordinal)) result.Add(id); else throw Invalid(path, "标识符重复。"); } return result; }
    private static void RequireText(JsonNode? value, string path) { if (string.IsNullOrWhiteSpace(value?.GetValue<string>())) throw Invalid(path, "必须是非空字符串。"); }
    private static void RequireHash(JsonNode? value, string path) { var hash = value?.GetValue<string>(); if (hash is null || hash.Length != 64 || hash.Any(character => !char.IsAsciiHexDigit(character) || char.IsUpper(character))) throw Invalid(path, "必须是小写 SHA-256 摘要。"); }
    private static void AddIdentity(HashSet<string> identities, string value, string path) { if (!identities.Add(value)) throw Invalid(path, $"标识符 '{value}' 重复。"); }
    private static InvalidOperationException Invalid(string path, string message) => new($"metadata.structured.catalog-invalid: {path}: {message}");
}
