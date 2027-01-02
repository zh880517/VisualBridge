using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;

namespace CodeGen.DataVisit
{
    public enum DataVisitLedgerTypeKind
    {
        Class,
        Struct,
    }

    public enum DataVisitLedgerStatus
    {
        Active,
        Reserved,
    }

    public sealed class DataVisitLedgerException : Exception
    {
        public DataVisitLedgerException(string code, string path, string message)
            : base(message)
        {
            Code = code;
            Path = path;
        }

        public string Code { get; }
        public string Path { get; }
    }

    public sealed class DataVisitLedgerField
    {
        public string FieldKey { get; set; } = string.Empty;
        public int FieldIndex { get; set; }
        public uint Tag { get; set; }
        public DataVisitLedgerStatus Status { get; set; } = DataVisitLedgerStatus.Active;
    }

    public sealed class DataVisitLedgerType
    {
        public string TypeKey { get; set; } = string.Empty;
        public int WireTypeId { get; set; }
        public string ClrName { get; set; } = string.Empty;
        public DataVisitLedgerTypeKind Kind { get; set; }
        public DataVisitLedgerStatus Status { get; set; } = DataVisitLedgerStatus.Active;
        public List<string> Aliases { get; } = new List<string>();
        public List<DataVisitLedgerField> Fields { get; } = new List<DataVisitLedgerField>();
    }

    public sealed class DataVisitLedgerCatalog
    {
        public string CatalogKey { get; set; } = string.Empty;
        public byte CatalogId { get; set; }
        public List<DataVisitLedgerType> Types { get; } = new List<DataVisitLedgerType>();
    }

    public sealed class DataVisitLedger
    {
        public int FormatVersion { get; set; } = 1;
        public List<DataVisitLedgerCatalog> Catalogs { get; } = new List<DataVisitLedgerCatalog>();

        public string ToJson() => DataVisitLedgerStore.Serialize(this);

        public static DataVisitLedger Parse(string json) => DataVisitLedgerStore.Parse(json);
    }

    /// <summary>metadata 或 Editor 反射扫描后交给 ledger 分配器的类型描述。</summary>
    public sealed class DataVisitDiscoveredType
    {
        public string CatalogKey { get; set; } = string.Empty;
        public byte CatalogId { get; set; }
        public string TypeKey { get; set; } = string.Empty;
        public string ClrName { get; set; } = string.Empty;
        public DataVisitLedgerTypeKind Kind { get; set; }
        public List<string> Aliases { get; } = new List<string>();
        public List<DataVisitLedgerField> Fields { get; } = new List<DataVisitLedgerField>();
    }

    /// <summary>DataVisit.typeids.json 的严格解析、确定性写出与单调 ID 分配。</summary>
    public static class DataVisitLedgerStore
    {
        private const int CurrentFormatVersion = 1;
        private const int MaxCatalogId = byte.MaxValue;
        private const int MaxLocalId = int.MaxValue >> 8;

        public static DataVisitLedger ReadFile(string path)
        {
            if (string.IsNullOrWhiteSpace(path) || !File.Exists(path))
                throw new DataVisitLedgerException("ledger.not-found", path ?? string.Empty, "DataVisit ID ledger 不存在。");
            return Parse(File.ReadAllText(path, Encoding.UTF8), path);
        }

        public static DataVisitLedger Parse(string json, string path = "ledger")
        {
            if (json is null)
                throw new DataVisitLedgerException("ledger.invalid-json", path, "DataVisit ID ledger 内容不能为空。");
            try
            {
                var value = JsonValueParser.Parse(json);
                var root = RequireObject(value, path);
                RejectUnknown(root, new[] { "formatVersion", "catalogs" }, path);
                Require(root, "formatVersion", path);
                Require(root, "catalogs", path);
                var result = new DataVisitLedger { FormatVersion = RequireInt(root["formatVersion"], path + ".formatVersion") };
                if (result.FormatVersion != CurrentFormatVersion)
                    Fail("ledger.version-unsupported", path + ".formatVersion", "DataVisit ID ledger formatVersion 不受支持。");
                var catalogs = RequireArray(root["catalogs"], path + ".catalogs");
                for (var i = 0; i < catalogs.Count; i++)
                    result.Catalogs.Add(ParseCatalog(catalogs[i], path + ".catalogs[" + i.ToString(CultureInfo.InvariantCulture) + "]"));
                Validate(result, path);
                return result;
            }
            catch (DataVisitLedgerException)
            {
                throw;
            }
            catch (Exception error)
            {
                throw new DataVisitLedgerException("ledger.invalid-json", path, "DataVisit ID ledger JSON 无法解析：" + error.Message);
            }
        }

