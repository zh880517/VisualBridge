import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const output = path.join(root, "Products", "Modules");
const require = createRequire(import.meta.url);
const artifactNames = ["shared.js", "modules.vbmodule.js", "mcp.js"];

for (const name of artifactNames) {
  const file = path.join(output, name);
  const source = await readFile(file, "utf8");
  assert.match(source, /module\.exports|exports\./u, `${name} must expose CommonJS exports`);
  assert.doesNotMatch(source, /(?:\.vbtypes\.json|Meta[\\/]modules)/u, `${name} must not embed C# type metadata sidecars`);
}

const shared = require(path.join(output, "shared.js"));
const modules = require(path.join(output, "modules.vbmodule.js"));
const mcp = require(path.join(output, "mcp.js"));
assert.equal(shared.manifest.kind, "shared-runtime");
assert.equal(modules.manifest.kind, "module-bundle");
assert.equal(modules.modules.length, 4);
assert.equal(mcp.manifest.kind, "mcp-bundle");
assert.equal(mcp.tools.length, 8);
assert.equal(mcp.manifest.exportTools.length, 4);
assert.deepEqual(mcp.manifest.serializers.map(entry => entry.moduleId).sort(), [
  "visualbridge.entity", "visualbridge.graph", "visualbridge.structured", "visualbridge.table",
]);
const manifest = JSON.parse(await readFile(path.join(output, "module-build-manifest.json"), "utf8"));
assert.equal(manifest.builderVersion, "2.0.0");
assert.deepEqual(Object.keys(manifest.artifacts).sort(), ["mcp", "modules", "shared"]);
assert.equal(manifest.modules.length, 4);
assert.equal(manifest.tools.length, 8);
assert.equal(manifest.exportTools.length, 4);

const graphTool = mcp.registry.get("visualbridge.graph.export");
const graphSerializer = mcp.serializers.find(entry => entry.moduleId === "visualbridge.graph");
assert.ok(graphSerializer);
const writes = [];
const exportContext = {
  projectId: "test.project",
  project: {},
  document: { id: "graph" },
  moduleExport: { formatId: graphSerializer.formatId, outputRoot: "Config/Compiled/Graph", extension: graphSerializer.extension },
  serializer: graphSerializer,
  artifacts: { write: async (relativePath, bytes) => { writes.push({ relativePath, bytes }); return { path: relativePath, hash: "sha256:test" }; } },
};
const applied = await graphTool.execute(exportContext, {});
assert.equal(applied.status, "applied");
assert.equal(writes[0]?.relativePath, "Config/Compiled/Graph/graph.bytes");
const invalidPath = await graphTool.execute(exportContext, { outputPath: "Config/Other/graph.bytes" });
assert.equal(invalidPath.status, "error");
assert.equal(invalidPath.error.code, "exportPathInvalid");
