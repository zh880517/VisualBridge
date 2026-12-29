import type { JsonObject, JsonValue } from "@visualbridge/contracts-v2";
import type { VisualBridgeTableCatalog as Catalog } from "@visualbridge/contracts-v2/generated";
import { AuthoringError, type ValueRule } from "@visualbridge/form-module-v2";

export type PhysicalCell = { readonly text: string; readonly raw: string };
export type Grid = readonly (readonly PhysicalCell[])[];

/** 保留每个原始单元格的引号、转义和内嵌换行，编辑时只重写发生变化的字段。 */
export function csvGrid(text: string, delimiter: string): { grid: Grid; newline: string; terminal: boolean; bom: string } {
  const grid: PhysicalCell[][] = [];
  const bom = text.startsWith("\uFEFF") ? "\uFEFF" : "";
  let row: PhysicalCell[] = [];
  let index = bom.length;
  let newline = "";
  let terminal = false;
  while (index <= text.length) {
    const start = index;
    let value = "";
    if (text[index] === '"') {
      index++;
      for (;;) {
        if (index >= text.length) throw new AuthoringError("table.unclosedQuote", "CSV 引号未闭合");
        if (text[index] !== '"') value += text[index++];
        else if (text[++index] === '"') { value += '"'; index++; }
        else break;
      }
    } else {
      while (index < text.length && !text.startsWith(delimiter, index) && text[index] !== "\n" && text[index] !== "\r") {
        if (text[index] === '"') throw new AuthoringError("table.invalidQuote", "CSV 字段中的引号未转义");
        index++;
      }
      value = text.slice(start, index);
    }
    row.push({ text: value, raw: text.slice(start, index) });
    if (text.startsWith(delimiter, index)) {
      index += delimiter.length;
      continue;
    }
    grid.push(row);
    row = [];
    if (index === text.length) break;
    const separator = text.startsWith("\r\n", index) ? "\r\n" : text[index]!;
    if (!/^[\r\n]+$/u.test(separator)) throw new AuthoringError("table.quoteTail", "CSV 引号后应为分隔符或换行");
    newline ||= separator;
    index += separator.length;
    if (index === text.length) { terminal = true; break; }
  }
  return { grid, newline: newline || "\n", terminal, bom };
}

export function quoteCell(value: string, delimiter: string): string {
  return value.includes(delimiter) || /[\r\n"]/u.test(value) ? '"' + value.replaceAll('"', '""') + '"' : value;
}

const scalar = { kind: "scalar" } as const;

export function decodeCell(text: string, rule: ValueRule, encoding: Catalog.CellEncoding): JsonValue {
  if (encoding.kind === "json") return JSON.parse(text);
  if (encoding.kind === "delimited") {
    const parts = text.split(encoding.separator);
    if (rule.valueType === "array") return text === "" ? [] : parts.map((part) => decodeCell(part, rule.item, encoding.item ?? scalar));
    if (rule.valueType === "object" && parts.length === rule.fields.length) {
      return Object.fromEntries(rule.fields.map((field, index) => [field.id, decodeCell(parts[index]!, field, encoding.item ?? scalar)]));
    }
    throw new AuthoringError("table.invalidDelimited", "分隔字段与 Catalog 定义不匹配");
  }
  if (rule.valueType === "string") return text;
  if (rule.valueType === "number" && text.trim() && Number.isFinite(Number(text))) return Number(text);
  if (rule.valueType === "boolean" && /^(?:true|false|0|1)$/iu.test(text)) return text === "1" || text.toLowerCase() === "true";
  if (!text) return structuredClone(rule.defaultValue) as JsonValue;
  throw new AuthoringError("table.invalidCell", "无法解码 " + rule.valueType + " 单元格 " + text);
}

export function encodeCell(value: JsonValue, rule: ValueRule, encoding: Catalog.CellEncoding): string {
  if (encoding.kind === "json") return JSON.stringify(value);
  if (encoding.kind === "scalar") return String(value);
  const values = rule.valueType === "array"
    ? (value as readonly JsonValue[]).map((item) => encodeCell(item, rule.item, encoding.item ?? scalar))
    : rule.valueType === "object"
      ? rule.fields.map((field) => encodeCell((value as JsonObject)[field.id]!, field, encoding.item ?? scalar))
      : undefined;
  if (!values || values.some((part) => part.includes(encoding.separator)) || values.length === 1 && values[0] === "") {
    throw new AuthoringError("table.ambiguousCell", "单元格内容不能无损编码");
  }
  return values.join(encoding.separator);
}
