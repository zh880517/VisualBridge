import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { dependencies, indexProject, indexUnityAssets, openFileProjectRuntime } from "@visualbridge/host-composition";

async function makeProject(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "visualbridge-unity-asset-"));
  await mkdir(path.join(root, "Generated"), { recursive: true });
  for (const artifact of ["shared.js", "modules.vbmodule.js", "mcp.js"]) await cp(path.join("Products", "Modules", artifact), path.join(root, "Generated", artifact));
  await mkdir(path.join(root, "Meta"), { recursive: true });
  await mkdir(path.join(root, "Assets/Game/Icons/Nested"), { recursive: true });
  await writeFile(path.join(root, "Assets/Game/Icons/hero.png"), "hero", "utf8");
  await writeFile(path.join(root, "Assets/Game/Icons/Nested/hero.png"), "nested", "utf8");
  await writeFile(path.join(root, "Assets/Game/Icons/hero.png.meta"), "sidecar", "utf8");
  const target = {
    resourceType: "UnityEngine.Sprite",
    rootDirectory: "Assets/Game/Icons",
    pathFormat: "relativePath",
  };
  const fileNameTarget = { ...target, pathFormat: "fileName" };
  await writeFile(path.join(root, "Meta/Game.vbtypes.json"), JSON.stringify({
    formatVersion: 1,
    namespace: "Game",
    sourceHash: "sha256:" + "a".repeat(64),
    types: [{
      typeId: "Game.Settings",
      csharpType: "Game.Settings",
      kind: "class",
      isValueType: false,
      supportsDerivedTypes: false,
      fields: [{
        id: "icon",
        name: "Icon",
        tag: 1,
        type: { kind: "named", typeId: "string" },
        editor: { kind: "reference" },
        defaultValue: "",
        reference: { kind: "unity.asset", target },
      }, {
        id: "fileNameIcon",
        name: "File Name Icon",
        tag: 2,
        type: { kind: "named", typeId: "string" },
        editor: { kind: "reference" },
        defaultValue: "",
        reference: { kind: "unity.asset", target: fileNameTarget },
      }],
    }],
  }, undefined, 2) + "\n", "utf8");
  await writeFile(path.join(root, "VisualBridge.vbproject"), JSON.stringify({
    projectId: "unity.asset.test",
    externRoot: "Generated",
    artifacts: {
      shared: { entry: "shared.js", hash: `sha256:${createHash("sha256").update(await readFile(path.join(root, "Generated/shared.js"))).digest("hex")}` },
      modules: { entry: "modules.vbmodule.js", hash: `sha256:${createHash("sha256").update(await readFile(path.join(root, "Generated/modules.vbmodule.js"))).digest("hex")}` },
      mcp: { entry: "mcp.js", hash: `sha256:${createHash("sha256").update(await readFile(path.join(root, "Generated/mcp.js"))).digest("hex")}` },
    },
    typeMetadata: [{ namespace: "Game", path: "Meta/Game.vbtypes.json" }],
    documentRoots: ["Config"],
    modules: [
      { id: "visualbridge.graph", typeMetadata: [], export: { formatId: "visualbridge.graph.runtime.bytes", outputRoot: "Compiled/Graph", extension: ".bytes" } },
      { id: "visualbridge.entity", typeMetadata: [], export: { formatId: "visualbridge.entity.runtime.bytes", outputRoot: "Compiled/Entity", extension: ".bytes" } },
      { id: "visualbridge.structured", typeMetadata: [], export: { formatId: "visualbridge.structured.runtime.bytes", outputRoot: "Compiled/Structured", extension: ".bytes" } },
      { id: "visualbridge.table", typeMetadata: [], export: { formatId: "visualbridge.table.runtime.bytes", outputRoot: "Compiled/Table", extension: ".bytes" } },
    ],
    documentTypes: [],
  }, undefined, 2) + "\n", "utf8");
  return root;
}

