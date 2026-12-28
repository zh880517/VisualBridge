import assert from "node:assert/strict";
import { mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { resolveProjectPaths, ProjectPathResolutionError } from "../dist/projectPathResolver.js";

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "visualbridge-project-paths-"));
  const config = path.join(root, "Config");
  const extern = path.join(root, "VBExtern");
  await mkdir(path.join(config, "Compiled", "Table"), { recursive: true });
  await mkdir(path.join(extern, "Modules"), { recursive: true });
  const projectFile = path.join(config, "VisualBridge.vbproject");
  const entry = path.join(extern, "Modules", "game.table.vbmodule.js");
  await writeFile(projectFile, "{}", "utf8");
  await writeFile(entry, "module.exports = {};", "utf8");
  return { root, config, extern, projectFile, entry };
}

function definition() {
  return {
    formatVersion: 1,
    projectId: "game",
    externRoot: "../VBExtern",
    typeMetadata: [{ namespace: "shared", path: "Meta/types/shared.vbtypes.json" }],
    modules: [{
      id: "game.table",
      entry: "Modules/game.table.vbmodule.js",
      typeMetadata: [{ namespace: "game.table", path: "Meta/modules/game.table.vbmodule.types.json" }],
      export: { formatId: "game.runtime.bytes", outputRoot: "Compiled/Table", extension: ".bytes" },
    }],
  };
}

test("resolveProjectPaths resolves Config, project and extern roots", async () => {
  const paths = await fixture();
  const resolved = await resolveProjectPaths(paths.projectFile, definition());
  assert.equal(resolved.configRoot, paths.config);
  assert.equal(resolved.projectRoot, paths.root);
  assert.equal(resolved.externRoot, paths.extern);
  assert.equal(resolved.modules[0].entryPath, paths.entry);
  assert.equal(resolved.modules[0].export.outputRoot, path.join(paths.config, "Compiled", "Table"));
  assert.match(resolved.externRootUri, /^file:/u);
});

test("resolveProjectPaths rejects outputRoot outside Config", async () => {
  const paths = await fixture();
  await assert.rejects(
    resolveProjectPaths(paths.projectFile, {
      ...definition(),
      modules: [{ ...definition().modules[0], export: { ...definition().modules[0].export, outputRoot: "../../outside" } }],
    }),
    (error) => error instanceof ProjectPathResolutionError && error.issues[0]?.path.endsWith("outputRoot") === true,
  );
});

test("resolveProjectPaths rejects duplicate format and output routes", async () => {
  const paths = await fixture();
  const first = definition().modules[0];
  await assert.rejects(
    resolveProjectPaths(paths.projectFile, { ...definition(), modules: [first, { ...first, id: "other" }] }),
    (error) => error instanceof ProjectPathResolutionError && error.issues[0]?.path.endsWith("formatId") === true,
  );
});

test("resolveProjectPaths rejects symlinked extern root", async () => {
  const paths = await fixture();
  const outside = await mkdtemp(path.join(tmpdir(), "visualbridge-project-paths-outside-"));
  await symlink(outside, path.join(paths.root, "LinkedExtern"), "junction");
  await assert.rejects(
    resolveProjectPaths(paths.projectFile, { ...definition(), externRoot: "LinkedExtern" }),
    (error) => error instanceof ProjectPathResolutionError,
  );
});
