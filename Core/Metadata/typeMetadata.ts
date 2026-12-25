import { createHash } from "node:crypto";
import { canonicalJsonStringify } from "../Ordering/canonicalJson";
import type { JsonValue } from "../Form/field";

export const TYPE_METADATA_FORMAT_VERSION = 1;
export const TYPE_METADATA_HASH_PATTERN = /^(?:sha256:)?[0-9a-f]{64}$/u;

export type TypeMetadataIssue = {
  readonly code: string;
  readonly path: string;
  readonly message: string;
};

export type TypeMetadataParseResult =
  | { readonly success: true; readonly value: TypeMetadataDocument }
  | { readonly success: false; readonly issues: readonly TypeMetadataIssue[] };

export interface TypeMetadataDocument {
  readonly formatVersion: typeof TYPE_METADATA_FORMAT_VERSION;
  readonly namespace: string;
  readonly sourceHash: string;
  readonly types: readonly TypeMetadataType[];
}

export interface TypeMetadataReferenceFlags {
  readonly allowDerivedTypes?: boolean;
  readonly allowDerivedElementTypes?: boolean;
}

export type TypeMetadataTypeReference =
  | ({ readonly kind: "named"; readonly typeId: string } & TypeMetadataReferenceFlags)
  | ({ readonly kind: "array" | "list" | "set"; readonly element: TypeMetadataTypeReference } & TypeMetadataReferenceFlags)
  | ({ readonly kind: "dictionary"; readonly key: TypeMetadataTypeReference; readonly value: TypeMetadataTypeReference } & TypeMetadataReferenceFlags);

export interface TypeMetadataField {
  readonly id: string;
  readonly name: string;
  readonly tag: number;
  readonly type: TypeMetadataTypeReference;
  readonly editor: JsonValue;
  readonly defaultValue: JsonValue;
}

export interface TypeMetadataType {
  readonly typeId: string;
  readonly csharpType: string;
  readonly kind: string;
  readonly isValueType: boolean;
  readonly supportsDerivedTypes: boolean;
  readonly allowedDerivedTypeIds: readonly string[];
  readonly reservedTags: readonly number[];
  readonly fields: readonly TypeMetadataField[];
}

export interface TypeMetadataRegistryLoadResult {
  readonly success: boolean;
  readonly registry?: TypeMetadataRegistry;
  readonly issues: readonly TypeMetadataIssue[];
}

const BUILT_IN_TYPE_IDS = new Set([
  "bool", "byte", "sbyte", "short", "ushort", "int", "uint", "long", "ulong",
  "float", "double", "decimal", "char", "string", "object", "any", "bytes", "void",
]);

export function computeTypeMetadataSourceHash(value: unknown): string {
  if (!isRecord(value)) throw new TypeError("Type metadata hash input must be a JSON object.");
  const withoutHash: Record<string, unknown> = { ...value };
  delete withoutHash.sourceHash;
  return `sha256:${createHash("sha256").update(canonicalJsonStringify(withoutHash), "utf8").digest("hex")}`;
}

export function parseTypeMetadata(text: string): TypeMetadataParseResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (errorValue) {
    return failure("metadata.invalidJson", "$", `Invalid JSON: ${describeError(errorValue)}.`);
  }
  if (!isRecord(value)) return failure("metadata.invalidDocument", "$", "Metadata must be a JSON object.");
  const issues: TypeMetadataIssue[] = [];
  rejectKeys(value, ["formatVersion", "namespace", "sourceHash", "types"], "$", issues);
  if (value.formatVersion !== TYPE_METADATA_FORMAT_VERSION) {
    issues.push(issue("metadata.unsupportedVersion", "formatVersion", `Expected formatVersion ${TYPE_METADATA_FORMAT_VERSION}.`));
  }
  const namespace = readIdentifier(value.namespace, "namespace", issues);
  const sourceHash = readSourceHash(value.sourceHash, "sourceHash", issues);
  const types = readTypes(value.types, "types", issues);
  if (sourceHash !== undefined) {
    let expected: string | undefined;
    try { expected = computeTypeMetadataSourceHash(value); } catch (errorValue) {
      issues.push(issue("metadata.invalidHashInput", "sourceHash", describeError(errorValue)));
    }
    if (expected !== undefined && normalizeHash(sourceHash) !== normalizeHash(expected)) {
      issues.push(issue("metadata.sourceHashMismatch", "sourceHash", "sourceHash does not match canonical metadata content."));
    }
  }
  if (issues.length > 0 || namespace === undefined || sourceHash === undefined) return { success: false, issues };
  return {
    success: true,
    value: freezeDocument({
      formatVersion: TYPE_METADATA_FORMAT_VERSION,
      namespace,
      sourceHash,
      types,
    }),
  };
}

