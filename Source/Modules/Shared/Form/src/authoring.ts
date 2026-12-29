import type { JsonObject, JsonValue } from "@visualbridge/contracts-v2";
import type { VisualBridgeEntityCatalog as Catalog } from "@visualbridge/contracts-v2/generated";
import type { DocumentType, OperationRejection } from "@visualbridge/domain-v2";
import { err, ok, parseDocumentTypeId } from "@visualbridge/kernel-v2";
import { AuthoringError, requireSchema, schemaIssues, type SemanticIssue } from "./schema.js";

export type Field = Catalog.Field;
export type ValueRule = Catalog.ValueDefinition;
export type Named = { readonly id: string; readonly aliases?: readonly string[] };

export function aliasIndex<T extends Named>(items: readonly T[]): ReadonlyMap<string, T> {
  const index = new Map<string, T>();
  for (const item of items) for (const key of [item.id, ...item.aliases ?? []]) {
    if (index.has(key)) throw new AuthoringError("catalog.duplicateId", "标识或别名冲突 " + key);
    index.set(key, item);
  }
  return index;
}

export function requireItem<T extends Named>(items: readonly T[], id: string): T {
  const value = items.find((entry) => entry.id === id);
  if (!value) throw new AuthoringError("document.missing", "找不到目标 " + id);
  return value;
}

export function requireDefinition<T>(index: ReadonlyMap<string,T>, id: string): T {
  const item = index.get(id);
  if (!item) throw new AuthoringError("catalog.unknownType", "Catalog 未声明类型 " + id);
  return item;
}

export function checkedIndex(index: number, length: number): number {
  if (!Number.isInteger(index) || index < 0 || index > length) throw new AuthoringError("operation.invalidIndex", "索引越界");
  return index;
}

export const defaults = (fields: readonly Field[]): JsonObject => Object.fromEntries(
  fields.map((field) => [field.id, structuredClone(field.defaultValue) as JsonValue]),
);

