import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import JSZip from "jszip";

export const CLI_TARGET_FRAMEWORK = "net10.0";
export const SUPPORTED_RIDS = Object.freeze(["win-x64", "osx-x64", "linux-x64"]);
export const RID_MATRIX = Object.freeze({
  "win-x64": { os: "windows", architecture: "x64" },
  "osx-x64": { os: "macos", architecture: "x64" },
  "linux-x64": { os: "linux", architecture: "x64" },
});

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const rootManifest = JSON.parse(await readFile(path.join(repositoryRoot, "package.json"), "utf8"));
const sdkVersion = rootManifest.config.visualbridgeVersions.sdk;

export function sha256(bytes) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

export async function hashFile(filePath) {
  return sha256(await readFile(filePath));
}

export function normalizeRid(rid) {
  if (!SUPPORTED_RIDS.includes(rid)) throw new Error(`Unsupported Metadata CLI RID '${rid}'. Supported RIDs: ${SUPPORTED_RIDS.join(", ")}.`);
  return rid;
}

export function assertTargetCompatibility({ cliTargetFramework = CLI_TARGET_FRAMEWORK, providerTargetFramework = CLI_TARGET_FRAMEWORK, providerRids = SUPPORTED_RIDS, rid }) {
  if (cliTargetFramework !== CLI_TARGET_FRAMEWORK) throw new Error(`Metadata CLI target framework '${cliTargetFramework}' is not supported. Expected '${CLI_TARGET_FRAMEWORK}'.`);
  if (providerTargetFramework !== cliTargetFramework) throw new Error(`Provider target framework '${providerTargetFramework}' is incompatible with CLI '${cliTargetFramework}'.`);
  if (!Array.isArray(providerRids) || providerRids.length === 0) throw new Error("Provider must declare at least one supported RID.");
  for (const providerRid of providerRids) normalizeRid(providerRid);
  if (rid !== undefined && !providerRids.includes(normalizeRid(rid))) throw new Error(`Provider does not support CLI RID '${rid}'.`);
  return true;
}

export async function deterministicZip(entries) {
  const zip = new JSZip();
  for (const name of Object.keys(entries).sort((left, right) => left.localeCompare(right))) {
    if (!isSafeArchivePath(name)) throw new Error(`Unsafe archive path '${name}'.`);
    const value = entries[name];
    zip.file(name, value, {
      date: new Date(0),
      createFolders: false,
      compression: "DEFLATE",
      compressionOptions: { level: 9 },
      ...(name.endsWith("/visualbridge-metadata-cli") ? { unixPermissions: 0o755 } : {}),
    });
  }
  return zip.generateAsync({ type: "nodebuffer", platform: "DOS", compression: "DEFLATE", compressionOptions: { level: 9 } });
}

export function isSafeArchivePath(name) {
  const normalized = name.replaceAll("\\", "/");
  return normalized.length > 0 && !normalized.startsWith("/") && !/^[A-Za-z]:\//u.test(normalized) && !normalized.includes(":") && normalized.split("/").every(segment => segment && segment !== "." && segment !== "..");
}

