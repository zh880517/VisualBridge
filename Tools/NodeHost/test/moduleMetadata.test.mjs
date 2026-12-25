import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import metadataCore from "@visualbridge/core/dist/Metadata/typeMetadata.js";
import { ModuleLoader } from "../dist/moduleLoader.js";

const { computeTypeMetadataSourceHash } = metadataCore;

function metadata(namespace = "game.module") {
  const value = {
    formatVersion: 1,
    namespace,
    types: [{
      typeId: `${namespace}.Config`,
      csharpType: "Game.Config",
      kind: "class",
      isValueType: false,
      supportsDerivedTypes: false,
      allowedDerivedTypeIds: [],
      fields: [],
    }],
  };
  return { ...value, sourceHash: computeTypeMetadataSourceHash(value) };
}

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "visualbridge-module-metadata-"));
  const config = path.join(root, "Config");
  const extern = path.join(root, "VBExtern");
  await mkdir(config, { recursive: true });
  await mkdir(path.join(extern, "Modules"), { recursive: true });
  await mkdir(path.join(extern, "Meta", "modules"), { recursive: true });
  const entry = path.join(extern, "Modules", "game.module.vbmodule.js");
  const metadataPath = path.join(extern, "Meta", "modules", "game.module.types.json");
  await writeFile(entry, `module.exports = { manifest: { id: "game.module", version: "1", apiVersion: 1, metadata: { formatVersion: 1, namespace: "game.module" }, editors: ["structured"] }, webviews: { sample: { script: "sample", style: "" } }, activate: () => ({ editors: [{ editor: "structured", webview: "sample", webviewTitle: "Sample", semantic: { editor: "structured", storage: "text", references: [], parseText() { return { success: true, document: {} }; }, renderSources() { return []; }, planSources() { return []; }, parseSources() { return { success: true, document: {}, diagnostics: [] }; }, collectOwnedIdentities() { return []; }, remapOwnedIdentities(document) { return { success: true, document, diagnostics: [] }; }, deleteOwnedTarget(document) { return { success: true, document, diagnostics: [] }; }, describe() { return { title: "Sample" }; }, validate() { return []; }, applyOperations(document) { return { success: true, document, diagnostics: [] }; }, collectReferences() { return []; }, replaceReferenceValues(document) { return { success: true, document, diagnostics: [] }; } }, session: { createController() { return { state() { return {}; }, handle() { return []; } }; } } }] }) };`, "utf8");
  await writeFile(metadataPath, JSON.stringify(metadata()), "utf8");
  return { root, config, extern, entry, metadataPath };
}

function definition() {
  return {
    id: "game.module",
    entry: "Modules/game.module.vbmodule.js",
    typeMetadata: [{ namespace: "game.module", path: "Meta/modules/game.module.types.json" }],
    export: { formatId: "game.module.runtime", outputRoot: "Compiled/Module", extension: ".bytes" },
  };
}

test("ModuleLoader loads sidecar metadata outside the bundle and exposes registries", async () => {
  const paths = await fixture();
  const loader = await ModuleLoader.create({
    projectRoot: paths.config,
    externRoot: "../VBExtern",
    projectId: "sample",
    modules: [definition()],
    trusted: true,
  });
  const module = loader.result.modules[0];
  assert.equal(module.status, "loaded");
  assert.equal(module.moduleTypeRegistry?.hasType("game.module.Config"), true);
  assert.match(module.metadataHash ?? "", /^sha256:/u);
  loader.dispose();
});

test("ModuleLoader rejects missing or namespace-mismatched metadata", async () => {
  const paths = await fixture();
  const missing = { ...definition(), typeMetadata: [{ namespace: "game.module", path: "Meta/modules/missing.json" }] };
  const missingLoader = await ModuleLoader.create({ projectRoot: paths.config, externRoot: "../VBExtern", projectId: "sample", modules: [missing], trusted: true });
  assert.equal(missingLoader.result.modules[0]?.status, "failed");
  missingLoader.dispose();

  const mismatch = { ...definition(), typeMetadata: [{ namespace: "other", path: "Meta/modules/game.module.types.json" }] };
  const mismatchLoader = await ModuleLoader.create({ projectRoot: paths.config, externRoot: "../VBExtern", projectId: "sample", modules: [mismatch], trusted: true });
  assert.equal(mismatchLoader.result.modules[0]?.status, "failed");
  mismatchLoader.dispose();
});

test("metadata changes mark a loaded module stale", async () => {
  const paths = await fixture();
  const loader = await ModuleLoader.create({ projectRoot: paths.config, externRoot: "../VBExtern", projectId: "sample", modules: [definition()], trusted: true });
  await writeFile(paths.metadataPath, JSON.stringify(metadata("game.module.changed")), "utf8");
  const result = await loader.refreshStale();
  assert.equal(result.modules[0]?.status, "stale");
  loader.dispose();
});

test("module metadata may reference shared types while shared metadata cannot reference module types", async () => {
  const paths = await fixture();
  const sharedPath = path.join(paths.extern, "Meta", "modules", "shared.types.json");
  const shared = metadata("game.shared");
  await writeFile(sharedPath, JSON.stringify(shared), "utf8");
  const moduleValue = metadata();
  moduleValue.types[0].fields = [{ id: "base", name: "Base", tag: 1, type: "game.shared.Config", editor: {}, defaultValue: null }];
  moduleValue.sourceHash = computeTypeMetadataSourceHash({ ...moduleValue, sourceHash: undefined });
  await writeFile(paths.metadataPath, JSON.stringify(moduleValue), "utf8");
  const loader = await ModuleLoader.create({
    projectRoot: paths.config,
    externRoot: "../VBExtern",
    projectId: "sample",
    sharedTypeMetadata: [{ namespace: "game.shared", path: "Meta/modules/shared.types.json" }],
    modules: [definition()],
    trusted: true,
  });
  assert.equal(loader.result.modules[0]?.status, "loaded");
  loader.dispose();

  const invalidShared = metadata("game.shared");
  invalidShared.types[0].fields = [{ id: "module", name: "Module", tag: 1, type: "game.module.Config", editor: {}, defaultValue: null }];
  invalidShared.sourceHash = computeTypeMetadataSourceHash({ ...invalidShared, sourceHash: undefined });
  await writeFile(sharedPath, JSON.stringify(invalidShared), "utf8");
  const rejected = await ModuleLoader.create({
    projectRoot: paths.config,
    externRoot: "../VBExtern",
    projectId: "sample",
    sharedTypeMetadata: [{ namespace: "game.shared", path: "Meta/modules/shared.types.json" }],
    modules: [definition()],
    trusted: true,
  });
  assert.equal(rejected.result.modules[0]?.status, "failed");
  rejected.dispose();
});