test("Unity asset metadata is loaded into the project index and provider", async (context) => {
  const root = await makeProject();
  context.after(() => rm(root, { recursive: true, force: true }));
  const runtime = await openFileProjectRuntime({ projectRoot: root });
  const index = await indexProject(runtime);
  const target = { resourceType: "UnityEngine.Sprite", rootDirectory: "Assets/Game/Icons", pathFormat: "relativePath" };
  const nested = index.providers.unityAsset.resolve({ target, value: "Nested/hero.png" });
  assert.ok(nested);
  assert.equal(nested.location.path, "Assets/Game/Icons/Nested/hero.png");
  assert.equal(index.providers.unityAsset.validateTarget({ target, value: "Nested/hero.png" }), "valid");
  assert.equal(index.providers.unityAsset.search({ target, query: "hero" }).length, 2);
  assert.equal(index.identities.some((item) => item.value === "hero.png.meta"), false);
  assert.ok(Object.hasOwn(index.assetFiles, "Assets/Game/Icons/hero.png"));
  const referenceDependency = (await dependencies(index)).find((item) => item.kind === "referenceIndex");
  assert.ok(referenceDependency?.paths.some((item) => item.endsWith("Assets/Game/Icons/hero.png")));
});

test("Unity asset provider reports missing and ambiguous filename targets", async (context) => {
  const root = await makeProject();
  context.after(() => rm(root, { recursive: true, force: true }));
  const runtime = await openFileProjectRuntime({ projectRoot: root });
  const index = await indexProject(runtime);
  const target = { resourceType: "UnityEngine.Sprite", rootDirectory: "Assets/Game/Icons", pathFormat: "fileName" };
  assert.equal(index.providers.unityAsset.validateTarget({ target, value: "hero.png" }), "ambiguous");
  assert.equal(index.providers.unityAsset.validateTarget({ target, value: "missing.png" }), "missing");
  assert.equal(index.providers.unityAsset.validateTarget({ target: { ...target, resourceType: "UnityEngine.AudioClip" }, value: "hero.png" }), "missing");
  assert.equal(index.providers.unityAsset.resolve({ target, value: "hero.png" }), undefined);
});

test("Unity asset provider prefers the AssetDatabase manifest and preserves GUID locations", async (context) => {
  const root = await makeProject();
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "Library/VisualBridge/Compiled"), { recursive: true });
  const metadataPath = path.join(root, "Meta/Game.vbtypes.json");
  const metadataHash = createHash("sha256").update(await readFile(metadataPath)).digest("hex");
  await writeFile(path.join(root, "Library/VisualBridge/Compiled/unity-asset-index.json"), JSON.stringify({
    formatVersion: 1,
    projectId: "unity.asset.test",
    metadata: [{ namespace: "Game", path: metadataPath.replaceAll(path.sep, "/"), sha256: metadataHash }],
    assets: [{
      path: "Assets/Game/Icons/hero.png",
      guid: "guid-hero",
      resourceType: "UnityEngine.Sprite",
      value: "hero.png",
      pathFormat: "relativePath",
      rootDirectory: "Assets/Game/Icons",
    }],
  }, undefined, 2) + "\n", "utf8");
  const runtime = await openFileProjectRuntime({ projectRoot: root });
  const index = await indexProject(runtime);
  const target = { resourceType: "UnityEngine.Sprite", rootDirectory: "Assets/Game/Icons", pathFormat: "relativePath" };
  const asset = index.providers.unityAsset.resolve({ target, value: "hero.png" });
  assert.ok(asset);
  assert.equal(asset.identityKey.endsWith(":guid-hero"), true);
  assert.equal(asset.location.elementId, "guid-hero");
  assert.ok(Object.hasOwn(index.assetFiles, "Library/VisualBridge/Compiled/unity-asset-index.json"));
});

test("Unity asset provider rejects a stale AssetDatabase manifest", async (context) => {
  const root = await makeProject();
  context.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "Library/VisualBridge/Compiled"), { recursive: true });
  const metadataPath = path.join(root, "Meta/Game.vbtypes.json").replaceAll(path.sep, "/");
  await writeFile(path.join(root, "Library/VisualBridge/Compiled/unity-asset-index.json"), JSON.stringify({
    formatVersion: 1,
    projectId: "unity.asset.test",
    metadata: [{ namespace: "Game", path: metadataPath, sha256: "0".repeat(64) }],
    assets: [],
  }) + "\n", "utf8");
  const runtime = await openFileProjectRuntime({ projectRoot: root });
  await assert.rejects(() => indexProject(runtime), /metadata is stale/u);
});