        public static void WriteFile(string path, DataVisitLedger ledger)
        {
            if (string.IsNullOrWhiteSpace(path))
                throw new ArgumentException("Ledger output path cannot be empty.", nameof(path));
            var directory = Path.GetDirectoryName(Path.GetFullPath(path));
            if (!string.IsNullOrEmpty(directory))
                Directory.CreateDirectory(directory);
            File.WriteAllText(path, Serialize(ledger), new UTF8Encoding(false));
        }

        public static string Serialize(DataVisitLedger ledger)
        {
            Validate(ledger, "ledger");
            var builder = new StringBuilder();
            builder.Append("{\n  \"formatVersion\": ");
            builder.Append(ledger.FormatVersion.ToString(CultureInfo.InvariantCulture));
            builder.Append(",\n  \"catalogs\": [");
            var catalogs = ledger.Catalogs.OrderBy(catalog => catalog.CatalogKey, StringComparer.Ordinal).ToArray();
            for (var i = 0; i < catalogs.Length; i++)
            {
                builder.Append(i == 0 ? "\n" : ",\n");
                WriteCatalog(builder, catalogs[i], "    ");
            }
            if (catalogs.Length > 0)
                builder.Append('\n');
            builder.Append("  ]\n}\n");
            return builder.ToString();
        }

        public static DataVisitLedger Allocate(DataVisitLedger source, IEnumerable<DataVisitDiscoveredType> discovered)
        {
            if (source is null)
                throw new ArgumentNullException(nameof(source));
            var result = Clone(source);
            Validate(result, "ledger");
            var input = (discovered ?? throw new ArgumentNullException(nameof(discovered)))
                .OrderBy(value => value.CatalogKey, StringComparer.Ordinal)
                .ThenBy(value => value.TypeKey, StringComparer.Ordinal)
                .ToArray();
            var seen = new HashSet<string>(StringComparer.Ordinal);
            var inputKeys = new HashSet<string>(StringComparer.Ordinal);
            var touchedCatalogs = new HashSet<string>(StringComparer.Ordinal);
            foreach (var item in input)
            {
                ValidateDiscovered(item);
                touchedCatalogs.Add(item.CatalogKey);
                var catalog = result.Catalogs.FirstOrDefault(value => string.Equals(value.CatalogKey, item.CatalogKey, StringComparison.Ordinal));
                if (catalog is null)
                {
                    if (result.Catalogs.Any(value => value.CatalogId == item.CatalogId))
                        Fail("ledger.catalog-id-conflict", item.CatalogKey, "Catalog ID 已被另一个 catalog 占用。");
                    catalog = new DataVisitLedgerCatalog { CatalogKey = item.CatalogKey, CatalogId = item.CatalogId };
                    result.Catalogs.Add(catalog);
                }
                else if (catalog.CatalogId != item.CatalogId)
                {
                    Fail("ledger.catalog-id-changed", item.CatalogKey, "Catalog ID 不能静默改变。");
                }

                var type = FindType(result, item.TypeKey);
                if (type is not null)
                {
                    var owner = result.Catalogs.FirstOrDefault(candidate => candidate.Types.Contains(type));
                    if (!ReferenceEquals(owner, catalog))
                        Fail("ledger.type-catalog-move", item.TypeKey, "类型跨 Catalog 移动需要显式迁移计划。");
                }
                type ??= catalog.Types.FirstOrDefault(value => value.Aliases.Contains(item.TypeKey, StringComparer.Ordinal));
                if (type is null)
                {
                    var localId = NextLocalId(catalog);
                    type = new DataVisitLedgerType
                    {
                        TypeKey = item.TypeKey,
                        WireTypeId = ComposeWireTypeId(localId, catalog.CatalogId),
                        ClrName = item.ClrName,
                        Kind = item.Kind,
                        Status = DataVisitLedgerStatus.Active,
                    };
                    type.Aliases.AddRange(item.Aliases.Where(alias => !string.Equals(alias, item.TypeKey, StringComparison.Ordinal)));
                    catalog.Types.Add(type);
                }
                else
                {
                    if (type.Status == DataVisitLedgerStatus.Reserved)
                        Fail("ledger.type-reserved", item.TypeKey, "reserved 类型不能自动重新激活或复用旧 ID。");
                    if (type.Kind != item.Kind)
                        Fail("ledger.type-kind-changed", item.TypeKey, "类型的 class/struct 形状不能改变。");
                    type.ClrName = item.ClrName;
                    type.Status = DataVisitLedgerStatus.Active;
                    foreach (var alias in item.Aliases.Where(alias => !type.Aliases.Contains(alias, StringComparer.Ordinal)))
                        type.Aliases.Add(alias);
                }
                MergeFields(type, item.Fields, item.TypeKey);
                // alias 激活时以 ledger 中的 canonical typeKey 记账，避免下一轮被误标为 reserved。
                seen.Add(type.TypeKey);
                if (!inputKeys.Add(item.TypeKey))
                    Fail("ledger.duplicate-type-key", item.TypeKey, "输入中存在重复 typeKey。");
            }

            foreach (var catalog in result.Catalogs)
                foreach (var type in catalog.Types)
                    if (touchedCatalogs.Contains(catalog.CatalogKey) && !seen.Contains(type.TypeKey) && type.Status == DataVisitLedgerStatus.Active)
                        type.Status = DataVisitLedgerStatus.Reserved;
            Validate(result, "ledger");
            return result;
        }

