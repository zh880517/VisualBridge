using System.Collections.Generic;
using VisualBridge.Runtime;

[assembly: VisualBridgeGraphCatalog("fixture.graph.catalog", "Fixture Graph")]
[assembly: VisualBridgeGraphDataType("int", "Integer", Accepts = new[] { "byte" })]
[assembly: VisualBridgeGraphDataType("byte", "Byte")]
[assembly: VisualBridgeGraphDataType("string", "Text")]
[assembly: VisualBridgeGraphDataType("list.string", "Text List")]

namespace Fixture.Graph;

[VisualBridgeGraphType("fixture.graph.catalog", "fixture.graph.root", "Root", Usage = VisualBridgeGraphUsage.Root,
    SupportedCatalogIds = new[] { "fixture.graph.catalog" },
    PortConnectionInput = VisualBridgePortConnectionMode.Single,
    PortConnectionOutput = VisualBridgePortConnectionMode.Multiple,
    AllowedNodeTags = new[] { "fixture" },
    AllowedSubgraphTypeIds = new[] { "fixture.graph.sub" })]
[VisualBridgeGraphNodeConstraint("entry", "fixture.node.entry", MinInstances = 1, MaxInstances = 1)]
[VisualBridgeGraphInitialNode("fixture.node.entry", Title = "Entry")]
public sealed class RootGraph
{
    [VisualBridgeField("priority", "Priority", DefaultJson = "0", Editor = VisualBridgeEditorKind.Number, Integer = true)]
    public int Priority;
}

[VisualBridgeGraphType("fixture.graph.catalog", "fixture.graph.sub", "Subgraph", Usage = VisualBridgeGraphUsage.Subgraph,
    SupportedCatalogIds = new[] { "fixture.graph.catalog" }, AllowSubgraphs = false)]
public sealed class SubGraph
{
    [VisualBridgeField("label", "Label", DefaultJson = "\"sub\"")]
    public string Label;
}

[VisualBridgeNodeType("fixture.graph.catalog", "fixture.node.entry", "Entry", "Flow", Tags = new[] { "fixture" }, Traits = new[] { "entry" })]
public sealed class EntryNode
{
    [VisualBridgePort("out", "Out", VisualBridgePortKind.Flow, VisualBridgePortDirection.Output)]
    public bool Out;

    [VisualBridgeField("label", "Label", DefaultJson = "\"entry\"")]
    public string Label;
}

[VisualBridgeNodeType("fixture.graph.catalog", "fixture.node.value", "Value", "Data", Tags = new[] { "fixture" })]
public sealed class ValueNode
{
    [VisualBridgePort("value", "Value", VisualBridgePortKind.Data, VisualBridgePortDirection.Output)]
    public int Value;

    [VisualBridgePort("text", "Text", VisualBridgePortKind.Data, VisualBridgePortDirection.Input, DataTypeId = "string", MaxConnections = 1)]
    public string Text;

    [VisualBridgeDynamicPortGroup("items", "Items", VisualBridgePortDirection.Input, DataTypeId = "list.string", ListPortMode = VisualBridgeListPortMode.List, MaxItems = 4)]
    public List<string> Items = new();
}

[VisualBridgeNodeType("fixture.graph.catalog", "fixture.node.sub", "Subgraph Call", "Flow", Tags = new[] { "fixture" }, SubgraphGraphTypeIds = new[] { "fixture.graph.sub" })]
public sealed class SubgraphNode
{
    [VisualBridgePort("value", "Value", VisualBridgePortKind.Data, VisualBridgePortDirection.Input)]
    public string Value;
}
