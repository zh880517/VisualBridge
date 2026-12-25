import assert from "node:assert/strict";
import test from "node:test";
import {
  computeTypeMetadataSourceHash,
  loadTypeMetadataRegistry,
  parseTypeMetadata,
  type TypeMetadataDocument,
} from "../Metadata/typeMetadata";

function document(namespace = "game.shared"): Record<string, unknown> {
  const value: Record<string, unknown> = {
    formatVersion: 1,
    namespace,
    types: [{
      typeId: "game.Player",
      csharpType: "Game.Player",
      kind: "class",
      isValueType: false,
      supportsDerivedTypes: true,
      allowedDerivedTypeIds: ["game.Bot"],
      reservedTags: [9],
      fields: [{
        id: "items",
        name: "Items",
        tag: 1,
        type: { kind: "list", element: { kind: "dictionary", key: "string", value: { kind: "set", element: "game.Item" } } },
        editor: { kind: "json" },
        defaultValue: [],
      }],
    }, {
      typeId: "game.Bot",
      csharpType: "Game.Bot",
      kind: "class",
      isValueType: false,
      supportsDerivedTypes: false,
      allowedDerivedTypeIds: [],
      fields: [],
    }, {
      typeId: "game.Item",
      csharpType: "Game.Item",
      kind: "struct",
      isValueType: true,
      supportsDerivedTypes: false,
      allowedDerivedTypeIds: [],
      fields: [],
    }],
  };
  value.sourceHash = computeTypeMetadataSourceHash(value);
  return value;
}

test("parses a namespace metadata file and recursively resolves container descriptions", () => {
  const result = parseTypeMetadata(JSON.stringify(document()));
  assert.equal(result.success, true);
  if (!result.success) throw new Error("metadata fixture should parse");
  assert.equal(result.value.namespace, "game.shared");
  assert.equal(result.value.types[0]?.fields[0]?.type.kind, "list");
  assert.equal(result.value.types[0]?.fields[0]?.type.kind === "list"
    ? result.value.types[0].fields[0].type.element.kind
    : undefined, "dictionary");
  const registry = loadTypeMetadataRegistry([result.value]);
  assert.equal(registry.success, true);
  assert.equal(registry.registry?.getType("game.Item")?.isValueType, true);
});

test("rejects source hash drift, duplicate tags and reserved tag reuse", () => {
  const value = document();
  const originalHash = value.sourceHash;
  const type = value.types as Array<Record<string, unknown>>;
  const fields = type[0]!.fields as Array<Record<string, unknown>>;
  fields.push({ ...fields[0], id: "other", tag: 9 });
  const result = parseTypeMetadata(JSON.stringify({ ...value, sourceHash: originalHash }));
  assert.equal(result.success, false);
  if (!result.success) {
    assert.ok(result.issues.some((entry) => entry.code === "metadata.sourceHashMismatch"));
    assert.ok(result.issues.some((entry) => entry.code === "metadata.duplicateTag"));
  }
});

test("rejects value-type polymorphism and unknown derived or field references", () => {
  const value = document("game.invalid");
  const type = value.types as Array<Record<string, unknown>>;
  type[2] = { ...type[2], supportsDerivedTypes: true };
  type[1] = { ...type[1], allowedDerivedTypeIds: ["game.Missing"] };
  const fields = type[0]!.fields as Array<Record<string, unknown>>;
  fields[0]!.type = { kind: "array", element: "game.Missing" };
  value.sourceHash = computeTypeMetadataSourceHash(value);
  const parsed = parseTypeMetadata(JSON.stringify(value));
  assert.equal(parsed.success, true);
  if (!parsed.success) throw new Error("document-level parsing should succeed before registry checks");
  const loaded = loadTypeMetadataRegistry([parsed.value]);
  assert.equal(loaded.success, false);
  assert.ok(loaded.issues.some((entry) => entry.code === "metadata.valueTypePolymorphic"));
  assert.ok(loaded.issues.some((entry) => entry.code === "metadata.unknownDerivedType"));
  assert.ok(loaded.issues.some((entry) => entry.code === "metadata.unknownTypeReference"));
});

test("rejects duplicate namespaces and type IDs across immutable documents", () => {
  const first = parseTypeMetadata(JSON.stringify(document("game.a")));
  const second = parseTypeMetadata(JSON.stringify(document("game.b")));
  assert.equal(first.success, true);
  assert.equal(second.success, true);
  if (!first.success || !second.success) return;
  const result = loadTypeMetadataRegistry([first.value, second.value]);
  assert.equal(result.success, false);
  assert.ok(result.issues.some((entry) => entry.code === "metadata.duplicateTypeId"));
});

void ({} as TypeMetadataDocument);