        public static int ComposeWireTypeId(int localId, byte catalogId)
        {
            if (catalogId == 0 || localId <= 0 || localId > MaxLocalId)
                throw new DataVisitLedgerException("ledger.wire-id-invalid", "wireTypeId", "wireTypeId 的 localId 或 catalogId 超出范围。");
            return (localId << 8) | catalogId;
        }

        public static int GetLocalId(int wireTypeId) => wireTypeId >> 8;
        public static byte GetCatalogId(int wireTypeId) => unchecked((byte)(wireTypeId & 0xff));

        private static DataVisitLedgerType? FindType(DataVisitLedger ledger, string typeKey)
        {
            return ledger.Catalogs.SelectMany(catalog => catalog.Types)
                .FirstOrDefault(type => string.Equals(type.TypeKey, typeKey, StringComparison.Ordinal)
                    || type.Aliases.Contains(typeKey, StringComparer.Ordinal));
        }

        private static int NextLocalId(DataVisitLedgerCatalog catalog)
        {
            var max = catalog.Types.Count == 0 ? 0 : catalog.Types.Max(type => GetLocalId(type.WireTypeId));
            if (max >= MaxLocalId)
                Fail("ledger.local-id-exhausted", catalog.CatalogKey, "Catalog local ID 已耗尽。");
            return max + 1;
        }

        private static void MergeFields(DataVisitLedgerType target, IEnumerable<DataVisitLedgerField> discovered, string typeKey)
        {
            var seen = new HashSet<string>(StringComparer.Ordinal);
            foreach (var item in discovered.OrderBy(field => field.FieldKey, StringComparer.Ordinal))
            {
                ValidateField(item, typeKey);
                if (!seen.Add(item.FieldKey))
                    Fail("ledger.duplicate-field-key", typeKey + "." + item.FieldKey, "字段 key 重复。");
                var existing = target.Fields.FirstOrDefault(field => string.Equals(field.FieldKey, item.FieldKey, StringComparison.Ordinal));
                if (existing is null)
                {
                    target.Fields.Add(new DataVisitLedgerField
                    {
                        FieldKey = item.FieldKey,
                        FieldIndex = item.FieldIndex > 0 ? item.FieldIndex : NextFieldIndex(target),
                        Tag = item.Tag,
                        Status = DataVisitLedgerStatus.Active,
                    });
                }
                else
                {
                    if (existing.FieldIndex != item.FieldIndex && item.FieldIndex > 0)
                        Fail("ledger.field-index-changed", typeKey + "." + item.FieldKey, "字段 index 不能静默改变。");
                    if (existing.Tag != item.Tag)
                        Fail("ledger.field-tag-changed", typeKey + "." + item.FieldKey, "字段 tag 不能静默改变。");
                    existing.Status = DataVisitLedgerStatus.Active;
                }
            }
            foreach (var field in target.Fields)
                if (!seen.Contains(field.FieldKey) && field.Status == DataVisitLedgerStatus.Active)
                    field.Status = DataVisitLedgerStatus.Reserved;
        }

