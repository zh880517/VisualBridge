import { cp, mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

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
const modules = (args.get("modules") ?? "graph,entity,structured,table").split(",").map(value => value.trim()).filter(Boolean);
const checkOnly = args.has("check");
const cleanOnly = args.has("clean");
const distribute = !args.has("no-distribute") && sourceRoot === repositoryRoot && entryRoot === path.join(toolRoot, "entries");

if (cleanOnly) {
  await cleanOutput(outputDirectory, modules, manifestPath);
  console.log(`[module-builder] cleaned ${path.relative(repositoryRoot, outputDirectory) || "."}`);
  process.exit(0);
}

await mkdir(outputDirectory, { recursive: true });
const temporaryDirectory = path.join(toolRoot, ".tmp");
await rm(temporaryDirectory, { recursive: true, force: true });
await mkdir(temporaryDirectory, { recursive: true });

try {
  const built = [];
  for (const editor of modules) {
    const entry = path.join(entryRoot, `${editor}.ts`);
    await assertFile(entry, `Module entry is missing: ${entry}`);
    const outfile = path.join(temporaryDirectory, `${editor}.vbmodule.js`);
    await build({
      entryPoints: [entry], absWorkingDir: sourceRoot, bundle: true, format: "cjs", platform: "node",
      target: "es2022", outfile, sourcemap: false, legalComments: "none", logLevel: "silent",
      plugins: [createSourcePackagePlugin(sourceRoot)],
    });
    const bytes = await readFile(outfile);
    built.push({ editor, entry: normalizeRelative(entryRoot, entry), output: `${editor}.vbmodule.js`, outfile, sha256: sha256(bytes), bytes });
  }
  const manifest = createManifest({ sourceRoot, entryRoot, outputDirectory, modules: built, args, toolPackage });
  if (checkOnly) {
    await checkOutputs(outputDirectory, built, manifestPath, manifest);
    console.log(`[module-builder] ${built.length} bundles and manifest match`);
  } else {
    for (const entry of built) await cp(entry.outfile, path.join(outputDirectory, entry.output));
    await removeUnexpectedBundles(outputDirectory, new Set(built.map(entry => entry.output)));
    await writeFile(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
    if (distribute) await distributeBundles(built);
    console.log(`[module-builder] wrote ${built.length} bundles -> ${path.relative(repositoryRoot, outputDirectory) || outputDirectory}`);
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

function createSourcePackagePlugin(root) {
  const packages = new Map([
    ["@visualbridge/contracts", ["Source", "Contracts"]],
    ["@visualbridge/kernel", ["Source", "Kernel"]],
    ["@visualbridge/domain", ["Source", "Domain"]],
    ["@visualbridge/ui", ["Source", "UI"]],
    ["@visualbridge/form-module", ["Source", "Modules", "Shared", "Form"]],
    ["@visualbridge/graph-module", ["Source", "Modules", "Graph"]],
    ["@visualbridge/entity-module", ["Source", "Modules", "Entity"]],
    ["@visualbridge/structured-module", ["Source", "Modules", "Structured"]],
    ["@visualbridge/table-module", ["Source", "Modules", "Table"]],
  ]);
  return {
    name: "visualbridge-source-packages",
    setup(buildApi) {
      for (const [name, parts] of packages) {
        buildApi.onResolve({ filter: new RegExp(`^${name.replaceAll("/", "\\/")}(?:/(.*))?$`) }, args => {
          const suffix = args.path.slice(name.length).replace(/^\//u, "");
          const packageRoot = path.join(root, ...parts);
          if (suffix.length === 0) return { path: path.join(packageRoot, "src", "index.ts") };
          if (suffix.startsWith("Schema/")) return { path: path.join(packageRoot, suffix) };
          const candidate = path.join(packageRoot, suffix);
          return { path: candidate };
        });
      }
    },
  };
}

function createManifest({ sourceRoot: root, entryRoot: entries, outputDirectory: output, modules: built, args: options, toolPackage: packageManifest }) {
  return {
    formatVersion: 1, builderVersion: packageManifest.version, moduleApiVersion: 2,
    sdkVersion: options.get("sdk-version") ?? null, protocolVersion: options.get("protocol-version") ?? null,
    sourceRoot: ".", entryRoot: normalizeRelative(root, entries), outputRoot: normalizeRelative(root, output),
    modules: built.map(entry => ({ editor: entry.editor, entry: entry.entry, output: entry.output, sha256: `sha256:${entry.sha256}` })),
  };
}

async function checkOutputs(output, built, manifestFile, expectedManifest) {
  for (const entry of built) {
    const file = path.join(output, entry.output);
    const actual = await readFile(file).catch(() => undefined);
    if (actual === undefined) throw new Error(`Missing module bundle '${file}'.`);
    if (!actual.equals(entry.bytes)) throw new Error(`Module bundle drift '${file}'.`);
  }
  const actualManifest = await readFile(manifestFile, "utf8").catch(() => undefined);
  if (actualManifest === undefined || actualManifest !== JSON.stringify(expectedManifest, null, 2) + "\n") throw new Error(`Module build manifest drift '${manifestFile}'.`);
  const existing = new Set((await readdir(output)).filter(file => file.endsWith(".vbmodule.js")));
  for (const file of existing) if (!built.some(entry => entry.output === file)) throw new Error(`Unexpected module bundle '${path.join(output, file)}'.`);
}

async function removeUnexpectedBundles(output, expected) {
  for (const file of await readdir(output)) if (file.endsWith(".vbmodule.js") && !expected.has(file)) await rm(path.join(output, file), { force: true });
}

async function cleanOutput(output, editors, manifestFile) {
  for (const editor of editors) await rm(path.join(output, `${editor}.vbmodule.js`), { force: true });
  await rm(manifestFile, { force: true });
}

async function distributeBundles(built) {
  const fixtures = path.join(repositoryRoot, "Tools", "TestSupport", "fixtures");
  const names = (await readdir(fixtures)).filter(name => name.endsWith("SemanticProject"));
  const projects = [
    { root: path.join(repositoryRoot, "UnityProject"), marker: path.join("Config", "VisualBridge.vbproject") },
    ...names.map(name => ({ root: path.join(fixtures, name), marker: "VisualBridge.vbproject" })),
  ];
  for (const project of projects) {
    const markerPath = path.join(project.root, project.marker);
    const marker = JSON.parse(await readFile(markerPath, "utf8"));
    const markerRoot = path.dirname(markerPath);
    const externRoot = path.resolve(markerRoot, marker.externRoot);
    for (const entry of built) {
      const module = marker.modules.find(item => item.id === "visualbridge." + entry.editor);
      if (!module || typeof module.entry !== "string") continue;
      const relative = module.entry;
      await mkdir(path.dirname(path.join(externRoot, relative)), { recursive: true });
      await cp(entry.outfile, path.join(externRoot, relative));
    }
  }
}

function normalizeRelative(root, value) { return path.relative(root, value).replaceAll(path.sep, "/") || "."; }
function sha256(bytes) { return crypto.createHash("sha256").update(bytes).digest("hex"); }

async function assertFile(file, message) {
  try { const entry = await stat(file); if (!entry.isFile()) throw new Error(message); }
  catch { throw new Error(message); }
}

async function isDirectory(directory) {
  try { return (await stat(directory)).isDirectory(); } catch { return false; }
}
