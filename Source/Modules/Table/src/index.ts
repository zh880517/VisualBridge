import type { DocumentCodec, DocumentType } from "@visualbridge/domain";
import type { JsonValue } from "@visualbridge/contracts";
import { err, ok, parseDocumentTypeId, parseStableId, type Result, type StableId } from "@visualbridge/kernel";

export interface TableColumn { readonly id: StableId; readonly title: string }
export interface TableRow { readonly key: string; readonly values: Readonly<Record<string, JsonValue>> }
export interface TableDocument {
  readonly id: StableId;
  readonly columns: readonly TableColumn[];
  readonly rows: readonly TableRow[];
  readonly sourceFormat?: "json" | "csv";
  readonly delimiter?: string;
  readonly headerRows?: readonly (readonly string[])[];
}

export type TableOperation =
  | { readonly kind: "setCell"; readonly rowKey: string; readonly columnId: StableId; readonly value: JsonValue }
  | { readonly kind: "addRow"; readonly row: TableRow }
  | { readonly kind: "removeRow"; readonly rowKey: string }
  | { readonly type: "table.setCell"; readonly sheetId: string; readonly rowId: string; readonly columnId: StableId; readonly value: JsonValue }
  | { readonly type: "table.insertRow"; readonly sheetId: string; readonly rowId: string; readonly cells?: Readonly<Record<string, JsonValue>>; readonly index?: number }
  | { readonly type: "table.removeRow"; readonly sheetId: string; readonly rowId: string }
  | { readonly type: "table.moveRow"; readonly sheetId: string; readonly rowId: string; readonly index: number }
  | { readonly type: "table.duplicateRow"; readonly sheetId: string; readonly rowId: string; readonly newRowId: string; readonly index?: number };

export interface TableOperationRejection { readonly kind: "operationRejected"; readonly code: "rowMissing" | "rowAlreadyExists"; readonly message: string }
const row = (document: TableDocument, key: string) => document.rows.find((entry) => entry.key === key);

export function applyTableOperation(document: TableDocument, operation: TableOperation): Result<TableDocument, TableOperationRejection> {
  if ("type" in operation) {
    const current = document.rows.findIndex((entry) => entry.key === operation.rowId);
    if (operation.type === "table.setCell") return applyTableOperation(document, { kind: "setCell", rowKey: operation.rowId, columnId: operation.columnId, value: operation.value });
    if (operation.type === "table.removeRow") return applyTableOperation(document, { kind: "removeRow", rowKey: operation.rowId });
    if (operation.type === "table.insertRow") {
      if (current >= 0) return err({ kind: "operationRejected", code: "rowAlreadyExists", message: `Row '${operation.rowId}' already exists` });
      const index = operation.index ?? document.rows.length;
      if (!Number.isInteger(index) || index < 0 || index > document.rows.length) return err({ kind: "operationRejected", code: "rowMissing", message: `Row index '${index}' is invalid` });
      const rowValue = { key: operation.rowId, values: operation.cells ?? {} };
      return ok({ ...document, rows: [...document.rows.slice(0, index), rowValue, ...document.rows.slice(index)] });
    }
    if (current < 0) return err({ kind: "operationRejected", code: "rowMissing", message: `Row '${operation.rowId}' does not exist` });
    if (operation.type === "table.moveRow") {
      if (!Number.isInteger(operation.index) || operation.index < 0 || operation.index >= document.rows.length) return err({ kind: "operationRejected", code: "rowMissing", message: `Row index '${operation.index}' is invalid` });
      const rows = [...document.rows]; const [value] = rows.splice(current, 1); rows.splice(operation.index, 0, value!); return ok({ ...document, rows });
    }
    if (row(document, operation.newRowId)) return err({ kind: "operationRejected", code: "rowAlreadyExists", message: `Row '${operation.newRowId}' already exists` });
    const source = document.rows[current]!; const duplicate = { key: operation.newRowId, values: { ...source.values } }; const index = operation.index ?? document.rows.length;
    return ok({ ...document, rows: [...document.rows.slice(0, index), duplicate, ...document.rows.slice(index)] });
  }
  switch (operation.kind) {
    case "setCell": return row(document, operation.rowKey) ? ok({ ...document, rows: document.rows.map((entry) => entry.key === operation.rowKey ? { ...entry, values: { ...entry.values, [operation.columnId]: operation.value } } : entry) }) : err({ kind: "operationRejected", code: "rowMissing", message: `Row '${operation.rowKey}' does not exist` });
    case "addRow": return row(document, operation.row.key) ? err({ kind: "operationRejected", code: "rowAlreadyExists", message: `Row '${operation.row.key}' already exists` }) : ok({ ...document, rows: [...document.rows, operation.row] });
    case "removeRow": return row(document, operation.rowKey) ? ok({ ...document, rows: document.rows.filter((entry) => entry.key !== operation.rowKey) }) : err({ kind: "operationRejected", code: "rowMissing", message: `Row '${operation.rowKey}' does not exist` });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const tableDocumentCodec: DocumentCodec<TableDocument> = {
  decode: ({ sourcePath, text }) => {
    let value: unknown;
    try { value = JSON.parse(text); } catch { return decodeCsvTable(sourcePath, text); }
    if (!isRecord(value) || typeof value.id !== "string" || !Array.isArray(value.columns) || !Array.isArray(value.rows)) return decodeCsvTable(sourcePath, text);
    const id = parseStableId(value.id);
    if (!id.ok) return err([{ path: "id", message: "Table id is invalid" }]);
    const columns = value.columns.flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.title !== "string") return [];
      const columnId = parseStableId(entry.id);
      return columnId.ok ? [{ id: columnId.value, title: entry.title }] : [];
    });
    const rows = value.rows.flatMap((entry) => isRecord(entry) && typeof entry.key === "string" && isRecord(entry.values) ? [{ key: entry.key, values: entry.values as TableRow["values"] }] : []);
    return ok({ id: id.value, columns, rows, sourceFormat: "json" });
  },
  encode: (document) => document.sourceFormat === "csv" ? encodeCsvTable(document) : `${JSON.stringify({ id: document.id, columns: document.columns, rows: document.rows }, undefined, 2)}\n`,
};