        private static int NextFieldIndex(DataVisitLedgerType type) => type.Fields.Count == 0 ? 1 : type.Fields.Max(field => field.FieldIndex) + 1;

        private static void ValidateDiscovered(DataVisitDiscoveredType value)
        {
            ValidateKey(value.CatalogKey, "catalogKey");
            ValidateKey(value.TypeKey, "typeKey");
            if (value.CatalogId == 0)
                Fail("ledger.catalog-id-invalid", value.CatalogKey, "Catalog ID 必须在 1 到 255 之间。");
            if (string.IsNullOrWhiteSpace(value.ClrName))
                Fail("ledger.clr-name-missing", value.TypeKey, "类型必须提供 CLR 名称。");
            var aliases = new HashSet<string>(StringComparer.Ordinal);
            foreach (var alias in value.Aliases)
            {
                ValidateKey(alias, value.TypeKey + ".alias");
                if (string.Equals(alias, value.TypeKey, StringComparison.Ordinal) || !aliases.Add(alias))
                    Fail("ledger.duplicate-type-alias", value.TypeKey, "类型 alias 重复或与 typeKey 相同。");
            }
            foreach (var field in value.Fields)
                ValidateField(field, value.TypeKey);
        }

        private static void ValidateField(DataVisitLedgerField value, string parent)
        {
            ValidateKey(value.FieldKey, parent + ".fieldKey");
            if (value.FieldIndex <= 0)
                Fail("ledger.field-index-invalid", parent + "." + value.FieldKey, "字段 index 必须是正整数。");
        }

        private static void Validate(DataVisitLedger ledger, string path)
        {
            if (ledger is null)
            {
                Fail("ledger.null", path, "DataVisit ID ledger 不能为空。");
                return;
            }
            if (ledger.FormatVersion != CurrentFormatVersion)
                Fail("ledger.version-unsupported", path + ".formatVersion", "DataVisit ID ledger formatVersion 不受支持。");
            var catalogKeys = new HashSet<string>(StringComparer.Ordinal);
            var catalogIds = new HashSet<byte>();
            var typeKeys = new HashSet<string>(StringComparer.Ordinal);
            var wireIds = new HashSet<int>();
            var aliasesGlobal = new HashSet<string>(StringComparer.Ordinal);
            foreach (var catalog in ledger.Catalogs)
            {
                ValidateKey(catalog.CatalogKey, path + ".catalogKey");
                if (catalog.CatalogId == 0 || catalog.CatalogId > MaxCatalogId)
                    Fail("ledger.catalog-id-invalid", catalog.CatalogKey, "Catalog ID 必须在 1 到 255 之间。");
                if (!catalogKeys.Add(catalog.CatalogKey))
                    Fail("ledger.duplicate-catalog-key", catalog.CatalogKey, "Catalog key 重复。");
                if (!catalogIds.Add(catalog.CatalogId))
                    Fail("ledger.duplicate-catalog-id", catalog.CatalogKey, "Catalog ID 重复。");
                foreach (var type in catalog.Types)
                {
                    ValidateKey(type.TypeKey, catalog.CatalogKey + ".typeKey");
                    if (GetLocalId(type.WireTypeId) <= 0 || type.WireTypeId != ComposeWireTypeId(GetLocalId(type.WireTypeId), catalog.CatalogId))
                        Fail("ledger.wire-id-mismatch", type.TypeKey, "wireTypeId 与 Catalog/local ID 不一致。");
                    if (!typeKeys.Add(type.TypeKey))
                        Fail("ledger.duplicate-type-key", type.TypeKey, "typeKey 重复。");
                    if (!wireIds.Add(type.WireTypeId))
                        Fail("ledger.duplicate-wire-id", type.TypeKey, "wireTypeId 重复。");
                    var aliases = new HashSet<string>(StringComparer.Ordinal);
                    foreach (var alias in type.Aliases)
                    {
                        ValidateKey(alias, type.TypeKey + ".alias");
                        if (string.Equals(alias, type.TypeKey, StringComparison.Ordinal) || !aliases.Add(alias) || !aliasesGlobal.Add(alias))
                            Fail("ledger.duplicate-type-alias", type.TypeKey, "类型 alias 重复或与 typeKey 相同。");
                        if (typeKeys.Contains(alias))
                            Fail("ledger.type-key-alias-conflict", alias, "alias 与另一个 typeKey 冲突。");
                    }
                    var fieldKeys = new HashSet<string>(StringComparer.Ordinal);
                    var fieldIndices = new HashSet<int>();
                    foreach (var field in type.Fields)
                    {
                        ValidateField(field, type.TypeKey);
                        if (!fieldKeys.Add(field.FieldKey))
                            Fail("ledger.duplicate-field-key", type.TypeKey + "." + field.FieldKey, "字段 key 重复。");
                        if (field.FieldIndex > 0 && !fieldIndices.Add(field.FieldIndex))
                            Fail("ledger.duplicate-field-index", type.TypeKey + "." + field.FieldKey, "字段 index 重复。");
                    }
                }
            }
            var allTypeKeys = new HashSet<string>(ledger.Catalogs.SelectMany(catalog => catalog.Types).Select(type => type.TypeKey), StringComparer.Ordinal);
            foreach (var type in ledger.Catalogs.SelectMany(catalog => catalog.Types))
                foreach (var alias in type.Aliases)
                    if (allTypeKeys.Contains(alias))
                        Fail("ledger.type-key-alias-conflict", alias, "alias 与另一个 typeKey 冲突。");
        }

