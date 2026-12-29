import type { JsonObject, JsonValue } from "@visualbridge/contracts-v2";
import type { VisualBridgeTableCatalog as Catalog, VisualBridgeAuthoringContracts as Wire } from "@visualbridge/contracts-v2/generated";
import {
  aliasIndex, AuthoringError, checkedIndex, defaults, requireItem, requireSchema,
  validateProperties, setField, type SemanticIssue,
} from "@visualbridge/form-module-v2";
import { decodeCell, type Grid } from "./cells.js";

export interface TableLayout { readonly nameKeyRow: number; readonly dataStartRow: number }
export interface RecordRow { readonly id: string; readonly cells: JsonObject; readonly sourceRow?: number; readonly effective: boolean }
export interface TableSheet {
  readonly id: string;
  readonly sheetDefinitionId: string;
  readonly sourcePath: string;
  readonly name: string;
  readonly keyColumnId?: string;
  readonly rows: readonly RecordRow[];
}
export interface SemanticTable { readonly sheets: readonly TableSheet[] }

export function sheetType(type: Catalog.TableType, physicalName: string): Catalog.Sheet | undefined {
  const matches = type.sheets.filter((sheet) => {
    if (sheet.name === physicalName || sheet.nameAliases?.includes(physicalName)) return true;
    if (!sheet.partition) return false;
    const [start, end] = sheet.partition.namePattern.split("{part}") as [string, string];
    return physicalName.startsWith(start) && physicalName.endsWith(end) && physicalName.length > start.length + end.length;
  });
  if (matches.length > 1) throw new AuthoringError("table.ambiguousSheet", "工作表命中多个定义 " + physicalName);
  return matches[0];
}

export function sheetData(definition: Catalog.Sheet, sourcePath: string, name: string, grid: Grid, layout: TableLayout) {
  const keys = grid[layout.nameKeyRow - 1];
  if (!keys || grid.length < layout.dataStartRow - 1) throw new AuthoringError("table.header", "缺少表头 " + name);
  aliasIndex(definition.columns);
  const positions = new Map<number, Catalog.Column>();
  for (const column of definition.columns) {
    const names = [column.nameKey, ...column.nameKeyAliases ?? []];
    const found = keys.flatMap((cell, i) => names.includes(cell.text) ? [i] : []);
    if (found.length !== 1 || positions.has(found[0]!)) throw new AuthoringError("table.nameKey", "列缺失或不唯一 " + column.nameKey);
    positions.set(found[0]!, column);
  }
  const seen = new Set<string>();
  const rows: RecordRow[] = [];
  for (let index = layout.dataStartRow - 1; index < grid.length; index++) {
    const raw = grid[index]!;
    if (raw.every((cell) => !cell.text)) continue;
    const cells: JsonObject = Object.fromEntries([...positions].map(([position, column]) =>
      [column.id, decodeCell(raw[position]?.text ?? "", column, column.cellEncoding)]));
    const key = definition.keyColumnId === undefined ? undefined : cells[definition.keyColumnId];
    const id = name + (key === undefined ? ":row-" + (index + 1) : ":key-" + String(key));
    if (seen.has(id)) throw new AuthoringError("table.duplicateKey", "同一物理分表包含重复行 " + id);
    seen.add(id);
    rows.push({ id, cells, sourceRow: index + 1, effective: true });
  }
  const sheet: TableSheet = { id: definition.id + ":" + name, name, sourcePath, sheetDefinitionId: definition.id, rows,
    ...(definition.keyColumnId ? { keyColumnId: definition.keyColumnId } : {}) };
  return { sheet, positions };
}

export function mutateSheet(type: Catalog.TableType, document: SemanticTable, operation: unknown): SemanticTable {
  const command = requireSchema<Wire.TableOperation>("authoring-contracts#/$defs/tableOperation", operation);
  const sheet = requireItem(document.sheets, command.sheetId);
  const columns = requireItem(type.sheets, sheet.sheetDefinitionId).columns;
  const rows = [...sheet.rows];
  if (command.type === "table.insertRow") {
    const cells = { ...defaults(columns), ...command.cells };
    for (const id of Object.keys(command.cells ?? {})) requireItem(columns, id);
    rows.splice(checkedIndex(command.index ?? rows.length, rows.length), 0, { id: command.rowId, cells, effective: true });
  } else {
    const current = requireItem(rows, command.rowId);
    const index = rows.indexOf(current);
    switch (command.type) {
      case "table.setCell":
        rows[index] = { ...current, cells: setField(columns, current.cells, command.columnId, command.value) };
        break;
      case "table.removeRow":
        rows.splice(index, 1);
        break;
      case "table.moveRow":
        rows.splice(index, 1);
        rows.splice(checkedIndex(command.index, rows.length), 0, current);
        break;
      case "table.duplicateRow":
        rows.splice(checkedIndex(command.index ?? index + 1, rows.length), 0, { ...current, id: command.newRowId });
        break;
    }
  }
  if (new Set(rows.map((item) => item.id)).size !== rows.length) throw new AuthoringError("table.rowAlreadyExists", "行标识冲突");
  return { sheets: document.sheets.map((item) => item === sheet ? { ...sheet, rows } : item) };
}

export function resolveRows(type: Catalog.TableType, document: SemanticTable) {
  const issues: SemanticIssue[] = [];
  const selected = new Map<string, RecordRow>();
  const ignored = new Set<RecordRow>();
  for (const sheet of document.sheets) {
    const definition = requireItem(type.sheets, sheet.sheetDefinitionId);
    const { partition, keyColumnId } = definition;
    const keys = new Set<JsonValue>();
    for (const row of sheet.rows) {
      const path = sheet.id + "." + row.id;
      issues.push(...validateProperties(definition.columns, row.cells, path));
      if (keyColumnId) {
        const id = row.cells[keyColumnId]!;
        if (keys.has(id)) issues.push({ code: "table.duplicateKey", path, message: "重复主键 " + id });
        keys.add(id);
      }
      if (!partition) continue;
      const key = JSON.stringify([definition.id, row.cells[partition.deduplicateByColumnId]]);
      const other = selected.get(key);
      if (other) {
        if (partition.duplicatePolicy === "error") issues.push({ code: "table.duplicatePartitionKey", path, message: "分区键冲突 " + key });
        if (partition.duplicatePolicy === "keepLast") ignored.add(other);
        else { ignored.add(row); continue; }
      }
      selected.set(key, row);
    }
  }
  const sheets = document.sheets.map((sheet) => ({
    ...sheet, rows: sheet.rows.map((row) => ({ ...row, effective: !ignored.has(row) })),
  }));
  return { document: { sheets } as SemanticTable, issues };
}
