import { createHash } from "node:crypto";
import path from "node:path";
import ExcelJS from "exceljs";
import type { VisualBridgeTableCatalog as Catalog } from "@visualbridge/contracts-v2/generated";
import { aliasIndex, AuthoringError, rejectNewIssues, rejectOperation, requireItem, requireSchema } from "@visualbridge/form-module-v2";
import { ok } from "@visualbridge/kernel-v2";
import { csvGrid, encodeCell, quoteCell, type Grid } from "./cells.js";
import { mutateSheet, resolveRows, sheetData, sheetType, type SemanticTable, type TableLayout, type TableSheet } from "./sheets.js";

export interface TableSource {
  readonly sourcePath: string;
  readonly bytes: Uint8Array;
}

const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const asBytes = (value: string) => new TextEncoder().encode(value);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sheetName = (file: string) => path.posix.parse(file).name;
export const isWorkbook = (file: string) => /\.xlsx$/iu.test(file);

export function tableSettings(catalogs: readonly Catalog.Root[], id: string, layout: unknown) {
  const type = aliasIndex(catalogs.flatMap((item) => item.tableTypes)).get(id);
  if (!type) throw new AuthoringError("table.typeMissing", "缺少表格定义 " + id);
  aliasIndex(type.sheets);
  if (!layout || typeof layout !== "object" || !("nameKeyRow" in layout && "dataStartRow" in layout)
      || typeof layout.nameKeyRow !== "number" || typeof layout.dataStartRow !== "number"
      || !Number.isInteger(layout.nameKeyRow) || !Number.isInteger(layout.dataStartRow)
      || layout.nameKeyRow < 1 || layout.dataStartRow <= layout.nameKeyRow || layout.dataStartRow > 1048576) {
    throw new AuthoringError("table.layout", "无效的 tableLayout");
  }
  return { type, layout: { nameKeyRow: layout.nameKeyRow, dataStartRow: layout.dataStartRow } };
}

export function partitionMember(type: Catalog.TableType, source: string, sibling: string): boolean {
  if (source === sibling) return true;
  if (isWorkbook(source) || path.posix.dirname(source) !== path.posix.dirname(sibling) || path.posix.extname(source) !== path.posix.extname(sibling)) return false;
  const definition = sheetType(type, sheetName(source));
  return !!definition?.partition && definition === sheetType(type, sheetName(sibling));
}

function workbookGrid(sheet: ExcelJS.Worksheet): Grid {
  return Array.from({ length: sheet.rowCount }, (_, row) => Array.from({ length: sheet.columnCount }, (_, col) => {
    const text = sheet.getCell(row + 1, col + 1).text;
    return { text, raw: text };
  }));
}

interface Carrier {
  readonly sheet: TableSheet;
  readonly grid: Grid;
  readonly positions: ReadonlyMap<number, Catalog.Column>;
  readonly csv?: ReturnType<typeof csvGrid>;
}

function renderRows(carrier: Carrier, sheet: TableSheet, layout: TableLayout, delimiter: string) {
  const original = new Map(carrier.sheet.rows.map((row) => [row.sourceRow, row]));
  return sheet.rows.map((row) => {
    const before = original.get(row.sourceRow);
    const cells = row.sourceRow ? carrier.grid[row.sourceRow - 1]!.map((item) => item.raw) : [];
    const updates = new Map<number, ExcelJS.CellValue>();
    for (const [index, column] of carrier.positions) {
      const value = row.cells[column.id]!;
      if (before && same(before.cells[column.id], value)) continue;
      const text = encodeCell(value, column, column.cellEncoding);
      cells[index] = quoteCell(text, delimiter);
      updates.set(index, typeof value === "number" || typeof value === "boolean" ? value : text);
    }
    return { cells, updates, sourceRow: row.sourceRow };
  });
}

function renderCsv(carrier: Carrier, sheet: TableSheet, layout: TableLayout, delimiter: string) {
  const { bom, newline, terminal, grid } = carrier.csv!;
  const rows = renderRows(carrier, sheet, layout, delimiter);
  const lines = grid.slice(0, layout.dataStartRow - 1).map((row) => row.map((cell) => cell.raw).join(delimiter));
  const physical = carrier.sheet.rows.map((entry) => entry.sourceRow);
  let next = 0;
  for (let i = layout.dataStartRow; i <= grid.length; i++) {
    if (physical[next] !== i) lines.push(grid[i - 1]!.map((cell) => cell.raw).join(delimiter));
    else {
      if (next < rows.length) lines.push(rows[next]!.cells.join(delimiter));
      next++;
    }
  }
  for (; next < rows.length; next++) lines.push(rows[next]!.cells.join(delimiter));
  return asBytes(bom + lines.join(newline) + (terminal ? newline : ""));
}

function applyWorkbookChanges(worksheet: ExcelJS.Worksheet, carrier: Carrier, sheet: TableSheet, layout: TableLayout) {
  const rows = renderRows(carrier, sheet, layout, ",");
  const order = carrier.sheet.rows.map((item) => item.sourceRow!);
  const positions = [...order];
  while (positions.length < rows.length) positions.push(Math.max(layout.dataStartRow, (positions.at(-1) ?? 0) + 1));
  // 先捕获行再写入，移动/复制不会读到本次写入的值。
  const before = new Map(order.map((index) => [index, Array.from({ length: worksheet.columnCount }, (_, offset) => {
    const cell = worksheet.getCell(index, offset + 1);
    return { value: cell.value, style: cell.style };
  })]));
  for (const [index, position] of positions.entries()) {
    const target = rows[index];
    if (!target) { worksheet.getRow(position).values = []; continue; }
    if (target.sourceRow !== position) {
      const snapshot = target.sourceRow ? before.get(target.sourceRow)! : [];
      worksheet.getRow(position).values = [];
      snapshot.forEach(({ value, style }, offset) => {
        const cell = worksheet.getCell(position, offset + 1);
        cell.value = value;
        cell.style = style;
      });
    }
    for (const [offset, value] of target.updates) worksheet.getCell(position, offset + 1).value = value;
  }
}

