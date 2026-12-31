import { spawnSync } from "node:child_process";
import { access, constants } from "node:fs/promises";
import path from "node:path";

const TYPE_METADATA_SCHEMA = "https://visualbridge.dev/schema/visualbridge-type-metadata.schema.json";
const CATALOG_SCHEMAS = new Map([
  [".vbstructuredcatalog", "https://visualbridge.dev/schema/visualbridge-structured-catalog.schema.json"],
  [".vbentitycatalog", "https://visualbridge.dev/schema/visualbridge-entity-catalog.schema.json"],
  [".vbgraphcatalog", "https://visualbridge.dev/schema/visualbridge-graph-catalog.schema.json"],
  [".vbtablecatalog", "https://visualbridge.dev/schema/visualbridge-table-catalog.schema.json"],
]);

export async function findMetadataManifest(sourceRoot, explicitPath) {
  if (explicitPath) return resolvePath(explicitPath, sourceRoot);
  const candidates = [
    path.join(sourceRoot, "Config", "VisualBridge.metadata.json"),
    path.join(path.dirname(sourceRoot), "Config", "VisualBridge.metadata.json"),
  ];
  for (const candidate of candidates) if (await fileExists(candidate)) return candidate;
  return undefined;
}

export async function runMetadata({ sourceRoot, repositoryRoot, manifestPath, cliPath, checkOnly }) {
  const resolvedManifest = resolvePath(manifestPath, sourceRoot);
  if (!(await fileExists(resolvedManifest))) throw new Error(`Metadata manifest is missing: ${resolvedManifest}`);
  const resolvedCli = cliPath ?? process.env.VISUALBRIDGE_METADATA_CLI ?? process.env.VISUALBRIDGE_METADATA_PROJECT
    ?? path.join(repositoryRoot, "Tools", "RuntimeTypeMetadata", "RuntimeTypeMetadata.csproj");
  const invocation = resolveInvocation(resolvedCli, sourceRoot);
  const command = checkOnly ? "check" : "generate";
  const result = spawnSync(invocation.command, [...invocation.args, "metadata", command, "--manifest", resolvedManifest], {
    cwd: sourceRoot,
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.error) throw new Error(`Metadata CLI failed to start: ${result.error.message}`);
  const payload = parsePayload(result.stdout, result.stderr);
  if (result.status !== 0) {
    const diagnostics = Array.isArray(payload?.diagnostics) ? payload.diagnostics.map(diagnostic => diagnostic.message ?? diagnostic.code).join("; ") : "";
    throw new Error(`Metadata ${command} failed with exit code ${result.status}${diagnostics ? `: ${diagnostics}` : ""}`);
  }
  if (!payload || typeof payload !== "object") throw new Error("Metadata CLI did not return a structured JSON result.");
  return summarizeMetadata(payload, sourceRoot, resolvedManifest, invocation.descriptor);
}

function resolveInvocation(value, baseDirectory) {
  const input = path.isAbsolute(value) || value.includes("/") || value.includes("\\") || /\.(?:csproj|dll|m?js)$/iu.test(value)
    ? resolvePath(value, baseDirectory)
    : value;
  const lower = input.toLowerCase();
  if (lower.endsWith(".csproj")) return {
    command: "dotnet",
    args: ["run", "--project", input, "--configuration", "Release", "--no-restore", "--"],
    descriptor: { runtime: "dotnet", project: input },
  };
  if (lower.endsWith(".dll")) return {
    command: "dotnet",
    args: [input],
    descriptor: { runtime: "dotnet", assembly: input },
  };
  if (lower.endsWith(".mjs") || lower.endsWith(".js")) return {
    command: process.execPath,
    args: [input],
    descriptor: { runtime: "node", script: input },
  };
  return { command: input, args: [], descriptor: { executable: input } };
}

function summarizeMetadata(payload, sourceRoot, manifestPath, descriptor) {
  const metadataProjectRoot = path.basename(path.dirname(manifestPath)).toLowerCase() === "config"
    ? path.dirname(path.dirname(manifestPath))
    : path.dirname(manifestPath);
  const outputs = array(payload.outputs).map(output => ({
    path: typeof output.absolutePath === "string" ? normalizeRelative(metadataProjectRoot, output.absolutePath) : output.path,
    outputHash: output.outputHash,
    sourceHash: output.sourceHash,
    providerId: output.providerId,
  })).filter(output => typeof output.path === "string").sort((left, right) => left.path.localeCompare(right.path));
  const schemas = new Set();
  for (const output of outputs) {
    const lower = output.path.toLowerCase();
    if (lower.endsWith(".vbtypes.json")) schemas.add(TYPE_METADATA_SCHEMA);
    for (const [extension, schema] of CATALOG_SCHEMAS) if (lower.endsWith(extension)) schemas.add(schema);
  }
  const manifestRoot = path.basename(path.dirname(manifestPath)).toLowerCase() === "config"
    ? path.dirname(path.dirname(manifestPath))
    : path.dirname(manifestPath);
  return {
    manifest: normalizeRelative(manifestRoot, manifestPath),
    cli: normalizeDescriptor(descriptor, sourceRoot),
    inputHash: typeof payload.inputHash === "string" ? payload.inputHash : null,
    assemblies: array(payload.assemblies).map(assembly => ({
      path: assembly.relativePath,
      hash: assembly.sha256,
    })).filter(assembly => typeof assembly.path === "string" && typeof assembly.hash === "string").sort((left, right) => left.path.localeCompare(right.path)),
    providers: array(payload.providers).map(provider => ({
      providerId: provider.providerId,
      moduleId: provider.moduleId,
      outputPath: provider.outputPath,
    })).filter(provider => typeof provider.providerId === "string").sort((left, right) => `${left.providerId}\0${left.outputPath ?? ""}`.localeCompare(`${right.providerId}\0${right.outputPath ?? ""}`)),
    schemas: [...schemas].sort(),
    outputs,
  };
}

function normalizeDescriptor(descriptor, sourceRoot) {
  return Object.fromEntries(Object.entries(descriptor).map(([key, value]) => [
    key,
    typeof value === "string" && (path.isAbsolute(value) || value.includes("/") || value.includes("\\") || /\.(?:csproj|dll|m?js)$/iu.test(value))
      ? normalizeRelative(sourceRoot, value)
      : value,
  ]));
}

function parsePayload(stdout, stderr) {
  const text = String(stdout ?? "").trim() || String(stderr ?? "").trim();
  if (!text) return undefined;
  try { return JSON.parse(text); } catch {
    const starts = [...text.matchAll(/[\[{]/gu)].map(match => match.index).reverse();
    for (const start of starts) {
      try { return JSON.parse(text.slice(start)); } catch { /* try the next JSON boundary */ }
    }
    return undefined;
  }
}

function array(value) { return Array.isArray(value) ? value : []; }

function normalizeRelative(root, value) {
  const relative = path.relative(root, value).replaceAll(path.sep, "/");
  return relative || ".";
}

async function fileExists(file) {
  try { await access(file, constants.F_OK); return true; } catch { return false; }
}

function resolvePath(value, baseDirectory) {
  return path.isAbsolute(value) ? value : path.resolve(baseDirectory, value);
}
