/**
 * Table 模块入口（附录 D.2）：只导出 `manifest` 与 `activate(host)`。
 *
 * 不要在这里导出 `webviews`：`buildModule()` 会用构建配置（`Modules/build.targets.json`）
 * 生成的那一份覆盖它，入口自己导出的既不生效也不报错 —— `Extensions/Modules/scripts/build.mjs` 的
 * `assertEntryShape` 会在打包前直接失败。
 */
import {
  canonicalJsonStringify,
  MODULE_API_VERSION,
  serializeFieldDefinition,
  type ArtifactSink,
  type ExportContext,
  type ExportPlan,
  type ExportPlanRequest,
  type ExportResult,
  type FieldDefinition,
  type FieldValueDefinition,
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
import {
  buildTableCatalogRegistry,
  matchTableSheetDefinitions,
  parseTableCatalog,
  resolveTableType,
  TABLE_CATALOG_FORMAT_VERSION,
  type TableCatalog,
  type TableTypeDefinition,
} from "./tableCatalog";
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
    const sources = [...context.sources].sort((left, right) => left.path.localeCompare(right.path));
    const tableType = readTableType(context.selection ?? context.options, sources.map((source) => source.path));
    const layout = resolveTableLayoutFromOptions(context.options);
    if (tableType === undefined) throw new Error("Table export requires tableType metadata or a declared Table Catalog.");
    if (layout === undefined) throw new Error("Table export requires options.tableLayout.");
    validateTableTypeReferences(tableType, context);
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
    const sourcePaths = sources.map((source) => source.path);
    const sourceHashes = sources.map((source) => source.hash);
    const payload = canonicalJsonStringify({
      domain: "table",
      formatId: plan.formatId,
      source: sourcePaths.length === 1 ? sourcePaths[0] : sourcePaths,
      hash: sourceHashes.length === 1 ? sourceHashes[0] : sourceHashes,
      value: {
        tableTypeId: tableType.id,
        format: parsed.format,
        sheets: parsed.sheets,
        effectiveRows: effective.flatMap((result) => result.rows),
      },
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

function readTableType(value: unknown, sourcePaths: readonly string[]): TableTypeDefinition | undefined {
  if (!isRecord(value)) return undefined;
  const explicit = value.tableType ?? (isTableTypeLike(value) ? value : undefined);
  if (explicit !== undefined) return parseExplicitTableType(explicit);

  const catalogs = readCatalogs(value.catalogs);
  if (catalogs.length === 0) return undefined;
  const registryResult = buildTableCatalogRegistry(catalogs);
  if (!registryResult.success) {
    throw new Error(`Table Catalog metadata is invalid: ${registryResult.diagnostics.map((diagnostic) => diagnostic.message).join(" ")}`);
  }
  const requestedId = typeof value.tableTypeId === "string" ? value.tableTypeId : undefined;
  if (requestedId !== undefined) {
    const resolved = resolveTableType(registryResult.document, requestedId);
    if (resolved === undefined) throw new Error(`Table Catalog does not declare table type '${requestedId}'.`);
    return resolved;
  }
  const csvPaths = sourcePaths
    .filter((sourcePath) => !/\.xlsx$/iu.test(sourcePath))
    .map((sourcePath) => sourcePath.split("/").pop()!.replace(/\.[^.]*$/u, ""));
  const candidates = csvPaths.length === 0
    ? registryResult.document.tableTypes
    : registryResult.document.tableTypes.filter((tableType) => csvPaths.every((physicalName) => (
      tableType.sheets.some((sheet) => matchTableSheetDefinitions(tableType, physicalName).includes(sheet))
    )));
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    throw new Error(`Table Catalog selection is ambiguous for sources '${sourcePaths.join("', '")}': ${candidates.map((candidate) => candidate.id).join(", ")}.`);
  }
  if (registryResult.document.tableTypes.length === 1) return registryResult.document.tableTypes[0];
  return undefined;
}

function parseExplicitTableType(value: unknown): TableTypeDefinition {
  if (!isRecord(value) || typeof value.id !== "string" || !Array.isArray(value.sheets)) {
    throw new Error("Table export requires a valid tableType metadata object.");
  }
  const catalog = {
    formatVersion: TABLE_CATALOG_FORMAT_VERSION,
    catalogId: "visualbridge.export",
    title: "Runtime export metadata",
    source: { status: "unknown" },
    tableTypes: [serializeTableTypeMetadata(value)],
  };
  const parsed = parseTableCatalog(canonicalJsonStringify(catalog));
  if (!parsed.success) {
    throw new Error(`Table metadata is invalid: ${parsed.diagnostics.map((diagnostic) => diagnostic.message).join(" ")}`);
  }
  return parsed.document.tableTypes[0]!;
}

function readCatalogs(value: unknown): readonly TableCatalog[] {
  if (!Array.isArray(value)) return [];
  const result = [];
  for (const [index, entry] of value.entries()) {
    const candidate = isRecord(entry) && Object.hasOwn(entry, "value") ? entry.value : entry;
    if (!isRecord(candidate)) throw new Error(`Table Catalog metadata entry ${index} must be an object.`);
    const parsed = parseTableCatalog(canonicalJsonStringify(candidate));
    if (!parsed.success) {
      throw new Error(`Table Catalog metadata entry ${index} is invalid: ${parsed.diagnostics.map((diagnostic) => diagnostic.message).join(" ")}`);
    }
    result.push(parsed.document);
  }
  return result;
}

function isTableTypeLike(value: Record<string, unknown>): boolean {
  return typeof value.id === "string" && Array.isArray(value.sheets);
}

function serializeTableTypeMetadata(candidate: Record<string, unknown>): Record<string, unknown> {
  const tableType = Object.fromEntries(
    Object.entries(candidate).filter(([key]) => key !== "catalogId" && key !== "catalogTitle"),
  );
  if (!Array.isArray(candidate.sheets)) return tableType;
  return {
    ...tableType,
    sheets: candidate.sheets.map((sheet) => {
      if (!isRecord(sheet) || !Array.isArray(sheet.columns)) return sheet;
      return {
        ...sheet,
        columns: sheet.columns.map((column) => {
          if (!isRecord(column)) return column;
          const serialized = serializeFieldDefinition(column as unknown as FieldDefinition) as Record<string, unknown>;
          return {
            ...serialized,
            nameKey: column.nameKey,
            nameKeyAliases: column.nameKeyAliases,
            cellEncoding: column.cellEncoding,
            ...(column.dictionary === undefined ? {} : { dictionary: column.dictionary }),
          };
        }),
      };
    }),
  };
}

function validateTableTypeReferences(tableType: TableTypeDefinition, context: ExportContext): void {
  for (const sheet of tableType.sheets) {
    for (const column of sheet.columns) {
      validateFieldTypeReference(column, `tableType.${tableType.id}.sheets.${sheet.id}.columns.${column.id}`, context);
    }
  }
}

function validateFieldTypeReference(
  definition: FieldValueDefinition,
  path: string,
  context: ExportContext,
): void {
  if (definition.dataTypeId !== undefined && !isKnownType(definition.dataTypeId, context)) {
    throw new Error(`Table metadata '${path}' references unknown data type '${definition.dataTypeId}'.`);
  }
  if (definition.valueType === "object") {
    for (const field of definition.fields ?? []) {
      validateFieldTypeReference(field, `${path}.${field.id}`, context);
    }
  } else if (definition.valueType === "array" && definition.item !== undefined) {
    validateFieldTypeReference(definition.item, `${path}.item`, context);
  }
}

function isKnownType(typeId: string, context: ExportContext): boolean {
  const [container, elementType] = typeId.split(".", 2);
  return BUILT_IN_TYPE_IDS.has(typeId)
    || ((container === "array" || container === "list" || container === "set")
      && elementType !== undefined
      && (BUILT_IN_TYPE_IDS.has(elementType)
        || context.moduleTypeRegistry.hasType(elementType)
        || context.sharedTypeRegistry.hasType(elementType)))
    || context.moduleTypeRegistry.hasType(typeId)
    || context.sharedTypeRegistry.hasType(typeId);
}

const BUILT_IN_TYPE_IDS = new Set([
  "bool", "byte", "sbyte", "short", "ushort", "int", "uint", "long", "ulong",
  "float", "double", "decimal", "char", "string", "object", "any", "bytes", "void", "color",
]);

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
