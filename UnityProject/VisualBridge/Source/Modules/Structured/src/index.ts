import { structuredAuthoring } from "./authoring.js";
export { structuredAuthoring };
import type { JsonObject, JsonValue } from "@visualbridge/contracts";
import type { DocumentCodec, DocumentType } from "@visualbridge/domain";
import { err, ok, parseDocumentTypeId, parseStableId, type Result, type StableId } from "@visualbridge/kernel";
import type { FieldDefinition, FieldValues } from "@visualbridge/form-module";
import { schemaIssues } from "@visualbridge/form-module";

export interface StructuredDocument {
  readonly id: StableId;
  readonly typeId: StableId;
  readonly values: FieldValues;
  readonly metadata: JsonObject;
}

export type StructuredOperation =
  | { readonly kind: "setValue"; readonly fieldId: string; readonly value: JsonValue }
  | { readonly kind: "removeValue"; readonly fieldId: string }
  | { readonly type: "structured.setField"; readonly fieldId: string; readonly value: JsonValue };

export interface StructuredOperationRejection { readonly kind: "operationRejected"; readonly code: "fieldMissing"; readonly message: string }

export const applyStructuredOperation = (document: StructuredDocument, operation: StructuredOperation): Result<StructuredDocument, StructuredOperationRejection> => {
  const kind = "type" in operation ? "setValue" : operation.kind;
  const fieldId = operation.fieldId;
  if (kind === "setValue") {
    const value = "value" in operation ? operation.value : undefined;
    return value === undefined ? err({ kind: "operationRejected", code: "fieldMissing", message: `Field '${fieldId}' does not have a value` }) : ok({ ...document, values: { ...document.values, [fieldId]: value } });
  }
  if (!(fieldId in document.values)) return err({ kind: "operationRejected", code: "fieldMissing", message: `Field '${fieldId}' does not exist` });
  const values = { ...document.values };
  delete values[fieldId];
  return ok({ ...document, values });
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isJsonObject = (value: unknown): value is JsonObject => isRecord(value);

export const structuredDocumentCodec: DocumentCodec<StructuredDocument> = {
  decode: ({ text }) => {
    let value: unknown;
    try { value = JSON.parse(text); } catch { return err([{ path: "$", message: "Invalid JSON" }]); }
    if (!isRecord(value)) return err([{ path: "$", message: "Structured document shape is invalid" }]);
    if (value.formatVersion === 1 && typeof value.documentId === "string") {
      const formalIssues = schemaIssues("structured", value);
      if (formalIssues.length > 0) return err(formalIssues.map((entry) => ({ path: entry.path, message: entry.message })));
    }
    const documentId = typeof value.documentId === "string" ? value.documentId : value.id;
    const properties = isRecord(value.properties) ? value.properties : value.values;
    if (typeof documentId !== "string" || !isRecord(properties)) return err([{ path: "$", message: "Structured document shape is invalid" }]);
    const id = parseStableId(documentId);
    const typeId = parseStableId(typeof value.typeId === "string" ? value.typeId : documentId);
    if (!id.ok || !typeId.ok) return err([{ path: "$", message: "Structured document identifiers are invalid" }]);
    return ok({ id: id.value, typeId: typeId.value, values: properties as FieldValues, metadata: (isRecord(value.metadata) ? value.metadata : {}) as JsonObject });
  },
  encode: (document) => `${JSON.stringify({ formatVersion: 1, documentId: document.id, properties: document.values }, undefined, 2)}\n`,
};

export const createStructuredDocumentType = (typeId: string): DocumentType<StructuredDocument, StructuredOperation> => {
  const parsed = parseDocumentTypeId(typeId);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return { id: parsed.value, editor: "structured", codec: structuredDocumentCodec, operations: { apply: ({ document, operation }) => applyStructuredOperation(document, operation) } };
};

export type StructuredFieldCatalog = readonly FieldDefinition[];
export * from "./editor.js";
export * from "./mcp.js";

import { composeDomainModule, type DomainModule, type DomainModuleExtension } from "@visualbridge/domain";

const baseStructuredModule: DomainModule = {
  manifest: { id: "visualbridge.structured", editor: "structured", apiVersion: 2 },
  createDocumentType: (documentTypeId, catalogs = []) => structuredAuthoring(documentTypeId, catalogs as Parameters<typeof structuredAuthoring>[1]),
};

export function createStructuredModule(extensions: readonly DomainModuleExtension[] = []): DomainModule {
  return composeDomainModule(baseStructuredModule, extensions);
}

export const structuredModule: DomainModule = createStructuredModule();
