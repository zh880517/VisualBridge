import { entityAuthoring } from "./authoring.js";
export { entityAuthoring };
import type { DocumentCodec, DocumentType } from "@visualbridge/domain";
import { err, ok, parseDocumentTypeId, parseStableId, type Result, type StableId } from "@visualbridge/kernel";
import type { JsonObject, JsonValue } from "@visualbridge/contracts";
import type { FieldDefinition, FieldValues } from "@visualbridge/form-module";
import { schemaIssues } from "@visualbridge/form-module";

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
  | { readonly kind: "setComponentValue"; readonly componentId: StableId; readonly fieldId: string; readonly value: JsonValue }
  | { readonly type: "entity.setTitle"; readonly title: string }
  | { readonly type: "entity.setProperty"; readonly propertyId: StableId; readonly value: JsonValue }
  | { readonly type: "entity.addComponent"; readonly componentId: StableId; readonly componentTypeId: StableId; readonly index?: number }
  | { readonly type: "entity.renameComponent"; readonly componentId: StableId; readonly newComponentId: StableId }
  | { readonly type: "entity.removeComponent"; readonly componentId: StableId }
  | { readonly type: "entity.moveComponent"; readonly componentId: StableId; readonly index: number }
  | { readonly type: "entity.setComponentEnabled"; readonly componentId: StableId; readonly enabled: boolean }
  | { readonly type: "entity.setComponentProperty"; readonly componentId: StableId; readonly propertyId: StableId; readonly value: JsonValue }
  | { readonly type: "entity.duplicateComponent"; readonly componentId: StableId; readonly newComponentId: StableId; readonly index?: number };

export interface EntityOperationRejection { readonly kind: "operationRejected"; readonly code: "componentAlreadyExists" | "componentMissing"; readonly message: string }

const component = (document: EntityDocument, id: StableId): EntityComponent | undefined => document.components.find((entry) => entry.id === id);