export function loadTypeMetadataRegistry(
  documents: readonly TypeMetadataDocument[],
): TypeMetadataRegistryLoadResult {
  const issues: TypeMetadataIssue[] = [];
  const namespaceOwners = new Map<string, number>();
  const typeOwners = new Map<string, { readonly document: number; readonly type: number }>();
  const types: TypeMetadataType[] = [];
  documents.forEach((document, documentIndex) => {
    const namespaceOwner = namespaceOwners.get(document.namespace);
    if (namespaceOwner !== undefined) {
      issues.push(issue("metadata.duplicateNamespace", `documents[${documentIndex}].namespace`, `Namespace '${document.namespace}' is already declared by documents[${namespaceOwner}].`));
    } else namespaceOwners.set(document.namespace, documentIndex);
    document.types.forEach((type, typeIndex) => {
      const owner = typeOwners.get(type.typeId);
      if (owner !== undefined) {
        issues.push(issue("metadata.duplicateTypeId", `documents[${documentIndex}].types[${typeIndex}].typeId`, `Type ID '${type.typeId}' is already declared by documents[${owner.document}].types[${owner.type}].`));
      } else {
        typeOwners.set(type.typeId, { document: documentIndex, type: typeIndex });
        types.push(type);
      }
    });
  });
  const typeIds = new Set(typeOwners.keys());
  documents.forEach((document, documentIndex) => document.types.forEach((type, typeIndex) => {
    const path = `documents[${documentIndex}].types[${typeIndex}]`;
    if (type.isValueType && type.supportsDerivedTypes) {
      issues.push(issue("metadata.valueTypePolymorphic", `${path}.supportsDerivedTypes`, "Value types cannot support derived types."));
    }
    if (!type.isValueType && type.supportsDerivedTypes && type.allowedDerivedTypeIds.length === 0) {
      issues.push(issue("metadata.missingDerivedAllowList", `${path}.allowedDerivedTypeIds`, "Polymorphic reference types must declare allowedDerivedTypeIds."));
    }
    for (const [index, derived] of type.allowedDerivedTypeIds.entries()) {
      if (!typeIds.has(derived)) issues.push(issue("metadata.unknownDerivedType", `${path}.allowedDerivedTypeIds[${index}]`, `Unknown derived type '${derived}'.`));
      if (derived === type.typeId) issues.push(issue("metadata.selfDerivedType", `${path}.allowedDerivedTypeIds[${index}]`, "A type cannot derive from itself."));
    }
    for (const [fieldIndex, field] of type.fields.entries()) {
      validateReference(field.type, `${path}.fields[${fieldIndex}].type`, typeIds, issues);
    }
  }));
  if (issues.length > 0) return { success: false, issues };
  return { success: true, registry: new TypeMetadataRegistry(documents, types), issues: [] };
}

export class TypeMetadataRegistry {
  private readonly byTypeIdValue: ReadonlyMap<string, TypeMetadataType>;
  private readonly byNamespaceValue: ReadonlyMap<string, TypeMetadataDocument>;
  public constructor(
    documents: readonly TypeMetadataDocument[],
    types: readonly TypeMetadataType[],
  ) {
    this.byTypeIdValue = new Map(types.map((type) => [type.typeId, type]));
    this.byNamespaceValue = new Map(documents.map((document) => [document.namespace, document]));
    Object.freeze(this);
  }
  public get typeCount(): number { return this.byTypeIdValue.size; }
  public get namespaces(): readonly string[] { return [...this.byNamespaceValue.keys()]; }
  public getType(typeId: string): TypeMetadataType | undefined { return this.byTypeIdValue.get(typeId); }
  public getNamespace(namespace: string): TypeMetadataDocument | undefined { return this.byNamespaceValue.get(namespace); }
  public hasType(typeId: string): boolean { return this.byTypeIdValue.has(typeId); }
}

