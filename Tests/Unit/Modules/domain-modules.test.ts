import { strict as assert } from "node:assert";
import { test } from "node:test";
import { validateFields } from "../../../Source/Modules/Shared/Form/dist/index.js";
import { createEntityDocumentType } from "../../../Source/Modules/Entity/dist/index.js";
import { createStructuredDocumentType } from "../../../Source/Modules/Structured/dist/index.js";
import { createTableDocumentType, encodeTableCsv } from "../../../Source/Modules/Table/dist/index.js";
import { createGraphModule, graphModule } from "../../../Source/Modules/Graph/dist/index.js";
import { entityModule } from "../../../Source/Modules/Entity/dist/index.js";
import { structuredModule } from "../../../Source/Modules/Structured/dist/index.js";
import { tableModule } from "../../../Source/Modules/Table/dist/index.js";
import { ModuleRegistry } from "../../../Source/Domain/dist/index.js";
import { parseSourcePath, parseStableId } from "../../../Source/Kernel/dist/index.js";

const id = (value: string) => {
  const parsed = parseStableId(value);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
};

test("shared form validation is used by domain modules", () => {
  const issues = validateFields([{ id: "name", title: "Name", dataType: "string", required: true }], {});
  assert.equal(issues[0]?.code, "required");
});

test("entity operations keep component identity stable", () => {
  const type = createEntityDocumentType("example.entity");
  const document = { id: id("entity-1"), entityTypeId: id("entity-type"), title: "Entity", properties: {}, components: [] };
  const result = type.operations.apply({ document, operation: { kind: "addComponent", component: { id: id("component-1"), typeId: id("component-type"), enabled: true, values: {} } } });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value.components[0]?.id, id("component-1"));
});

test("structured operations are atomic value replacements", () => {
  const type = createStructuredDocumentType("example.settings");
  const document = { id: id("settings-1"), typeId: id("settings-type"), values: {}, metadata: {} };
  const result = type.operations.apply({ document, operation: { kind: "setValue", fieldId: "enabled", value: true } });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value.values.enabled, true);
});

