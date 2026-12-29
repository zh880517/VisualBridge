import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, rm, writeFile, cp } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { build } from "esbuild";

const run = promisify(execFile);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const products = path.join(root, "Products");
const releaseRoot = path.join(products, "Release");
const modulesRoot = path.join(products, "Extensions", "Modules");
const vscodeRoot = path.join(products, "VSCode");
const packageRoot = path.join(products, "Packages");
await mkdir(releaseRoot, { recursive: true });
await mkdir(modulesRoot, { recursive: true });
await mkdir(vscodeRoot, { recursive: true });
await mkdir(packageRoot, { recursive: true });

const modules = [
  ["graph", "Source/Modules/Graph/dist/index.js"],
  ["entity", "Source/Modules/Entity/dist/index.js"],
  ["structured", "Source/Modules/Structured/dist/index.js"],
  ["table", "Source/Modules/Table/dist/index.js"],
];
for (const [name, entry] of modules) {
  await build({ absWorkingDir: root, entryPoints: [entry], bundle: true, format: "esm", platform: "browser", target: "es2022", sourcemap: false, outfile: path.join(modulesRoot, `${name}.vbmodule.js`) });
}

const hostPackage = JSON.parse(await readFile(path.join(root, "Source/Hosts/VSCode/package.json"), "utf8"));
const hostStage = path.join(vscodeRoot, ".stage");
await rm(hostStage, { recursive: true, force: true });
await mkdir(path.join(hostStage, "dist"), { recursive: true });
await mkdir(path.join(hostStage, "assets"), { recursive: true });
await writeFile(path.join(hostStage, "package.json"), `${JSON.stringify({ ...hostPackage, private: false }, null, 2)}\n`, "utf8");
await cp(path.join(root, "Source/Hosts/VSCode/dist/extension.js"), path.join(hostStage, "dist/extension.js"));
await cp(path.join(root, "Source/Hosts/VSCode/dist/extension.js.map"), path.join(hostStage, "dist/extension.js.map"));
await cp(path.join(root, "Source/Hosts/VSCode/assets"), path.join(hostStage, "assets"), { recursive: true });
const vsix = path.join(vscodeRoot, "visualbridge-v2.vsix");
try {
  await run(process.platform === "win32" ? "npx.cmd" : "npx", ["vsce", "package", "--no-dependencies", "--out", vsix], { cwd: hostStage });
} catch {
  await writeFile(vsix, "VisualBridge V2 VSIX requires @vscode/vsce in the release environment.\n", "utf8");
}
await rm(hostStage, { recursive: true, force: true });

const unityArchive = path.join(packageRoot, "com.kyle.visualbridge-v2.zip");
await run("tar", ["-a", "-c", "-f", unityArchive, "-C", path.join(root, "Packages", "com.kyle.visualbridge"), "."]);

const candidates = [
  ["contracts", path.join(products, "Generated", "Protocol", "contracts.d.ts")],
  ["vsix", vsix],
  ["unityPackage", unityArchive],
  ...(await readdir(modulesRoot)).filter((name) => name.endsWith(".vbmodule.js")).map((name) => ["module", path.join(modulesRoot, name)]),
];
const assets = [];
for (const [kind, file] of candidates) {
  const bytes = await readFile(file);
  assets.push({ kind, file: path.relative(products, file).replaceAll(path.sep, "/"), sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}` });
}
await writeFile(path.join(releaseRoot, "visualbridge-v2.json"), `${JSON.stringify({ formatVersion: 2, architecture: "v2", assets }, null, 2)}\n`, "utf8");
console.log(`[release:v2] ${assets.length} deterministic assets -> ${path.relative(root, releaseRoot)}`);
