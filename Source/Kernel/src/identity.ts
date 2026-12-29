import { err, ok, type Result } from "./result.js";

type Brand<T, Name extends string> = T & { readonly __brand: Name };

export type ProjectId = Brand<string, "ProjectId">;
export type StableId = Brand<string, "StableId">;
export type DocumentId = Brand<string, "DocumentId">;
export type DocumentTypeId = Brand<string, "DocumentTypeId">;
export type SourcePath = Brand<string, "SourcePath">;
export type ContentHash = Brand<string, "ContentHash">;
export type Cursor = Brand<string, "Cursor">;
export type Generation = Brand<number, "Generation">;

export interface InvalidValue {
  readonly kind: "invalidValue";
  readonly field: string;
  readonly message: string;
}

const parseNonEmptyString = (field: string, value: string): Result<string, InvalidValue> =>
  value.length > 0
    ? ok(value)
    : err({ kind: "invalidValue", field, message: `${field} must not be empty` });

const parseIdentifier = <T extends string>(field: string, value: string): Result<Brand<string, T>, InvalidValue> => {
  const parsed = parseNonEmptyString(field, value);
  if (!parsed.ok) return parsed;
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(parsed.value)
    ? ok(parsed.value as Brand<string, T>)
    : err({ kind: "invalidValue", field, message: `${field} must match the VisualBridge identifier contract` });
};

export const parseProjectId = (value: string): Result<ProjectId, InvalidValue> => parseIdentifier("projectId", value);
export const parseStableId = (value: string): Result<StableId, InvalidValue> => parseIdentifier("stableId", value);
export const parseDocumentId = (value: string): Result<DocumentId, InvalidValue> => parseIdentifier("documentId", value);
export const parseDocumentTypeId = (value: string): Result<DocumentTypeId, InvalidValue> => parseIdentifier("documentTypeId", value);
export const parseCursor = (value: string): Result<Cursor, InvalidValue> => parseIdentifier("cursor", value);

export const parseSourcePath = (value: string): Result<SourcePath, InvalidValue> => {
  const parsed = parseNonEmptyString("sourcePath", value);
  if (!parsed.ok) return parsed;
  if (parsed.value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(parsed.value) || parsed.value.includes("\\") || parsed.value.includes("//") || /[\u0000-\u001f\u007f-\u009f]/u.test(parsed.value) || parsed.value.split("/").some((segment) => segment === ".." || segment === "." && parsed.value !== ".") || parsed.value.endsWith("/")) {
    return err({ kind: "invalidValue", field: "sourcePath", message: "sourcePath must be a normalized project-relative path" });
  }
  return ok(parsed.value as SourcePath);
};

export const parseContentHash = (value: string): Result<ContentHash, InvalidValue> => {
  const parsed = parseNonEmptyString("contentHash", value);
  if (!parsed.ok) return parsed;
  return /^[a-f0-9]{64}$/i.test(parsed.value)
    ? ok(parsed.value.toLowerCase() as ContentHash)
    : err({ kind: "invalidValue", field: "contentHash", message: "contentHash must be a SHA-256 hexadecimal string" });
};

export const parseGeneration = (value: number): Result<Generation, InvalidValue> =>
  Number.isInteger(value) && value >= 0
    ? ok(value as Generation)
    : err({ kind: "invalidValue", field: "generation", message: "generation must be a non-negative integer" });
