import type { DocumentCodec, DocumentType } from "@visualbridge/domain-v2";
import type { JsonValue } from "@visualbridge/contracts-v2";
import { err, ok, parseDocumentTypeId, parseStableId, type Result, type StableId } from "@visualbridge/kernel-v2";

export interface TableColumn { readonly id: StableId; readonly title: string }
export interface TableRow { readonly key: string; readonly values: Readonly<Record<string, JsonValue>> }
export interface TableDocument { readonly id: StableId; readonly columns: readonly TableColumn[]; readonly rows: readonly TableRow[] }

export type TableOperation =
  | { readonly kind: "setCell"; readonly rowKey: string; readonly columnId: StableId; readonly value: JsonValue }
  | { readonly kind: "addRow"; readonly row: TableRow }
  | { readonly kind: "removeRow"; readonly rowKey: string };

export interface TableOperationRejection { readonly kind: "operationRejected"; readonly code: "rowMissing" | "rowAlreadyExists"; readonly message: string }
const row = (document: TableDocument, key: string) => document.rows.find((entry) => entry.key === key);

export function applyTableOperation(document: TableDocument, operation: TableOperation): Result<TableDocument, TableOperationRejection> {
  switch (operation.kind) {
    case "setCell": return row(document, operation.rowKey) ? ok({ ...document, rows: document.rows.map((entry) => entry.key === operation.rowKey ? { ...entry, values: { ...entry.values, [operation.columnId]: operation.value } } : entry) }) : err({ kind: "operationRejected", code: "rowMissing", message: `Row '${operation.rowKey}' does not exist` });
    case "addRow": return row(document, operation.row.key) ? err({ kind: "operationRejected", code: "rowAlreadyExists", message: `Row '${operation.row.key}' already exists` }) : ok({ ...document, rows: [...document.rows, operation.row] });
    case "removeRow": return row(document, operation.rowKey) ? ok({ ...document, rows: document.rows.filter((entry) => entry.key !== operation.rowKey) }) : err({ kind: "operationRejected", code: "rowMissing", message: `Row '${operation.rowKey}' does not exist` });
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

export const tableDocumentCodec: DocumentCodec<TableDocument> = {
  decode: ({ text }) => {
    let value: unknown;
    try { value = JSON.parse(text); } catch { return err([{ path: "$", message: "Invalid JSON" }]); }
    if (!isRecord(value) || typeof value.id !== "string" || !Array.isArray(value.columns) || !Array.isArray(value.rows)) return err([{ path: "$", message: "Table document shape is invalid" }]);
    const id = parseStableId(value.id);
    if (!id.ok) return err([{ path: "id", message: "Table id is invalid" }]);
    const columns = value.columns.flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.title !== "string") return [];
      const columnId = parseStableId(entry.id);
      return columnId.ok ? [{ id: columnId.value, title: entry.title }] : [];
    });
    const rows = value.rows.flatMap((entry) => isRecord(entry) && typeof entry.key === "string" && isRecord(entry.values) ? [{ key: entry.key, values: entry.values as TableRow["values"] }] : []);
    return ok({ id: id.value, columns, rows });
  },
  encode: (document) => `${JSON.stringify(document, undefined, 2)}\n`,
};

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

import type { DomainModule } from "@visualbridge/domain-v2";

export const tableModule: DomainModule = {
  manifest: { id: "visualbridge.table", editor: "table", apiVersion: 2 },
  createDocumentType: (documentTypeId) => createTableDocumentType(documentTypeId),
};
export * from "./editor.js";
