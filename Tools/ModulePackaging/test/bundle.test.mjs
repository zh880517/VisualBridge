import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const output = path.join(root, "Products", "Extensions", "Modules");
const require = createRequire(import.meta.url);
for (const editor of ["graph", "entity", "structured", "table"]) {
  await testBundle(editor);
}

async function testBundle(editor) {
  const file = path.join(output, `${editor}.vbmodule.js`);
  const source = await readFile(file, "utf8");
  assert.match(source, /module\.exports|exports\./u, `${editor} bundle must expose CommonJS exports`);
  const loaded = require(file);
  assert.equal(loaded.manifest.editor, editor);
  assert.equal(loaded.manifest.apiVersion, 2);
  assert.equal(typeof loaded.createDocumentType, "function");
}
