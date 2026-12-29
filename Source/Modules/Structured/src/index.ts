import type { JsonObject, JsonValue } from "@visualbridge/contracts-v2";
import type { DocumentCodec, DocumentType } from "@visualbridge/domain-v2";
import { err, ok, parseDocumentTypeId, parseStableId, type Result, type StableId } from "@visualbridge/kernel-v2";
import type { FieldDefinition, FieldValues } from "@visualbridge/form-module-v2";

export interface StructuredDocument {
  readonly id: StableId;
  readonly typeId: StableId;
  readonly values: FieldValues;
  readonly metadata: JsonObject;
}

export type StructuredOperation =
  | { readonly kind: "setValue"; readonly fieldId: string; readonly value: JsonValue }
  | { readonly kind: "removeValue"; readonly fieldId: string };

export interface StructuredOperationRejection { readonly kind: "operationRejected"; readonly code: "fieldMissing"; readonly message: string }

export const applyStructuredOperation = (document: StructuredDocument, operation: StructuredOperation): Result<StructuredDocument, StructuredOperationRejection> => {
  switch (operation.kind) {
    case "setValue": return ok({ ...document, values: { ...document.values, [operation.fieldId]: operation.value } });
    case "removeValue":
      if (!(operation.fieldId in document.values)) return err({ kind: "operationRejected", code: "fieldMissing", message: `Field '${operation.fieldId}' does not exist` });
      const values = { ...document.values };
      delete values[operation.fieldId];
      return ok({ ...document, values });
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isJsonObject = (value: unknown): value is JsonObject => isRecord(value);

export const structuredDocumentCodec: DocumentCodec<StructuredDocument> = {
  decode: ({ text }) => {
    let value: unknown;
    try { value = JSON.parse(text); } catch { return err([{ path: "$", message: "Invalid JSON" }]); }
    if (!isRecord(value) || typeof value.id !== "string" || typeof value.typeId !== "string" || !isRecord(value.values) || !isJsonObject(value.metadata)) return err([{ path: "$", message: "Structured document shape is invalid" }]);
    const id = parseStableId(value.id);
    const typeId = parseStableId(value.typeId);
    if (!id.ok || !typeId.ok) return err([{ path: "$", message: "Structured document identifiers are invalid" }]);
    return ok({ id: id.value, typeId: typeId.value, values: value.values as FieldValues, metadata: value.metadata });
  },
  encode: (document) => `${JSON.stringify(document, undefined, 2)}\n`,
};

export const createStructuredDocumentType = (typeId: string): DocumentType<StructuredDocument, StructuredOperation> => {
  const parsed = parseDocumentTypeId(typeId);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return { id: parsed.value, editor: "structured", codec: structuredDocumentCodec, operations: { apply: ({ document, operation }) => applyStructuredOperation(document, operation) } };
};

export type StructuredFieldCatalog = readonly FieldDefinition[];
export * from "./editor.js";

import type { DomainModule } from "@visualbridge/domain-v2";

export const structuredModule: DomainModule = {
  manifest: { id: "visualbridge.structured", editor: "structured", apiVersion: 2 },
  createDocumentType: (documentTypeId) => createStructuredDocumentType(documentTypeId),
};