function readTypes(value: unknown, path: string, issues: TypeMetadataIssue[]): readonly TypeMetadataType[] {
  if (!Array.isArray(value)) { issues.push(issue("metadata.invalidTypes", path, "Expected a non-empty types array.")); return []; }
  const result: TypeMetadataType[] = [];
  const seen = new Set<string>();
  value.forEach((entry, index) => {
    const base = `${path}[${index}]`;
    if (!isRecord(entry)) { issues.push(issue("metadata.invalidType", base, "Expected a type object.")); return; }
    rejectKeys(entry, ["typeId", "csharpType", "kind", "isValueType", "supportsDerivedTypes", "allowedDerivedTypeIds", "reservedTags", "fields"], base, issues);
    const typeId = readIdentifier(entry.typeId, `${base}.typeId`, issues);
    const csharpType = readNonEmpty(entry.csharpType, `${base}.csharpType`, issues);
    const kind = readIdentifier(entry.kind, `${base}.kind`, issues);
    const isValueType = readBoolean(entry.isValueType, `${base}.isValueType`, issues);
    const supportsDerivedTypes = readBoolean(entry.supportsDerivedTypes, `${base}.supportsDerivedTypes`, issues);
    const allowedDerivedTypeIds = readIdentifierArray(entry.allowedDerivedTypeIds, `${base}.allowedDerivedTypeIds`, issues, true);
    const reservedTags = readTagArray(entry.reservedTags, `${base}.reservedTags`, issues);
    const fields = readFields(entry.fields, `${base}.fields`, reservedTags ?? [], issues);
    if (typeId !== undefined && seen.has(typeId)) issues.push(issue("metadata.duplicateTypeId", `${base}.typeId`, `Duplicate type ID '${typeId}'.`));
    if (typeId !== undefined) seen.add(typeId);
    if (typeId !== undefined && csharpType !== undefined && kind !== undefined && isValueType !== undefined
      && supportsDerivedTypes !== undefined && allowedDerivedTypeIds !== undefined && reservedTags !== undefined) {
      result.push({ typeId, csharpType, kind, isValueType, supportsDerivedTypes, allowedDerivedTypeIds, reservedTags, fields });
    }
  });
  return result;
}

function readFields(value: unknown, path: string, reservedTags: readonly number[], issues: TypeMetadataIssue[]): readonly TypeMetadataField[] {
  if (!Array.isArray(value)) { issues.push(issue("metadata.invalidFields", path, "Expected a fields array.")); return []; }
  const result: TypeMetadataField[] = [];
  const ids = new Set<string>();
  const tags = new Set<number>(reservedTags);
  value.forEach((entry, index) => {
    const base = `${path}[${index}]`;
    if (!isRecord(entry)) { issues.push(issue("metadata.invalidField", base, "Expected a field object.")); return; }
    rejectKeys(entry, ["id", "name", "tag", "type", "editor", "defaultValue"], base, issues);
    const id = readIdentifier(entry.id, `${base}.id`, issues);
    const name = readNonEmpty(entry.name, `${base}.name`, issues);
    const tag = readTag(entry.tag, `${base}.tag`, issues);
    const type = readTypeReference(entry.type, `${base}.type`, issues);
    const editor = readJson(entry.editor, `${base}.editor`, issues);
    const defaultValue = readJson(entry.defaultValue, `${base}.defaultValue`, issues);
    if (id !== undefined && ids.has(id)) issues.push(issue("metadata.duplicateFieldId", `${base}.id`, `Duplicate field ID '${id}'.`));
    if (id !== undefined) ids.add(id);
    if (tag !== undefined && tags.has(tag)) issues.push(issue("metadata.duplicateTag", `${base}.tag`, `Field tag '${tag}' is already used or reserved.`));
    if (tag !== undefined) tags.add(tag);
    if (id !== undefined && name !== undefined && tag !== undefined && type !== undefined && editor !== undefined && defaultValue !== undefined) {
      result.push({ id, name, tag, type, editor, defaultValue });
    }
  });
  return result;
}

