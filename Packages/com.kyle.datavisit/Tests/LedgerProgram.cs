using CodeGen.DataVisit;

var ledger = new DataVisitLedger();
var first = DataVisitLedgerStore.Allocate(ledger, new[]
{
    new DataVisitDiscoveredType { CatalogKey = "game.action", CatalogId = 4, TypeKey = "game.action.damage", ClrName = "Game.DamageEvent", Kind = DataVisitLedgerTypeKind.Class },
});
Assert(first.Catalogs[0].CatalogId == 4 && first.Catalogs[0].Types[0].WireTypeId == 260, "initial wire ID");
var renamed = DataVisitLedgerStore.Allocate(first, new[]
{
    new DataVisitDiscoveredType { CatalogKey = "game.action", CatalogId = 4, TypeKey = "game.action.damage", ClrName = "Game.RenamedDamageEvent", Kind = DataVisitLedgerTypeKind.Class },
    new DataVisitDiscoveredType { CatalogKey = "game.action", CatalogId = 4, TypeKey = "game.action.heal", ClrName = "Game.HealEvent", Kind = DataVisitLedgerTypeKind.Struct },
});
Assert(renamed.Catalogs[0].Types.Single(t => t.TypeKey == "game.action.damage").WireTypeId == 260, "rename keeps wire ID");
Assert(renamed.Catalogs[0].Types.Single(t => t.TypeKey == "game.action.heal").WireTypeId == 516, "new type gets next local ID");
var json = DataVisitLedgerStore.Serialize(renamed);
Assert(DataVisitLedgerStore.Serialize(DataVisitLedgerStore.Parse(json)) == json, "ledger JSON is deterministic");
var removed = DataVisitLedgerStore.Allocate(renamed, new[]
{
    new DataVisitDiscoveredType { CatalogKey = "game.action", CatalogId = 4, TypeKey = "game.action.damage", ClrName = "Game.RenamedDamageEvent", Kind = DataVisitLedgerTypeKind.Class },
});
Assert(removed.Catalogs[0].Types.Single(t => t.TypeKey == "game.action.heal").Status == DataVisitLedgerStatus.Reserved, "removed type is tombstoned");
var afterTombstone = DataVisitLedgerStore.Allocate(removed, new[]
{
    new DataVisitDiscoveredType { CatalogKey = "game.action", CatalogId = 4, TypeKey = "game.action.damage", ClrName = "Game.RenamedDamageEvent", Kind = DataVisitLedgerTypeKind.Class },
    new DataVisitDiscoveredType { CatalogKey = "game.action", CatalogId = 4, TypeKey = "game.action.armor", ClrName = "Game.ArmorEvent", Kind = DataVisitLedgerTypeKind.Class },
});
Assert(afterTombstone.Catalogs[0].Types.Single(t => t.TypeKey == "game.action.armor").WireTypeId == 772, "tombstone ID is never reused");
var untouched = new DataVisitLedgerCatalog { CatalogKey = "game.other", CatalogId = 5 };
untouched.Types.Add(new DataVisitLedgerType { TypeKey = "game.other.keep", WireTypeId = 261, ClrName = "Game.Keep", Kind = DataVisitLedgerTypeKind.Class });
afterTombstone.Catalogs.Add(untouched);
var partial = DataVisitLedgerStore.Allocate(afterTombstone, new[]
{
    new DataVisitDiscoveredType { CatalogKey = "game.action", CatalogId = 4, TypeKey = "game.action.damage", ClrName = "Game.RenamedDamageEvent", Kind = DataVisitLedgerTypeKind.Class },
});
Assert(partial.Catalogs.Single(c => c.CatalogKey == "game.other").Types[0].Status == DataVisitLedgerStatus.Active, "untouched catalog must not be tombstoned");
Expect("ledger.unknown-field", () => DataVisitLedgerStore.Parse("{\"formatVersion\":1,\"catalogs\":[],\"unknown\":1}"));
Expect("ledger.type-kind-changed", () => DataVisitLedgerStore.Allocate(removed, new[]
{
    new DataVisitDiscoveredType { CatalogKey = "game.action", CatalogId = 4, TypeKey = "game.action.damage", ClrName = "Game.RenamedDamageEvent", Kind = DataVisitLedgerTypeKind.Struct },
}));
Expect("ledger.type-reserved", () => DataVisitLedgerStore.Allocate(removed, new[]
{
    new DataVisitDiscoveredType { CatalogKey = "game.action", CatalogId = 4, TypeKey = "game.action.heal", ClrName = "Game.HealEvent", Kind = DataVisitLedgerTypeKind.Struct },
}));
Expect("ledger.type-catalog-move", () => DataVisitLedgerStore.Allocate(partial, new[]
{
    new DataVisitDiscoveredType { CatalogKey = "game.moved", CatalogId = 6, TypeKey = "game.action.damage", ClrName = "Game.RenamedDamageEvent", Kind = DataVisitLedgerTypeKind.Class },
}));
Expect("ledger.field-index-invalid", () => DataVisitLedgerStore.Allocate(new DataVisitLedger(), new[]
{
    new DataVisitDiscoveredType
    {
        CatalogKey = "game.invalid", CatalogId = 9, TypeKey = "game.invalid.field", ClrName = "Game.InvalidField", Kind = DataVisitLedgerTypeKind.Class,
        Fields = { new DataVisitLedgerField { FieldKey = "value", FieldIndex = 0, Tag = 1 } },
    },
}));

var aliasLedger = DataVisitLedgerStore.Parse("{\"formatVersion\":1,\"catalogs\":[{\"catalogKey\":\"game.alias\",\"catalogId\":8,\"types\":[{\"typeKey\":\"game.alias.canonical\",\"wireTypeId\":264,\"clrName\":\"Game.Canonical\",\"kind\":\"class\",\"status\":\"active\",\"aliases\":[\"game.alias.old\"],\"fields\":[]}]}]}");
var aliasActivated = DataVisitLedgerStore.Allocate(aliasLedger, new[]
{
    new DataVisitDiscoveredType { CatalogKey = "game.alias", CatalogId = 8, TypeKey = "game.alias.old", ClrName = "Game.Renamed", Kind = DataVisitLedgerTypeKind.Class },
});
Assert(aliasActivated.Catalogs[0].Types[0].Status == DataVisitLedgerStatus.Active, "alias activation reserved the canonical type");
Assert(aliasActivated.Catalogs[0].Types[0].TypeKey == "game.alias.canonical", "alias activation changed canonical key");
Expect("ledger.duplicate-type-alias", () => DataVisitLedgerStore.Parse("{\"formatVersion\":1,\"catalogs\":[{\"catalogKey\":\"game.alias\",\"catalogId\":8,\"types\":[{\"typeKey\":\"game.alias.canonical\",\"wireTypeId\":264,\"clrName\":\"Game.Canonical\",\"kind\":\"class\",\"status\":\"active\",\"aliases\":[\"game.alias.old\",\"game.alias.old\"],\"fields\":[]}]}]}") );
Console.WriteLine("DataVisit DV-03 ledger tests passed.");

static void Assert(bool condition, string message)
{
    if (!condition) throw new InvalidOperationException(message);
}

static void Expect(string code, Action action)
{
    try { action(); }
    catch (DataVisitLedgerException error)
    {
        Assert(error.Code == code, "expected " + code + ", got " + error.Code);
        return;
    }
    throw new InvalidOperationException("expected " + code);
}