        private static void ValidateKey(string value, string path)
        {
            if (string.IsNullOrWhiteSpace(value) || value.Any(char.IsWhiteSpace))
                Fail("ledger.key-invalid", path, "稳定 key 不能为空且不能包含空白字符。");
        }

        private static void WriteCatalog(StringBuilder builder, DataVisitLedgerCatalog catalog, string indent)
        {
            builder.Append(indent).Append("{\n");
            builder.Append(indent).Append("  \"catalogKey\": \"").Append(Escape(catalog.CatalogKey)).Append("\",\n");
            builder.Append(indent).Append("  \"catalogId\": ").Append(catalog.CatalogId.ToString(CultureInfo.InvariantCulture)).Append(",\n");
            builder.Append(indent).Append("  \"types\": [");
            var types = catalog.Types.OrderBy(type => type.WireTypeId).ThenBy(type => type.TypeKey, StringComparer.Ordinal).ToArray();
            for (var i = 0; i < types.Length; i++)
            {
                builder.Append(i == 0 ? "\n" : ",\n");
                WriteType(builder, types[i], indent + "    ");
            }
            if (types.Length > 0)
                builder.Append('\n').Append(indent).Append("  ");
            builder.Append("]\n").Append(indent).Append("}");
        }

        private static void WriteType(StringBuilder builder, DataVisitLedgerType type, string indent)
        {
            builder.Append(indent).Append("{\n");
            builder.Append(indent).Append("  \"typeKey\": \"").Append(Escape(type.TypeKey)).Append("\",\n");
            builder.Append(indent).Append("  \"wireTypeId\": ").Append(type.WireTypeId.ToString(CultureInfo.InvariantCulture)).Append(",\n");
            builder.Append(indent).Append("  \"clrName\": \"").Append(Escape(type.ClrName)).Append("\",\n");
            builder.Append(indent).Append("  \"kind\": \"").Append(type.Kind == DataVisitLedgerTypeKind.Class ? "class" : "struct").Append("\",\n");
            builder.Append(indent).Append("  \"status\": \"").Append(type.Status == DataVisitLedgerStatus.Active ? "active" : "reserved").Append("\",\n");
            builder.Append(indent).Append("  \"aliases\": [");
            var aliases = type.Aliases.OrderBy(value => value, StringComparer.Ordinal).ToArray();
            for (var i = 0; i < aliases.Length; i++)
                builder.Append(i == 0 ? "\n" : ",\n").Append(indent).Append("    \"").Append(Escape(aliases[i])).Append("\"");
            if (aliases.Length > 0)
                builder.Append('\n').Append(indent).Append("  ");
            builder.Append("],\n");
            builder.Append(indent).Append("  \"fields\": [");
            var fields = type.Fields.OrderBy(field => field.FieldIndex).ThenBy(field => field.FieldKey, StringComparer.Ordinal).ToArray();
            for (var i = 0; i < fields.Length; i++)
            {
                builder.Append(i == 0 ? "\n" : ",\n").Append(indent).Append("    { \"fieldKey\": \"").Append(Escape(fields[i].FieldKey))
                    .Append("\", \"fieldIndex\": ").Append(fields[i].FieldIndex.ToString(CultureInfo.InvariantCulture))
                    .Append(", \"tag\": ").Append(fields[i].Tag.ToString(CultureInfo.InvariantCulture))
                    .Append(", \"status\": \"").Append(fields[i].Status == DataVisitLedgerStatus.Active ? "active" : "reserved").Append("\" }");
            }
            if (fields.Length > 0)
                builder.Append('\n').Append(indent).Append("  ");
            builder.Append("]\n").Append(indent).Append("}");
        }