export function validateValue(rule: ValueRule, value: JsonValue, path: string): SemanticIssue[] {
  const issue = (code: string, message: string) => [{ path, code, message }];
  const hint = rule.editor;
  const kind = Array.isArray(value) ? "array" : value === null ? "null" : typeof value;
  if (rule.valueType !== "json" && kind !== rule.valueType) return issue("field.typeMismatch", "字段类型必须为 " + rule.valueType);
  if (typeof value === "number") {
    if ((rule.dataTypeId === "int" || hint?.integer) && !Number.isSafeInteger(value)) return issue("field.integer", "必须为安全整数");
    if ((hint?.min !== undefined && value < hint.min) || (hint?.max !== undefined && value > hint.max)) return issue("field.range", "数值超出范围");
  }
  if (hint?.kind === "color" && (typeof value !== "string" || !/^#[a-f0-9]{6}([a-f0-9]{2})?$/i.test(value))) return issue("field.color", "颜色格式无效");
  if (hint?.kind === "select" && !hint.options.some((option) => option.value === value)) return issue("field.option", "不在可选项内");
  if (rule.valueType === "array") return (value as readonly JsonValue[]).flatMap((item, i) => validateValue(rule.item, item, path + "[" + i + "]"));
  if (rule.valueType === "object") return validateProperties(rule.fields, value as JsonObject, path);
  return [];
}

export function validateProperties(fields: readonly Field[], values: JsonObject, prefix: string, complete = true): SemanticIssue[] {
  const issues: SemanticIssue[] = [];
  const definitions = aliasIndex(fields);
  const seen = new Set<string>();
  for (const [key, value] of Object.entries(values)) {
    const field = definitions.get(key);
    const path = prefix + "." + key;
    if (!field) issues.push({ code: "field.unknown", path, message: "未声明的字段 " + key });
    else {
      if (seen.has(field.id)) issues.push({ code: "field.duplicate", path, message: "字段和别名重复" });
      seen.add(field.id);
      issues.push(...validateValue(field, value, path));
    }
  }
  if (complete) for (const field of fields) if (!seen.has(field.id)) issues.push({ code: "field.required", path: prefix + "." + field.id, message: "缺少字段 " + field.id });
  return issues;
}

export function setField(fields: readonly Field[], values: JsonObject, id: string, value: JsonValue): JsonObject {
  const field = requireItem(fields, id);
  if (field.editor?.readOnly) throw new AuthoringError("field.readOnly", "只读字段 " + id);
  const issue = validateValue(field, value, id)[0];
  if (issue) throw new AuthoringError(issue.code, issue.path + " " + issue.message);
  const updated = { ...values, [id]: value };
  for (const alias of field.aliases ?? []) delete updated[alias];
  return updated;
}

export function rejectOperation(error: unknown) {
  if (!(error instanceof AuthoringError)) throw error;
  return err<OperationRejection>({ kind: "operationRejected", code: error.code, message: error.message });
}

export function rejectNewIssues(before: readonly SemanticIssue[], after: readonly SemanticIssue[]): void {
  const keys = new Set(before.map((entry) => JSON.stringify(entry)));
  const added = after.find((entry) => !keys.has(JSON.stringify(entry)));
  if (added) throw new AuthoringError(added.code, added.path + " " + added.message);
}

export interface AuthoringType<T, O> extends DocumentType<T, O> {
  readonly validate: (value: unknown) => readonly SemanticIssue[];
  readonly create: (input: unknown) => string;
}

export function authoringType<T, O>(id: string, editor: "graph" | "entity" | "structured", spec: {
  readonly create: (input: JsonObject) => T;
  readonly mutate: (document: T, operation: O) => T;
  readonly validate: (document: T) => readonly SemanticIssue[];
}): AuthoringType<T, O> {
  const identifier = parseDocumentTypeId(id);
  if (!identifier.ok) throw new AuthoringError("document.invalidType", identifier.error.message);
  const encode = (value: T) => JSON.stringify(value, undefined, 2) + "\n";
  const validate = (value: unknown) => {
    const issues = schemaIssues(editor, value);
    return issues.length === 0 ? spec.validate(value as T) : issues;
  };
  return {
    id: identifier.value, editor, validate,
    create(input) {
      const document = spec.create(requireSchema<JsonObject>("primitives#/$defs/jsonObject", input));
      rejectNewIssues([], validate(document));
      return encode(document);
    },
    codec: {
      decode({ text }) {
        let value: unknown;
        try { value = JSON.parse(text); }
        catch { return err([{path: "$", message: "JSON 语法无效"}]); }
        const issues = schemaIssues(editor, value);
        return issues.length === 0 ? ok(value as T) : err(issues);
      },
      encode,
    },
    operations: {
      apply({ document, operation }) {
        try {
          const command = requireSchema<O>("authoring-contracts#/$defs/" + editor + "Operation", operation);
          const next = spec.mutate(document, command);
          rejectNewIssues(spec.validate(document), validate(next));
          return ok(next);
        } catch (error) { return rejectOperation(error); }
      },
    },
  };
}

export function strictParameters<T>(value: JsonObject, fields: Record<string, "id" | "title" | "ids" | "id?">): T {
  for (const key of Object.keys(value)) if (!Object.hasOwn(fields, key)) throw new AuthoringError("create.invalid", "未知参数 " + key);
  for (const [key, type] of Object.entries(fields)) {
    const item = value[key];
    if (type !== "id" && item === undefined) continue;
    if (type === "title") {
      if (typeof item !== "string" || !item.trim()) throw new AuthoringError("create.invalid", "标题不能为空");
    } else if (type === "ids") {
      if (!Array.isArray(item)) throw new AuthoringError("create.invalid", "需要标识数组 " + key);
      for (const id of item) requireSchema("primitives#/$defs/stableId", id);
    } else requireSchema("primitives#/$defs/stableId", item);
  }
  return value as T;
}
