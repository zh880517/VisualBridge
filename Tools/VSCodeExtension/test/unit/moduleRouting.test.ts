import assert from "node:assert/strict";
import test from "node:test";
import { hasElementTarget, isReferenceLocation, isTextPreview } from "../../src/editor/referenceLocation";

const document = { projectId: "org.story", documentTypeId: "story", path: "Story/chapter-1.story" };

test("document and module-defined element targets differ without an editor allowlist", () => {
  assert.ok(isReferenceLocation(document));
  assert.equal(hasElementTarget(document), false);
  assert.equal(hasElementTarget({ ...document, documentId: "chapter-1" }), false);
  assert.equal(hasElementTarget({ ...document, elementKind: "line", elementId: "intro" }), true);
  assert.equal(hasElementTarget({ ...document, sheetId: "Skills", rowId: "skill_1" }), true);
  assert.equal(hasElementTarget({ ...document, sheetId: "Skills" }), true);
});

test("malformed and non-project-relative locations cannot reach a module", () => {
  for (const path of ["", "/", ".", "C:/foo", "file:/foo", "x\\foo", "x//foo", "x/../foo", "x/./foo", "x/\0foo"]) {
    assert.equal(isReferenceLocation({ ...document, path }), false, path);
  }
  for (const input of [null, undefined, [], {}, { ...document, elementKind: 123 }, { ...document, projectId: "" }]) {
    assert.equal(isReferenceLocation(input), false);
  }
});

test("unknown storage only allows a preview of valid UTF-8 text", () => {
  assert.equal(isTextPreview(Buffer.from("中文\n{}")), true);
  assert.equal(isTextPreview(Buffer.from([80, 75, 3, 4, 0])), false);
  assert.equal(isTextPreview(Buffer.from([0xff, 0xfe])), false);
  assert.equal(isTextPreview(Buffer.from([0x01, 0x0a])), false);
});
