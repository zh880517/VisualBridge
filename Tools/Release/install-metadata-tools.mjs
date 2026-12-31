import { chmod, cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import JSZip from "jszip";
import { CLI_TARGET_FRAMEWORK, SUPPORTED_RIDS, normalizeRid, sha256, isSafeArchivePath, hashFile } from "./metadata-release.mjs";

export async function verifyReleaseManifest(releaseRoot, { requiredKinds = ["metadata-cli", "metadata-providers"] } = {}) {
  const manifestPath = path.join(releaseRoot, "visualbridge-release.json");
  const sumsPath = path.join(releaseRoot, "SHA256SUMS");
  const manifestBytes = await readFile(manifestPath);
  const manifest = JSON.parse(manifestBytes.toString("utf8"));
  if (manifest.formatVersion !== 1 || typeof manifest.version !== "string" || !Array.isArray(manifest.assets)) throw new Error("Release Manifest formatVersion/assets are invalid.");
  const sums = parseSums(await readFile(sumsPath, "utf8"));
  const seen = new Set();
  for (const asset of manifest.assets) {
    if (!asset || typeof asset.fileName !== "string" || !isSafeArchivePath(asset.fileName) || asset.fileName.includes("/") || typeof asset.kind !== "string" || !/^sha256:[a-f0-9]{64}$/u.test(asset.sha256 ?? "")) throw new Error("Release Manifest contains an invalid asset record.");
    if (seen.has(asset.fileName)) throw new Error(`Release Manifest contains duplicate asset '${asset.fileName}'.`);
    seen.add(asset.fileName);
    const filePath = path.join(releaseRoot, asset.fileName);
    if (!(await exists(filePath))) throw new Error(`Release asset '${asset.fileName}' is missing.`);
    const actual = await hashFile(filePath);
    if (actual !== asset.sha256) throw new Error(`Release asset '${asset.fileName}' SHA-256 mismatch. Expected ${asset.sha256}, got ${actual}.`);
    if (sums.get(asset.fileName) !== asset.sha256.slice(7)) throw new Error(`SHA256SUMS entry for '${asset.fileName}' does not match the Release Manifest.`);
  }
  for (const kind of requiredKinds) if (!manifest.assets.some(asset => asset.kind === kind)) throw new Error(`Release Manifest is missing required asset kind '${kind}'.`);
  if (sums.size !== seen.size) throw new Error("SHA256SUMS contains an asset that is not listed in the Release Manifest.");
  return { manifest, sums, manifestBytes };
}

export async function installMetadataTools({ releaseRoot, targetProject, rid = currentRid(), verify = true } = {}) {
  if (!releaseRoot || !targetProject) throw new Error("releaseRoot and targetProject are required.");
  normalizeRid(rid);
  const releaseDirectory = path.resolve(releaseRoot);
  const targetRoot = path.resolve(targetProject);
  const verified = verify ? await verifyReleaseManifest(releaseDirectory) : { manifest: JSON.parse(await readFile(path.join(releaseDirectory, "visualbridge-release.json"), "utf8")), manifestBytes: await readFile(path.join(releaseDirectory, "visualbridge-release.json")) };
  const { manifest, manifestBytes } = verified;
  const cliAsset = selectCliAsset(manifest.assets, rid);
  const providerAsset = selectAsset(manifest.assets, "metadata-providers");
  assertToolAssetVersions(manifest, cliAsset, providerAsset);
  const stagingRoot = await mkdtemp(path.join(os.tmpdir(), "visualbridge-metadata-install-"));
  const visualBridgeRoot = path.join(targetRoot, "VisualBridge");
  const stagedVisualBridge = path.join(stagingRoot, "VisualBridge");
  const toolsRoot = path.join(stagedVisualBridge, "Tools", "Metadata");
  try {
    await mkdir(toolsRoot, { recursive: true });
    await extractZip(await readFile(path.join(releaseDirectory, cliAsset.fileName)), toolsRoot);
    const providerTemp = path.join(stagingRoot, "providers-package");
    await mkdir(providerTemp, { recursive: true });
    await extractZip(await readFile(path.join(releaseDirectory, providerAsset.fileName)), providerTemp);
    const cliRuntime = await readZipJson(await readFile(path.join(releaseDirectory, cliAsset.fileName)), `bin/${rid}/metadata-cli.runtime.json`);
    const cliAbstractions = await readZipJson(await readFile(path.join(releaseDirectory, cliAsset.fileName)), `bin/${rid}/metadata-abstractions.json`);
    const providerCompatibility = await readZipJson(await readFile(path.join(releaseDirectory, providerAsset.fileName)), "metadata-provider.compatibility.json");
    const providerAbstractions = await readZipJson(await readFile(path.join(releaseDirectory, providerAsset.fileName)), "abstractions/metadata-abstractions.json");
    if (cliRuntime.targetFramework !== CLI_TARGET_FRAMEWORK || cliRuntime.rid !== rid || cliRuntime.selfContained !== true)
      throw new Error(`Metadata CLI asset '${cliAsset.fileName}' does not match the ${rid}/${CLI_TARGET_FRAMEWORK} self-contained matrix.`);
    if (providerCompatibility.targetFramework !== cliRuntime.targetFramework || !Array.isArray(providerCompatibility.rids) || !providerCompatibility.rids.includes(rid) || typeof providerCompatibility.frameworkDependent !== "boolean")
      throw new Error(`Metadata Provider package is incompatible with CLI RID '${rid}' or target framework '${cliRuntime.targetFramework}'.`);
    if (cliAbstractions.assemblyName !== providerAbstractions.assemblyName || cliAbstractions.assemblyVersion !== providerAbstractions.assemblyVersion || cliAbstractions.sha256 !== providerAbstractions.sha256)
      throw new Error("Metadata Abstractions assembly identity, version or bytes differ between the CLI and Provider package.");
    const executable = path.join(toolsRoot, "bin", rid, rid === "win-x64" ? "visualbridge-metadata-cli.exe" : "visualbridge-metadata-cli");
    if (!(await exists(executable))) throw new Error(`Metadata CLI archive is missing its ${rid} executable.`);
    const canonicalSource = path.join(providerTemp, "abstractions", "VisualBridge.Metadata.Abstractions.dll");
    const canonicalDestination = path.join(toolsRoot, "bin", rid, "VisualBridge.Metadata.Abstractions.dll");
    if (!(await exists(canonicalSource))) throw new Error("Provider package does not contain Metadata Abstractions canonical copy.");
    if (await exists(canonicalDestination)) {
      if ((await hashFile(canonicalDestination)) !== (await hashFile(canonicalSource))) throw new Error("Provider Abstractions assembly conflicts with the CLI canonical copy.");
    } else {
      await mkdir(path.dirname(canonicalDestination), { recursive: true });
      await cp(canonicalSource, canonicalDestination);
    }
    await copyProviderFiles(providerTemp, path.join(toolsRoot, "providers"));
    const moduleSourceAsset = manifest.assets.find(asset => asset.kind === "module-source");
    const builderAsset = manifest.assets.find(asset => asset.kind === "module-builder");
    const sdkAssets = manifest.assets.filter(asset => asset.kind === "module-sdk" || asset.kind === "mcp-sdk");
    if (moduleSourceAsset) await extractModuleSource(path.join(releaseDirectory, moduleSourceAsset.fileName), stagedVisualBridge);
    if (builderAsset) await cp(path.join(releaseDirectory, builderAsset.fileName), path.join(toolsRoot, builderAsset.fileName));
    for (const asset of sdkAssets) await cp(path.join(releaseDirectory, asset.fileName), path.join(toolsRoot, asset.fileName));
    for (const relative of ["entries", "Meta/types", "Generated/Meta/modules"]) await mkdir(path.join(stagedVisualBridge, relative), { recursive: true });
    const toolsManifest = await createToolsManifest({ manifest, manifestBytes, cliAsset, providerAsset, rid, releaseDirectory });
    await writeFile(path.join(toolsRoot, "visualbridge-metadata-tools-manifest.json"), JSON.stringify(toolsManifest, null, 2) + "\n", "utf8");
    await commitDirectories(stagedVisualBridge, visualBridgeRoot, ["Tools/Metadata", "Source", "entries"]);
    await mkdir(path.join(visualBridgeRoot, "Meta", "types"), { recursive: true });
    await mkdir(path.join(visualBridgeRoot, "Generated", "Meta", "modules"), { recursive: true });
    return { targetRoot, visualBridgeRoot, toolsManifest, rid };
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }
}

export async function createToolsManifest({ manifest, manifestBytes, cliAsset, providerAsset, rid, releaseDirectory }) {
  const providerBytes = await readFile(path.join(releaseDirectory, providerAsset.fileName));
  const providerZip = await JSZip.loadAsync(providerBytes);
  const providerDescriptors = [];
  const schemas = [];
  for (const name of Object.keys(providerZip.files).sort()) {
    const entry = providerZip.files[name];
    if (entry.dir) continue;
    if (name.startsWith("providers/") && name.endsWith("/metadata-provider.json")) {
      const descriptor = JSON.parse(await entry.async("string"));
      providerDescriptors.push({
        providerId: descriptor.providerId,
        moduleId: descriptor.moduleId,
        version: descriptor.providerVersion,
        metadataApiVersion: descriptor.metadataApiVersion,
        assemblySha256: descriptor.assemblySha256,
        formats: descriptor.formats,
        package: providerAsset.fileName,
        packageSha256: providerAsset.sha256,
        targetFramework: CLI_TARGET_FRAMEWORK,
        rids: SUPPORTED_RIDS,
        frameworkDependent: true,
      });
    }
    if (name.startsWith("schemas/") && name.endsWith(".json")) {
      const bytes = await entry.async("nodebuffer");
      const schema = JSON.parse(bytes.toString("utf8"));
      schemas.push({ id: schema.$id ?? name, version: 1, sha256: sha256(bytes) });
    }
  }
  return {
    formatVersion: 1,
    releaseVersion: manifest.version,
    metadataCli: { version: cliAsset.version ?? manifest.version, rid, targetFramework: CLI_TARGET_FRAMEWORK, sha256: cliAsset.sha256 },
    moduleBuilder: assetLock(manifest.assets.find(asset => asset.kind === "module-builder")),
    moduleSources: assetLock(manifest.assets.find(asset => asset.kind === "module-source")),
    moduleSdk: assetLock(manifest.assets.find(asset => asset.kind === "module-sdk")),
    mcpSdk: assetLock(manifest.assets.find(asset => asset.kind === "mcp-sdk")),
    protocolContractVersion: manifest.protocolContractVersion,
    providers: providerDescriptors.length > 0 ? providerDescriptors : [{ package: providerAsset.fileName, sha256: sha256(providerBytes), targetFramework: CLI_TARGET_FRAMEWORK, rids: SUPPORTED_RIDS }],
    schemas,
    releaseManifestSha256: sha256(manifestBytes),
  };
}

function assetLock(asset) { return asset ? { fileName: asset.fileName, version: asset.version, sha256: asset.sha256 } : undefined; }
function selectCliAsset(assets, rid) {
  const matches = assets.filter(asset => asset.kind === "metadata-cli" && asset.fileName.endsWith(`-${rid}.zip`));
  if (matches.length !== 1) throw new Error(`Release Manifest must contain exactly one Metadata CLI asset for RID '${rid}'.`);
  return matches[0];
}
function selectAsset(assets, kind) {
  const matches = assets.filter(asset => asset.kind === kind);
  if (matches.length !== 1) throw new Error(`Release Manifest must contain exactly one '${kind}' asset.`);
  return matches[0];
}
function assertToolAssetVersions(manifest, cliAsset, providerAsset) {
  if (cliAsset.version !== manifest.version || providerAsset.version !== manifest.version)
    throw new Error("Metadata CLI and Provider package must use the Release version.");
  const sdkVersion = manifest.sdkVersion;
  for (const asset of manifest.assets.filter(item => ["module-builder", "module-source", "module-sdk", "mcp-sdk"].includes(item.kind))) {
    if (sdkVersion && asset.version !== sdkVersion) throw new Error(`Tool asset '${asset.fileName}' does not match Release SDK version '${sdkVersion}'.`);
  }
}
async function copyProviderFiles(source, destination) {
  await mkdir(destination, { recursive: true });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    if (entry.name === "abstractions") continue;
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name === "providers" ? "" : entry.name);
    if (entry.isDirectory()) await cp(from, to, { recursive: true });
    else await cp(from, to);
  }
}
async function extractZip(bytes, destination) {
  const zip = await JSZip.loadAsync(bytes);
  for (const name of Object.keys(zip.files).sort()) {
    if (!isSafeArchivePath(name)) throw new Error(`Unsafe zip entry '${name}'.`);
    const entry = zip.files[name];
    const output = path.join(destination, name.replaceAll("/", path.sep));
    if (entry.dir) await mkdir(output, { recursive: true });
    else {
      await mkdir(path.dirname(output), { recursive: true });
      await writeFile(output, await entry.async("nodebuffer"));
      if (process.platform !== "win32" && /(?:^|[\\/])visualbridge-metadata-cli$/u.test(name)) await chmod(output, 0o755);
    }
  }
}
async function extractModuleSource(archivePath, destination) {
  const bytes = await readFile(archivePath);
  const raw = await gunzip(bytes);
  let offset = 0;
  while (offset + 512 <= raw.length) {
    const header = raw.subarray(offset, offset + 512); offset += 512;
    if (header.every(byte => byte === 0)) break;
    const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/u, "");
    const size = Number.parseInt(header.subarray(124, 136).toString("ascii").trim() || "0", 8);
    if (!isSafeArchivePath(name)) throw new Error(`Unsafe module source archive path '${name}'.`);
    const relative = name.startsWith("package/") ? name.slice("package/".length) : name;
    if (relative) {
      const entryRelative = relative.startsWith("Tools/ModulePackaging/entries/") ? `entries/${relative.slice("Tools/ModulePackaging/entries/".length)}` : relative;
      const target = path.join(destination, entryRelative.replaceAll("/", path.sep));
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, raw.subarray(offset, offset + size));
    }
    offset += Math.ceil(size / 512) * 512;
  }
}
async function readZipJson(bytes, name) {
  const zip = await JSZip.loadAsync(bytes);
  const entry = zip.files[name];
  if (!entry || entry.dir) throw new Error(`Archive is missing '${name}'.`);
  return JSON.parse(await entry.async("string"));
}
async function gunzip(bytes) { const { gunzipSync } = await import("node:zlib"); return gunzipSync(bytes); }
async function commitDirectories(stagedRoot, destinationRoot, relatives) {
  await mkdir(destinationRoot, { recursive: true });
  const backupRoot = await mkdtemp(path.join(os.tmpdir(), "visualbridge-metadata-backup-"));
  const moved = [];
  try {
    for (const relative of relatives) {
      const staged = path.join(stagedRoot, relative);
      if (!(await exists(staged))) continue;
      const target = path.join(destinationRoot, relative);
      const backup = path.join(backupRoot, relative);
      if (await exists(target)) { await mkdir(path.dirname(backup), { recursive: true }); await rename(target, backup); }
      await mkdir(path.dirname(target), { recursive: true });
      await rename(staged, target);
      moved.push({ target, backup });
    }
  } catch (error) {
    for (const item of moved.reverse()) { await rm(item.target, { recursive: true, force: true }); if (await exists(item.backup)) { await mkdir(path.dirname(item.target), { recursive: true }); await rename(item.backup, item.target); } }
    throw error;
  } finally { await rm(backupRoot, { recursive: true, force: true }); }
}
function parseSums(text) {
  const result = new Map();
  for (const line of text.split(/\r?\n/u).filter(Boolean)) {
    const match = /^(?<hash>[a-f0-9]{64})\s+(?<file>.+)$/u.exec(line);
    if (!match || !isSafeArchivePath(match.groups.file) || match.groups.file.includes("/")) throw new Error(`Invalid SHA256SUMS line '${line}'.`);
    if (result.has(match.groups.file)) throw new Error(`SHA256SUMS contains duplicate '${match.groups.file}'.`);
    result.set(match.groups.file, match.groups.hash);
  }
  return result;
}
function currentRid() { return process.platform === "win32" ? "win-x64" : process.platform === "darwin" ? "osx-x64" : "linux-x64"; }
async function exists(filePath) { try { await stat(filePath); return true; } catch { return false; } }

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = new Map();
  for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index], process.argv[index + 1]);
  const result = await installMetadataTools({ releaseRoot: args.get("--release"), targetProject: args.get("--target"), rid: args.get("--rid") ?? currentRid() });
  console.log(JSON.stringify(result, null, 2));
}
