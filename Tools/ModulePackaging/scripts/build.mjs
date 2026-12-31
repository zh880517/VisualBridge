import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { findMetadataManifest, runMetadata } from "./metadata.mjs";

const toolRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(toolRoot, "..", "..");
const toolPackage = JSON.parse(await readFile(path.join(toolRoot, "package.json"), "utf8"));
const args = parseArgs(process.argv.slice(2));
const sourceRoot = path.resolve(args.get("source-root") ?? repositoryRoot);
const projectEntryRoot = path.join(sourceRoot, "entries");
const externalEntryRoot = path.join(sourceRoot, "Tools", "ModulePackaging", "entries");
const defaultEntryRoot = await isDirectory(projectEntryRoot)
  ? projectEntryRoot
  : await isDirectory(externalEntryRoot) ? externalEntryRoot : path.join(toolRoot, "entries");
const entryRoot = path.resolve(args.get("entry-root") ?? defaultEntryRoot);
const outputDirectory = path.resolve(args.get("output") ?? path.join(repositoryRoot, "Products", "Modules"));
const manifestPath = path.resolve(args.get("manifest") ?? path.join(outputDirectory, "module-build-manifest.json"));
const checkOnly = args.has("check");
const cleanOnly = args.has("clean");
const distribute = !args.has("no-distribute") && sourceRoot === repositoryRoot && (entryRoot === externalEntryRoot || entryRoot === path.join(toolRoot, "entries"));
const artifactNames = ["shared", "modules", "mcp"];

if (cleanOnly) {
  await cleanOutput(outputDirectory, manifestPath);
  console.log(`[module-builder] cleaned ${path.relative(repositoryRoot, outputDirectory) || "."}`);
  process.exit(0);
}

const metadataManifest = await findMetadataManifest(sourceRoot, args.get("metadata-manifest"));
if (args.has("metadata-cli") && !metadataManifest)
  throw new Error("--metadata-cli requires --metadata-manifest or sourceRoot/Config/VisualBridge.metadata.json.");
const metadataSummary = metadataManifest
  ? await runMetadata({
      sourceRoot,
      repositoryRoot,
      manifestPath: metadataManifest,
      cliPath: args.get("metadata-cli"),
      checkOnly,
    })
  : undefined;

await mkdir(outputDirectory, { recursive: true });
const temporaryDirectory = path.join(toolRoot, ".tmp");
await rm(temporaryDirectory, { recursive: true, force: true });
await mkdir(temporaryDirectory, { recursive: true });
await writeFile(path.join(temporaryDirectory, "package.json"), JSON.stringify({ type: "commonjs" }) + "\n", "utf8");

