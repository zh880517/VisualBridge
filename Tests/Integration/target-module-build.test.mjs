import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const version = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")).config.visualbridgeVersions.sdk;

test("目标项目从源码包和 Builder 编译内置模块并合入项目扩展", async context => {
  const target = await mkdtemp(path.join(tmpdir(), "visualbridge-target-module-"));
  context.after(() => rm(target, { recursive: true, force: true }));
  await writeFile(path.join(target, "package.json"), JSON.stringify({ private: true }, null, 2));
  const sourceArchive = path.join(root, "Products", "ModuleSources", `visualbridge-module-sources-${version}.tgz`);
  const builderArchive = path.join(root, "Products", "ModuleBuilder", `visualbridge-module-builder-${version}.tgz`);
  const npm = process.env.npm_execpath;
  const npmCommand = npm === undefined ? "npm" : process.execPath;
  const npmPrefix = npm === undefined ? [] : [npm];
  execFileSync(npmCommand, [...npmPrefix, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", sourceArchive, builderArchive], { cwd: target, stdio: "pipe", shell: npm === undefined && process.platform === "win32" });

  const sourceRoot = path.join(target, "node_modules", "@visualbridge", "module-sources");
  const entries = path.join(sourceRoot, "entries");
  await cp(path.join(sourceRoot, "Tools", "ModulePackaging", "entries"), entries, { recursive: true });
  const output = path.join(target, "generated");
  const builder = path.join(target, "node_modules", "@visualbridge", "module-builder", "scripts", "build.mjs");
  execFileSync(process.execPath, [builder, "--source-root", sourceRoot, "--output", output, "--no-distribute"], { cwd: target, stdio: "pipe" });

  const files = (await readdir(output)).sort();
  assert.deepEqual(files, ["mcp.js", "module-build-manifest.json", "modules.vbmodule.js", "shared.js"]);
  const modules = await import(pathToFileURL(path.join(output, "modules.vbmodule.js")).href);
  assert.equal(modules.manifest.kind, "module-bundle");
  assert.equal(modules.modules.find((module) => module.manifest.editor === "graph")?.manifest.editor, "graph");
  const manifest = JSON.parse(await readFile(path.join(output, "module-build-manifest.json"), "utf8"));
  assert.equal(manifest.artifacts.modules.hash.startsWith("sha256:"), true);
});
