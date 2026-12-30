import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const builder = path.join(root, "Tools", "ModulePackaging", "scripts", "build.mjs");
const entries = path.join(root, "Tools", "ModulePackaging", "entries");
const temporary = await mkdtemp(path.join(os.tmpdir(), "visualbridge-module-builder-"));
const output = path.join(temporary, "generated");

try {
  await run([builder, "--source-root", root, "--entry-root", entries, "--output", output, "--no-distribute"]);
  const files = (await readdir(output)).sort();
  assert.deepEqual(files, ["mcp.js", "module-build-manifest.json", "modules.vbmodule.js", "shared.js"]);
  const manifest = JSON.parse(await readFile(path.join(output, "module-build-manifest.json"), "utf8"));
  assert.deepEqual(Object.keys(manifest.artifacts).sort(), ["mcp", "modules", "shared"]);
  assert.equal(manifest.modules.length, 4);
  assert.equal(manifest.tools.length, 8);
  assert.equal(manifest.exportTools.length, 4);
  await run([builder, "--source-root", root, "--entry-root", entries, "--output", output, "--no-distribute", "--check"]);
  await run([builder, "--output", output, "--clean"]);
  assert.deepEqual(await readdir(output), []);
} finally {
  await rm(temporary, { recursive: true, force: true });
}

function run(argumentsList) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, argumentsList, { cwd: root, stdio: "pipe", windowsHide: true });
    let stderr = "";
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.once("error", reject);
    child.once("exit", code => code === 0 ? resolve() : reject(new Error(stderr || `Builder exited with ${code}`)));
  });
}
