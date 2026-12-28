using System;
using System.IO;
using System.Linq;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace VisualBridge.Editor.Tests
{
    internal static class VisualBridgeCompilerCatalogFixture
    {
        private static readonly UTF8Encoding Utf8WithoutBom = new UTF8Encoding(false);

        public static void WriteEntityCatalog(string root)
        {
            WriteCatalog(root, "Authoring/Catalog/Test.vbentitycatalog", BuildEntityCatalog());
        }

        public static void WriteGraphCatalog(string root)
        {
            WriteCatalog(root, "Authoring/Catalog/Test.vbgraphcatalog", BuildGraphCatalog());
        }

        public static void WriteStructuredCatalog(string root)
        {
            WriteCatalog(root, "Authoring/Catalog/Compiler.vbstructuredcatalog", BuildStructuredCatalog());
        }

        private static void WriteCatalog(string root, string relativePath, JObject catalog)
        {
            var path = Path.Combine(root, relativePath.Replace('/', Path.DirectorySeparatorChar));
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.WriteAllText(path, catalog.ToString(Formatting.Indented) + "\n", Utf8WithoutBom);
        }

        private static JObject BuildEntityCatalog()
        {
            return new JObject
            {
                ["formatVersion"] = 1,
                ["catalogId"] = "tests.visualbridge.entity",
                ["title"] = "Entity Compiler Tests",
                ["source"] = Source(),
                ["componentGroups"] = new JArray
                {
                    ComponentGroup("tests.group.combat", "Combat"),
                    ComponentGroup("tests.group.movement", "Movement"),
                    ComponentGroup("tests.group.unused", "Unused"),
                },
                ["entityTypes"] = new JArray
                {
                    EntityType(
                        "tests.hero",
                        "Hero",
                        new[] { "tests.hero.legacy" },
                        new[] { "tests.group.combat", "tests.group.movement" },
                        new JArray
                        {
                            Field("name", "Name", "string", "Hero", aliases: new[] { "label" }, editor: Editor("text")),
                            Field("level", "Level", "number", 1, dataTypeId: "int", editor: Editor("number", integer: true)),
                        }),
                    EntityType("tests.enemy", "Enemy", Array.Empty<string>(), Array.Empty<string>(), new JArray()),
                },
                ["componentTypes"] = new JArray
                {
                    ComponentType(
                        "tests.health",
                        "Health",
                        "tests.group.combat",
                        new JArray
                        {
                            Field("maxHealth", "Max Health", "number", 100, dataTypeId: "int", editor: Editor("number", integer: true)),
                            Field("regen", "Regeneration", "number", 0.5, dataTypeId: "float", editor: Editor("number")),
                        }),
                    ComponentType(
                        "tests.movement",
                        "Movement",
                        "tests.group.movement",
                        new JArray
                        {
                            Field("speed", "Speed", "number", 3.5, dataTypeId: "float", editor: Editor("number")),
                        }),
                    ComponentType(
                        "tests.mark",
                        "Mark",
                        "tests.group.unused",
                        new JArray
                        {
                            Field("value", "Value", "number", 1, dataTypeId: "float", editor: Editor("number")),
                        }),
                },
            };
        }

        private static JObject BuildStructuredCatalog()
        {
            return new JObject
            {
                ["formatVersion"] = 1,
                ["catalogId"] = "tests.visualbridge.compiler.catalog",
                ["title"] = "Structured Compiler Tests",
                ["source"] = Source(),
                ["configTypes"] = new JArray
                {
                    new JObject
                    {
                        ["id"] = "tests.compiler.settings",
                        ["title"] = "Compiler Settings",
                        ["aliases"] = new JArray("tests.compiler.legacy"),
                        ["source"] = new JObject
                        {
                            ["providerId"] = "csharp",
                            ["typeName"] = typeof(CompilerTestSettings).AssemblyQualifiedName,
                        },
                        ["properties"] = new JArray
                        {
                            Field("name", "Name", "string", "metadata-default", aliases: new[] { "label" }),
                            Field("enabled", "Enabled", "boolean", true),
                            Field("count", "Count", "number", 7, dataTypeId: "int", editor: Editor("number", integer: true)),
                            Field("mode", "Mode", "string", "Beta"),
                            Field(
                                "nested",
                                "Nested",
                                "object",
                                new JObject { ["value"] = "nested-default" },
                                fields: new JArray
                                {
                                    Field("value", "Value", "string", "nested-default", aliases: new[] { "legacyValue" }),
                                }),
                            Field(
                                "values",
                                "Values",
                                "array",
                                new JArray(1, 2),
                                item: Item("number", 0, dataTypeId: "int", editor: Editor("number", integer: true))),
                        },
                    },
                    new JObject
                    {
                        ["id"] = "tests.compiler.other",
                        ["title"] = "Other Settings",
                        ["aliases"] = new JArray(),
                        ["source"] = new JObject
                        {
                            ["providerId"] = "csharp",
                            ["typeName"] = typeof(CompilerOtherSettings).AssemblyQualifiedName,
                        },
                        ["properties"] = new JArray
                        {
                            Field("value", "Value", "string", "other"),
                        },
                    },
                },
            };
        }

        private static JObject BuildGraphCatalog()
        {
            var graphCatalogId = "tests.visualbridge.graph";
            return new JObject
            {
                ["formatVersion"] = 4,
                ["catalogId"] = graphCatalogId,
                ["title"] = "Graph Compiler Tests",
                ["source"] = Source(),
                ["dataTypes"] = new JArray
                {
                    DataType("int"),
                    DataType("float"),
                    DataType("string"),
                    DataType("list.string"),
                },
                ["graphTypes"] = new JArray
                {
                    GraphType("tests.root", "Root", graphCatalogId, "root", "multiple", allowSubgraphs: true),
                    GraphType("tests.sub", "Sub", graphCatalogId, "subgraph", "multiple", allowSubgraphs: true),
                    GraphType(
                        "tests.flow",
                        "Flow",
                        graphCatalogId,
                        "root",
                        "multiple",
                        allowedNodeSelectors: new JArray(new JObject { ["nodeTypeIds"] = new JArray("tests.node.action", "tests.node.branch", "tests.node.subgraph", "tests.compiler.node.alias") }),
                        allowSubgraphs: true),
                    GraphType(
                        "tests.compiler.flow",
                        "Compiler Flow",
                        graphCatalogId,
                        "root",
                        "multiple",
                        allowedNodeSelectors: new JArray(new JObject { ["nodeTypeIds"] = new JArray("tests.node.action", "tests.node.branch", "tests.node.subgraph", "tests.compiler.node.alias") }),
                        properties: new JArray
                        {
                            Field("title", "Title", "string", "Compiled Flow", aliases: new[] { "label" }),
                        },
                        allowSubgraphs: true),
                    GraphType("tests.compiler.single", "Compiler Single Output", graphCatalogId, "root", "single", allowSubgraphs: true),
                    GraphType(
                        "tests.compiler.constrained",
                        "Compiler Constrained",
                        graphCatalogId,
                        "root",
                        "multiple",
                        nodeConstraints: new JArray
                        {
                            Constraint("tests.compiler.constraint.entry", new JObject { ["nodeTypeIds"] = new JArray("tests.node.action") }, minInstances: 1),
                            Constraint("tests.compiler.constraint.limit", new JObject { ["nodeTypeIds"] = new JArray("tests.compiler.node.alias") }, maxInstances: 1),
                        },
                        allowSubgraphs: true),
                    GraphType("tests.compiler.sub2", "Compiler Subgraph", graphCatalogId, "subgraph", "multiple", allowSubgraphs: true),
                },
                ["nodeTypes"] = new JArray
                {
                    NodeType(
                        "tests.node.action",
                        "Action",
                        new JArray
                        {
                            Port("exec.in", "Exec In", "flow", "input"),
                            Port("exec.out", "Exec Out", "flow", "output", maxConnections: 1),
                            Port("count.in", "Count", "data", "input", dataTypeId: "int"),
                            Port("label.out", "Label", "data", "output", dataTypeId: "string"),
                        }),
                    NodeType(
                        "tests.node.branch",
                        "Branch",
                        new JArray
                        {
                            Port("exec.in", "Exec In", "flow", "input"),
                            Port("exec.out", "Exec Out", "flow", "output"),
                        }),
                    NodeType(
                        "tests.node.subgraph",
                        "Subgraph",
                        new JArray
                        {
                            Port("value.in", "Value", "data", "input", dataTypeId: "int"),
                            Port("result.out", "Result", "data", "output", dataTypeId: "string"),
                        },
                        subgraph: new JObject { ["graphTypeIds"] = new JArray("tests.sub") }),
                    NodeType(
                        "tests.compiler.node.alias",
                        "Aliased Action",
                        new JArray
                        {
                            Port("exec.in", "Exec In", "flow", "input"),
                            Port("exec.out", "Exec Out", "flow", "output", aliases: new[] { "run.out" }),
                        },
                        aliases: new[] { "tests.compiler.node.legacy" },
                        tags: new[] { "tests.tag.core" },
                        properties: new JArray
                        {
                            Field("message", "Message", "string", "Hello", aliases: new[] { "text" }),
                        }),
                    NodeType(
                        "tests.compiler.node.outsider",
                        "Outsider",
                        new JArray
                        {
                            Port("exec.in", "Exec In", "flow", "input"),
                            Port("exec.out", "Exec Out", "flow", "output"),
                        },
                        tags: new[] { "tests.compiler.tag.other" }),
                },
            };
        }

        private static JObject Source()
        {
            return new JObject { ["status"] = "unknown" };
        }

        private static JObject ComponentGroup(string id, string title)
        {
            return new JObject { ["id"] = id, ["title"] = title, ["aliases"] = new JArray() };
        }

        private static JObject EntityType(string id, string title, string[] aliases, string[] groups, JArray properties)
        {
            return new JObject
            {
                ["id"] = id,
                ["title"] = title,
                ["aliases"] = new JArray(aliases),
                ["allowedComponentGroupIds"] = new JArray(groups),
                ["properties"] = properties,
            };
        }

        private static JObject ComponentType(string id, string title, string groupId, JArray properties)
        {
            return new JObject
            {
                ["id"] = id,
                ["title"] = title,
                ["groupId"] = groupId,
                ["menuPath"] = new JArray(),
                ["properties"] = properties,
            };
        }

        private static JObject DataType(string id)
        {
            return new JObject { ["id"] = id, ["title"] = id, ["accepts"] = new JArray() };
        }

        private static JObject GraphType(
            string id,
            string title,
            string catalogId,
            string usage,
            string outputRule,
            JArray allowedNodeSelectors = null,
            JArray nodeConstraints = null,
            JArray properties = null,
            bool allowSubgraphs = false)
        {
            var graphType = new JObject
            {
                ["id"] = id,
                ["title"] = title,
                ["usage"] = usage,
                ["supportedCatalogIds"] = new JArray(catalogId),
                ["portConnectionRules"] = new JObject
                {
                    ["input"] = "multiple",
                    ["output"] = outputRule,
                },
                ["properties"] = properties ?? new JArray(),
                ["allowSubgraphs"] = allowSubgraphs,
            };
            if (allowedNodeSelectors != null) graphType["allowedNodeSelectors"] = allowedNodeSelectors;
            if (nodeConstraints != null) graphType["nodeConstraints"] = nodeConstraints;
            return graphType;
        }

        private static JObject Constraint(string id, JObject selector, int? minInstances = null, int? maxInstances = null)
        {
            var constraint = new JObject { ["id"] = id, ["selector"] = selector };
            if (minInstances.HasValue) constraint["minInstances"] = minInstances.Value;
            if (maxInstances.HasValue) constraint["maxInstances"] = maxInstances.Value;
            return constraint;
        }

        private static JObject NodeType(
            string id,
            string title,
            JArray ports,
            JObject subgraph = null,
            string[] aliases = null,
            string[] tags = null,
            JArray properties = null)
        {
            var nodeType = new JObject
            {
                ["id"] = id,
                ["title"] = title,
                ["category"] = "Logic",
                ["ports"] = ports,
                ["dynamicPortGroups"] = new JArray(),
                ["properties"] = properties ?? new JArray(),
            };
            if (subgraph != null) nodeType["subgraph"] = subgraph;
            if (aliases != null) nodeType["aliases"] = new JArray(aliases);
            if (tags != null) nodeType["tags"] = new JArray(tags);
            return nodeType;
        }

        private static JObject Port(string id, string title, string kind, string direction, string dataTypeId = null, int? maxConnections = null, string[] aliases = null)
        {
            var port = new JObject
            {
                ["id"] = id,
                ["title"] = title,
                ["kind"] = kind,
                ["direction"] = direction,
            };
            if (aliases != null) port["aliases"] = new JArray(aliases);
            if (dataTypeId != null) port["dataTypeId"] = dataTypeId;
            if (maxConnections.HasValue) port["maxConnections"] = maxConnections.Value;
            return port;
        }

        private static JObject Field(
            string id,
            string title,
            string valueType,
            object defaultValue,
            string dataTypeId = null,
            string[] aliases = null,
            JObject editor = null,
            JArray fields = null,
            JObject item = null)
        {
            var field = new JObject
            {
                ["id"] = id,
                ["title"] = title,
                ["valueType"] = valueType,
                ["defaultValue"] = defaultValue is JToken token ? token.DeepClone() : JToken.FromObject(defaultValue),
            };
            if (dataTypeId != null) field["dataTypeId"] = dataTypeId;
            if (aliases != null) field["aliases"] = new JArray(aliases);
            if (editor != null) field["editor"] = editor;
            if (fields != null) field["fields"] = fields;
            if (item != null) field["item"] = item;
            return field;
        }

        private static JObject Item(string valueType, object defaultValue, string dataTypeId = null, JObject editor = null)
        {
            var item = new JObject
            {
                ["valueType"] = valueType,
                ["defaultValue"] = defaultValue is JToken token ? token.DeepClone() : JToken.FromObject(defaultValue),
            };
            if (dataTypeId != null) item["dataTypeId"] = dataTypeId;
            if (editor != null) item["editor"] = editor;
            return item;
        }

        private static JObject Editor(string kind, bool? integer = null)
        {
            var editor = new JObject { ["kind"] = kind };
            if (integer.HasValue) editor["integer"] = integer.Value;
            return editor;
        }
    }
}
