import { strict as assert } from "node:assert";
import { test } from "node:test";
import { parseContentHash, parseDocumentId, parseDocumentTypeId, parseSourcePath } from "../../../Source/Kernel/dist/index.js";
import { DocumentSession, DocumentTypeRegistry } from "../../../Source/Domain/dist/index.js";

const documentId = parseDocumentId("document-1");
const documentTypeId = parseDocumentTypeId("example.text");
const sourcePath = parseSourcePath("Documents/example.txt");
const baseHash = parseContentHash("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
if (!documentId.ok || !documentTypeId.ok || !sourcePath.ok || !baseHash.ok) throw new Error("test value construction failed");

const type = {
  id: documentTypeId.value,
  editor: "example",
  codec: {
    decode: ({ text }: { readonly sourcePath: typeof sourcePath.value; readonly text: string }) => ({ ok: true as const, value: text }),
    encode: (document: string) => document,
  },
  operations: {
    apply: ({ document, operation }: { readonly document: string; readonly operation: { readonly value: string } }) => ({
      ok: true as const,
      value: `${document}${operation.value}`,
    }),
  },
};

test("document sessions apply operations through the registered policy", () => {
  const session = DocumentSession.open({
    type,
    documentId: documentId.value,
    sourcePath: sourcePath.value,
    baseHash: baseHash.value,
    document: "initial",
  });
  const next = session.apply({ value: "-updated" });
  assert.equal(next.ok, true);
  if (next.ok) assert.equal(next.value.snapshot.document, "initial-updated");
  assert.equal(session.snapshot.document, "initial");
});

test("document type registry freezes after composition", () => {
  const registry = new DocumentTypeRegistry();
  registry.register(type);
  registry.freeze();
  assert.throws(() => registry.register(type));
});