function readTypeReference(value: unknown, path: string, issues: TypeMetadataIssue[]): TypeMetadataTypeReference | undefined {
  if (typeof value === "string") {
    const typeId = readIdentifier(value, path, issues);
    return typeId === undefined ? undefined : { kind: "named", typeId };
  }
  if (!isRecord(value)) { issues.push(issue("metadata.invalidTypeReference", path, "Expected a type ID or recursive type object.")); return undefined; }
  const kind = readIdentifier(value.kind, `${path}.kind`, issues);
  if (kind === "array" || kind === "list" || kind === "set") {
    rejectKeys(value, ["kind", "element", "allowDerivedTypes", "allowDerivedElementTypes"], path, issues);
    const element = readTypeReference(value.element, `${path}.element`, issues);
    const flags = readReferenceFlags(value, path, issues);
    return element === undefined ? undefined : { kind, element, ...flags };
  }
  if (kind === "dictionary") {
    rejectKeys(value, ["kind", "key", "value", "allowDerivedTypes", "allowDerivedElementTypes"], path, issues);
    const key = readTypeReference(value.key, `${path}.key`, issues);
    const valueType = readTypeReference(value.value, `${path}.value`, issues);
    const flags = readReferenceFlags(value, path, issues);
    return key === undefined || valueType === undefined ? undefined : { kind, key, value: valueType, ...flags };
  }
  if (kind === "named" || kind === "type" || kind === "primitive") {
    rejectKeys(value, ["kind", "typeId", "allowDerivedTypes", "allowDerivedElementTypes"], path, issues);
    const typeId = readIdentifier(value.typeId, `${path}.typeId`, issues);
    const flags = readReferenceFlags(value, path, issues);
    return typeId === undefined ? undefined : { kind: "named", typeId, ...flags };
  }
  issues.push(issue("metadata.invalidTypeReference", `${path}.kind`, "Type reference kind must be named, primitive, array, list, dictionary or set."));
  return undefined;
}

function readReferenceFlags(
  value: Record<string, unknown>,
  path: string,
  issues: TypeMetadataIssue[],
): TypeMetadataReferenceFlags {
  const flags: TypeMetadataReferenceFlags = {};
  for (const key of ["allowDerivedTypes", "allowDerivedElementTypes"] as const) {
    if (value[key] !== undefined) {
      if (typeof value[key] !== "boolean") issues.push(issue("metadata.invalidBoolean", `${path}.${key}`, "Expected a boolean."));
      else Object.assign(flags, { [key]: value[key] });
    }
  }
  return flags;
}

function validateReference(value: TypeMetadataTypeReference, path: string, typeIds: ReadonlySet<string>, issues: TypeMetadataIssue[]): void {
  if (value.kind === "named") {
    if (!BUILT_IN_TYPE_IDS.has(value.typeId) && !typeIds.has(value.typeId)) issues.push(issue("metadata.unknownTypeReference", path, `Unknown type reference '${value.typeId}'.`));
  } else if (value.kind === "dictionary") {
    validateReference(value.key, `${path}.key`, typeIds, issues);
    validateReference(value.value, `${path}.value`, typeIds, issues);
  } else validateReference(value.element, `${path}.element`, typeIds, issues);
}

