/**
 * Table 模块入口（附录 D.2）：只导出 `manifest` 与 `activate(host)`。
 *
 * 不要在这里导出 `webviews`：`buildModule()` 会用构建配置（`Modules/build.targets.json`）
 * 生成的那一份覆盖它，入口自己导出的既不生效也不报错 —— `Modules/scripts/build.mjs` 的
 * `assertEntryShape` 会在打包前直接失败。
 */
import {
  MODULE_API_VERSION,
  type ArtifactSink,
  type ExportContext,
  type ExportPlan,
  type ExportPlanRequest,
  type ExportResult,
  type EditorRegistration,
  type JsonValue,
  type ModuleExportFacet,
  type ModuleHost,
  type ModuleRegistration,
} from "@visualbridge/module-sdk";
import {
  createTableSessionController,
  tableCatalogFacet,
  tableCreateFacet,
  tableDocumentFacet,
  tableMcpFacet,
  tableOperationSchema,
} from "../index";
import { parseCsvTable } from "./csvCodec";
import { parseXlsxTable } from "./xlsxCodec";
import { resolveTableLayoutFromOptions } from "./projectTableLayout";
import { validateTableDocument, resolveEffectiveTableRows, type TableDocument } from "./tableDocument";
import type { TableTypeDefinition } from "./tableCatalog";
import {
  TABLE_REVEAL_MESSAGE_TYPE,
  TABLE_REVEAL_RESULT_MESSAGE_TYPE,
  TableRevealMailbox,
} from "./tableReveal";

export const manifest = {
  id: "visualbridge.table",
  version: "0.1.0",
  apiVersion: MODULE_API_VERSION,
  metadata: { formatVersion: 1, namespace: "game.table" },
  editors: ["table"],
} as const;

const exportFacet: ModuleExportFacet = {
  formats: [
    { formatId: "game.runtime.bytes", extension: ".bytes" },
    { formatId: "game.table.runtime.bytes", extension: ".bytes" },
    { formatId: "table.runtime.bytes", extension: ".bytes" },
    { formatId: "visualbridge.table.runtime.bytes", extension: ".bytes" },
  ],
  async plan(request: ExportPlanRequest): Promise<ExportPlan> {
    const files = [...request.files ?? []].sort();
    if (files.length === 0) throw new Error("Table export requires at least one source file.");
    return { formatId: request.formatId ?? "table.runtime.bytes", files };
  },
  async export(plan: ExportPlan, context: ExportContext, sink: ArtifactSink): Promise<ExportResult> {
    const tableType = readTableType(context.selection ?? context.options);
    const layout = resolveTableLayoutFromOptions(context.options);
    if (tableType === undefined) throw new Error("Table export requires selection.tableType metadata.");
    if (layout === undefined) throw new Error("Table export requires options.tableLayout.");
    const sources = [...context.sources].sort((left, right) => left.path.localeCompare(right.path));
    const parsed = await parseSources(sources, tableType, layout);
    const diagnostics = validateTableDocument(parsed, tableType);
    if (diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
      throw new Error(diagnostics.map((diagnostic) => diagnostic.message).join(" "));
    }
    const effective = tableType.sheets.map((sheet) => resolveEffectiveTableRows(parsed, tableType, sheet.id));
    const effectiveDiagnostics = effective.flatMap((result) => result.diagnostics);
    if (effectiveDiagnostics.some((diagnostic) => diagnostic.severity === "error")) {
      throw new Error(effectiveDiagnostics.map((diagnostic) => diagnostic.message).join(" "));
    }
    const payload = JSON.stringify({
      format: parsed.format,
      sheets: parsed.sheets,
      effectiveRows: effective.flatMap((result) => result.rows),
    });
    const artifact = await sink.write(`${tableType.id}.bytes`, payload);
    return { artifacts: [artifact], diagnostics: [...diagnostics, ...effectiveDiagnostics] };
  },
};

const editor: EditorRegistration = {
  editor: "table",
  semantic: tableDocumentFacet,
  catalog: tableCatalogFacet,
  create: tableCreateFacet,
  mcp: tableMcpFacet,
  webview: "table",
  webviewTitle: "Table",
  presentation: { displayName: "Table", icon: "table", createTitle: "New Table" },
  operationSchema: tableOperationSchema,
  reveal: {
    messageType: TABLE_REVEAL_MESSAGE_TYPE,
    resultMessageType: TABLE_REVEAL_RESULT_MESSAGE_TYPE,
    // Table 的行定位只需要分表 id 与行 id；平台在 ReferenceLocation 里就带这两项。
    readTarget: (location) => (
      !isRevealId(location.sheetId) || !isRevealId(location.rowId)
        ? undefined
        : { sheetId: location.sheetId, rowId: location.rowId } as JsonValue
    ),
    createMailbox: () => new TableRevealMailbox(),
  },
  session: {
    // 工厂：宿主打开文档时调用，得到本次会话的控制器。
    createController: () => createTableSessionController(),
  },
};

function isRevealId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 512 && !/[\u0000-\u001f\u007f]/u.test(value);
}

export function activate(_host: ModuleHost): ModuleRegistration {
  return { editors: [editor], exportFacet };
}

function readTableType(value: unknown): TableTypeDefinition | undefined {
  if (!isRecord(value)) return undefined;
  const candidate = value.tableType ?? value;
  if (!isRecord(candidate) || typeof candidate.id !== "string" || !Array.isArray(candidate.sheets)) return undefined;
  return candidate as unknown as TableTypeDefinition;
}

async function parseSources(
  sources: readonly { readonly path: string; readonly bytes: Uint8Array }[],
  tableType: TableTypeDefinition,
  layout: { readonly nameKeyRow: number; readonly dataStartRow: number },
): Promise<TableDocument> {
  const sheets = [];
  for (const source of sources) {
    if (/\.xlsx$/iu.test(source.path)) {
      const parsed = await parseXlsxTable(source.bytes, tableType, layout);
      if (!parsed.success) throw new Error(parsed.diagnostics.map((diagnostic) => diagnostic.message).join(" "));
      sheets.push(...parsed.document.sheets);
    } else {
      const physicalName = source.path.split("/").pop()!.replace(/\.[^.]*$/u, "");
      const text = new TextDecoder("utf-8", { fatal: true }).decode(source.bytes);
      const parsed = parseCsvTable(text, tableType, layout, physicalName);
      if (!parsed.success) throw new Error(parsed.diagnostics.map((diagnostic) => diagnostic.message).join(" "));
      sheets.push(...parsed.document.sheets);
    }
  }
  return { format: sources.some((source) => /\.xlsx$/iu.test(source.path)) ? "xlsx" : "csv", sheets };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