async function workbook(bytes: Uint8Array) {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(Uint8Array.from(bytes).buffer);
  return book;
}

export async function openTableSources(type: Catalog.TableType, layout: TableLayout, sources: readonly TableSource[]) {
  const carriers: Carrier[] = [];
  const delimiter = type.csv?.delimiter ?? ",";
  const baseHashes: Record<string, string> = {};
  for (const { sourcePath, bytes } of sources) {
    baseHashes[sourcePath] = hash(bytes);
    if (isWorkbook(sourcePath)) {
      const book = await workbook(bytes);
      for (const sheet of book.worksheets) {
        const definition = sheetType(type, sheet.name);
        if (!definition) continue;
        const grid = workbookGrid(sheet);
        carriers.push({ ...sheetData(definition, sourcePath, sheet.name, grid, layout), grid });
      }
    } else {
      const name = sheetName(sourcePath);
      const definition = sheetType(type, name);
      if (!definition) throw new AuthoringError("table.sheetMissing", "未找到分表定义 " + name);
      const csv = csvGrid(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), delimiter);
      carriers.push({ ...sheetData(definition, sourcePath, name, csv.grid, layout), csv, grid: csv.grid });
    }
  }
  if (!carriers.length) throw new AuthoringError("table.noSheets", "没有可以编辑的分表");
  const baseHash = sources.length === 1 ? baseHashes[sources[0]!.sourcePath]! : hash(JSON.stringify(Object.entries(baseHashes).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)));
  let current = resolveRows(type, { sheets: carriers.map((item) => item.sheet) });
  return {
    baseHashes, baseHash,
    get document(): SemanticTable { return current.document; },
    get diagnostics() { return current.issues; },
    apply(operations: readonly unknown[]) {
      try {
        if (!operations.length) throw new AuthoringError("table.emptyBatch", "表格操作不能为空");
        let candidate = current.document;
        for (const operation of operations) candidate = mutateSheet(type, candidate, operation);
        const next = resolveRows(type, candidate);
        rejectNewIssues(current.issues, next.issues);
        current = next;
        return ok(current.document);
      } catch (error) { return rejectOperation(error); }
    },
    async encode(): Promise<ReadonlyMap<string, Uint8Array>> {
      const result = new Map<string, Uint8Array>();
      const changed = carriers.flatMap((item) => {
        const after = requireItem(current.document.sheets, item.sheet.id);
        const physical = (sheet: TableSheet) => sheet.rows.map(({ sourceRow, cells }) => ({ sourceRow, cells }));
        return same(physical(item.sheet), physical(after)) ? [] : [{ item, after }];
      });
      for (const source of sources) {
        const edits = changed.filter(({ item }) => item.sheet.sourcePath === source.sourcePath);
        if (!edits.length) continue;
        if (isWorkbook(source.sourcePath)) {
          const book = await workbook(source.bytes);
          for (const { item, after } of edits) applyWorkbookChanges(book.getWorksheet(after.name)!, item, after, layout);
          result.set(source.sourcePath, new Uint8Array(await book.xlsx.writeBuffer()));
        } else {
          const { item, after } = edits[0]!;
          result.set(source.sourcePath, renderCsv(item, after, layout, delimiter));
        }
      }
      return result;
    },
  };
}

export async function createTableBytes(type: Catalog.TableType, layout: TableLayout, file: string, parameters: unknown) {
  const input = requireSchema<Record<string, unknown>>("primitives#/$defs/jsonObject", parameters);
  if (Object.keys(input).some((key) => !["format", "physicalName"].includes(key))) throw new AuthoringError("table.create", "未知参数");
  const header = (definition: Catalog.Sheet) => Array.from({ length: layout.dataStartRow - 1 }, (_, index) =>
    definition.columns.map((column) => index + 1 === layout.nameKeyRow ? column.nameKey : column.title));
  if (input.format === "xlsx" && input.physicalName === undefined && isWorkbook(file)) {
    const book = new ExcelJS.Workbook();
    for (const definition of type.sheets) book.addWorksheet(definition.name).addRows(header(definition));
    book.created = book.modified = new Date("2000-01-01T00:00:00Z");
    return new Uint8Array(await book.xlsx.writeBuffer());
  }
  if (input.format !== "csv" || isWorkbook(file)) throw new AuthoringError("table.create", "表格格式和目标路径不匹配");
  const name = input.physicalName ?? sheetName(file);
  if (typeof name !== "string" || !name || name !== sheetName(file)) throw new AuthoringError("table.create", "无效的分表名");
  const definition = sheetType(type, name);
  if (!definition) throw new AuthoringError("table.sheetMissing", "未找到分表定义 " + name);
  const delimiter = type.csv?.delimiter ?? ",";
  return asBytes(header(definition).map((row) => row.map((cell) => quoteCell(cell, delimiter)).join(delimiter)).join("\n") + "\n");
}

export { resolveRows, type SemanticTable } from "./sheets.js";
