export type ContractArchitectureVersion = "current";

export const CONTRACT_ARCHITECTURE_VERSION: ContractArchitectureVersion = "current";

export type JsonPrimitive = null | boolean | number | string;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

export type SchemaIdentifier = string & { readonly __schemaIdentifier: unique symbol };

export interface SchemaSource {
  readonly id: SchemaIdentifier;
  readonly formatVersion: number;
  readonly sourcePath: string;
}

export function schemaIdentifier(value: string): SchemaIdentifier {
  if (value.length === 0) {
    throw new Error("SchemaIdentifier must not be empty");
  }
  return value as SchemaIdentifier;
}

export function schemaSource(input: {
  readonly id: string;
  readonly formatVersion: number;
  readonly sourcePath: string;
}): SchemaSource {
  if (input.formatVersion < 1 || !Number.isInteger(input.formatVersion)) {
    throw new Error("Schema formatVersion must be a positive integer");
  }
  if (input.sourcePath.length === 0) {
    throw new Error("Schema sourcePath must not be empty");
  }
  return Object.freeze({
    id: schemaIdentifier(input.id),
    formatVersion: input.formatVersion,
    sourcePath: input.sourcePath,
  });
}
