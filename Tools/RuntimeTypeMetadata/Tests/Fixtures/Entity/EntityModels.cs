using System.Collections.Generic;
using VisualBridge.Runtime;

[assembly: VisualBridgeEntityCatalog("fixture.entity.catalog", "Fixture Entity")]
[assembly: VisualBridgeEntityComponentGroup("fixture.entity.catalog", "fixture.group.combat", "Combat", Aliases = new[] { "legacy.group.combat" })]
[assembly: VisualBridgeEntityComponentGroup("fixture.entity.catalog", "fixture.group.movement", "Movement")]

namespace Fixture.Entity;

public struct Position
{
    [VisualBridgeField("x", "X", DefaultJson = "0", Editor = VisualBridgeEditorKind.Number)]
    public float X;

    [VisualBridgeField("y", "Y", DefaultJson = "0", Editor = VisualBridgeEditorKind.Number)]
    public float Y;
}

[VisualBridgeEntityType("fixture.entity.catalog", "fixture.entity.hero", "Hero", Aliases = new[] { "legacy.entity.hero" }, AllowedComponentGroupIds = new[] { "fixture.group.combat", "legacy.group.combat" })]
public sealed class Hero
{
    [VisualBridgeField("name", "Name", DefaultJson = "\"Hero\"", Editor = VisualBridgeEditorKind.Text)]
    public string Name = string.Empty;

    [VisualBridgeField("position", "Position")]
    public Position Position;

    [VisualBridgeField("tags", "Tags", DefaultJson = "[\"player\"]")]
    public List<string> Tags = new();
}

[VisualBridgeEntityComponent("fixture.entity.catalog", "fixture.component.health", "Health", "legacy.group.combat", Aliases = new[] { "legacy.component.health" }, MenuPath = new[] { "Gameplay", "Combat" })]
public sealed class Health
{
    [VisualBridgeField("value", "Value", DefaultJson = "100", Editor = VisualBridgeEditorKind.Number, Integer = true, Min = 0)]
    public int Value;
}
