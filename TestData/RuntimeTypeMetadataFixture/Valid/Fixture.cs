using System.Collections.Generic;
using VisualBridge.Runtime;

namespace RuntimeTypeMetadataFixture;

public sealed class Item
{
    [VisualBridgeField("name", "Name", Tag = 1, DefaultJson = "\"item\"")]
    public string Name = "item";
}

public sealed class Player
{
    [VisualBridgeField("id", "Id", Tag = 1, Editor = VisualBridgeEditorKind.Text)]
    public string Id = "player";

    [VisualBridgeField("item", "Item", Tag = 2, AllowDerivedTypes = true)]
    public Item? Item;

    [VisualBridgeField("items", "Items", Tag = 3, AllowDerivedElementTypes = true)]
    public List<Item> Items = new();

    [VisualBridgeField("lookup", "Lookup", Tag = 4)]
    public Dictionary<string, Item> Lookup = new();
}