function readSourceHash(value: unknown, path: string, issues: TypeMetadataIssue[]): string | undefined {
  if (typeof value !== "string" || !TYPE_METADATA_HASH_PATTERN.test(value)) { issues.push(issue("metadata.invalidSourceHash", path, "Expected a SHA-256 hash in lowercase hexadecimal form.")); return undefined; }
  return value;
}
function readIdentifier(value: unknown, path: string, issues: TypeMetadataIssue[]): string | undefined {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(value)) { issues.push(issue("metadata.invalidIdentifier", path, "Expected a stable identifier.")); return undefined; }
  return value;
}
function readNonEmpty(value: unknown, path: string, issues: TypeMetadataIssue[]): string | undefined {
  if (typeof value !== "string" || value.length === 0) { issues.push(issue("metadata.invalidString", path, "Expected a non-empty string.")); return undefined; }
  return value;
}
function readBoolean(value: unknown, path: string, issues: TypeMetadataIssue[]): boolean | undefined {
  if (typeof value !== "boolean") { issues.push(issue("metadata.invalidBoolean", path, "Expected a boolean.")); return undefined; }
  return value;
}
function readTag(value: unknown, path: string, issues: TypeMetadataIssue[]): number | undefined {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) { issues.push(issue("metadata.invalidTag", path, "Expected a non-negative integer tag.")); return undefined; }
  return value;
}
function readTagArray(value: unknown, path: string, issues: TypeMetadataIssue[]): readonly number[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) { issues.push(issue("metadata.invalidReservedTags", path, "Expected an array of tags.")); return []; }
  const result: number[] = [];
  const seen = new Set<number>();
  value.forEach((entry, index) => { const tag = readTag(entry, `${path}[${index}]`, issues); if (tag !== undefined) { if (seen.has(tag)) issues.push(issue("metadata.duplicateReservedTag", `${path}[${index}]`, `Reserved tag '${tag}' is repeated.`)); seen.add(tag); result.push(tag); } });
  return result;
}
function readIdentifierArray(value: unknown, path: string, issues: TypeMetadataIssue[], allowEmpty: boolean): readonly string[] | undefined {
  if (value === undefined) return [];
  if (!Array.isArray(value) || (!allowEmpty && value.length === 0)) { issues.push(issue("metadata.invalidIdentifierArray", path, "Expected an identifier array.")); return undefined; }
  const result: string[] = []; const seen = new Set<string>();
  value.forEach((entry, index) => { const id = readIdentifier(entry, `${path}[${index}]`, issues); if (id !== undefined) { if (seen.has(id)) issues.push(issue("metadata.duplicateIdentifier", `${path}[${index}]`, `Identifier '${id}' is repeated.`)); seen.add(id); result.push(id); } });
  return result;
}
function readJson(value: unknown, path: string, issues: TypeMetadataIssue[]): JsonValue | undefined {
  if (!isJsonValue(value)) { issues.push(issue("metadata.invalidJsonValue", path, "Expected a JSON value.")); return undefined; }
  return value;
}
function rejectKeys(value: Record<string, unknown>, allowed: readonly string[], path: string, issues: TypeMetadataIssue[]): void {
  const keys = new Set(allowed); for (const key of Object.keys(value)) if (!keys.has(key)) issues.push(issue("metadata.unknownProperty", `${path}.${key}`, `Unknown property '${key}'.`));
}
function failure(code: string, path: string, message: string): TypeMetadataParseResult { return { success: false, issues: [issue(code, path, message)] }; }
function issue(code: string, path: string, message: string): TypeMetadataIssue { return { code, path, message }; }
function normalizeHash(value: string): string { return value.startsWith("sha256:") ? value : `sha256:${value}`; }
function describeError(value: unknown): string { return value instanceof Error ? value.message : String(value); }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
function isJsonValue(value: unknown): value is JsonValue {
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  return isRecord(value) && Object.values(value).every(isJsonValue);
}
function freezeDocument(document: TypeMetadataDocument): TypeMetadataDocument {
  const freezeReference = (reference: TypeMetadataTypeReference): TypeMetadataTypeReference => {
    if (reference.kind === "named") return Object.freeze(reference);
    if (reference.kind === "dictionary") return Object.freeze({ ...reference, key: freezeReference(reference.key), value: freezeReference(reference.value) });
    return Object.freeze({ ...reference, element: freezeReference(reference.element) });
  };
  const fields = document.types.map((type) => Object.freeze({ ...type, allowedDerivedTypeIds: Object.freeze([...type.allowedDerivedTypeIds]), reservedTags: Object.freeze([...type.reservedTags]), fields: Object.freeze(type.fields.map((field) => Object.freeze({ ...field, type: freezeReference(field.type) }))) }));
  return Object.freeze({ ...document, types: Object.freeze(fields) });
}
