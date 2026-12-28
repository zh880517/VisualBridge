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

const catalogMetadata = {
  formatVersion: 1,
  catalogId: "game.tables",
  title: "Game Tables",
  source: { status: "unknown" },
  tableTypes: [{
    ...tableType,
    sheets: tableType.sheets.map((sheet) => ({
      ...sheet,
      columns: sheet.columns.map((column) => {
        const value = { ...column } as Record<string, unknown>;
        delete value.fields;
        if (value.item !== undefined && typeof value.item === "object" && value.item !== null) {
          const item = { ...(value.item as Record<string, unknown>) };
          delete item.fields;
          value.item = item;
        }
        return value;
      }),
    })),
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
  const payload = JSON.parse(String(writes[0]!.data)) as {
    domain: string;
    formatId: string;
    source: string;
    hash: string;
    value: { tableTypeId: string; effectiveRows: unknown[] };
  };
  assert.equal(payload.domain, "table");
  assert.equal(payload.formatId, "table.runtime.bytes");
  assert.equal(payload.source, "Tables/Skills_A.csv");
  assert.equal(payload.hash, "sha256:source");
  assert.equal(payload.value.tableTypeId, "game.skills");
  assert.equal(payload.value.effectiveRows.length, 2);
});

test("Table Export Facet rejects invalid metadata before writing", async () => {
  const registration = activate({} as never);
  const facet = registration.exportFacet;
  assert.ok(facet);
  const plan = await facet.plan({ formatId: "table.runtime.bytes", files: ["Tables/Skills_A.csv"] });
  const writes: Array<{ path: string; data: Uint8Array | string }> = [];
  const invalid: TableTypeDefinition = {
    ...tableType,
    sheets: tableType.sheets.map((sheet, index) => index === 0
      ? {
        ...sheet,
        columns: sheet.columns.map((column, columnIndex) => columnIndex === 0
          ? { ...column, dataTypeId: "game.missing.Type" }
          : column),
      }
      : sheet),
  };
  await assert.rejects(
    () => facet.export(plan, {
      project: {} as never,
      sharedTypeRegistry: { hasType: () => false } as never,
      moduleTypeRegistry: { hasType: () => false } as never,
      sources: [{ path: "Tables/Skills_A.csv", bytes: new TextEncoder().encode("id,tags\nfireball,a|b\n"), hash: "sha256:source" }],
      options: { tableLayout: { nameKeyRow: 1, dataStartRow: 2 } },
      selection: { tableType: invalid } as unknown as Readonly<Record<string, JsonValue>>,
    }, {
      async write(path, data) {
        writes.push({ path, data });
        return { path, hash: "sha256:artifact" };
      },
    }),
    /unknown data type 'game\.missing\.Type'/u,
  );
  assert.equal(writes.length, 0);
});

test("Table Export Facet resolves TableType from Catalog metadata", async () => {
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
      bytes: new TextEncoder().encode("id,tags\nfireball,a|b\n"),
      hash: "sha256:source",
    }],
    options: { tableLayout: { nameKeyRow: 1, dataStartRow: 2 } },
    selection: {
      tableTypeId: "game.skills",
      catalogs: [{ path: "Catalog/Game.vbtablecatalog", value: catalogMetadata }],
    } as unknown as Readonly<Record<string, JsonValue>>,
  }, {
    async write(path, data) {
      writes.push({ path, data });
      return { path, hash: "sha256:artifact" };
    },
  });
  assert.equal(result.artifacts?.[0]?.path, "game.skills.bytes");
  assert.equal(writes.length, 1);
});
