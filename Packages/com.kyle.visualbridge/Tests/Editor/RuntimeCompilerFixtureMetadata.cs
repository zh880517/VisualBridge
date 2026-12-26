using VisualBridge.Runtime;

namespace VisualBridge.Editor.Tests
{
    [VisualBridgeEntityType("tests.visualbridge.entity", "tests.hero", "Hero")]
    public sealed class EntityExporterHeroType
    {
        [VisualBridgeField("name", "Name", Tag = 1, DefaultJson = "\"Hero\"", Editor = VisualBridgeEditorKind.Text)]
        public string Name;
    }

    [VisualBridgeEntityType("tests.visualbridge.entity", "tests.enemy", "Enemy")]
    public sealed class EntityExporterEnemyType { }

    [VisualBridgeEntityComponent("tests.visualbridge.entity", "tests.health", "Health", "tests.group.combat")]
    public sealed class EntityExporterHealthComponent { }

    [VisualBridgeEntityComponent("tests.visualbridge.entity", "tests.movement", "Movement", "tests.group.movement")]
    public struct EntityExporterMovementComponent { }

    [VisualBridgeGraphType("tests.visualbridge.graph", "tests.root", "Root")]
    public sealed class GraphExporterRootGraphType { }

    [VisualBridgeGraphType("tests.visualbridge.graph", "tests.sub", "Sub", Usage = VisualBridgeGraphUsage.Subgraph)]
    public sealed class GraphExporterSubgraphGraphType { }

    [VisualBridgeNodeType("tests.visualbridge.graph", "tests.node.action", "Action", "Logic")]
    public sealed class GraphExporterActionNodeType { }

    [VisualBridgeNodeType("tests.visualbridge.graph", "tests.node.branch", "Branch", "Logic")]
    public sealed class GraphExporterBranchNodeType { }

    [VisualBridgeNodeType("tests.visualbridge.graph", "tests.node.subgraph", "Subgraph", "Logic")]
    public sealed class GraphExporterSubgraphNodeType { }
}
