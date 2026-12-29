import { strict as assert } from "node:assert";
import { test } from "node:test";
import { planLifecycle } from "../../../Source/Domain/dist/index.js";
import { parseDocumentTypeId, parseProjectId, parseSourcePath } from "../../../Source/Kernel/dist/index.js";

const projectId = parseProjectId("sample");
const typeId = parseDocumentTypeId("sample.graph");
const sourcePath = parseSourcePath("Graphs/A.vbgraph");
assert.equal(projectId.ok && typeId.ok && sourcePath.ok, true);
if (!projectId.ok || !typeId.ok || !sourcePath.ok) throw new Error("fixture identifiers are invalid");

const target = { projectId: projectId.value, documentTypeId: typeId.value, editor: "graph", path: sourcePath.value };

test("lifecycle preview rejects an existing create target", () => {
  const result = planLifecycle({ kind: "create", target, parameters: {}, text: "{}\n" }, { existingPaths: new Set([sourcePath.value]), snapshotToken: "snapshot" });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "targetExists");
});

test("lifecycle preview produces deterministic copy mutation", () => {
  const destination = parseSourcePath("Graphs/B.vbgraph");
  assert.equal(destination.ok, true);
  if (!destination.ok) return;
  const result = planLifecycle({ kind: "copy", source: target, target: { ...target, path: destination.value } }, { existingPaths: new Set([sourcePath.value]), snapshotToken: "snapshot" });
  assert.equal(result.ok, true);
  if (result.ok) assert.deepEqual(result.value.mutations, [{ kind: "copy", source: sourcePath.value, target: destination.value }]);
});
