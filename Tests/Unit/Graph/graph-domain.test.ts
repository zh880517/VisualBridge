import { strict as assert } from "node:assert";
import { test } from "node:test";
import { decodeGraphDocument, encodeGraphDocument, applyGraphOperation } from "../../../Source/Modules/Graph/dist/index.js";
import { parseStableId, parseSourcePath } from "../../../Source/Kernel/dist/index.js";

const id = (value: string) => {
  const result = parseStableId(value);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};
const sourcePath = parseSourcePath("Documents/example.vbgraph");
if (!sourcePath.ok) throw new Error(sourcePath.error.message);

const document = {
  id: id("graph-1"),
  graphTypeId: id("graph-type"),
  title: "Example",
  properties: {},
  nodes: [
    { id: id("node-a"), typeId: id("node-type"), title: "A", position: { x: 0, y: 0 }, properties: {} },
    { id: id("node-b"), typeId: id("node-type"), title: "B", position: { x: 100, y: 0 }, properties: {} },
  ],
  connections: [],
};

test("graph codec round-trips a deterministic document", () => {
  const encoded = encodeGraphDocument(document);
  const decoded = decodeGraphDocument({ sourcePath: sourcePath.value, text: encoded });
  assert.equal(decoded.ok, true);
  if (decoded.ok) assert.equal(decoded.value.nodes.length, 2);
});

test("graph operations preserve endpoint invariants", () => {
  const connected = applyGraphOperation(document, {
    kind: "connect",
    connection: { id: id("connection-1"), fromNodeId: id("node-a"), fromPortId: id("out"), toNodeId: id("node-b"), toPortId: id("in") },
  });
  assert.equal(connected.ok, true);
  if (connected.ok) {
    const removal = applyGraphOperation(connected.value, { kind: "removeNode", nodeId: id("node-a") });
    assert.equal(removal.ok, false);
    if (!removal.ok) assert.equal(removal.error.code, "nodeHasConnections");
  }
});

test("graph codec rejects a connection that references a missing node", () => {
  const invalid = { ...document, connections: [{ id: "connection-1", fromNodeId: "node-a", fromPortId: "out", toNodeId: "missing", toPortId: "in" }] };
  const decoded = decodeGraphDocument({ sourcePath: sourcePath.value, text: JSON.stringify(invalid) });
  assert.equal(decoded.ok, false);
});

test("Graph V3 preserves subgraph ownership, dynamic ports and edge kind", async () => {
  const text = await import("node:fs/promises").then(({ readFile }) => readFile("Tools/TestSupport/fixtures/GraphSemanticProject/Graph/SemanticSample.vbgraph", "utf8"));
  const decoded = decodeGraphDocument({ sourcePath: sourcePath.value, text });
  assert.equal(decoded.ok, true);
  if (!decoded.ok) return;
  assert.equal(decoded.value.rawGraphs?.length, 2);
  const root = decoded.value.rawGraphs?.find((graph) => graph.id === "root");
  assert.ok(root);
  assert.ok(Array.isArray(root.nodes) && root.nodes.some((node) => node.kind === "subgraph"));
  assert.ok(Array.isArray(root.nodes) && root.nodes.some((node) => Array.isArray(node.dynamicPorts) && node.dynamicPorts.length > 0));
  const encoded = encodeGraphDocument(decoded.value);
  assert.match(encoded, /"formatVersion": 3/u);
  assert.match(encoded, /"kind": "flow"/u);
  assert.match(encoded, /"subgraphId": "child"/u);
});
