import type { DocumentCodec, DocumentType } from "@visualbridge/domain-v2";
import { err, ok, parseDocumentTypeId, parseStableId, type Result, type StableId } from "@visualbridge/kernel-v2";
import type { JsonObject, JsonValue } from "@visualbridge/contracts-v2";
import type { FieldDefinition, FieldValues } from "@visualbridge/form-module-v2";

export interface EntityComponent {
  readonly id: StableId;
  readonly typeId: StableId;
  readonly enabled: boolean;
  readonly values: FieldValues;
}

export interface EntityDocument {
  readonly id: StableId;
  readonly entityTypeId: StableId;
  readonly title: string;
  readonly properties: JsonObject;
  readonly components: readonly EntityComponent[];
}

export type EntityOperation =
  | { readonly kind: "renameEntity"; readonly title: string }
  | { readonly kind: "addComponent"; readonly component: EntityComponent }
  | { readonly kind: "removeComponent"; readonly componentId: StableId }
  | { readonly kind: "setComponentEnabled"; readonly componentId: StableId; readonly enabled: boolean }
  | { readonly kind: "setComponentValue"; readonly componentId: StableId; readonly fieldId: string; readonly value: JsonValue };

export interface EntityOperationRejection { readonly kind: "operationRejected"; readonly code: "componentAlreadyExists" | "componentMissing"; readonly message: string }

const component = (document: EntityDocument, id: StableId): EntityComponent | undefined => document.components.find((entry) => entry.id === id);

export function applyEntityOperation(document: EntityDocument, operation: EntityOperation): Result<EntityDocument, EntityOperationRejection> {
  switch (operation.kind) {
    case "renameEntity": return ok({ ...document, title: operation.title });
    case "addComponent": return component(document, operation.component.id) ? err({ kind: "operationRejected", code: "componentAlreadyExists", message: `Component '${operation.component.id}' already exists` }) : ok({ ...document, components: [...document.components, operation.component] });
    case "removeComponent": return component(document, operation.componentId) ? ok({ ...document, components: document.components.filter((entry) => entry.id !== operation.componentId) }) : err({ kind: "operationRejected", code: "componentMissing", message: `Component '${operation.componentId}' does not exist` });
    case "setComponentEnabled": return component(document, operation.componentId) ? ok({ ...document, components: document.components.map((entry) => entry.id === operation.componentId ? { ...entry, enabled: operation.enabled } : entry) }) : err({ kind: "operationRejected", code: "componentMissing", message: `Component '${operation.componentId}' does not exist` });
    case "setComponentValue": return component(document, operation.componentId) ? ok({ ...document, components: document.components.map((entry) => entry.id === operation.componentId ? { ...entry, values: { ...entry.values, [operation.fieldId]: operation.value } } : entry) }) : err({ kind: "operationRejected", code: "componentMissing", message: `Component '${operation.componentId}' does not exist` });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isJsonObject = (value: unknown): value is JsonObject => isRecord(value) && Object.values(value).every((entry) => entry === null || typeof entry === "string" || typeof entry === "number" || typeof entry === "boolean" || Array.isArray(entry) || isRecord(entry));

export const entityDocumentCodec: DocumentCodec<EntityDocument> = {
  decode: ({ text }) => {
    let value: unknown;
    try { value = JSON.parse(text); } catch { return err([{ path: "$", message: "Invalid JSON" }]); }
    if (!isRecord(value)) return err([{ path: "$", message: "Entity must be an object" }]);
    const id = typeof value.id === "string" ? parseStableId(value.id) : undefined;
    const entityTypeId = typeof value.entityTypeId === "string" ? parseStableId(value.entityTypeId) : undefined;
    if (!id?.ok || !entityTypeId?.ok || typeof value.title !== "string" || !isJsonObject(value.properties) || !Array.isArray(value.components)) return err([{ path: "$", message: "Entity shape is invalid" }]);
    const components = value.components.flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.typeId !== "string" || typeof entry.enabled !== "boolean" || !isRecord(entry.values)) return [];
      const componentId = parseStableId(entry.id);
      const componentTypeId = parseStableId(entry.typeId);
      return componentId.ok && componentTypeId.ok ? [{ id: componentId.value, typeId: componentTypeId.value, enabled: entry.enabled, values: entry.values as FieldValues }] : [];
    });
    return ok({ id: id.value, entityTypeId: entityTypeId.value, title: value.title, properties: value.properties, components });
  },
  encode: (document) => `${JSON.stringify(document, undefined, 2)}\n`,
};

export const createEntityDocumentType = (typeId: string): DocumentType<EntityDocument, EntityOperation> => {
  const parsed = parseDocumentTypeId(typeId);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return { id: parsed.value, editor: "entity", codec: entityDocumentCodec, operations: { apply: ({ document, operation }) => applyEntityOperation(document, operation) } };
};

export type EntityFieldCatalog = ReadonlyMap<StableId, readonly FieldDefinition[]>;
export * from "./editor.js";

import type { DomainModule } from "@visualbridge/domain-v2";

export const entityModule: DomainModule = {
  manifest: { id: "visualbridge.entity", editor: "entity", apiVersion: 2 },
  createDocumentType: (documentTypeId) => createEntityDocumentType(documentTypeId),
};
