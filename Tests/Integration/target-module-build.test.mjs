import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const version = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")).config.visualbridgeVersions.sdk;

test("目标项目从源码包和 Builder 编译内置模块并合入项目扩展", async context => {
  const target = await mkdtemp(path.join(tmpdir(), "visualbridge-target-module-"));
  context.after(() => rm(target, { recursive: true, force: true }));
  await writeFile(path.join(target, "package.json"), JSON.stringify({ private: true }, null, 2));
  const sourceArchive = path.join(root, "Products", "ModuleSources", `visualbridge-module-sources-${version}.tgz`);
  const builderArchive = path.join(root, "Products", "ModuleBuilder", `visualbridge-module-builder-${version}.tgz`);
  const npm = process.env.npm_execpath;
  const npmCommand = npm === undefined ? "npm" : process.execPath;
  const npmPrefix = npm === undefined ? [] : [npm];
  execFileSync(npmCommand, [...npmPrefix, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", sourceArchive, builderArchive], { cwd: target, stdio: "pipe", shell: npm === undefined && process.platform === "win32" });

  const sourceRoot = path.join(target, "node_modules", "@visualbridge", "module-sources");
  const entries = path.join(sourceRoot, "entries");
  await cp(path.join(sourceRoot, "Tools", "ModulePackaging", "entries"), entries, { recursive: true });
  const output = path.join(target, "generated");
  const builder = path.join(target, "node_modules", "@visualbridge", "module-builder", "scripts", "build.mjs");
  execFileSync(process.execPath, [builder, "--source-root", sourceRoot, "--output", output, "--no-distribute"], { cwd: target, stdio: "pipe" });

  const files = (await readdir(output)).sort();
  assert.deepEqual(files, ["mcp.js", "module-build-manifest.json", "modules.vbmodule.js", "shared.js"]);
  const modules = await import(pathToFileURL(path.join(output, "modules.vbmodule.js")).href);
  assert.equal(modules.manifest.kind, "module-bundle");
  assert.equal(modules.modules.find((module) => module.manifest.editor === "graph")?.manifest.editor, "graph");
  const manifest = JSON.parse(await readFile(path.join(output, "module-build-manifest.json"), "utf8"));
  assert.equal(manifest.artifacts.modules.hash.startsWith("sha256:"), true);
});

test("Builder 先生成 metadata，再按 externRoot 装载模块 sidecar", async context => {
  const target = await mkdtemp(path.join(tmpdir(), "visualbridge-target-metadata-"));
  context.after(() => rm(target, { recursive: true, force: true }));
  const metadataProject = path.join(root, "Tools", "RuntimeTypeMetadata", "RuntimeTypeMetadata.csproj");
  const fixtureProject = path.join(root, "Tools", "RuntimeTypeMetadata", "Tests", "Fixtures", "Root", "Fixture.Root.csproj");
  await writeFile(path.join(target, "package.json"), JSON.stringify({ private: true }, null, 2));
  const builderArchive = path.join(root, "Products", "ModuleBuilder", `visualbridge-module-builder-${version}.tgz`);
  const npm = process.env.npm_execpath;
  const npmCommand = npm === undefined ? "npm" : process.execPath;
  const npmPrefix = npm === undefined ? [] : [npm];
  execFileSync(npmCommand, [...npmPrefix, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", builderArchive], { cwd: target, stdio: "pipe", shell: npm === undefined && process.platform === "win32" });
  execFileSync("dotnet", ["build", metadataProject, "--configuration", "Release", "--nologo"], { cwd: root, stdio: "pipe" });
  execFileSync("dotnet", ["build", fixtureProject, "--configuration", "Release", "--nologo"], { cwd: root, stdio: "pipe" });

  const config = path.join(target, "Config");
  const assemblies = path.join(config, "Assemblies");
  await mkdir(assemblies, { recursive: true });
  const fixtureOutput = path.join(root, "Tools", "RuntimeTypeMetadata", "Tests", "Fixtures");
  for (const name of ["Fixture.Root.dll", "Fixture.Dependency.dll", "VisualBridge.Runtime.dll"]) {
    const sourceDirectory = name === "Fixture.Root.dll" ? "Root" : name === "Fixture.Dependency.dll" ? "Dependency" : "VisualBridgeRuntime";
    await cp(path.join(fixtureOutput, sourceDirectory, "bin", "Release", "net10.0", name), path.join(assemblies, name));
  }
  const metadataManifest = path.join(config, "VisualBridge.metadata.json");
  await writeFile(metadataManifest, JSON.stringify({
    formatVersion: 1,
    assemblies: [{ path: "Assemblies/Fixture.Root.dll", searchPaths: ["Assemblies"] }],
    catalogs: [],
    modules: [{
      id: "visualbridge.structured",
      typeMetadata: [{
        namespace: "Fixture.Root",
        output: "VisualBridge/Generated/Meta/modules/visualbridge.structured/Fixture.Root.vbtypes.json",
      }],
    }],
    compatibility: {},
  }, null, 2) + "\n", "utf8");

  const output = path.join(target, "VisualBridge", "Generated");
  const projectFile = path.join(config, "VisualBridge.vbproject");
  await writeFile(projectFile, JSON.stringify({
    projectId: "visualbridge.metadata-builder-test",
    externRoot: "../VisualBridge/Generated",
    artifacts: {
      shared: { entry: "shared.js", hash: "" },
      modules: { entry: "modules.vbmodule.js", hash: "" },
      mcp: { entry: "mcp.js", hash: "" },
    },
    typeMetadata: [{ namespace: "Fixture.Root", path: "VisualBridge/Meta/types/Fixture.Root.vbtypes.json" }],
    documentRoots: ["Config"],
    modules: [
      { id: "visualbridge.entity", typeMetadata: [], export: { formatId: "visualbridge.entity.runtime.bytes", outputRoot: "Compiled/Entity", extension: ".bytes" } },
      { id: "visualbridge.graph", typeMetadata: [], export: { formatId: "visualbridge.graph.runtime.bytes", outputRoot: "Compiled/Graph", extension: ".bytes" } },
      { id: "visualbridge.structured", typeMetadata: [{ namespace: "Fixture.Root", path: "Meta/modules/visualbridge.structured/Fixture.Root.vbtypes.json" }], export: { formatId: "visualbridge.structured.runtime.bytes", outputRoot: "Compiled/Structured", extension: ".bytes" } },
      { id: "visualbridge.table", typeMetadata: [], export: { formatId: "visualbridge.table.runtime.bytes", outputRoot: "Compiled/Table", extension: ".bytes" } },
    ],
    documentTypes: [],
  }, null, 2) + "\n", "utf8");

  const builder = path.join(target, "node_modules", "@visualbridge", "module-builder", "scripts", "build.mjs");
  execFileSync(process.execPath, [
    builder,
    "--source-root", root,
    "--entry-root", path.join(root, "Tools", "ModulePackaging", "entries"),
    "--output", output,
    "--metadata-manifest", metadataManifest,
    "--metadata-cli", metadataProject,
    "--no-distribute",
  ], { cwd: root, stdio: "pipe" });

  const generatedFiles = (await readdir(output)).sort();
  assert.deepEqual(generatedFiles, [".visualbridge.metadata.manifest.json", "Meta", "mcp.js", "module-build-manifest.json", "modules.vbmodule.js", "shared.js"]);
  const sidecar = path.join(output, "Meta", "modules", "visualbridge.structured", "Fixture.Root.vbtypes.json");
  assert.equal((await readFile(sidecar, "utf8")).includes('"namespace": "Fixture.Root"'), true);
  for (const name of ["shared.js", "modules.vbmodule.js", "mcp.js"]) {
    assert.doesNotMatch(await readFile(path.join(output, name), "utf8"), /\.vbtypes\.json|Meta[\\/]modules/u);
  }

  const manifestPath = path.join(output, "module-build-manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  assert.equal(manifest.metadata.manifest, "Config/VisualBridge.metadata.json");
  assert.equal(manifest.metadata.inputHash.startsWith("sha256:"), true);
  assert.ok(manifest.metadata.assemblies.some(assembly => assembly.path.endsWith("Assemblies/Fixture.Root.dll")));
  assert.ok(manifest.metadata.schemas.includes("https://visualbridge.dev/schema/visualbridge-type-metadata.schema.json"));

  const builderArguments = [
    builder,
    "--source-root", root,
    "--entry-root", path.join(root, "Tools", "ModulePackaging", "entries"),
    "--output", output,
    "--metadata-manifest", metadataManifest,
    "--metadata-cli", metadataProject,
    "--no-distribute",
    "--check",
  ];
  execFileSync(process.execPath, builderArguments, { cwd: root, stdio: "pipe" });
  const sidecarBytes = await readFile(sidecar);
  await writeFile(sidecar, "drift\n", "utf8");
  assert.throws(() => execFileSync(process.execPath, builderArguments, { cwd: root, stdio: "pipe" }), /Metadata check failed/u);
  await writeFile(sidecar, sidecarBytes);

  const brokenManifest = path.join(config, "Broken.metadata.json");
  await writeFile(brokenManifest, JSON.stringify({
    formatVersion: 1,
    assemblies: [{ path: "Assemblies/Missing.dll" }],
    catalogs: [],
    modules: [],
    compatibility: {},
  }, null, 2) + "\n", "utf8");
  const failedOutput = path.join(target, "VisualBridge", "FailedGenerated");
  assert.throws(() => execFileSync(process.execPath, [
    builder,
    "--source-root", root,
    "--entry-root", path.join(root, "Tools", "ModulePackaging", "entries"),
    "--output", failedOutput,
    "--metadata-manifest", brokenManifest,
    "--metadata-cli", metadataProject,
    "--no-distribute",
  ], { cwd: root, stdio: "pipe" }), /Metadata generate failed/u);
  assert.equal(await readdir(failedOutput).catch(() => undefined), undefined);

  const artifacts = manifest.artifacts;
  const project = JSON.parse(await readFile(projectFile, "utf8"));
  for (const [name, artifact] of Object.entries(artifacts)) project.artifacts[name].hash = artifact.hash;
  await writeFile(projectFile, JSON.stringify(project, null, 2) + "\n", "utf8");
  const { indexUnityAssets, openFileProjectRuntime } = await import("@visualbridge/host-composition");
  const runtime = await openFileProjectRuntime({ projectRoot: target, projectFileName: "Config/VisualBridge.vbproject" });
  const index = await indexUnityAssets(runtime);
  assert.ok(index.metadataFiles["metadata/Fixture.Root/Fixture.Root.vbtypes.json"]);
});
