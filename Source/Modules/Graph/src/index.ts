import { graphAuthoring } from "./authoring.js";
export { graphAuthoring };
export * from "./codec.js";
export * from "./model.js";
export * from "./operations.js";
export * from "./editor.js";
export * from "./mcp.js";

import { composeDomainModule, type DomainModule, type DomainModuleExtension } from "@visualbridge/domain";

const baseGraphModule: DomainModule = {
  manifest: { id: "visualbridge.graph", editor: "graph", apiVersion: 2 },
  createDocumentType: (documentTypeId, catalogs = []) => graphAuthoring(documentTypeId, catalogs as Parameters<typeof graphAuthoring>[1]),
};

export function createGraphModule(extensions: readonly DomainModuleExtension[] = []): DomainModule {
  return composeDomainModule(baseGraphModule, extensions);
}

export const graphModule: DomainModule = createGraphModule();

import { parseDocumentTypeId } from "@visualbridge/kernel";
import type { DocumentType } from "@visualbridge/domain";
import { graphDocumentCodec } from "./codec.js";
import { applyGraphOperation, type GraphOperation } from "./operations.js";
import type { GraphDocument } from "./model.js";

export function createGraphDocumentType(editorId: string): DocumentType<GraphDocument, GraphOperation> {
  const documentTypeId = parseDocumentTypeId(editorId);
  if (!documentTypeId.ok) throw new Error(documentTypeId.error.message);
  return { id: documentTypeId.value, editor: "graph", codec: graphDocumentCodec, operations: { apply: ({ document, operation }) => applyGraphOperation(document, operation) } };
}