        private static string Escape(string value)
        {
            var builder = new StringBuilder(value.Length + 8);
            foreach (var character in value)
            {
                switch (character)
                {
                    case '\\': builder.Append("\\\\"); break;
                    case '\"': builder.Append("\\\""); break;
                    case '\n': builder.Append("\\n"); break;
                    case '\r': builder.Append("\\r"); break;
                    case '\t': builder.Append("\\t"); break;
                    default: builder.Append(character); break;
                }
            }
            return builder.ToString();
        }

        private static DataVisitLedgerCatalog ParseCatalog(object? value, string path)
        {
            var objectValue = RequireObject(value, path);
            RejectUnknown(objectValue, new[] { "catalogKey", "catalogId", "types" }, path);
            Require(objectValue, "catalogKey", path); Require(objectValue, "catalogId", path); Require(objectValue, "types", path);
            var catalog = new DataVisitLedgerCatalog
            {
                CatalogKey = RequireString(objectValue["catalogKey"], path + ".catalogKey"),
                CatalogId = RequireByte(objectValue["catalogId"], path + ".catalogId"),
            };
            foreach (var (item, index) in RequireArray(objectValue["types"], path + ".types").Select((item, index) => (item, index)))
                catalog.Types.Add(ParseType(item, path + ".types[" + index.ToString(CultureInfo.InvariantCulture) + "]"));
            return catalog;
        }

        private static DataVisitLedgerType ParseType(object? value, string path)
        {
            var objectValue = RequireObject(value, path);
            RejectUnknown(objectValue, new[] { "typeKey", "wireTypeId", "clrName", "kind", "status", "aliases", "fields" }, path);
            foreach (var key in new[] { "typeKey", "wireTypeId", "clrName", "kind", "status", "aliases", "fields" }) Require(objectValue, key, path);
            var type = new DataVisitLedgerType
            {
                TypeKey = RequireString(objectValue["typeKey"], path + ".typeKey"),
                WireTypeId = RequireInt(objectValue["wireTypeId"], path + ".wireTypeId"),
                ClrName = RequireString(objectValue["clrName"], path + ".clrName"),
                Kind = ParseKind(objectValue["kind"], path + ".kind"),
                Status = ParseStatus(objectValue["status"], path + ".status"),
            };
            foreach (var alias in RequireArray(objectValue["aliases"], path + ".aliases")) type.Aliases.Add(RequireString(alias, path + ".aliases"));
            foreach (var (item, index) in RequireArray(objectValue["fields"], path + ".fields").Select((item, index) => (item, index)))
                type.Fields.Add(ParseField(item, path + ".fields[" + index.ToString(CultureInfo.InvariantCulture) + "]"));
            return type;
        }

