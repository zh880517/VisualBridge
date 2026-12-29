import { strict as assert } from "node:assert";
import { test } from "node:test";
import { OpenDocumentHandler, SaveDocumentHandler } from "../../../Source/Application/dist/index.js";
import { DocumentSession, DocumentTypeRegistry } from "../../../Source/Domain/dist/index.js";
import { parseContentHash, parseDocumentId, parseDocumentTypeId, parseProjectId, parseSourcePath } from "../../../Source/Kernel/dist/index.js";

const projectId = parseProjectId("example.project");
const documentId = parseDocumentId("document-1");
const documentTypeId = parseDocumentTypeId("example.text");
const sourcePath = parseSourcePath("Documents/example.txt");
const contentHash = parseContentHash("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
if (!projectId.ok || !documentId.ok || !documentTypeId.ok || !sourcePath.ok || !contentHash.ok) throw new Error("test value construction failed");

const type = {
  id: documentTypeId.value,
  editor: "example",
  codec: {
    decode: ({ text }: { readonly sourcePath: typeof sourcePath.value; readonly text: string }) => ({ ok: true as const, value: text }),
    encode: (document: string) => document,
  },
  operations: { apply: ({ document }: { readonly document: string; readonly operation: unknown }) => ({ ok: true as const, value: document }) },
};

const runtime = (written: { readonly contentHash: typeof contentHash.value }) => {
  const types = new DocumentTypeRegistry();
  types.register(type);
  types.freeze();
  return {
    projects: { get: () => { throw new Error("unused in document command test"); } },
    types,
    reader: { read: async () => ({ sourcePath: sourcePath.value, contentHash: contentHash.value, text: "document" }) },
    writer: { write: async () => written },
  };
};

test("open command decodes bytes and creates a session", async () => {
  const handler = new OpenDocumentHandler(runtime({ contentHash: contentHash.value }));
  const result = await handler.execute({ projectId: projectId.value, documentId: documentId.value, documentTypeId: documentTypeId.value, sourcePath: sourcePath.value });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.value.snapshot.document, "document");
});

test("save command sends the session snapshot to the writer port", async () => {
  const runtimeValue = runtime({ contentHash: contentHash.value });
  const session = DocumentSession.open({ type, documentId: documentId.value, sourcePath: sourcePath.value, baseHash: contentHash.value, document: "document" });
  const handler = new SaveDocumentHandler(runtimeValue);
  const result = await handler.execute({ projectId: projectId.value, session });
  assert.equal(result.ok, true);
});

test("open command maps a source read failure to a stable application result", async () => {
  const runtimeValue = runtime({ contentHash: contentHash.value });
  runtimeValue.reader.read = async () => { throw new Error("disk unavailable"); };
  const result = await new OpenDocumentHandler(runtimeValue).execute({ projectId: projectId.value, documentId: documentId.value, documentTypeId: documentTypeId.value, sourcePath: sourcePath.value });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "sourceReadFailed");
});

test("save command maps a source conflict to a retryable application result", async () => {
  const runtimeValue = runtime({ contentHash: contentHash.value });
  runtimeValue.writer.write = async () => { const error = new Error("changed"); error.name = "SourceConflictError"; throw error; };
  const session = DocumentSession.open({ type, documentId: documentId.value, sourcePath: sourcePath.value, baseHash: contentHash.value, document: "document" });
  const result = await new SaveDocumentHandler(runtimeValue).execute({ projectId: projectId.value, session });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "sourceConflict");
});
