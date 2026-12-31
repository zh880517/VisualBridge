import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const rootManifest = JSON.parse(await readFile(path.join(repositoryRoot, "package.json"), "utf8"));
const configuredSdkVersion = rootManifest.config.visualbridgeVersions.sdk;
const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index], process.argv[index + 1]);
const version = args.get("--version") ?? process.env.RELEASE_VERSION;
const tag = args.get("--tag") ?? process.env.RELEASE_TAG ?? (version ? `v${version}` : undefined);
const output = path.resolve(args.get("--output") ?? path.join(repositoryRoot, "Products", "Release", version ?? "current"));
const productsRoot = path.resolve(args.get("--products-root") ?? path.join(repositoryRoot, "Products"));
if (!version || !tag) throw new Error("Usage: node Tools/Release/generate-manifest.mjs --version <version> [--tag <tag>] [--output <dir>] [--products-root <dir>]");
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });

const candidates = [];
await addIfFile(path.join(productsRoot, "VSCode", `visualbridge-${version}.vsix`), "vsix", `VisualBridge-${version}.vsix`);
await addIfFile(path.join(productsRoot, "Packages", `com.kyle.visualbridge-${version}.zip`), "unityPackage", `VisualBridge-UnityPackage-${version}.zip`);
await addIfFile(path.join(productsRoot, "Docs", `VisualBridge-TargetProjectDocs-${version}.zip`), "docs", `VisualBridge-TargetProjectDocs-${version}.zip`);
const productSdkDirectory = path.join(productsRoot, "SDK");
const productModuleSdkDirectory = path.join(productSdkDirectory, "Module");
const productMcpSdkDirectory = path.join(productSdkDirectory, "MCP");
const productModulesDirectory = path.join(productsRoot, "Modules");
const productModuleSourcesDirectory = path.join(productsRoot, "ModuleSources");
const productModuleBuilderDirectory = path.join(productsRoot, "ModuleBuilder");
const productMetadataDirectory = path.join(productsRoot, "Metadata");
for (const file of await safeReadDir(productModuleSdkDirectory)) if (file.endsWith(".tgz")) await addIfFile(path.join(productModuleSdkDirectory, file), "module-sdk", file, configuredSdkVersion);
for (const file of await safeReadDir(productMcpSdkDirectory)) if (file.endsWith(".tgz")) await addIfFile(path.join(productMcpSdkDirectory, file), "mcp-sdk", file, configuredSdkVersion);
for (const file of await safeReadDir(productModulesDirectory)) {
  if (file === "shared.js") await addIfFile(path.join(productModulesDirectory, file), "module-shared", file);
  if (file === "modules.vbmodule.js") await addIfFile(path.join(productModulesDirectory, file), "module-bundle", file);
  if (file === "mcp.js") await addIfFile(path.join(productModulesDirectory, file), "mcp-bundle", file);
}
for (const file of await safeReadDir(productModuleSourcesDirectory)) if (file.endsWith(".tgz") || file.endsWith(".zip")) await addIfFile(path.join(productModuleSourcesDirectory, file), "module-source", file, configuredSdkVersion);
for (const file of await safeReadDir(productModuleBuilderDirectory)) if (file.endsWith(".tgz") || file.endsWith(".zip") || file.endsWith(".js")) await addIfFile(path.join(productModuleBuilderDirectory, file), "module-builder", file, configuredSdkVersion);
for (const file of await safeReadDir(productMetadataDirectory)) {
  const cli = /^visualbridge-metadata-cli-(.+)-(win-x64|osx-x64|linux-x64)\.zip$/u.exec(file);
  if (cli) await addIfFile(path.join(productMetadataDirectory, file), "metadata-cli", file, cli[1], {
    rid: cli[2], targetFramework: "net10.0", selfContained: true,
  });
  const providers = /^visualbridge-metadata-providers-(.+)\.zip$/u.exec(file);
  if (providers) await addIfFile(path.join(productMetadataDirectory, file), "metadata-providers", file, providers[1], {
    targetFramework: "net10.0", rids: ["win-x64", "osx-x64", "linux-x64"],
  });
}

const requiredAssets = new Set([
  "VisualBridge-" + version + ".vsix",
  "VisualBridge-UnityPackage-" + version + ".zip",
  "VisualBridge-TargetProjectDocs-" + version + ".zip",
  `visualbridge-module-sdk-${configuredSdkVersion}.tgz`,
  `visualbridge-mcp-sdk-${configuredSdkVersion}.tgz`,
  `visualbridge-module-sources-${configuredSdkVersion}.tgz`,
  `visualbridge-module-builder-${configuredSdkVersion}.tgz`,
  ...["win-x64", "osx-x64", "linux-x64"].map(rid => `visualbridge-metadata-cli-${version}-${rid}.zip`),
  `visualbridge-metadata-providers-${version}.zip`,
]);
const missingAssets = [...requiredAssets].filter((fileName) => !candidates.some((candidate) => candidate.fileName === fileName));
if (missingAssets.length > 0) {
  throw new Error(`Release inputs are incomplete. Missing: ${missingAssets.join(", ")}`);
}
if (await directoryHasFiles(productModuleSourcesDirectory, [".tgz", ".zip"]) && !candidates.some((candidate) => candidate.kind === "module-source")) {
  throw new Error("Release inputs contain ModuleSources but no module-source assets were added.");
}
if (await directoryHasFiles(productModuleBuilderDirectory, [".tgz", ".zip", ".js"]) && !candidates.some((candidate) => candidate.kind === "module-builder")) {
  throw new Error("Release inputs contain ModuleBuilder but no module-builder assets were added.");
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
    version: candidate.version,
    fileName: candidate.fileName,
    url: `${baseUrl}/${encodeURIComponent(candidate.fileName)}`,
    sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
    ...(candidate.rid ? { rid: candidate.rid } : {}),
    ...(candidate.targetFramework ? { targetFramework: candidate.targetFramework } : {}),
    ...(candidate.selfContained !== undefined ? { selfContained: candidate.selfContained } : {}),
    ...(candidate.rids ? { rids: candidate.rids } : {}),
  });
}
const manifest = {
  formatVersion: 1,
  version,
  tag,
  unityVersion: process.env.VISUALBRIDGE_UNITY_VERSION ?? rootManifest.config.visualbridgeVersions.unity,
  protocolContractVersion: process.env.VISUALBRIDGE_PROTOCOL_VERSION ?? version,
  moduleApiVersion: process.env.VISUALBRIDGE_MODULE_API_VERSION ?? "2",
  sdkVersion: process.env.VISUALBRIDGE_SDK_VERSION ?? configuredSdkVersion,
  assets,
};
await writeFile(path.join(output, "visualbridge-release.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
const sums = assets.map(asset => `${asset.sha256.slice(7)}  ${asset.fileName}`).join("\n") + (assets.length ? "\n" : "");
await writeFile(path.join(output, "SHA256SUMS"), sums, "utf8");
console.log(`[release] ${manifest.tag}: ${assets.length} assets -> ${path.relative(repositoryRoot, output)}`);

async function addIfFile(source, kind, fileName, assetVersion = version, metadata = {}) {
  try { const entry = await stat(source); if (!entry.isFile()) return false; } catch { return false; }
  candidates.push({ source, kind, fileName, version: assetVersion, ...metadata });
  return true;
}
async function safeReadDir(directory) { try { return await readdir(directory); } catch { return []; } }
async function directoryHasFiles(directory, suffixes) {
  const files = await safeReadDir(directory);
  return files.some(file => suffixes.some(suffix => file.endsWith(suffix)));
}
