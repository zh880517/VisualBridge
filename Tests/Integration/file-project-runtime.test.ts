import { strict as assert } from "node:assert";
import { test } from "node:test";
import { openFileProjectRuntime } from "../../Source/Hosts/Composition/dist/index.js";
import { parseProjectId } from "../../Source/Kernel/dist/index.js";

test("host composition builds one runtime from a Project File", async () => {
  const runtime = await openFileProjectRuntime({ projectRoot: "UnityProject", projectFileName: "Config/VisualBridge.vbproject" });
  const projectId = parseProjectId("visualbridge.unity-sample");
  assert.equal(projectId.ok, true);
  if (!projectId.ok) return;
  const project = runtime.projects.get(projectId.value);
  assert.equal(project.projectId, "visualbridge.unity-sample");
  assert.equal(runtime.types.list().length, 4);
});
