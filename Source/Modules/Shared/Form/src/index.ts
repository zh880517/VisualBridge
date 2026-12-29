import type { JsonValue } from "@visualbridge/contracts-v2";

export type FieldDataType = "string" | "number" | "boolean" | "json";

export interface FieldDefinition {
  readonly id: string;
  readonly title: string;
  readonly dataType: FieldDataType;
  readonly required: boolean;
  readonly defaultValue?: JsonValue;
}

export interface FieldIssue {
  readonly fieldId: string;
  readonly code: "required" | "typeMismatch";
  readonly message: string;
}

export type FieldValues = Readonly<Record<string, JsonValue>>;

const matches = (dataType: FieldDataType, value: JsonValue): boolean =>
  dataType === "json" || dataType === "string" && typeof value === "string" || dataType === "number" && typeof value === "number" || dataType === "boolean" && typeof value === "boolean";

export function validateFields(definitions: readonly FieldDefinition[], values: FieldValues): readonly FieldIssue[] {
  const issues: FieldIssue[] = [];
  for (const definition of definitions) {
    const value = values[definition.id];
    if (value === undefined) {
      if (definition.required && definition.defaultValue === undefined) issues.push({ fieldId: definition.id, code: "required", message: `${definition.title} is required` });
      continue;
    }
    if (!matches(definition.dataType, value)) issues.push({ fieldId: definition.id, code: "typeMismatch", message: `${definition.title} must be ${definition.dataType}` });
  }
  return issues;
}
export * from "./schema.js";
export * from "./authoring.js";