test("table codec emits a stable CSV header and rows", () => {
  const type = createTableDocumentType("example.table");
  const document = { id: id("table-1"), columns: [{ id: id("name"), title: "Name" }], rows: [{ key: "row-1", values: { name: "Alice" } }] };
  const result = type.codec.encode(document);
  assert.match(result, /\"columns\"/);
  assert.equal(encodeTableCsv(document), "Name\nAlice\n");
});

test("table JSON codec preserves typed cell values", () => {
  const type = createTableDocumentType("example.table");
  const document = { id: id("table-2"), columns: [{ id: id("count"), title: "Count" }], rows: [{ key: "row-1", values: { count: 3 } }] };
  const sourcePath = parseSourcePath("Documents/table.json");
  if (!sourcePath.ok) throw new Error(sourcePath.error.message);
  const decoded = type.codec.decode({ sourcePath: sourcePath.value, text: type.codec.encode(document) });
  assert.equal(decoded.ok, true);
  if (decoded.ok) assert.equal(decoded.value.rows[0]?.values.count, 3);
});

test("Current module exports have stable manifests and registry lookup", () => {
  const registry = new ModuleRegistry();
  registry.register(graphModule);
  registry.register(entityModule);
  registry.register(structuredModule);
  registry.register(tableModule);
  registry.freeze();
  assert.deepEqual(registry.list().map((module) => module.manifest.id), [
    "visualbridge.graph",
    "visualbridge.entity",
    "visualbridge.structured",
    "visualbridge.table",
  ]);
  assert.equal(registry.get("graph").manifest.apiVersion, 2);
  assert.throws(() => registry.register(graphModule), /frozen/);
});

test("module extensions compose deterministically into one editor owner", () => {
  const calls: string[] = [];
  const composed = createGraphModule([
    {
      id: "z-last",
      editor: "graph",
      apply: (base) => ({ ...base, createDocumentType: (documentTypeId) => { calls.push("z-last"); return base.createDocumentType(documentTypeId); } }),
    },
    {
      id: "a-first",
      editor: "graph",
      apply: (base) => ({ ...base, createDocumentType: (documentTypeId) => { calls.push("a-first"); return base.createDocumentType(documentTypeId); } }),
    },
  ]);
  composed.createDocumentType("example.graph");
  assert.deepEqual(calls, ["z-last", "a-first"]);
  assert.equal(composed.manifest.id, "visualbridge.graph");
  assert.equal(composed.manifest.editor, "graph");
});

test("module extensions reject editor conflicts and manifest replacement", () => {
  assert.throws(() => createGraphModule([{ id: "entity-extension", editor: "entity", apply: (base) => base }]), /expected 'graph'/);
  assert.throws(() => createGraphModule([{ id: "bad-manifest", editor: "graph", apply: (base) => ({ ...base, manifest: { ...base.manifest, id: "other" } }) }]), /changed the module manifest/);
  assert.throws(() => createGraphModule([
    { id: "same-extension", editor: "graph", apply: (base) => base },
    { id: "same-extension", editor: "graph", apply: (base) => base },
  ]), /duplicated or empty/);
});

test("formal authoring documents decode without dropping owned data", () => {
  const graphPath = parseSourcePath("Graphs/Opening.vbflow");
  if (!graphPath.ok) throw new Error(graphPath.error.message);
  const graph = graphModule.createDocumentType("sample.graph").codec.decode({ sourcePath: graphPath.value, text: JSON.stringify({
    formatVersion: 3, documentId: "doc", rootGraphId: "root", graphs: [
      { id: "root", graphTypeId: "sample.root", title: "Root", properties: {}, interfacePorts: [], nodes: [{ kind: "node", id: "node", nodeTypeId: "sample.node", title: "Node", position: { x: 1, y: 2 }, properties: { value: 1 }, dynamicPorts: [] }], edges: [] },
      { id: "child", graphTypeId: "sample.child", title: "Child", properties: {}, interfacePorts: [], nodes: [], edges: [] },
    ],
  }) });
  assert.equal(graph.ok, true);
  if (graph.ok) {
    const encoded = JSON.parse(graphModule.createDocumentType("sample.graph").codec.encode(graph.value)) as { graphs: unknown[] };
    assert.equal(encoded.graphs.length, 2);
    assert.equal((encoded.graphs[0] as { nodes: unknown[] }).nodes.length, 1);
  }
  const entityPath = parseSourcePath("Entities/Hero.vbentity");
  const entity = entityModule.createDocumentType("sample.entity").codec.decode({ sourcePath: entityPath.ok ? entityPath.value : (() => { throw new Error("path"); })(), text: JSON.stringify({ formatVersion: 1, documentId: "hero", entityTypeId: "sample.hero", title: "Hero", properties: {}, components: [{ id: "health", componentTypeId: "sample.health", enabled: true, properties: { max: 10 } }] }) });
  assert.equal(entity.ok, true);
  if (entity.ok) assert.deepEqual(entity.value.components, [{ id: "health", componentTypeId: "sample.health", enabled: true, properties: { max: 10 } }]);
  const structuredPath = parseSourcePath("Config/Game.gamesettings");
  const structured = structuredModule.createDocumentType("sample.settings").codec.decode({ sourcePath: structuredPath.ok ? structuredPath.value : (() => { throw new Error("path"); })(), text: JSON.stringify({ formatVersion: 1, documentId: "settings", properties: { enabled: true } }) });
  assert.equal(structured.ok, true);
  const tablePath = parseSourcePath("Tables/Skills_A.csv");
  const table = tableModule.createDocumentType("sample.table").codec.decode({ sourcePath: tablePath.ok ? tablePath.value : (() => { throw new Error("path"); })(), text: "技能名\t技能编号\nName\tId\nFireball\t101\n" });
  assert.equal(table.ok, true);
  if (table.ok) assert.equal(table.value.rows[0]?.values.Id, 101);
});

test("table wire operations preserve row order and typed cells", () => {
  const type = createTableDocumentType("sample.table");
  const initial = { id: id("table-wire"), columns: [{ id: id("Id"), title: "Id" }], rows: [{ key: "a", values: { Id: 1 } }] };
  const added = type.operations.apply({ document: initial, operation: { type: "table.insertRow", sheetId: "skills", rowId: "b", cells: { Id: 2 }, index: 1 } });
  assert.equal(added.ok, true);
  if (!added.ok) return;
  const moved = type.operations.apply({ document: added.value, operation: { type: "table.moveRow", sheetId: "skills", rowId: "b", index: 0 } });
  assert.equal(moved.ok, true);
  if (moved.ok) assert.deepEqual(moved.value.rows.map((row) => row.key), ["b", "a"]);
});