        private static DataVisitLedgerField ParseField(object? value, string path)
        {
            var objectValue = RequireObject(value, path);
            RejectUnknown(objectValue, new[] { "fieldKey", "fieldIndex", "tag", "status" }, path);
            foreach (var key in new[] { "fieldKey", "fieldIndex", "tag", "status" }) Require(objectValue, key, path);
            return new DataVisitLedgerField
            {
                FieldKey = RequireString(objectValue["fieldKey"], path + ".fieldKey"),
                FieldIndex = RequireInt(objectValue["fieldIndex"], path + ".fieldIndex"),
                Tag = RequireUInt(objectValue["tag"], path + ".tag"),
                Status = ParseStatus(objectValue["status"], path + ".status"),
            };
        }

        private static DataVisitLedgerTypeKind ParseKind(object? value, string path) => RequireString(value, path) switch
        {
            "class" => DataVisitLedgerTypeKind.Class,
            "struct" => DataVisitLedgerTypeKind.Struct,
            _ => throw new DataVisitLedgerException("ledger.kind-invalid", path, "kind 必须为 class 或 struct。"),
        };

        private static DataVisitLedgerStatus ParseStatus(object? value, string path) => RequireString(value, path) switch
        {
            "active" => DataVisitLedgerStatus.Active,
            "reserved" => DataVisitLedgerStatus.Reserved,
            _ => throw new DataVisitLedgerException("ledger.status-invalid", path, "status 必须为 active 或 reserved。"),
        };

        private static DataVisitLedger Clone(DataVisitLedger source)
        {
            var result = new DataVisitLedger { FormatVersion = source.FormatVersion };
            foreach (var catalog in source.Catalogs)
            {
                var cloneCatalog = new DataVisitLedgerCatalog { CatalogKey = catalog.CatalogKey, CatalogId = catalog.CatalogId };
                foreach (var type in catalog.Types)
                {
                    var cloneType = new DataVisitLedgerType { TypeKey = type.TypeKey, WireTypeId = type.WireTypeId, ClrName = type.ClrName, Kind = type.Kind, Status = type.Status };
                    cloneType.Aliases.AddRange(type.Aliases);
                    foreach (var field in type.Fields)
                        cloneType.Fields.Add(new DataVisitLedgerField { FieldKey = field.FieldKey, FieldIndex = field.FieldIndex, Tag = field.Tag, Status = field.Status });
                    cloneCatalog.Types.Add(cloneType);
                }
                result.Catalogs.Add(cloneCatalog);
            }
            return result;
        }

        private static Dictionary<string, object?> RequireObject(object? value, string path)
        {
            if (value is Dictionary<string, object?> result) return result;
            Fail("ledger.shape-invalid", path, "此处必须是 JSON 对象。"); return null!;
        }

        private static List<object?> RequireArray(object? value, string path)
        {
            if (value is List<object?> result) return result;
            Fail("ledger.shape-invalid", path, "此处必须是 JSON 数组。"); return null!;
        }

        private static string RequireString(object? value, string path)
        {
            if (value is string result) return result;
            Fail("ledger.shape-invalid", path, "此处必须是字符串。"); return string.Empty;
        }

        private static int RequireInt(object? value, string path)
        {
            if (value is long result && result >= int.MinValue && result <= int.MaxValue) return (int)result;
            Fail("ledger.shape-invalid", path, "此处必须是 32 位整数。"); return 0;
        }

        private static uint RequireUInt(object? value, string path)
        {
            if (value is long result && result >= 0 && result <= uint.MaxValue) return (uint)result;
            Fail("ledger.shape-invalid", path, "此处必须是无符号整数。"); return 0;
        }

        private static byte RequireByte(object? value, string path)
        {
            if (value is long result && result >= 0 && result <= byte.MaxValue) return (byte)result;
            Fail("ledger.shape-invalid", path, "此处必须是 0 到 255 的整数。"); return 0;
        }

        private static void Require(Dictionary<string, object?> value, string key, string path)
        {
            if (!value.ContainsKey(key)) Fail("ledger.field-missing", path + "." + key, "缺少必需字段。");
        }

