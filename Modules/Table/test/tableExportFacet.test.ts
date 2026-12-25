import assert from "node:assert/strict";
import test from "node:test";
import type { JsonValue } from "@visualbridge/module-sdk";
import { activate } from "../src/module";
import type { TableTypeDefinition } from "../src/tableCatalog";

const tableType: TableTypeDefinition = {
  id: "game.skills",
  title: "Skills",
  aliases: [],
  csv: { delimiter: "," },
  sheets: [{
    id: "skills",
    aliases: [],
    title: "Skills",
    name: "Skills",
    nameAliases: [],
    rowDisplayNamePattern: "{id}",
    keyColumnId: "id",
    columns: [{
      id: "id",
      title: "Id",
      aliases: [],
      nameKey: "id",
      nameKeyAliases: [],
      cellEncoding: { kind: "scalar" },
      valueType: "string",
      defaultValue: "",
      fields: [],
    }, {
      id: "tags",
      title: "Tags",
      aliases: [],
      nameKey: "tags",
      nameKeyAliases: [],
      cellEncoding: { kind: "delimited", separator: "|" },
      valueType: "array",
      defaultValue: [],
      fields: [],
      item: { valueType: "string", defaultValue: "", fields: [] },
    }],
  }],
};

test("Table Export Facet parses a complete CSV source into a deterministic artifact", async () => {
  const registration = activate({} as never);
  const facet = registration.exportFacet;
  assert.ok(facet);
  const plan = await facet.plan({ formatId: "table.runtime.bytes", files: ["Tables/Skills_A.csv"] });
  const writes: Array<{ path: string; data: Uint8Array | string }> = [];
  const result = await facet.export(plan, {
    project: {} as never,
    sharedTypeRegistry: {} as never,
    moduleTypeRegistry: {} as never,
    sources: [{
      path: "Tables/Skills_A.csv",
      bytes: new TextEncoder().encode("id,tags\nfireball,a|b\nice,\n"),
      hash: "sha256:source",
    }],
    options: { tableLayout: { nameKeyRow: 1, dataStartRow: 2 } },
    selection: { tableType } as unknown as Readonly<Record<string, JsonValue>>,
  }, {
    async write(path, data) {
      writes.push({ path, data });
      return { path, hash: "sha256:artifact" };
    },
  });
  assert.equal(result.artifacts?.[0]?.path, "game.skills.bytes");
  assert.equal(writes.length, 1);
  const payload = JSON.parse(String(writes[0]!.data)) as { effectiveRows: unknown[] };
  assert.equal(payload.effectiveRows.length, 2);
});
