import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { createMcpPorts } from "../../Source/Hosts/CLI/dist/runtime.js";

async function makeProject() {
  const root = await mkdtemp(path.join(tmpdir(), "visualbridge-unity-asset-cli-"));
  await mkdir(path.join(root, "Meta"), { recursive: true });
  await mkdir(path.join(root, "Assets/Game/Icons"), { recursive: true });
  await writeFile(path.join(root, "Assets/Game/Icons/hero.png"), "hero", "utf8");
  await writeFile(path.join(root, "Meta/Game.vbtypes.json"), JSON.stringify({
    formatVersion: 1,
    namespace: "Game",
    sourceHash: `sha256:${"b".repeat(64)}`,
    types: [{
      typeId: "Game.Settings",
      csharpType: "Game.Settings",
      kind: "class",
      isValueType: false,
      supportsDerivedTypes: false,
      allowedDerivedTypeIds: [],
      reservedTags: [],
      fields: [{
        id: "icon",
        name: "Icon",
        tag: 1,
        type: { kind: "named", typeId: "string" },
        editor: { kind: "reference" },
        defaultValue: "",
        reference: { kind: "unity.asset", target: {
          resourceType: "UnityEngine.Sprite",
          rootDirectory: "Assets/Game/Icons",
          pathFormat: "relativePath",
        } },
      }],
    }],
  }, null, 2) + "\n", "utf8");
  await writeFile(path.join(root, "VisualBridge.vbproject"), JSON.stringify({
    formatVersion: 2,
    projectId: "unity.asset.cli",
    externRoot: "Generated",
    typeMetadata: [{ namespace: "Game", path: "Meta/Game.vbtypes.json" }],
    documentRoots: ["Config"],
    modules: [],
    documentTypes: [],
  }, null, 2) + "\n", "utf8");
  return root;
}

test("CLI reference route searches and resolves Unity assets", async (context) => {
  const root = await makeProject();
  context.after(() => rm(root, { recursive: true, force: true }));
  const ports = await createMcpPorts({ projectRoot: root });
  const target = {
    resourceType: "UnityEngine.Sprite",
    rootDirectory: "Assets/Game/Icons",
    pathFormat: "relativePath",
  };
  const searched = await ports.visualbridge_references.execute({
    action: "search",
    kind: "unity.asset",
    target,
    query: "hero",
  });
  assert.equal(searched.status, "ok");
  assert.equal(searched.data.results[0].value, "hero.png");
  const resolved = await ports.visualbridge_references.execute({
    action: "resolve",
    kind: "unity.asset",
    target,
    value: "hero.png",
  });
  assert.equal(resolved.status, "ok");
  assert.equal(resolved.data.result.location.path, "Assets/Game/Icons/hero.png");
});
