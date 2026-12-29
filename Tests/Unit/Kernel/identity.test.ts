import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseContentHash, parseSourcePath } from "../../../Source/Kernel/dist/index.js";

test("source paths are project-relative", () => {
  const result = parseSourcePath("Documents/graph.json");
  assert.equal(result.ok, true);
});

test("absolute source paths are rejected at the boundary", () => {
  const result = parseSourcePath("/Documents/graph.json");
  assert.equal(result.ok, false);
});

test("content hashes are normalized to lowercase", () => {
  const result = parseContentHash("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
});
