import { strict as assert } from "node:assert";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { openFileProjectRuntime, runLifecycle } from "@visualbridge/host-composition-v2";

const fixture = path.resolve("Tools/TestSupport/fixtures/EntitySemanticProject");

async function copyFixture(source: string): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "visualbridge-authoring-"));
  await cp(source, root, { recursive: true });
  return root;
}

test("element lifecycle blocks an inbound Entity component reference", async (context) => {
  const root = await copyFixture(fixture);
  context.after(() => rm(root, { recursive: true, force: true }));
  const request = {
    action: "preview" as const,
    projectFile: "VisualBridge.vbproject",
    operation: {
      kind: "delete" as const,
      source: { projectId: "visualbridge.entity-semantics", documentTypeId: "hero-config", editor: "entity", path: "Config/Entities/Player.herojson" },
      target: { kind: "entity.component", componentId: "health" },
    },
  };
  const result = await runLifecycle(root, request);
  assert.equal(result.status, "preview");
  assert.equal(result.data.plan.blockers.some((blocker) => blocker.code === "reference.inbound"), true);
});

test("element lifecycle applies an unreferenced Entity component deletion", async (context) => {
  const root = await copyFixture(fixture);
  context.after(() => rm(root, { recursive: true, force: true }));
  const operation = {
    kind: "delete" as const,
    source: { projectId: "visualbridge.entity-semantics", documentTypeId: "hero-config", editor: "entity", path: "Config/Entities/Player.herojson" },
    target: { kind: "entity.component", componentId: "move" },
  };
  const preview = await runLifecycle(root, { action: "preview", projectFile: "VisualBridge.vbproject", operation });
  assert.equal(preview.status, "preview");
  assert.deepEqual(preview.data.plan.blockers, []);
  const applied = await runLifecycle(root, {
    action: "apply",
    projectFile: "VisualBridge.vbproject",
    operation,
    previewHash: preview.data.previewHash,
    planPayload: preview.data.planPayload,
    baseHashes: preview.data.baseHashes,
    dependencies: preview.data.dependencies,
  });
  assert.equal(applied.status, "applied");
  assert.doesNotMatch(await readFile(path.join(root, "Config/Entities/Player.herojson"), "utf8"), /"id": "move"/u);
});

test("Table workspace exposes typed rows and a physical source map", async (context) => {
  const root = await copyFixture(path.resolve("Tools/TestSupport/fixtures/TableSemanticProject"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const runtime = await openFileProjectRuntime({ projectRoot: root });
  const table = await runtime.openTable("game.table.skills", "Tables/Skills_A.csv");
  assert.equal(table.document.sheets.length, 2);
  const row = table.document.sheets[0]?.rows[0];
  assert.ok(row);
  const applied = table.apply([{ type: "table.setCell", sheetId: table.document.sheets[0]!.id, rowId: row.id, columnId: "name", value: "Updated" }]);
  assert.equal(applied.ok, true);
  const changed = await table.encode();
  assert.equal(changed.has("Tables/Skills_A.csv"), true);
});
