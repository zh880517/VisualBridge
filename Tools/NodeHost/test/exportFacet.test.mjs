import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { runModuleExport } from "../dist/exportFacet.js";

const validRegistration = `({
  editors: [{
    editor: "structured",
    webview: "sample",
    webviewTitle: "Sample",
    semantic: {
      editor: "structured",
      storage: "text",
      references: [],
      parseText() { return { success: true, document: {} }; },
      renderSources() { return []; },
      planSources() { return []; },
      parseSources() { return { success: true, document: {}, diagnostics: [] }; },
      collectOwnedIdentities() { return []; },
      remapOwnedIdentities(document) { return { success: true, document, diagnostics: [] }; },
      deleteOwnedTarget(document) { return { success: true, document, diagnostics: [] }; },
      describe() { return { title: "Sample" }; },
      validate() { return []; },
      applyOperations(document) { return { success: true, document, diagnostics: [] }; },
      collectReferences() { return []; },
      replaceReferenceValues(document) { return { success: true, document, diagnostics: [] }; },
    },
    session: { createController() { return { state() { return {}; }, handle() { return []; } }; } },
  }],
  exportFacet: {
    formats: [{ formatId: "game.runtime.bytes", extension: ".bytes" }],
    async plan(request) { return { formatId: request.formatId, files: [] }; },
    async export(plan, context, sink) {
      await sink.write("runtime.bytes", Buffer.from(JSON.stringify({
        formatId: plan.formatId,
        projectId: context.project.projectId,
        catalogs: context.selection.catalogs?.length ?? 0,
      })));
      return {};
    },
  },
})`;

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "visualbridge-export-facet-"));
  const config = path.join(root, "Config");
  const extern = path.join(root, "VBExtern", "Modules");
  await mkdir(config, { recursive: true });
  await mkdir(path.join(config, "Catalog"), { recursive: true });
  await mkdir(extern, { recursive: true });
  await writeFile(path.join(config, "VisualBridge.vbproject"), JSON.stringify({
    formatVersion: 2,
    projectId: "game.project",
    externRoot: "../VBExtern",
    typeMetadata: [],
    documentRoots: ["."],
    modules: [{ id: "game.module", entry: "Modules/game.module.vbmodule.js", typeMetadata: [], export: { formatId: "game.runtime.bytes", outputRoot: "Compiled/Table", extension: ".bytes" } }],
    documentTypes: [{ id: "game.settings", editor: "structured", include: ["Config/**/*.json"], exclude: [], catalogs: ["Catalog/Game.json"] }],
  }), "utf8");
  await writeFile(path.join(config, "Catalog", "Game.json"), JSON.stringify({ catalog: "game" }), "utf8");
  await writeFile(path.join(extern, "game.module.vbmodule.js"), `module.exports = { manifest: { id: "game.module", version: "1", apiVersion: 1, editors: ["structured"] }, webviews: { sample: { script: "sample", style: "" } }, activate: () => (${validRegistration}) };`, "utf8");
  return { root, project: path.join(config, "VisualBridge.vbproject"), artifact: path.join(config, "Compiled", "Table", "runtime.bytes") };
}

test("runModuleExport executes a module facet and publishes declared artifacts", async () => {
  const paths = await fixture();
  const result = await runModuleExport({ projectFilePath: paths.project, moduleId: "game.module" });
  assert.equal(result.formatId, "game.runtime.bytes");
  assert.equal(result.artifacts.length, 1);
  assert.match((await readFile(paths.artifact, "utf8")), /game\.project/u);
  assert.match((await readFile(paths.artifact, "utf8")), /"catalogs":1/u);
});