function decodeCsvTable(sourcePath: string, text: string): Result<TableDocument, readonly { readonly path: string; readonly message: string }[]> {
  const delimiter = text.includes("\t") ? "\t" : ",";
  const lines = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n").filter((line, index, all) => !(index === all.length - 1 && line === ""));
  if (lines.length < 2) return err([{ path: "$", message: "Table CSV must contain a title and name-key row" }]);
  const rows = lines.map((line) => parseDelimitedLine(line, delimiter));
  const titleRow = rows[0] ?? [];
  const nameKeyRow = rows[1] ?? titleRow;
  const columnNames = nameKeyRow.length > 0 ? nameKeyRow : titleRow;
  const columns = columnNames.map((name, index) => ({ id: stableColumnId(name, index), title: titleRow[index] ?? name }));
  const dataRows = rows.slice(2).map((values, rowIndex) => ({ key: values[0] ?? `row-${rowIndex + 1}`, values: Object.fromEntries(columns.map((column, index) => [column.id, parseCell(values[index] ?? "")])) }));
  const stem = sourcePath.split("/").at(-1)?.replace(/\.[^.]+$/u, "") ?? "table";
  const id = parseStableId(stableValue(stem, "table"));
  if (!id.ok) return err([{ path: "sourcePath", message: id.error.message }]);
  return ok({ id: id.value, columns, rows: dataRows, sourceFormat: "csv", delimiter, headerRows: [titleRow, nameKeyRow] });
}

function parseDelimitedLine(line: string, delimiter: string): string[] {
  const values: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') { value += '"'; index += 1; }
      else quoted = !quoted;
    } else if (character === delimiter && !quoted) { values.push(value); value = ""; }
    else value += character;
  }
  values.push(value);
  return values;
}

function parseCell(value: string): JsonValue {
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(value)) return Number(value);
  if (value === "true") return true;
  if (value === "false") return false;
  if ((value.startsWith("{") && value.endsWith("}")) || (value.startsWith("[") && value.endsWith("]"))) {
    try { return JSON.parse(value) as JsonValue; } catch { /* 保留原始文本。 */ }
  }
  return value;
}

function encodeCsvTable(document: TableDocument): string {
  const delimiter = document.delimiter ?? ",";
  const headers = document.headerRows?.[0] ?? document.columns.map((column) => column.title);
  const nameKeys = document.headerRows?.[1] ?? document.columns.map((column) => column.title);
  const values = document.rows.map((row) => document.columns.map((column) => String(row.values[column.id] ?? "")));
  return [...[headers, nameKeys], ...values].map((row) => row.map((value) => /[",\n\t]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value).join(delimiter)).join("\n") + "\n";
}

function stableColumnId(value: string, index: number): StableId {
  return stableValue(value, `column-${index + 1}`) as StableId;
}

function stableValue(value: string, fallback: string): string {
  const normalized = value.trim().replace(/[^A-Za-z0-9._-]+/gu, "-").replace(/^-+|-+$/gu, "");
  return normalized.length > 0 && /^[A-Za-z0-9]/u.test(normalized) ? normalized : fallback;
}

export function encodeTableCsv(document: TableDocument): string {
  const escape = (value: string): string => /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
  const header = document.columns.map((column) => escape(column.title));
  const rows = document.rows.map((rowValue) => document.columns.map((column) => escape(String(rowValue.values[column.id] ?? ""))));
  return [header, ...rows].map((line) => line.join(",")).join("\n") + "\n";
}

export const createTableDocumentType = (typeId: string): DocumentType<TableDocument, TableOperation> => {
  const parsed = parseDocumentTypeId(typeId);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return { id: parsed.value, editor: "table", codec: tableDocumentCodec, operations: { apply: ({ document, operation }) => applyTableOperation(document, operation) } };
};

import { composeDomainModule, type DomainModule, type DomainModuleExtension } from "@visualbridge/domain";

const baseTableModule: DomainModule = {
  manifest: { id: "visualbridge.table", editor: "table", apiVersion: 2 },
  createDocumentType: (documentTypeId) => createTableDocumentType(documentTypeId),
};

export function createTableModule(extensions: readonly DomainModuleExtension[] = []): DomainModule {
  return composeDomainModule(baseTableModule, extensions);
}

export const tableModule: DomainModule = createTableModule();
export * from "./editor.js";
export * from "./mcp.js";
