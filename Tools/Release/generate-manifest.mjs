import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const rootManifest = JSON.parse(await readFile(path.join(repositoryRoot, "package.json"), "utf8"));
const sdkManifest = JSON.parse(await readFile(path.join(repositoryRoot, "Extensions", "Sdk", "package.json"), "utf8"));
const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index], process.argv[index + 1]);
const version = args.get("--version") ?? process.env.RELEASE_VERSION;
const tag = args.get("--tag") ?? process.env.RELEASE_TAG ?? (version ? `v${version}` : undefined);
const output = path.resolve(args.get("--output") ?? path.join(repositoryRoot, "Products", version ?? "current"));
if (!version || !tag) throw new Error("Usage: node Tools/Release/generate-manifest.mjs --version <version> [--tag <tag>] [--output <dir>]");
await mkdir(output, { recursive: true });

const candidates = [];
await addIfFile(path.join(repositoryRoot, "Products", "VSCode", `visualbridge-${version}.vsix`), "vsix", `VisualBridge-${version}.vsix`);
await addIfFile(path.join(repositoryRoot, "Products", "Packages", `com.kyle.visualbridge-${version}.zip`), "unityPackage", `VisualBridge-UnityPackage-${version}.zip`);
const productRoot = path.join(repositoryRoot, "Products", "Extensions");
const productSdkDirectory = path.join(productRoot, "Sdk");
const productModulesDirectory = path.join(productRoot, "Modules");
for (const file of await safeReadDir(productSdkDirectory)) if (file.endsWith(".tgz")) await addIfFile(path.join(productSdkDirectory, file), "sdk", file);
for (const file of await safeReadDir(productModulesDirectory)) if (file.endsWith(".vbmodule.js")) await addIfFile(path.join(productModulesDirectory, file), "module", file);
await addIfFile(path.join(repositoryRoot, "Products", `VisualBridge-Extensions-${version}.zip`), "tools", `VisualBridge-Extensions-${version}.zip`);

const requiredAssets = new Set([
  "VisualBridge-" + version + ".vsix",
  "VisualBridge-UnityPackage-" + version + ".zip",
  `visualbridge-module-sdk-${sdkManifest.version}.tgz`,
  "entity.vbmodule.js",
  "graph.vbmodule.js",
  "structured.vbmodule.js",
  "table.vbmodule.js",
]);
const missingAssets = [...requiredAssets].filter((fileName) => !candidates.some((candidate) => candidate.fileName === fileName));
if (missingAssets.length > 0) {
  throw new Error(`Release inputs are incomplete. Missing: ${missingAssets.join(", ")}`);
}

const baseUrl = `https://github.com/zh880517/VisualBridge/releases/download/${tag}`;
const assets = [];
for (const candidate of candidates) {
  const target = path.join(output, candidate.fileName);
  await writeFile(target, await readFile(candidate.source));
  const bytes = await readFile(target);
  assets.push({
    kind: candidate.kind,
    id: candidate.fileName,
    version,
    fileName: candidate.fileName,
    url: `${baseUrl}/${encodeURIComponent(candidate.fileName)}`,
    sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
  });
}
const manifest = {
  formatVersion: 1,
  version,
  tag,
  unityVersion: process.env.VISUALBRIDGE_UNITY_VERSION ?? rootManifest.config.visualbridgeVersions.unity,
  protocolContractVersion: process.env.VISUALBRIDGE_PROTOCOL_VERSION ?? version,
  moduleApiVersion: process.env.VISUALBRIDGE_MODULE_API_VERSION ?? version,
  sdkVersion: process.env.VISUALBRIDGE_SDK_VERSION ?? version,
  assets,
};
await writeFile(path.join(output, "visualbridge-release.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
const sums = assets.map(asset => `${asset.sha256.slice(7)}  ${asset.fileName}`).join("\n") + (assets.length ? "\n" : "");
await writeFile(path.join(output, "SHA256SUMS"), sums, "utf8");
console.log(`[release] ${manifest.tag}: ${assets.length} assets -> ${path.relative(repositoryRoot, output)}`);

async function addIfFile(source, kind, fileName) {
  try { const entry = await stat(source); if (!entry.isFile()) return false; } catch { return false; }
  candidates.push({ source, kind, fileName });
  return true;
}
async function safeReadDir(directory) { try { return await readdir(directory); } catch { return []; } }
