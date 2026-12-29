import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { archive } from "./sdk-archive.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const rootManifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
const version = rootManifest.config.visualbridgeVersions.sdk;
const output = path.join(root, "Products", "ModuleBuilder", `visualbridge-module-builder-${version}.tgz`);
const builderRoot = path.join(root, "Tools", "ModulePackaging");
const files = {
  "package.json": JSON.stringify({
    name: "@visualbridge/module-builder",
    version,
    type: "module",
    license: "UNLICENSED",
    bin: { "visualbridge-module-builder": "scripts/build.mjs" },
    dependencies: { esbuild: "0.28.2" },
  }, null, 2) + "\n",
  "README.md": "# VisualBridge Module Builder\n\nBuilds target-project module source packages into deterministic `.vbmodule.js` bundles.\n",
};

for (const relative of ["scripts/build.mjs", "entries/graph.ts", "entries/entity.ts", "entries/structured.ts", "entries/table.ts"]) {
  files[relative] = await readFile(path.join(builderRoot, relative), "utf8");
}

const bytes = archive(files);
if (process.argv.includes("--check")) {
  const current = await readFile(output).catch(() => undefined);
  assert.ok(current?.equals(bytes), "Module Builder 归档与当前工具源码不一致，运行 npm run build:module-builder");
  await checkExternal(output);
  console.log("[module-builder] 字节基线、独立安装和外部构建通过");
} else {
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, bytes);
  console.log("[module-builder] " + path.relative(root, output));
}

async function checkExternal(archivePath) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "visualbridge-module-builder-"));
  try {
    await writeFile(path.join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }));
    const npm = process.env.npm_execpath;
    if (!npm) throw new Error("请通过 npm run check:module-builder 执行独立安装检查");
    execFileSync(process.execPath, [npm, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", archivePath], { cwd, stdio: "inherit" });
    execFileSync(process.execPath, [npm, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "ajv@8.20.0", "exceljs@4.4.0"], { cwd, stdio: "inherit" });
    const packageRoot = path.join(cwd, "node_modules", "@visualbridge", "module-builder");
    const sourceRoot = path.join(cwd, "source");
    await materializeSourceFixture(sourceRoot);
    const outputRoot = path.join(cwd, "generated", "Modules");
    const builder = path.join(packageRoot, "scripts", "build.mjs");
    execFileSync(process.execPath, [builder, "--source-root", sourceRoot, "--output", outputRoot, "--no-distribute"], { cwd, stdio: "inherit" });
    for (const editor of ["graph", "entity", "structured", "table"]) assert.ok(await readFile(path.join(outputRoot, `${editor}.vbmodule.js`)));
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

async function materializeSourceFixture(sourceRoot) {
  for (const relative of ["Source/Contracts", "Source/Kernel", "Source/Domain", "Source/Modules"]) {
    await mkdir(path.join(sourceRoot, relative), { recursive: true });
  }
  const entries = ["graph", "entity", "structured", "table"];
  for (const editor of entries) {
    const source = await readFile(path.join(builderRoot, "entries", `${editor}.ts`), "utf8");
    await mkdir(path.join(sourceRoot, "Tools", "ModulePackaging", "entries"), { recursive: true });
    await writeFile(path.join(sourceRoot, "Tools", "ModulePackaging", "entries", `${editor}.ts`), source);
  }
  // The external source fixture is intentionally assembled from the repository's source tree.
  await copyTree(path.join(root, "Source", "Contracts"), path.join(sourceRoot, "Source", "Contracts"));
  await copyTree(path.join(root, "Source", "Kernel"), path.join(sourceRoot, "Source", "Kernel"));
  await copyTree(path.join(root, "Source", "Domain"), path.join(sourceRoot, "Source", "Domain"));
  await copyTree(path.join(root, "Source", "UI"), path.join(sourceRoot, "Source", "UI"));
  await copyTree(path.join(root, "Source", "Modules"), path.join(sourceRoot, "Source", "Modules"));
}

async function copyTree(source, destination) {
  const { cp } = await import("node:fs/promises");
  await cp(source, destination, { recursive: true, filter: (entry) => !/[\\/](?:dist|node_modules|test|tests)[\\/]/u.test(entry) && !entry.endsWith(".tsbuildinfo") });
}