export function applyEntityOperation(document: EntityDocument, operation: EntityOperation): Result<EntityDocument, EntityOperationRejection> {
  if ("type" in operation) {
    switch (operation.type) {
      case "entity.setTitle": return ok({ ...document, title: operation.title });
      case "entity.setProperty": return ok({ ...document, properties: { ...document.properties, [operation.propertyId]: operation.value } });
      case "entity.addComponent": {
        if (component(document, operation.componentId)) return err({ kind: "operationRejected", code: "componentAlreadyExists", message: `Component '${operation.componentId}' already exists` });
        const value: EntityComponent = { id: operation.componentId, typeId: operation.componentTypeId, enabled: true, values: {} };
        const index = operation.index ?? document.components.length;
        if (!Number.isInteger(index) || index < 0 || index > document.components.length) return err({ kind: "operationRejected", code: "componentMissing", message: `Component index '${index}' is invalid` });
        return ok({ ...document, components: [...document.components.slice(0, index), value, ...document.components.slice(index)] });
      }
      case "entity.renameComponent": {
        if (!component(document, operation.componentId) || component(document, operation.newComponentId)) return err({ kind: "operationRejected", code: "componentMissing", message: `Component rename target is invalid` });
        return ok({ ...document, components: document.components.map((entry) => entry.id === operation.componentId ? { ...entry, id: operation.newComponentId } : entry) });
      }
      case "entity.removeComponent": return applyEntityOperation(document, { kind: "removeComponent", componentId: operation.componentId });
      case "entity.moveComponent": {
        const current = document.components.findIndex((entry) => entry.id === operation.componentId);
        if (current < 0 || !Number.isInteger(operation.index) || operation.index < 0 || operation.index >= document.components.length) return err({ kind: "operationRejected", code: "componentMissing", message: `Component move target is invalid` });
        const components = [...document.components]; const [value] = components.splice(current, 1); components.splice(operation.index, 0, value!); return ok({ ...document, components });
      }
      case "entity.setComponentEnabled": return applyEntityOperation(document, { kind: "setComponentEnabled", componentId: operation.componentId, enabled: operation.enabled });
      case "entity.setComponentProperty": return applyEntityOperation(document, { kind: "setComponentValue", componentId: operation.componentId, fieldId: operation.propertyId, value: operation.value });
      case "entity.duplicateComponent": {
        const source = component(document, operation.componentId);
        if (!source || component(document, operation.newComponentId)) return err({ kind: "operationRejected", code: "componentMissing", message: `Component duplicate target is invalid` });
        const copy = { ...source, id: operation.newComponentId, values: { ...source.values } };
        const index = operation.index ?? document.components.length;
        return ok({ ...document, components: [...document.components.slice(0, index), copy, ...document.components.slice(index)] });
      }
    }
  }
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
    if (value.formatVersion === 1 && typeof value.documentId === "string") {
      const formalIssues = schemaIssues("entity", value);
      if (formalIssues.length > 0) return err(formalIssues.map((entry) => ({ path: entry.path, message: entry.message })));
    }
    const documentId = typeof value.documentId === "string" ? value.documentId : value.id;
    const id = typeof documentId === "string" ? parseStableId(documentId) : undefined;
    const entityTypeId = typeof value.entityTypeId === "string" ? parseStableId(value.entityTypeId) : undefined;
    if (!id?.ok || !entityTypeId?.ok || typeof value.title !== "string" || !isJsonObject(value.properties) || !Array.isArray(value.components)) return err([{ path: "$", message: "Entity shape is invalid" }]);
    const components: EntityComponent[] = [];
    for (const [index, entry] of value.components.entries()) {
      if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.enabled !== "boolean") return err([{ path: `components[${index}]`, message: "Entity component shape is invalid" }]);
      const componentId = parseStableId(entry.id);
      const componentTypeId = parseStableId(typeof entry.componentTypeId === "string" ? entry.componentTypeId : String(entry.typeId ?? ""));
      const properties = isRecord(entry.properties) ? entry.properties : entry.values;
      if (!componentId.ok || !componentTypeId.ok || !isRecord(properties)) return err([{ path: `components[${index}]`, message: "Entity component identifiers or properties are invalid" }]);
      components.push({ id: componentId.value, typeId: componentTypeId.value, enabled: entry.enabled, values: properties as FieldValues });
    }
    return ok({ id: id.value, entityTypeId: entityTypeId.value, title: value.title, properties: value.properties, components });
  },
  encode: (document) => `${JSON.stringify({
    formatVersion: 1,
    documentId: document.id,
    entityTypeId: document.entityTypeId,
    title: document.title,
    properties: document.properties,
    components: document.components.map((component) => ({ id: component.id, componentTypeId: component.typeId, enabled: component.enabled, properties: component.values })),
  }, undefined, 2)}\n`,
};

export const createEntityDocumentType = (typeId: string): DocumentType<EntityDocument, EntityOperation> => {
  const parsed = parseDocumentTypeId(typeId);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return { id: parsed.value, editor: "entity", codec: entityDocumentCodec, operations: { apply: ({ document, operation }) => applyEntityOperation(document, operation) } };
};

export type EntityFieldCatalog = ReadonlyMap<StableId, readonly FieldDefinition[]>;
export * from "./editor.js";
export * from "./mcp.js";

import { composeDomainModule, type DomainModule, type DomainModuleExtension } from "@visualbridge/domain";

const baseEntityModule: DomainModule = {
  manifest: { id: "visualbridge.entity", editor: "entity", apiVersion: 2 },
  createDocumentType: (documentTypeId, catalogs = []) => entityAuthoring(documentTypeId, catalogs as Parameters<typeof entityAuthoring>[1]),
};

export function createEntityModule(extensions: readonly DomainModuleExtension[] = []): DomainModule {
  return composeDomainModule(baseEntityModule, extensions);
}

export const entityModule: DomainModule = createEntityModule();
