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
assert.deepEqual(Object.keys(manifest.artifacts).sort(), ["mcp", "modules", "shared"]);
assert.equal(manifest.modules.length, 4);
assert.equal(manifest.tools.length, 8);
assert.equal(manifest.exportTools.length, 4);