try {
  const entries = {};
  for (const name of artifactNames) {
    const entry = path.join(entryRoot, `${name}.ts`);
    await assertFile(entry, `Module entry is missing: ${entry}`);
    entries[name] = { name, entry, outfile: path.join(temporaryDirectory, `${name === "modules" ? "modules.vbmodule" : name}.js`) };
  }

  await buildArtifact(entries.shared, sourceRoot, false);
  const shared = await inspectBundle(entries.shared.outfile, "shared-runtime");
  const sharedManifest = shared.manifest ?? {
    kind: "shared-runtime",
    protocolVersion: args.get("protocol-version") ?? null,
    runtimeApiVersion: Number(args.get("runtime-api-version") ?? 1),
    buildId: args.get("build-id") ?? "local",
  };
  await patchManifest(entries.shared.outfile, sharedManifest);
  const sharedBytes = await readFile(entries.shared.outfile);
  const sharedSha256 = sha256(sharedBytes);

  await buildArtifact(entries.modules, sourceRoot, true);
  const moduleBundle = await inspectBundle(entries.modules.outfile, "module-bundle");
  const moduleList = listModules(moduleBundle.exports);
  const modulesManifest = moduleBundle.manifest ?? {
    kind: "module-bundle",
    protocolVersion: args.get("protocol-version") ?? null,
    runtimeApiVersion: Number(args.get("runtime-api-version") ?? 1),
    buildId: args.get("build-id") ?? "local",
    modules: moduleList.map(module => module.manifest),
    sharedSha256: `sha256:${sharedSha256}`,
  };
  await patchManifest(entries.modules.outfile, { ...modulesManifest, sharedSha256: `sha256:${sharedSha256}` });
  const modulesBytes = await readFile(entries.modules.outfile);
  const modulesSha256 = sha256(modulesBytes);

  await buildArtifact(entries.mcp, sourceRoot, true);
  const mcpBundle = await inspectBundle(entries.mcp.outfile, "mcp-bundle");
  const declaredSerializers = Array.isArray(mcpBundle.manifest?.serializers) ? mcpBundle.manifest.serializers : [];
  const serializerIds = new Set(declaredSerializers.map((entry) => typeof entry === "string" ? entry : entry?.moduleId));
  for (const module of moduleList) {
    if (!serializerIds.has(module.manifest.id)) throw new Error(`MCP entry is missing a serializer for module '${module.manifest.id}'.`);
  }
  const mcpManifest = mcpBundle.manifest ?? {
    kind: "mcp-bundle",
    protocolVersion: args.get("protocol-version") ?? null,
    runtimeApiVersion: Number(args.get("runtime-api-version") ?? 1),
    buildId: args.get("build-id") ?? "local",
    tools: listTools(mcpBundle.exports),
    sharedSha256: `sha256:${sharedSha256}`,
    modulesSha256: `sha256:${modulesSha256}`,
  };
  await patchManifest(entries.mcp.outfile, {
    ...mcpManifest,
    sharedSha256: `sha256:${sharedSha256}`,
    modulesSha256: `sha256:${modulesSha256}`,
  });

  const built = {};
  for (const name of artifactNames) {
    const entry = entries[name];
    const bytes = await readFile(entry.outfile);
    built[name] = {
      name,
      output: path.basename(entry.outfile),
      outfile: entry.outfile,
      bytes,
      sha256: sha256(bytes),
    };
  }
  const manifest = createManifest({ sourceRoot, entryRoot, outputDirectory, built, modulesManifest, mcpManifest, metadataSummary, args, toolPackage });
  if (checkOnly) {
    await checkOutputs(outputDirectory, built, manifestPath, manifest);
    console.log("[module-builder] three artifacts and manifest match");
  } else {
    for (const entry of Object.values(built)) await cp(entry.outfile, path.join(outputDirectory, entry.output));
    await removeUnexpectedArtifacts(outputDirectory, new Set(Object.values(built).map(entry => entry.output)));
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
    if (distribute) await distributeArtifacts(built);
    console.log(`[module-builder] wrote ${Object.keys(built).length} artifacts -> ${path.relative(repositoryRoot, outputDirectory) || outputDirectory}`);
  }
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}

function parseArgs(values) {
  const result = new Map();
  for (let index = 0; index < values.length; index += 1) {
    const flag = values[index];
    if (!flag?.startsWith("--")) throw new Error(`Unknown argument '${flag ?? "<missing>"}'.`);
    if (["check", "clean", "no-distribute"].includes(flag.slice(2))) { result.set(flag.slice(2), true); continue; }
    const value = values[++index];
    if (value === undefined || value.startsWith("--")) throw new Error(`Expected a value after '${flag}'.`);
    result.set(flag.slice(2), value);
  }
  return result;
}

async function buildArtifact(artifact, root, externalizeRuntime) {
  const sharedPackages = [
    "@visualbridge/contracts",
    "@visualbridge/kernel",
    "@visualbridge/domain",
    "@visualbridge/form-module",
    "@visualbridge/mcp-sdk",
    "@visualbridge/module-runtime",
  ];
  await build({
    entryPoints: [artifact.entry], absWorkingDir: root, bundle: true, format: "cjs", platform: "node",
    target: "es2022", outfile: artifact.outfile, sourcemap: false, legalComments: "none", logLevel: "silent",
    external: externalizeRuntime ? [...sharedPackages, "@visualbridge/module-bundle"] : [],
    plugins: [createSourcePackagePlugin(root, externalizeRuntime ? new Set(sharedPackages) : new Set())],
  });
  let source = await readFile(artifact.outfile, "utf8");
  if (externalizeRuntime) {
    for (const packageName of sharedPackages) {
      source = source.replaceAll(`require("${packageName}")`, 'require("./shared.js")');
      source = source.replaceAll(`require('${packageName}')`, "require('./shared.js')");
    }
    source = source.replaceAll('require("@visualbridge/module-bundle")', 'require("./modules.vbmodule.js")');
    source = source.replaceAll("require('@visualbridge/module-bundle')", "require('./modules.vbmodule.js')");
    await writeFile(artifact.outfile, source, "utf8");
  }
}

