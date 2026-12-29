import { graphAuthoring } from "./authoring.js";
export { graphAuthoring };
export * from "./codec.js";
export * from "./model.js";
export * from "./operations.js";
export * from "./editor.js";

import type { DomainModule } from "@visualbridge/domain-v2";

export const graphModule: DomainModule = {
  manifest: { id: "visualbridge.graph", editor: "graph", apiVersion: 2 },
  createDocumentType: (documentTypeId) => graphAuthoring(documentTypeId, []),
};

import { parseDocumentTypeId } from "@visualbridge/kernel-v2";
import type { DocumentType } from "@visualbridge/domain-v2";
import { graphDocumentCodec } from "./codec.js";
import { applyGraphOperation, type GraphOperation } from "./operations.js";
import type { GraphDocument } from "./model.js";

export function createGraphDocumentType(editorId: string): DocumentType<GraphDocument, GraphOperation> {
  const documentTypeId = parseDocumentTypeId(editorId);
  if (!documentTypeId.ok) throw new Error(documentTypeId.error.message);
  return { id: documentTypeId.value, editor: "graph", codec: graphDocumentCodec, operations: { apply: ({ document, operation }) => applyGraphOperation(document, operation) } };
}
