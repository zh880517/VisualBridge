using System.Text.RegularExpressions;
using System.Text.Json.Nodes;
using VisualBridge.Metadata.Output;

namespace VisualBridge.Metadata.Registry;

/// <summary>Table Catalog V1 的结构和跨字段引用校验。</summary>
internal static class TableCatalogValidator
{
    private static readonly Regex IdentifierPattern = new("^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$", RegexOptions.CultureInvariant | RegexOptions.Compiled);
    private static readonly HashSet<string> PrimitiveValueTypes = new(StringComparer.Ordinal) { "string", "number", "boolean" };

    public static void Validate(JsonObject catalog)
    {
        RequireKeys(catalog, "formatVersion", "catalogId", "title", "source", "tableTypes");
        Require(catalog["formatVersion"]?.GetValue<int>() == 1, "formatVersion", "formatVersion 必须为 1。");
        RequireIdentifier(catalog["catalogId"], "catalogId");
        RequireNonEmpty(catalog["title"], "title");
        ValidateSource(catalog["source"], "source");
        var tableTypes = RequireArray(catalog["tableTypes"], "tableTypes", true);
        var identities = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < tableTypes.Count; i++)
        {
            var tableType = RequireObject(tableTypes[i], $"tableTypes[{i}]");
            ValidateTableType(tableType, $"tableTypes[{i}]", identities);
        }
    }

    private static void ValidateTableType(JsonObject tableType, string path, ISet<string> identities)
    {
        RequireKeys(tableType, "id", "title", "sheets", optional: new[] { "aliases", "description", "source", "csv" });
        var id = RequireIdentifier(tableType["id"], path + ".id");
        AddIdentity(identities, id, path + ".id");
        foreach (var alias in StringArray(tableType["aliases"], path + ".aliases")) AddIdentity(identities, alias, path + ".aliases");
        RequireNonEmpty(tableType["title"], path + ".title");
        if (tableType["description"] is not null) RequireNonEmpty(tableType["description"], path + ".description");
        if (tableType["source"] is not null)
        {
            var source = RequireObject(tableType["source"], path + ".source");
            RequireKeys(source, "providerId", "typeName");
            RequireIdentifier(source["providerId"], path + ".source.providerId");
            RequireNonEmpty(source["typeName"], path + ".source.typeName");
        }
        if (tableType["csv"] is not null)
        {
            var csv = RequireObject(tableType["csv"], path + ".csv");
            RequireKeys(csv, "delimiter");
            RequireSeparator(csv["delimiter"], path + ".csv.delimiter");
        }
        var sheets = RequireArray(tableType["sheets"], path + ".sheets", true);
        var sheetIdentities = new HashSet<string>(StringComparer.Ordinal);
        for (var i = 0; i < sheets.Count; i++) ValidateSheet(RequireObject(sheets[i], $"{path}.sheets[{i}]"), $"{path}.sheets[{i}]", sheetIdentities);
    }

    private static void ValidateSheet(JsonObject sheet, string path, ISet<string> identities)
    {
        RequireKeys(sheet, "id", "title", "name", "rowDisplayNamePattern", "columns", optional: new[] { "aliases", "nameAliases", "keyColumnId", "partition" });
        var id = RequireIdentifier(sheet["id"], path + ".id");
        AddIdentity(identities, id, path + ".id");
        foreach (var alias in StringArray(sheet["aliases"], path + ".aliases")) AddIdentity(identities, alias, path + ".aliases");
        RequireNonEmpty(sheet["title"], path + ".title");
        RequireNonEmpty(sheet["name"], path + ".name");
        StringArray(sheet["nameAliases"], path + ".nameAliases", allowIdentifiers: false);
        var columns = RequireArray(sheet["columns"], path + ".columns", true).Select((value, index) => ValidateColumn(RequireObject(value, $"{path}.columns[{index}]"), $"{path}.columns[{index}]" )).ToArray();
        var columnIdentities = new HashSet<string>(StringComparer.Ordinal);
        var nameKeys = new HashSet<string>(StringComparer.Ordinal);
        foreach (var column in columns)
        {
            AddIdentity(columnIdentities, column["id"]!.GetValue<string>(), path + ".columns");
            foreach (var alias in StringArray(column["aliases"], path + ".columns.aliases")) AddIdentity(columnIdentities, alias, path + ".columns.aliases");
            foreach (var key in new[] { column["nameKey"]!.GetValue<string>() }.Concat(StringArray(column["nameKeyAliases"], path + ".columns.nameKeyAliases")))
                if (!nameKeys.Add(key)) throw Invalid(path + ".columns", $"Column name key '{key}' 重复。");
        }
        if (sheet["keyColumnId"] is not null)
        {
            var key = RequireIdentifier(sheet["keyColumnId"], path + ".keyColumnId");
            RequireKnownColumn(columns, key, path + ".keyColumnId");
        }
        ValidateRowPattern(sheet["rowDisplayNamePattern"], columns, path + ".rowDisplayNamePattern");
        if (sheet["partition"] is not null) ValidatePartition(RequireObject(sheet["partition"], path + ".partition"), columns, path + ".partition");
    }

    private static JsonObject ValidateColumn(JsonObject column, string path)
    {
        RequireKeys(column, new[] { "id", "title", "valueType", "defaultValue", "nameKey", "cellEncoding" }, new[] { "aliases", "description", "dataTypeId", "editor", "reference", "fields", "item", "nameKeyAliases", "dictionary" });
        RequireIdentifier(column["id"], path + ".id");
        RequireNonEmpty(column["title"], path + ".title");
        RequireNonEmpty(column["nameKey"], path + ".nameKey");
        StringArray(column["aliases"], path + ".aliases");
        StringArray(column["nameKeyAliases"], path + ".nameKeyAliases", allowIdentifiers: false);
        ValidateCellEncoding(RequireObject(column["cellEncoding"], path + ".cellEncoding"), column, path + ".cellEncoding");
        if (column["dictionary"] is not null) ValidateDictionary(column, RequireObject(column["dictionary"], path + ".dictionary"), path + ".dictionary");
        return column;
    }

    private static void ValidateCellEncoding(JsonObject encoding, JsonObject definition, string path)
    {
        var kind = RequireString(encoding["kind"], path + ".kind");
        var valueType = RequireString(definition["valueType"], path + ".valueType");
        switch (kind)
        {
            case "scalar":
                RequireKeys(encoding, "kind");
                if (!PrimitiveValueTypes.Contains(valueType)) throw Invalid(path, "Scalar encoding 只能用于原始值。");
                break;
            case "json":
                RequireKeys(encoding, "kind");
                break;
            case "delimited":
                RequireKeys(encoding, "kind", "separator", optional: new[] { "item" });
                RequireSeparator(encoding["separator"], path + ".separator");
                if (valueType is not ("array" or "object")) throw Invalid(path, "Delimited encoding 只能用于 array 或 object。");
                if (encoding["item"] is not null)
                {
                    if (valueType != "array") throw Invalid(path + ".item", "只有 array 可以声明 item encoding。");
                    ValidateCellEncoding(RequireObject(encoding["item"], path + ".item"), RequireObject(definition["item"], path + ".definition.item"), path + ".item");
                }
                break;
            default: throw Invalid(path + ".kind", "cellEncoding kind 必须是 scalar、json 或 delimited。");
        }
    }

    private static void ValidateDictionary(JsonObject column, JsonObject dictionary, string path)
    {
        RequireKeys(dictionary, "keyFieldId", "valueFieldId");
        if (column["valueType"]?.GetValue<string>() != "array" || column["item"] is not JsonObject item || item["valueType"]?.GetValue<string>() != "object" || item["fields"] is not JsonArray fields)
            throw Invalid(path, "Dictionary column 必须是 key/value object 的数组。");
        var key = RequireIdentifier(dictionary["keyFieldId"], path + ".keyFieldId");
        var value = RequireIdentifier(dictionary["valueFieldId"], path + ".valueFieldId");
        var ids = fields.OfType<JsonObject>().Select(field => field["id"]?.GetValue<string>()).Where(id => id is not null).ToHashSet(StringComparer.Ordinal);
        if (!ids.Contains(key) || !ids.Contains(value) || key == value) throw Invalid(path, "Dictionary key/value field 必须是 item 中不同的字段。");
        if (column["defaultValue"] is JsonArray defaults)
        {
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var entry in defaults.OfType<JsonObject>())
            {
                if (entry[key] is null || entry[key]!.GetValueKind() == System.Text.Json.JsonValueKind.Null) throw Invalid(path, "Dictionary 默认 key 不能为空。");
                var identity = CanonicalJson.Stringify(entry[key]);
                if (!seen.Add(identity)) throw Invalid(path, "Dictionary 默认值包含重复 key。");
            }
        }
    }

    private static void ValidatePartition(JsonObject partition, IReadOnlyList<JsonObject> columns, string path)
    {
        RequireKeys(partition, "namePattern", "deduplicateByColumnId", "duplicatePolicy");
        var pattern = RequireNonEmpty(partition["namePattern"], path + ".namePattern");
        if (pattern.Count(value => value == '{') != 1 || pattern.Count(value => value == '}') != 1 || !pattern.Contains("{part}", StringComparison.Ordinal)) throw Invalid(path + ".namePattern", "分区名称模板必须恰好包含一个 {part}。");
        RequireKnownColumn(columns, RequireIdentifier(partition["deduplicateByColumnId"], path + ".deduplicateByColumnId"), path + ".deduplicateByColumnId");
        if (RequireString(partition["duplicatePolicy"], path + ".duplicatePolicy") is not ("error" or "keepFirst" or "keepLast")) throw Invalid(path + ".duplicatePolicy", "duplicatePolicy 无效。");
    }

    private static void ValidateRowPattern(JsonNode? token, IReadOnlyList<JsonObject> columns, string path)
    {
        var pattern = RequireNonEmpty(token, path);
        var index = 0;
        var count = 0;
        while (index < pattern.Length)
        {
            if (pattern[index] == '{')
            {
                var close = pattern.IndexOf('}', index + 1);
                if (close < 0) throw Invalid(path, "rowDisplayNamePattern 包含无效占位符。");
                var id = pattern[(index + 1)..close];
                if (!IdentifierPattern.IsMatch(id)) throw Invalid(path, "rowDisplayNamePattern 包含无效占位符。");
                if (!columns.Any(column => MatchesColumnIdentity(column, id))) throw Invalid(path, $"rowDisplayNamePattern 引用了未知列 '{id}'。");
                count++;
                index = close + 1;
            }
            else if (pattern[index] == '}') throw Invalid(path, "rowDisplayNamePattern 包含无效占位符。");
            else index++;
        }
        if (count == 0) throw Invalid(path, "rowDisplayNamePattern 至少需要一个列占位符。");
    }

    private static void RequireKnownColumn(IReadOnlyList<JsonObject> columns, string identity, string path)
    {
        if (!columns.Any(column => MatchesColumnIdentity(column, identity))) throw Invalid(path, $"未知列 '{identity}'。");
    }

    private static bool MatchesColumnIdentity(JsonObject column, string identity) => column["id"]?.GetValue<string>() == identity || StringArray(column["aliases"], "aliases").Contains(identity, StringComparer.Ordinal);

    private static void ValidateSource(JsonNode? token, string path)
    {
        var source = RequireObject(token, path);
        var status = RequireString(source["status"], path + ".status");
        RequireKeys(source, status == "current" ? new[] { "status", "providerId", "sourceHash" } : new[] { "status" });
        if (status == "current") { RequireIdentifier(source["providerId"], path + ".providerId"); RequireNonEmpty(source["sourceHash"], path + ".sourceHash"); }
    }

    private static string[] StringArray(JsonNode? token, string path, bool allowIdentifiers = true)
    {
        if (token is null) return Array.Empty<string>();
        if (token is not JsonArray array) throw Invalid(path, "必须是数组。");
        var values = new List<string>();
        foreach (var item in array) { var value = RequireNonEmpty(item, path); if (allowIdentifiers && !IdentifierPattern.IsMatch(value)) throw Invalid(path, "数组包含无效标识符。"); if (!values.AddUnique(value)) throw Invalid(path, "数组包含重复值。"); }
        return values.ToArray();
    }

    private static JsonArray RequireArray(JsonNode? token, string path, bool nonEmpty)
    { if (token is not JsonArray array || nonEmpty && array.Count == 0) throw Invalid(path, "必须是非空数组。"); return array; }
    private static JsonObject RequireObject(JsonNode? token, string path) => token as JsonObject ?? throw Invalid(path, "必须是对象。");
    private static string RequireString(JsonNode? token, string path) => token is JsonValue value && value.TryGetValue<string>(out var result) ? result : throw Invalid(path, "必须是字符串。");
    private static string RequireNonEmpty(JsonNode? token, string path) { var value = RequireString(token, path); if (string.IsNullOrWhiteSpace(value)) throw Invalid(path, "不能为空。"); return value; }
    private static string RequireIdentifier(JsonNode? token, string path) { var value = RequireString(token, path); if (!IdentifierPattern.IsMatch(value)) throw Invalid(path, "标识符无效。"); return value; }
    private static void RequireSeparator(JsonNode? token, string path) { var value = RequireString(token, path); if (value.Length == 0 || value.Contains('\r') || value.Contains('\n')) throw Invalid(path, "分隔符不能为空且不能包含换行。"); }
    private static void Require(bool condition, string path, string message) { if (!condition) throw Invalid(path, message); }
    private static void RequireKeys(JsonObject value, params string[] required) => RequireKeys(value, required, Array.Empty<string>());
    private static void RequireKeys(JsonObject value, string required1, string required2, string required3, string required4, string required5, string[]? optional = null) => RequireKeys(value, new[] { required1, required2, required3, required4, required5 }, optional ?? Array.Empty<string>());
    private static void RequireKeys(JsonObject value, string required1, string required2, string required3, string[]? optional = null) => RequireKeys(value, new[] { required1, required2, required3 }, optional ?? Array.Empty<string>());
    private static void RequireKeys(JsonObject value, string required1, string required2, string[]? optional = null) => RequireKeys(value, new[] { required1, required2 }, optional ?? Array.Empty<string>());
    private static void RequireKeys(JsonObject value, string required1, string[]? optional = null) => RequireKeys(value, new[] { required1 }, optional ?? Array.Empty<string>());
    private static void RequireKeys(JsonObject value, IReadOnlyList<string> required, IReadOnlyList<string> optional)
    {
        var allowed = required.Concat(optional).ToHashSet(StringComparer.Ordinal);
        foreach (var key in required) if (!value.ContainsKey(key)) throw Invalid(key, "缺少必填字段。");
        foreach (var key in value.Select(pair => pair.Key)) if (!allowed.Contains(key)) throw Invalid(key, "包含未知字段。");
    }
    private static void AddIdentity(ISet<string> identities, string identity, string path) { if (!identities.Add(identity)) throw Invalid(path, $"标识符 '{identity}' 重复。"); }
    private static InvalidOperationException Invalid(string path, string message) => new($"{path}: {message}");
}

internal static class TableCatalogValidatorExtensions
{
    public static bool AddUnique<T>(this ICollection<T> values, T value)
    {
        if (values.Contains(value)) return false;
        values.Add(value);
        return true;
    }
}
