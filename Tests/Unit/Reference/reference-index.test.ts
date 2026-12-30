import { strict as assert } from "node:assert";
import { test } from "node:test";
import { inspectModel, resolveCandidates, type Identity, type Selector } from "../../../Source/Domain/dist/index.js";
import { referenceIssues } from "../../../Source/Hosts/Composition/dist/index.js";

test("structured field metadata indexes unity.asset references", () => {
  const selector = {
    projectId: "sample.project",
    documentTypeId: "sample.settings",
    editor: "structured",
    path: "Config/Game.settings",
  } as Selector;
  const model = {
    documentId: "settings-1",
    properties: { icon: "Icons/hero.png" },
  } as never;
  const catalog = {
    configTypes: [{
      id: "sample.settings",
      properties: [{
        id: "icon",
        reference: {
          kind: "unity.asset",
          target: {
            resourceType: "UnityEngine.Sprite",
            rootDirectory: "Assets/Game/Icons",
            pathFormat: "relativePath",
          },
        },
      }],
    }],
  } as never;

  const indexed = inspectModel(selector, model, [catalog]);
  assert.equal(indexed.references.length, 1);
  assert.deepEqual(indexed.references[0], {
    kind: "unity.asset",
    target: {
      resourceType: "UnityEngine.Sprite",
      rootDirectory: "Assets/Game/Icons",
      pathFormat: "relativePath",
    },
    value: "Icons/hero.png",
    allowMissing: false,
    owner: "document",
    pointer: ["properties", "icon"],
    path: "Config/Game.settings",
  });
});

test("unity.asset provider candidates resolve through the shared reference index", () => {
  const target = {
    resourceType: "UnityEngine.Sprite",
    rootDirectory: "Assets/Game/Icons",
    pathFormat: "fileName",
  };
  const candidate: Identity = {
    identityKey: "unity.asset:Assets/Game/Icons:hero.png",
    kind: "unity.asset",
    value: "hero.png",
    title: "hero.png",
    target,
    location: {
      projectId: "sample.project",
      documentTypeId: "unity.asset",
      path: "Assets/Game/Icons/hero.png",
    },
    pointer: [],
  };
  const reference = {
    kind: "unity.asset",
    target,
    value: "hero.png",
    allowMissing: false,
    owner: "document",
    pointer: ["properties", "icon"],
    path: "Config/Game.settings",
  };
  assert.deepEqual(resolveCandidates([candidate], reference), [candidate]);
  assert.deepEqual(referenceIssues([candidate], [reference]), []);
});

test("missing unity.asset references remain diagnosable", () => {
  const reference = {
    kind: "unity.asset",
    target: {
      resourceType: "UnityEngine.Sprite",
      rootDirectory: "Assets/Game/Icons",
      pathFormat: "fileName",
    },
    value: "missing.png",
    allowMissing: false,
    owner: "document",
    pointer: ["properties", "icon"],
    path: "Config/Game.settings",
  };
  const issues = referenceIssues([], [reference]);
  assert.equal(issues.length, 1);
  assert.equal(issues[0]?.code, "reference.missing");
});
