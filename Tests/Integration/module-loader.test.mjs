import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { loadV2ModuleBundle } from "../../Source/Adapters/dist/index.js";

test("最终模块 Bundle 按声明 Hash 校验后才装载", async () => {
  const file = path.resolve("Products/Modules/graph.vbmodule.js");
  const bytes = await readFile(file);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const module = await loadV2ModuleBundle(file, `sha256:${hash}`);
  assert.equal(module.manifest.id, "visualbridge.graph");
  await assert.rejects(() => loadV2ModuleBundle(file, "sha256:" + "0".repeat(64)), /hash mismatch/iu);
});
