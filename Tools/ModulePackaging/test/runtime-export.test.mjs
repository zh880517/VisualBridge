import assert from "node:assert/strict";
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDynamicMcpTools } from "../../../Source/Hosts/MCP/dist/runtime.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const temporary = await mkdtemp(path.join(os.tmpdir(), "visualbridge-export-runtime-"));

try {
  const projectRoot = path.resolve(temporary);
  await cp(path.join(root, "Products", "Modules"), path.join(projectRoot, "Generated"), { recursive: true });
  const manifest = JSON.parse(await readFile(path.join(root, "Products", "Modules", "module-build-manifest.json"), "utf8"));
  await mkdir(path.join(projectRoot, "Config"), { recursive: true });
  const exportFor = (id, name) => ({
    id,
    typeMetadata: [],
    export: { formatId: `visualbridge.${name}.runtime.bytes`, outputRoot: `Compiled/${name[0].toUpperCase()}${name.slice(1)}`, extension: ".bytes" },
  });
  await writeFile(path.join(projectRoot, "Config", "VisualBridge.vbproject"), JSON.stringify({
    projectId: "test.export.runtime",
    externRoot: "../Generated",
    artifacts: manifest.artifacts,
    documentRoots: ["Config"],
    modules: [exportFor("visualbridge.graph", "graph"), exportFor("visualbridge.entity", "entity"), exportFor("visualbridge.structured", "structured"), exportFor("visualbridge.table", "table")],
    documentTypes: [],
  }, null, 2) + "\n");

  const dynamic = await createDynamicMcpTools({ projectRoot, projectFileName: "Config/VisualBridge.vbproject" });
  const preview = await dynamic.execute("visualbridge.graph.export", { projectFile: "Config/VisualBridge.vbproject", document: { id: "graph" }, preview: true });
  assert.equal(preview.status, "preview");
  assert.equal(preview.data.formatId, "visualbridge.graph.runtime.bytes");
  assert.equal(preview.data.extension, ".bytes");
  const applied = await dynamic.execute("visualbridge.graph.export", { projectFile: "Config/VisualBridge.vbproject", document: { id: "graph" } });
  assert.equal(applied.status, "applied");
  assert.equal(applied.data.path, "Config/Compiled/Graph/graph.bytes");
} finally {
  await rm(temporary, { recursive: true, force: true });
}
