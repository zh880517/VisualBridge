import { mkdir, readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { archive } from "../../Release/sdk-archive.mjs";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..", "..");
const rootManifest = JSON.parse(await readFile(path.join(repositoryRoot, "package.json"), "utf8"));
const version = rootManifest.config.visualbridgeVersions.sdk;
const output = path.join(repositoryRoot, "Products", "ModuleSources", `visualbridge-module-sources-${version}.tgz`);
const files = {
  "package.json": JSON.stringify({
    name: "@visualbridge/module-sources",
    version,
    type: "module",
    license: "UNLICENSED",
    dependencies: { ajv: "8.20.0", exceljs: "4.4.0" },
  }, null, 2) + "\n",
  "README.md": "# VisualBridge module sources\n\nThis package contains the built-in module sources consumed by the VisualBridge Module Builder.\n",
};

for (const root of [
  ["Source/Contracts/src", "Source/Contracts/Schema"],
  ["Source/Kernel/src"],
  ["Source/Domain/src"],
  ["Source/UI/src", "Source/UI/package.json"],
  ["Source/Modules/Shared/Form/src", "Source/Modules/Shared/Form/package.json"],
  ["Source/Modules/Graph/src", "Source/Modules/Graph/schema", "Source/Modules/Graph/package.json"],
  ["Source/Modules/Entity/src", "Source/Modules/Entity/schema", "Source/Modules/Entity/package.json"],
  ["Source/Modules/Structured/src", "Source/Modules/Structured/schema", "Source/Modules/Structured/package.json"],
  ["Source/Modules/Table/src", "Source/Modules/Table/schema", "Source/Modules/Table/package.json"],
  ["Tools/ModulePackaging/entries"],
]) {
  for (const relative of root) await collect(relative);
}

const bytes = archive(files);
if (process.argv.includes("--check")) {
  const actual = await readFile(output).catch(() => undefined);
  if (actual === undefined || !actual.equals(bytes)) throw new Error("内置模块源码包与当前源码不一致，运行 npm run build:module-sources");
  console.log(`[module-sources] 字节基线通过: ${path.relative(repositoryRoot, output)}`);
} else {
  await mkdir(path.dirname(output), { recursive: true });
  const { writeFile } = await import("node:fs/promises");
  await writeFile(output, bytes);
  console.log(`[module-sources] ${path.relative(repositoryRoot, output)}`);
}

async function collect(relative) {
  const absolute = path.join(repositoryRoot, relative);
  const entry = await stat(absolute);
  if (entry.isFile()) {
    files[relative.replaceAll(path.sep, "/")] = await readFile(absolute, "utf8");
    return;
  }
  for (const name of await readdir(absolute)) {
    if (["dist", "node_modules", "test", "tests"].includes(name) || name.endsWith(".tsbuildinfo")) continue;
    await collect(path.join(relative, name));
  }
}