test("Unity target fixture resolves module metadata relative to externRoot", async () => {
  const projectRoot = path.resolve("UnityProject");
  const runtime = await openFileProjectRuntime({ projectRoot, projectFileName: "Config/VisualBridge.vbproject" });
  const metadata = await indexUnityAssets(runtime);
  const project = JSON.parse(await readFile(path.join(projectRoot, "Config/VisualBridge.vbproject"), "utf8")) as {
    externRoot: string;
    modules: Array<{ id: string; typeMetadata: Array<{ path: string }> }>;
  };
  assert.equal(project.externRoot, "../VisualBridge/Generated");
  assert.equal(project.modules.find((module) => module.id === "visualbridge.structured")?.typeMetadata[0]?.path, "Meta/modules/visualbridge.structured/VisualBridge.Structured.vbtypes.json");
  assert.ok(metadata.metadataFiles["metadata/VisualBridge.Shared/VisualBridge.Shared.vbtypes.json"]);
  assert.ok(metadata.metadataFiles["metadata/VisualBridge.Structured/VisualBridge.Structured.vbtypes.json"]);
  assert.equal(
    await readFile(path.join(projectRoot, "VisualBridge/Generated/Meta/modules/visualbridge.structured/VisualBridge.Structured.vbtypes.json"), "utf8")
      .then((text) => JSON.parse(text).namespace),
    "VisualBridge.Structured",
  );
});

async function setModuleMetadata(root: string, namespace: string, metadataPath: string, document?: unknown): Promise<void> {
  const projectPath = path.join(root, "VisualBridge.vbproject");
  const project = JSON.parse(await readFile(projectPath, "utf8")) as { modules: Array<{ typeMetadata: unknown }> };
  const module = project.modules[0];
  assert.ok(module);
  module.typeMetadata = [{ namespace, path: metadataPath }];
  await writeFile(projectPath, JSON.stringify(project, undefined, 2) + "\n", "utf8");
  if (document !== undefined) {
    const absolute = path.join(root, "Generated", metadataPath);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, JSON.stringify(document) + "\n", "utf8");
  }
}

test("Unity asset provider reports missing module metadata", async (context) => {
  const root = await makeProject();
  context.after(() => rm(root, { recursive: true, force: true }));
  await setModuleMetadata(root, "Game", "Meta/modules/missing.vbtypes.json");
  const runtime = await openFileProjectRuntime({ projectRoot: root });
  await assert.rejects(() => indexUnityAssets(runtime), /ENOENT|not found/u);
});

test("Unity asset provider rejects a module namespace mismatch", async (context) => {
  const root = await makeProject();
  context.after(() => rm(root, { recursive: true, force: true }));
  await setModuleMetadata(root, "Game", "Meta/modules/mismatch.vbtypes.json", {
    formatVersion: 1,
    namespace: "Wrong",
    sourceHash: "sha256:" + "a".repeat(64),
    types: [],
  });
  const runtime = await openFileProjectRuntime({ projectRoot: root });
  await assert.rejects(() => indexUnityAssets(runtime), /Invalid type metadata document/u);
});

test("Unity asset provider rejects a module metadata path outside externRoot", async (context) => {
  const root = await makeProject();
  context.after(() => rm(root, { recursive: true, force: true }));
  await setModuleMetadata(root, "Game", "../Meta/Game.vbtypes.json");
  await assert.rejects(() => openFileProjectRuntime({ projectRoot: root }), /normalized project-relative path|path/u);
});

test("Unity asset provider rejects the same sidecar referenced with conflicting namespaces", async (context) => {
  const root = await makeProject();
  context.after(() => rm(root, { recursive: true, force: true }));
  const projectPath = path.join(root, "VisualBridge.vbproject");
  const project = JSON.parse(await readFile(projectPath, "utf8")) as {
    typeMetadata: Array<{ namespace: string; path: string }>;
  };
  project.typeMetadata = [{ namespace: "Game", path: "Generated/Meta/Game.vbtypes.json" }];
  await writeFile(projectPath, JSON.stringify(project, undefined, 2) + "\n", "utf8");
  await setModuleMetadata(root, "Other", "Meta/Game.vbtypes.json", {
    formatVersion: 1,
    namespace: "Other",
    sourceHash: "sha256:" + "a".repeat(64),
    types: [],
  });
  const runtime = await openFileProjectRuntime({ projectRoot: root });
  await assert.rejects(() => indexUnityAssets(runtime), /conflicting namespaces/u);
});
