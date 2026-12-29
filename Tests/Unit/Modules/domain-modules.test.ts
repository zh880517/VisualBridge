import { strict as assert } from "node:assert";
import { test } from "node:test";
import { validateFields } from "../../../Source/Modules/Shared/Form/dist/index.js";
import { createEntityDocumentType } from "../../../Source/Modules/Entity/dist/index.js";
import { createStructuredDocumentType } from "../../../Source/Modules/Structured/dist/index.js";
import { createTableDocumentType, encodeTableCsv } from "../../../Source/Modules/Table/dist/index.js";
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
