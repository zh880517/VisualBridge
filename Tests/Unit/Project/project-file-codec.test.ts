import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseProjectFile, serializeProjectFile } from "../../../Source/Adapters/dist/index.js";

const validProject = {
  projectId: "example.project",
  externRoot: ".",
  artifacts: {
    shared: { entry: "Generated/shared.js", hash: `sha256:${"0".repeat(64)}` },
    modules: { entry: "Generated/modules.vbmodule.js", hash: `sha256:${"0".repeat(64)}` },
    mcp: { entry: "Generated/mcp.js", hash: `sha256:${"0".repeat(64)}` },
  },
  documentRoots: ["Documents"],
  modules: [
    {
      id: "example.graph",
      typeMetadata: [],
      export: { formatId: "example.bytes", outputRoot: "Compiled/Example", extension: ".bytes" },
    },
  ],
  documentTypes: [
    { id: "example.graph", editor: "graph", include: ["Documents/*.vbgraph"], exclude: [], catalogs: [] },
  ],
};

test("project codec produces a strict domain definition", () => {
  const result = parseProjectFile(JSON.stringify(validProject));
  assert.equal(result.success, true);
  if (result.success) {
    assert.equal(result.value.projectId, "example.project");
    assert.equal(result.value.documentTypes[0]?.editor, "graph");
  }
});

test("project codec reports unknown properties at the boundary", () => {
  const result = parseProjectFile(JSON.stringify({ ...validProject, legacy: true }));
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.issues.some((item) => item.path === "$.legacy"), true);
});

test("project codec serializes a parsed definition deterministically", () => {
  const result = parseProjectFile(JSON.stringify(validProject));
  assert.equal(result.success, true);
  if (result.success) assert.equal(serializeProjectFile(result.value).endsWith("\n"), true);
});

test("externRoot may point to a normalized parent-relative artifact root", () => {
  const result = parseProjectFile(JSON.stringify({ ...validProject, externRoot: "../VisualBridgeExtern" }));
  assert.equal(result.success, true);
});

test("project codec rejects duplicate document type identifiers", () => {
  const result = parseProjectFile(JSON.stringify({ ...validProject, documentTypes: [...validProject.documentTypes, validProject.documentTypes[0]] }));
  assert.equal(result.success, false);
});

test("project codec reserves the unity.asset reference kind", () => {
  const result = parseProjectFile(JSON.stringify({
    ...validProject,
    providers: [{ id: "assets", entry: "Providers/assets.mjs", args: [], capabilities: { reference: { kinds: ["unity.asset"] } } }],
  }));
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.issues.some((item) => item.code === "project.referenceKindConflict"), true);
});

test("project codec requires all three hashed artifacts", () => {
  const result = parseProjectFile(JSON.stringify({
    ...validProject,
    artifacts: { ...validProject.artifacts, mcp: { entry: "Generated/mcp.js", hash: "sha256:invalid" } },
  }));
  assert.equal(result.success, false);
  if (!result.success) assert.equal(result.issues.some((item) => item.path === "artifacts.mcp.hash"), true);
});