export async function buildMetadataCliAsset({ version = sdkVersion, rid, outputRoot = path.join(repositoryRoot, "Products", "Metadata"), configuration = "Release", projectPath = path.join(repositoryRoot, "Tools", "RuntimeTypeMetadata", "RuntimeTypeMetadata.csproj"), dotnetPath = process.env.DOTNET ?? "dotnet", fixture = false }) {
  normalizeRid(rid);
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "visualbridge-metadata-cli-"));
  try {
    const publishRoot = path.join(temporaryRoot, "publish");
    if (fixture) {
      await mkdir(publishRoot, { recursive: true });
      await writeFile(path.join(publishRoot, executableName(rid)), deterministicFixture(rid), "utf8");
      await writeFile(path.join(publishRoot, "metadata-cli.fixture.json"), JSON.stringify({ targetFramework: CLI_TARGET_FRAMEWORK, rid, selfContained: true, fixture: true }) + "\n", "utf8");
    } else {
      await runCommand(dotnetPath, ["publish", projectPath, "--configuration", configuration, "--runtime", rid, "--self-contained", "true", "-p:PublishSingleFile=true", "-p:PublishTrimmed=false", "-p:DebugType=None", "-p:DebugSymbols=false", "--output", publishRoot], repositoryRoot);
    }
    const abstractionsSource = path.join(repositoryRoot, "Tools", "Metadata", "Abstractions", "bin", configuration, CLI_TARGET_FRAMEWORK, "VisualBridge.Metadata.Abstractions.dll");
    if (!fixture) {
      if (!(await exists(abstractionsSource))) {
        await runCommand(dotnetPath, ["build", path.join(repositoryRoot, "Tools", "Metadata", "Abstractions", "VisualBridge.Metadata.Abstractions.csproj"), "--configuration", configuration, "--no-restore"], repositoryRoot);
      }
      if (!(await exists(abstractionsSource))) throw new Error(`Canonical Metadata Abstractions assembly is missing at '${abstractionsSource}'.`);
      await cp(abstractionsSource, path.join(publishRoot, "VisualBridge.Metadata.Abstractions.dll"));
    } else {
      await writeFile(path.join(publishRoot, "VisualBridge.Metadata.Abstractions.dll"), deterministicFixtureAssembly(), "utf8");
    }
    const abstractionsHash = await hashFile(path.join(publishRoot, "VisualBridge.Metadata.Abstractions.dll"));
    const entries = {};
    for (const name of (await readdir(publishRoot)).sort()) {
      const source = path.join(publishRoot, name);
      const entry = await stat(source);
      if (!entry.isFile()) continue;
      const archiveName = /^VisualBridge\.RuntimeTypeMetadata(?:\.exe)?$/u.test(name) ? executableName(rid) : name;
      entries[`bin/${rid}/${archiveName}`] = await readFile(source);
    }
    entries[`bin/${rid}/metadata-cli.runtime.json`] = JSON.stringify({ targetFramework: CLI_TARGET_FRAMEWORK, rid, selfContained: true, version }, null, 2) + "\n";
    entries[`bin/${rid}/metadata-abstractions.json`] = JSON.stringify({ assemblyName: "VisualBridge.Metadata.Abstractions", assemblyVersion: "1.0.0.0", sha256: abstractionsHash }, null, 2) + "\n";
    const bytes = await deterministicZip(entries);
    const outputPath = path.join(outputRoot, `visualbridge-metadata-cli-${version}-${rid}.zip`);
    await mkdir(outputRoot, { recursive: true });
    await writeFile(outputPath, bytes);
    return { outputPath, fileName: path.basename(outputPath), version, rid, targetFramework: CLI_TARGET_FRAMEWORK, sha256: sha256(bytes), fixture };
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

export async function buildProviderAsset({ version = sdkVersion, outputRoot = path.join(repositoryRoot, "Products", "Metadata"), providerRoot, providerManifest, providerAssembly, abstractionsAssembly, schemaPaths = [], dotnetPath = process.env.DOTNET ?? "dotnet", targetFramework = CLI_TARGET_FRAMEWORK, rids = SUPPORTED_RIDS, fixture = false }) {
  assertTargetCompatibility({ providerTargetFramework: targetFramework, providerRids: rids });
  const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "visualbridge-metadata-provider-"));
  try {
    const packageRoot = path.join(temporaryRoot, "package");
    await mkdir(packageRoot, { recursive: true });
    const providerBinary = path.join(packageRoot, "providers", "VisualBridge.Metadata.Registry.dll");
    await mkdir(path.dirname(providerBinary), { recursive: true });
    if (providerAssembly && await exists(providerAssembly)) await cp(providerAssembly, providerBinary);
    else if (fixture) await writeFile(providerBinary, deterministicFixtureAssembly(), "utf8");
    else throw new Error(`Provider assembly is missing at '${providerAssembly ?? "<unspecified>"}'.`);
    const outputAssembly = path.join(repositoryRoot, "Tools", "Metadata", "Output", "bin", "Release", CLI_TARGET_FRAMEWORK, "VisualBridge.Metadata.Output.dll");
    if (fixture) await writeFile(path.join(packageRoot, "providers", "VisualBridge.Metadata.Output.dll"), deterministicFixtureAssembly(), "utf8");
    else if (await exists(outputAssembly)) await cp(outputAssembly, path.join(packageRoot, "providers", "VisualBridge.Metadata.Output.dll"));
    else throw new Error(`Metadata Output assembly is missing at '${outputAssembly}'.`);
    const providerHash = await hashFile(providerBinary);
    const descriptors = providerManifest ? [providerManifest] : builtInProviderManifests(version, providerHash);
    const descriptor = descriptors[0];
    const descriptorBytes = Buffer.from(JSON.stringify(descriptor, null, 2) + "\n", "utf8");
    await writeFile(path.join(packageRoot, "metadata-provider.json"), descriptorBytes);
    for (const item of descriptors) {
      const providerDirectory = path.join(packageRoot, "providers", item.providerId);
      await mkdir(providerDirectory, { recursive: true });
      await writeFile(path.join(providerDirectory, "metadata-provider.json"), Buffer.from(JSON.stringify(item, null, 2) + "\n", "utf8"));
    }
    const compatibility = { formatVersion: 1, targetFramework, rids: [...rids].sort(), frameworkDependent: true, metadataApiVersion: "1.0.0", providers: descriptors.map(item => item.providerId).sort() };
    await writeFile(path.join(packageRoot, "metadata-provider.compatibility.json"), JSON.stringify(compatibility, null, 2) + "\n", "utf8");
    const canonicalAbstractions = abstractionsAssembly ?? path.join(repositoryRoot, "Tools", "Metadata", "Abstractions", "bin", "Release", CLI_TARGET_FRAMEWORK, "VisualBridge.Metadata.Abstractions.dll");
    if (fixture) {
      await mkdir(path.join(packageRoot, "abstractions"), { recursive: true });
      await writeFile(path.join(packageRoot, "abstractions", "VisualBridge.Metadata.Abstractions.dll"), deterministicFixtureAssembly(), "utf8");
    } else {
      if (!(await exists(canonicalAbstractions)))
        await runCommand(dotnetPath, ["build", path.join(repositoryRoot, "Tools", "Metadata", "Abstractions", "VisualBridge.Metadata.Abstractions.csproj"), "--configuration", "Release", "--no-restore"], repositoryRoot);
      if (!(await exists(canonicalAbstractions))) throw new Error(`Canonical Metadata Abstractions assembly is missing at '${canonicalAbstractions}'.`);
      await mkdir(path.join(packageRoot, "abstractions"), { recursive: true });
      await cp(canonicalAbstractions, path.join(packageRoot, "abstractions", "VisualBridge.Metadata.Abstractions.dll"));
    }
    await writeFile(path.join(packageRoot, "abstractions", "metadata-abstractions.json"), JSON.stringify({ assemblyName: "VisualBridge.Metadata.Abstractions", assemblyVersion: "1.0.0.0", sha256: await hashFile(path.join(packageRoot, "abstractions", "VisualBridge.Metadata.Abstractions.dll")) }, null, 2) + "\n");
    const schemaList = schemaPaths.length > 0 ? schemaPaths : [
      path.join(repositoryRoot, "Source", "Contracts", "Schema", "visualbridge-metadata-provider.schema.json"),
      path.join(repositoryRoot, "Source", "Contracts", "Schema", "visualbridge-metadata-source.schema.json"),
      path.join(repositoryRoot, "Source", "Contracts", "Schema", "visualbridge-type-metadata.schema.json"),
    ];
    for (const schemaPath of schemaList) {
      if (!(await exists(schemaPath))) throw new Error(`Provider schema is missing at '${schemaPath}'.`);
      await mkdir(path.join(packageRoot, "schemas"), { recursive: true });
      await cp(schemaPath, path.join(packageRoot, "schemas", path.basename(schemaPath)));
    }
    const entries = {};
    await collectFiles(packageRoot, packageRoot, entries);
    const bytes = await deterministicZip(entries);
    const outputPath = path.join(outputRoot, `visualbridge-metadata-providers-${version}.zip`);
    await mkdir(outputRoot, { recursive: true });
    await writeFile(outputPath, bytes);
    return { outputPath, fileName: path.basename(outputPath), version, targetFramework, rids: [...rids].sort(), providerId: descriptors.map(item => item.providerId), sha256: sha256(bytes), abstractionsSha256: await hashFile(path.join(packageRoot, "abstractions", "VisualBridge.Metadata.Abstractions.dll")) };
  } finally {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

export function defaultProviderManifest() {
  return {
    formatVersion: 1,
    providerId: "visualbridge.metadata",
    moduleId: "visualbridge.metadata",
    entryAssembly: "VisualBridge.Metadata.Registry.dll",
    entryType: "VisualBridge.Metadata.Registry.StructuredMetadataProvider",
    assemblySha256: "sha256:" + "0".repeat(64),
    metadataApiVersion: "1.0.0",
    providerVersion: "1.0.0",
    attributeTypeNames: [],
    formats: [{ formatId: "visualbridge.metadata", formatVersion: 1, schemaId: "https://visualbridge.dev/schema/visualbridge-metadata-provider.schema.json" }],
  };
}

function builtInProviderManifests(_version, assemblySha256) {
  const common = { formatVersion: 1, entryAssembly: "VisualBridge.Metadata.Registry.dll", assemblySha256, metadataApiVersion: "1.0.0", providerVersion: "1.0.0" };
  return [
    { ...common, providerId: "visualbridge.structured", moduleId: "visualbridge.structured", entryType: "VisualBridge.Metadata.Registry.StructuredMetadataProvider", attributeTypeNames: ["VisualBridge.Runtime.VisualBridgeStructuredCatalogAttribute", "VisualBridge.Runtime.VisualBridgeStructuredConfigAttribute"], formats: [{ formatId: "visualbridge.structured.catalog", formatVersion: 1, schemaId: "https://visualbridge.dev/schema/visualbridge-structured-catalog.schema.json" }] },
    { ...common, providerId: "visualbridge.entity", moduleId: "visualbridge.entity", entryType: "VisualBridge.Metadata.Registry.EntityMetadataProvider", attributeTypeNames: ["VisualBridge.Runtime.VisualBridgeEntityCatalogAttribute", "VisualBridge.Runtime.VisualBridgeEntityComponentGroupAttribute", "VisualBridge.Runtime.VisualBridgeEntityTypeAttribute", "VisualBridge.Runtime.VisualBridgeEntityComponentAttribute", "VisualBridge.Runtime.VisualBridgeFieldAttribute", "VisualBridge.Runtime.VisualBridgeReferenceAttribute"], formats: [{ formatId: "visualbridge.entity.catalog", formatVersion: 1, schemaId: "https://visualbridge.dev/schema/visualbridge-entity-catalog.schema.json" }] },
    { ...common, providerId: "visualbridge.graph", moduleId: "visualbridge.graph", entryType: "VisualBridge.Metadata.Registry.GraphMetadataProvider", attributeTypeNames: ["VisualBridge.Runtime.VisualBridgeGraphCatalogAttribute", "VisualBridge.Runtime.VisualBridgeGraphDataTypeAttribute", "VisualBridge.Runtime.VisualBridgeGraphTypeAttribute", "VisualBridge.Runtime.VisualBridgeNodeTypeAttribute", "VisualBridge.Runtime.VisualBridgePortAttribute", "VisualBridge.Runtime.VisualBridgeDynamicPortGroupAttribute", "VisualBridge.Runtime.VisualBridgeFieldAttribute", "VisualBridge.Runtime.VisualBridgeReferenceAttribute", "VisualBridge.Runtime.VisualBridgeGraphNodeConstraintAttribute", "VisualBridge.Runtime.VisualBridgeGraphInitialNodeAttribute"], formats: [{ formatId: "visualbridge.graph.catalog", formatVersion: 4, schemaId: "https://visualbridge.dev/schema/visualbridge-graph-catalog.schema.json" }] },
    { ...common, providerId: "visualbridge.table", moduleId: "visualbridge.table", entryType: "VisualBridge.Metadata.Registry.TableMetadataProvider", attributeTypeNames: ["VisualBridge.Runtime.VisualBridgeTableCatalogAttribute", "VisualBridge.Runtime.VisualBridgeTableTypeAttribute", "VisualBridge.Runtime.VisualBridgeTableColumnAttribute", "VisualBridge.Runtime.VisualBridgeFieldAttribute", "VisualBridge.Runtime.VisualBridgeReferenceAttribute"], formats: [{ formatId: "visualbridge.table.catalog", formatVersion: 1, schemaId: "https://visualbridge.dev/schema/visualbridge-table-catalog.schema.json" }] },
  ];
}

export async function buildMetadataReleaseAssets({ version = rootManifest.version, outputRoot = path.join(repositoryRoot, "Products", "Release", version), rids = SUPPORTED_RIDS, fixture = false, dotnetPath = process.env.DOTNET ?? "dotnet" } = {}) {
  await mkdir(outputRoot, { recursive: true });
  for (const rid of rids) await rm(path.join(outputRoot, `visualbridge-metadata-cli-${version}-${rid}.zip`), { force: true });
  await rm(path.join(outputRoot, `visualbridge-metadata-providers-${version}.zip`), { force: true });
  const metadataOutput = path.join(outputRoot, ".metadata-staging");
  await rm(metadataOutput, { recursive: true, force: true });
  await mkdir(metadataOutput, { recursive: true });
  const cliAssets = [];
  for (const rid of rids) cliAssets.push(await buildMetadataCliAsset({ version, rid, outputRoot: metadataOutput, fixture, dotnetPath }));
  const providerAssembly = path.join(repositoryRoot, "Tools", "Metadata", "Registry", "bin", "Release", CLI_TARGET_FRAMEWORK, "VisualBridge.Metadata.Registry.dll");
  if (!fixture && !(await exists(providerAssembly))) await runCommand(dotnetPath, ["build", path.join(repositoryRoot, "Tools", "Metadata", "Registry", "VisualBridge.Metadata.Registry.csproj"), "--configuration", "Release", "--no-restore"], repositoryRoot);
  const providerAsset = await buildProviderAsset({ version, outputRoot: metadataOutput, providerAssembly, fixture, dotnetPath });
  const assets = [...cliAssets, providerAsset];
  for (const asset of assets) {
    await cp(asset.outputPath, path.join(outputRoot, asset.fileName));
    await rm(asset.outputPath, { force: true });
  }
  await rm(metadataOutput, { recursive: true, force: true });
  return assets.map(asset => ({ ...asset, outputPath: path.join(outputRoot, asset.fileName) }));
}

function executableName(rid) { return rid === "win-x64" ? "visualbridge-metadata-cli.exe" : "visualbridge-metadata-cli"; }
function deterministicFixture(rid) { return `#!/usr/bin/env node\n// VisualBridge deterministic fixture for ${rid}\n`; }
function deterministicFixtureAssembly() { return "VisualBridge.Metadata.Abstractions fixture\n"; }
async function collectFiles(root, directory, entries) {
  for (const name of (await readdir(directory)).sort()) {
    const absolute = path.join(directory, name);
    const entry = await stat(absolute);
    if (entry.isDirectory()) await collectFiles(root, absolute, entries);
    else entries[path.relative(root, absolute).replaceAll(path.sep, "/")] = await readFile(absolute);
  }
}
async function exists(filePath) { try { await stat(filePath); return true; } catch { return false; } }
async function runCommand(command, args, cwd) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit", shell: false, windowsHide: true });
    child.once("error", reject);
    child.once("exit", (code, signal) => code === 0 ? resolve() : reject(new Error(`${command} failed with ${signal ?? `exit code ${code}`}.`)));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const options = new Map();
  for (let index = 2; index < process.argv.length; index += 2) options.set(process.argv[index], process.argv[index + 1]);
  const rids = (options.get("--rids") ?? SUPPORTED_RIDS.join(",")).split(",").map(normalizeRid);
  const assets = await buildMetadataReleaseAssets({ version: options.get("--version") ?? rootManifest.version, outputRoot: options.get("--output") ?? path.join(repositoryRoot, "Products", "Release", options.get("--version") ?? rootManifest.version), rids, fixture: process.argv.includes("--fixture") });
  console.log(JSON.stringify(assets, null, 2));
}
