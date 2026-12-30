import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { loadCombinedModuleBundle, loadMcpBundle, loadSharedBundle } from "../../Source/Adapters/dist/index.js";

const output = path.resolve("Products/Modules");
const digest = async (file) => `sha256:${createHash("sha256").update(await readFile(file)).digest("hex")}`;

test("三份 Artifact 按声明 Hash 与依赖摘要校验后才装载", async () => {
  const sharedPath = path.join(output, "shared.js");
  const modulesPath = path.join(output, "modules.vbmodule.js");
  const mcpPath = path.join(output, "mcp.js");
  const sharedHash = await digest(sharedPath);
  const modulesHash = await digest(modulesPath);
  const mcpHash = await digest(mcpPath);
  const shared = await loadSharedBundle(sharedPath, sharedHash);
  const modules = await loadCombinedModuleBundle(modulesPath, shared.sha256, modulesHash);
  const mcp = await loadMcpBundle(mcpPath, { sharedSha256: shared.sha256, modulesSha256: modules.sha256 }, mcpHash);
  assert.equal(shared.manifest.kind, "shared-runtime");
  assert.equal(modules.manifest.kind, "module-bundle");
  assert.equal(modules.modules.length, 4);
  assert.equal(mcp.manifest.kind, "mcp-bundle");
  await assert.rejects(() => loadSharedBundle(sharedPath, `sha256:${"0".repeat(64)}`), /hash mismatch/iu);
  await assert.rejects(() => loadMcpBundle(mcpPath, { sharedSha256: `sha256:${"0".repeat(64)}`, modulesSha256: modules.sha256 }, mcpHash), /shared dependency mismatch/iu);
});