        private static void RejectUnknown(Dictionary<string, object?> value, IEnumerable<string> allowed, string path)
        {
            var set = new HashSet<string>(allowed, StringComparer.Ordinal);
            foreach (var key in value.Keys)
                if (!set.Contains(key)) Fail("ledger.unknown-field", path + "." + key, "发现未声明字段，拒绝静默忽略。");
        }

        private static void Fail(string code, string path, string message) => throw new DataVisitLedgerException(code, path, message);

        private sealed class JsonValueParser
        {
            private readonly string text;
            private int index;
            private JsonValueParser(string text) { this.text = text; }

            public static object Parse(string text)
            {
                var parser = new JsonValueParser(text);
                var value = parser.ReadValue();
                parser.SkipWhitespace();
                if (parser.index != parser.text.Length) throw new FormatException("JSON 后存在多余字符。");
                return value;
            }

            private object ReadValue()
            {
                SkipWhitespace();
                if (index >= text.Length) throw new FormatException("JSON 提前结束。");
                return text[index] switch
                {
                    '{' => ReadObject(),
                    '[' => ReadArray(),
                    '"' => ReadString(),
                    't' => ReadLiteral("true", true),
                    'f' => ReadLiteral("false", false),
                    'n' => ReadLiteral("null", null!),
                    _ => ReadNumber(),
                };
            }

            private Dictionary<string, object?> ReadObject()
            {
                index++; SkipWhitespace(); var result = new Dictionary<string, object?>(StringComparer.Ordinal);
                if (Take('}')) return result;
                while (true)
                {
                    SkipWhitespace();
                    var key = ReadString(); SkipWhitespace(); Expect(':');
                    if (!result.TryAdd(key, ReadValue())) throw new FormatException("JSON 对象键重复。");
                    SkipWhitespace(); if (Take('}')) return result; Expect(',');
                }
            }

            private List<object?> ReadArray()
            {
                index++; SkipWhitespace(); var result = new List<object?>();
                if (Take(']')) return result;
                while (true)
                {
                    result.Add(ReadValue()); SkipWhitespace(); if (Take(']')) return result; Expect(',');
                }
            }

            private string ReadString()
            {
                Expect('"'); var builder = new StringBuilder();
                while (index < text.Length)
                {
                    var character = text[index++];
                    if (character == '"') return builder.ToString();
                    if (character != '\\') { builder.Append(character); continue; }
                    if (index >= text.Length) throw new FormatException("JSON 字符串转义不完整。");
                    character = text[index++];
                    builder.Append(character switch
                    {
                        '"' => '"', '\\' => '\\', '/' => '/', 'b' => '\b', 'f' => '\f', 'n' => '\n', 'r' => '\r', 't' => '\t',
                        'u' => ReadUnicode(), _ => throw new FormatException("JSON 字符串转义无效。"),
                    });
                }
                throw new FormatException("JSON 字符串提前结束。");
            }

            private char ReadUnicode()
            {
                if (index + 4 > text.Length) throw new FormatException("JSON Unicode 转义不完整。");
                var value = ushort.Parse(text.Substring(index, 4), NumberStyles.HexNumber, CultureInfo.InvariantCulture); index += 4; return (char)value;
            }

            private long ReadNumber()
            {
                var start = index;
                if (Take('-')) { }
                while (index < text.Length && char.IsDigit(text[index])) index++;
                if (index == start || (index == start + 1 && text[start] == '-')) throw new FormatException("JSON 数字无效。");
                if (index < text.Length && (text[index] == '.' || text[index] == 'e' || text[index] == 'E')) throw new FormatException("ledger 只允许整数。");
                return long.Parse(text.Substring(start, index - start), CultureInfo.InvariantCulture);
            }

            private object ReadLiteral(string literal, object value)
            {
                if (index + literal.Length > text.Length || !string.Equals(text.Substring(index, literal.Length), literal, StringComparison.Ordinal)) throw new FormatException("JSON literal 无效。");
                index += literal.Length; return value;
            }

            private void SkipWhitespace() { while (index < text.Length && char.IsWhiteSpace(text[index])) index++; }
            private bool Take(char value) { if (index < text.Length && text[index] == value) { index++; return true; } return false; }
            private void Expect(char value) { if (!Take(value)) throw new FormatException("JSON 缺少字符 '" + value + "'。"); }
        }
    }
}