function createSourcePackagePlugin(root, externalPackages = new Set()) {
  const packages = new Map([
    ["@visualbridge/contracts", ["Source", "Contracts"]],
    ["@visualbridge/kernel", ["Source", "Kernel"]],
    ["@visualbridge/domain", ["Source", "Domain"]],
    ["@visualbridge/ui", ["Source", "UI"]],
    ["@visualbridge/form-module", ["Source", "Modules", "Shared", "Form"]],
    ["@visualbridge/module-runtime", ["Source", "Modules", "Shared", "Runtime"]],
    ["@visualbridge/graph-module", ["Source", "Modules", "Graph"]],
    ["@visualbridge/entity-module", ["Source", "Modules", "Entity"]],
    ["@visualbridge/structured-module", ["Source", "Modules", "Structured"]],
    ["@visualbridge/table-module", ["Source", "Modules", "Table"]],
    ["@visualbridge/mcp-sdk", ["SDK", "MCP"]],
  ]);
  return {
    name: "visualbridge-source-packages",
    setup(buildApi) {
      for (const [name, parts] of packages) {
        buildApi.onResolve({ filter: new RegExp(`^${name.replaceAll("/", "\\/")}(?:/(.*))?$`) }, args => {
          const suffix = args.path.slice(name.length).replace(/^\//u, "");
          if (externalPackages.has(name) && suffix.length === 0) return { path: args.path, external: true };
          const packageRoot = path.join(root, ...parts);
          if (suffix.length === 0) return { path: path.join(packageRoot, "src", "index.ts") };
          if (suffix === "mcp") return { path: path.join(packageRoot, "src", "mcp.ts") };
          if (suffix.startsWith("Schema/")) return { path: path.join(packageRoot, suffix) };
          const candidate = path.join(packageRoot, suffix);
          return { path: candidate };
        });
      }
    },
  };
}

function createManifest({ sourceRoot: root, entryRoot: entries, outputDirectory: output, built, modulesManifest, mcpManifest, metadataSummary, args: options, toolPackage: packageManifest }) {
  const manifest = {
    builderVersion: packageManifest.version,
    protocolVersion: options.get("protocol-version") ?? null,
    runtimeApiVersion: Number(options.get("runtime-api-version") ?? 1),
    sourceRoot: ".",
    entryRoot: normalizeRelative(root, entries),
    outputRoot: normalizeRelative(root, output),
    artifacts: Object.fromEntries(Object.values(built).map(entry => [entry.name, { entry: entry.output, hash: `sha256:${entry.sha256}` }])),
    modules: modulesManifest.modules ?? [],
    tools: mcpManifest.tools ?? [],
    exportTools: mcpManifest.exportTools ?? [],
    serializers: mcpManifest.serializers ?? [],
  };
  if (metadataSummary) manifest.metadata = metadataSummary;
  return manifest;
}

async function inspectBundle(file, expectedKind) {
  const require = createRequire(import.meta.url);
  const loaded = require(file);
  const exports = loaded?.default && typeof loaded.default === "object" ? loaded.default : loaded;
  if (exports?.manifest?.kind !== undefined && exports.manifest.kind !== expectedKind) {
    throw new Error(`Bundle '${file}' has manifest kind '${exports.manifest.kind}', expected '${expectedKind}'.`);
  }
  return { exports, manifest: exports?.manifest };
}

function listModules(exports) {
  const values = exports?.modules ?? exports?.moduleRegistry?.list?.() ?? exports?.registry?.list?.() ?? [];
  if (!Array.isArray(values)) throw new Error("modules entry must export modules or a module registry");
  return values;
}

function listTools(exports) {
  const values = exports?.tools ?? exports?.registry?.list?.() ?? [];
  if (!Array.isArray(values)) return [];
  return values.map(tool => ({ name: tool.name, moduleId: tool.moduleId, facet: tool.facet, version: tool.version }));
}

async function patchManifest(file, manifest) {
  const source = await readFile(file, "utf8");
  const json = JSON.stringify(manifest);
  await writeFile(file, `${source}
if (module.exports && module.exports.manifest && typeof module.exports.manifest === "object") Object.assign(module.exports.manifest, ${json});
`, "utf8");
}

async function checkOutputs(output, built, manifestFile, expectedManifest) {
  for (const entry of Object.values(built)) {
    const file = path.join(output, entry.output);
    const actual = await readFile(file).catch(() => undefined);
    if (actual === undefined) throw new Error(`Missing artifact '${file}'.`);
    if (!actual.equals(entry.bytes)) throw new Error(`Artifact drift '${file}'.`);
  }
  const actualManifest = await readFile(manifestFile, "utf8").catch(() => undefined);
  if (actualManifest === undefined || actualManifest !== JSON.stringify(expectedManifest, null, 2) + "\n") throw new Error(`Module build manifest drift '${manifestFile}'.`);
  const existing = new Set(await readdir(output));
  for (const file of existing) if (/^(?:graph|entity|structured|table)\.vbmodule\.js$/u.test(file)) throw new Error(`Unexpected legacy module artifact '${path.join(output, file)}'.`);
}

async function removeUnexpectedArtifacts(output, expected) {
  for (const file of await readdir(output)) {
    if ((file === "shared.js" || file === "modules.vbmodule.js" || file === "mcp.js") && !expected.has(file)) await rm(path.join(output, file), { force: true });
    if (/^(?:graph|entity|structured|table)\.vbmodule\.js$/u.test(file)) await rm(path.join(output, file), { force: true });
  }
}

async function cleanOutput(output, manifestFile) {
  for (const file of ["shared.js", "modules.vbmodule.js", "mcp.js"]) await rm(path.join(output, file), { force: true });
  for (const editor of ["graph", "entity", "structured", "table"]) await rm(path.join(output, `${editor}.vbmodule.js`), { force: true });
  await rm(manifestFile, { force: true });
}

async function distributeArtifacts(built) {
  const fixtures = path.join(repositoryRoot, "Tools", "TestSupport", "fixtures");
  const names = (await readdir(fixtures)).filter(name => name.endsWith("SemanticProject"));
  const projects = [
    { root: path.join(repositoryRoot, "UnityProject"), marker: path.join("Config", "VisualBridge.vbproject") },
    ...names.map(name => ({ root: path.join(fixtures, name), marker: "VisualBridge.vbproject" })),
  ];
  for (const project of projects) {
    const markerPath = path.join(project.root, project.marker);
    const marker = JSON.parse(await readFile(markerPath, "utf8"));
    if (!marker.artifacts) continue;
    const externRoot = path.resolve(path.dirname(markerPath), marker.externRoot);
    let markerChanged = false;
    for (const entry of Object.values(built)) {
      const artifact = marker.artifacts[entry.name];
      if (!artifact || typeof artifact.entry !== "string") continue;
      const target = path.join(externRoot, artifact.entry);
      await mkdir(path.dirname(target), { recursive: true });
      await cp(entry.outfile, target);
      const hash = `sha256:${entry.sha256}`;
      if (artifact.hash !== hash) { artifact.hash = hash; markerChanged = true; }
    }
    if (markerChanged) await writeFile(markerPath, JSON.stringify(marker, null, 2) + "\n", "utf8");
  }
}

function normalizeRelative(root, value) { return path.relative(root, value).replaceAll(path.sep, "/") || "."; }
function sha256(bytes) { return crypto.createHash("sha256").update(bytes).digest("hex"); }
async function assertFile(file, message) { try { const entry = await stat(file); if (!entry.isFile()) throw new Error(message); } catch { throw new Error(message); } }
async function isDirectory(directory) { try { return (await stat(directory)).isDirectory(); } catch { return false; } }
