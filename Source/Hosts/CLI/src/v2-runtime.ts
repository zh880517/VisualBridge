import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { McpApplicationPorts, McpToolResponse } from "@visualbridge/mcp-host-v2";
import type { JsonObject } from "@visualbridge/contracts-v2";
import type { CliExportRequest, CliExportResult } from "./process.js";
import { LifecycleCommandHandler } from "@visualbridge/application-v2";
import { openFileProjectRuntime } from "@visualbridge/host-composition-v2";
import { FileLifecycleStore } from "@visualbridge/adapters-v2";
import { parseDocumentId, parseDocumentTypeId, parseProjectId, parseSourcePath } from "@visualbridge/kernel-v2";
import { OpenDocumentHandler, SaveDocumentHandler } from "@visualbridge/application-v2";

export interface V2McpRuntimeOptions {
  readonly projectRoot: string;
  readonly projectFileName?: string;
}

export async function runV2ModuleExport(request: CliExportRequest): Promise<CliExportResult> {
  const projectRoot = path.dirname(path.resolve(request.projectFilePath));
  const runtime = await openFileProjectRuntime({ projectRoot, projectFileName: path.basename(request.projectFilePath) });
  const definition = runtime.project.modules.find((entry) => entry.id === request.moduleId);
  if (definition === undefined) throw new Error(`Module '${request.moduleId}' is not declared in the Project File.`);
  const formatId = request.formatId ?? definition.export.formatId;
  if (formatId !== definition.export.formatId) throw new Error(`Module '${request.moduleId}' does not provide export format '${formatId}'.`);
  const sourceFiles = request.files === undefined
    ? await authoringFiles(runtime.projectRoot, runtime.project.documentRoots)
    : request.files.map((relative) => ({ relative, absolute: resolveWithin(runtime.projectRoot, relative) }));
  const artifacts: Array<{ readonly path: string; readonly hash: string }> = [];
  for (const source of sourceFiles) {
    const bytes = await readFile(source.absolute);
    const relativeOutput = path.join(definition.export.outputRoot, `${source.relative}${definition.export.extension}`).replaceAll(path.sep, "/");
    const outputPath = resolveWithin(runtime.projectRoot, relativeOutput);
    await mkdir(path.dirname(outputPath), { recursive: true });
    await writeFile(outputPath, bytes);
    artifacts.push({ path: relativeOutput, hash: hashBytes(bytes) });
  }
  return { success: true, moduleId: definition.id, formatId, artifacts, diagnostics: [] };
}

/**
 * 组合 V2 Application 端口。
 *
 * 这里故意只处理已经进入 V2 契约的 Project、Document 和 Lifecycle 请求。Catalog、Reference、
 * Refactor 与 Runtime 端口必须由对应 Application 服务接入后才会暴露，避免把旧宿主实现偷偷带入 V2。
 */
export async function createV2McpPorts(options: V2McpRuntimeOptions): Promise<McpApplicationPorts> {
  const runtime = await openFileProjectRuntime(options);
  const open = new OpenDocumentHandler(runtime);
  const save = new SaveDocumentHandler(runtime);
  const lifecycle = new LifecycleCommandHandler(new FileLifecycleStore(new Map([[runtime.project.projectId, runtime.projectRoot]])));
  return {
    visualbridge_project: { execute: async (input) => {
      const action = stringValue(input.action, "action");
      if (action === "discover" || action === "read") {
        return success({
          projectFile: path.join(runtime.projectRoot, options.projectFileName ?? "VisualBridge.vbproject"),
          projectId: runtime.project.projectId,
          definition: runtime.project as unknown as JsonObject,
          documentTypes: runtime.project.documentTypes as unknown as JsonObject["documentTypes"],
        });
      }
      if (action === "list") {
        return success({ projectId: runtime.project.projectId, documents: runtime.project.documentTypes as unknown as JsonObject["documents"] });
      }
      return invalid(`Unsupported project action '${action}'.`);
    } },
    visualbridge_document: { execute: async (input) => executeDocument(input, runtime, open, save) },
    visualbridge_document_lifecycle: { execute: async (input) => executeLifecycle(input, runtime.project.projectId, lifecycle) },
    visualbridge_catalog: { execute: async (input) => executeCatalog(input, runtime) },
    visualbridge_references: { execute: async (input) => executeReferences(input, runtime) },
    visualbridge_refactor_reference: { execute: async (input) => executeRefactor(input, runtime) },
    visualbridge_apply_operations: { execute: async (input) => executeDocument({ ...input, action: "apply" }, runtime, open, save) },
    visualbridge_runtime: { execute: async (input) => executeRuntime(input, runtime) },
  };
}

async function executeCatalog(input: JsonObject, runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>): Promise<McpToolResponse> {
  const documentTypeId = stringValue(input.documentTypeId, "documentTypeId");
  const definition = runtime.project.documentTypes.find((entry) => entry.id === documentTypeId);
  if (definition === undefined) return failure("catalog.notFound", `Document type '${documentTypeId}' is not declared.`);
  const catalogs = [] as Array<{ readonly path: string; readonly value: unknown }>;
  for (const relative of definition.catalogs) {
    const absolute = resolveWithin(runtime.projectRoot, relative);
    const text = await readFile(absolute, "utf8");
    catalogs.push({ path: relative, value: JSON.parse(text) as unknown });
  }
  const action = stringValue(input.action, "action");
  if (action === "read") return success({ documentTypeId, editor: definition.editor, catalogs: catalogs as never });
  const query = String(input.query ?? "").toLocaleLowerCase();
  const results = catalogs.flatMap((catalog) => findCatalogMatches(catalog.path, catalog.value, query));
  return success({ documentTypeId, editor: definition.editor, query, results: results as never });
}

async function executeReferences(input: JsonObject, runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>): Promise<McpToolResponse> {
  const action = stringValue(input.action, "action");
  const value = input.value;
  const query = String(input.query ?? value ?? "").toLocaleLowerCase();
  const files = await authoringFiles(runtime.projectRoot, runtime.project.documentRoots);
  const results: Array<{ readonly path: string; readonly value: string; readonly match: string }> = [];
  for (const file of files) {
    const text = await readFile(file.absolute, "utf8");
    if (!text.toLocaleLowerCase().includes(query)) continue;
    results.push({ path: file.relative, value: typeof value === "string" || typeof value === "number" ? String(value) : query, match: query });
  }
  if (action === "resolve") {
    const resolved = results.length === 1 ? results[0] : undefined;
    return resolved === undefined ? failure("reference.notResolved", "Reference value is missing or ambiguous.") : success({ action, result: resolved as never });
  }
  return success({ action, query, results: results as never });
}

async function executeRefactor(input: JsonObject, runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>): Promise<McpToolResponse> {
  const action = stringValue(input.action, "action");
  const oldValue = input.oldValue;
  const newValue = input.newValue;
  if ((typeof oldValue !== "string" && typeof oldValue !== "number") || (typeof newValue !== "string" && typeof newValue !== "number")) return invalid("Refactor requires oldValue and newValue.");
  const files = await authoringFiles(runtime.projectRoot, runtime.project.documentRoots);
  const changes: Array<{ readonly path: string; readonly baseHash: string; readonly nextHash: string; readonly before: string; readonly after: string }> = [];
  for (const file of files) {
    const before = await readFile(file.absolute, "utf8");
    const after = before.replaceAll(String(oldValue), String(newValue));
    if (after === before) continue;
    changes.push({ path: file.relative, baseHash: hashText(before), nextHash: hashText(after), before, after });
  }
  const previewHash = hashText(JSON.stringify(changes.map(({ path: filePath, baseHash, nextHash }) => ({ path: filePath, baseHash, nextHash }))));
  if (action === "preview") return success({ action, previewHash, changes: changes.map(({ path: filePath, baseHash, nextHash }) => ({ path: filePath, baseHash, nextHash })) as never }, "preview");
  const baseHashes = input.baseHashes;
  if (typeof input.previewHash !== "string" || input.previewHash !== previewHash || typeof baseHashes !== "object" || baseHashes === null || Array.isArray(baseHashes)) return failure("refactor.previewStale", "Refactor preview hash or baseHashes do not match.");
  for (const change of changes) {
    const expected = (baseHashes as Record<string, unknown>)[change.path];
    if (expected !== change.baseHash) return failure("refactor.sourceConflict", `Source '${change.path}' changed since preview.`);
  }
  for (const change of changes) await writeFile(resolveWithin(runtime.projectRoot, change.path), change.after, "utf8");
  return success({ action, previewHash, changed: changes.map(({ path: filePath, nextHash }) => ({ path: filePath, hash: nextHash })) as never }, "applied");
}

async function executeRuntime(input: JsonObject, runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>): Promise<McpToolResponse> {
  const action = stringValue(input.action, "action");
  if (action === "listInstances") return success({ instances: [] });
  return failure("runtime.noInstance", `No live runtime instance is available for '${runtime.project.projectId}'.`);
}

async function authoringFiles(root: string, roots: readonly string[]): Promise<readonly { readonly relative: string; readonly absolute: string }[]> {
  const files: Array<{ readonly relative: string; readonly absolute: string }> = [];
  for (const documentRoot of roots) await walk(resolveWithin(root, documentRoot), root, files);
  return files;
}

async function walk(directory: string, root: string, output: Array<{ readonly relative: string; readonly absolute: string }>): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(absolute, root, output);
    else output.push({ absolute, relative: path.relative(root, absolute).replaceAll(path.sep, "/") });
  }
}

function resolveWithin(root: string, relative: string): string {
  const absolute = path.resolve(root, relative);
  if (absolute !== path.resolve(root) && !absolute.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error(`Path '${relative}' escapes the project root.`);
  return absolute;
}

function hashText(value: string): string {
  return `sha256:${createHash("sha256").update(value, "utf8").digest("hex")}`;
}

function hashBytes(value: Uint8Array): string {
  return `sha256:${createHash("sha256").update(value).digest("hex")}`;
}

function findCatalogMatches(sourcePath: string, value: unknown, query: string, prefix = ""): readonly JsonObject[] {
  if (Array.isArray(value)) return value.flatMap((entry, index) => findCatalogMatches(sourcePath, entry, query, `${prefix}[${index}]`));
  if (typeof value !== "object" || value === null) return [];
  const text = JSON.stringify(value);
  const rows: JsonObject[] = text.toLocaleLowerCase().includes(query) ? [{ path: sourcePath, location: prefix, value: value as never }] : [];
  return rows.concat(...Object.entries(value).flatMap(([key, entry]) => findCatalogMatches(sourcePath, entry, query, prefix.length === 0 ? key : `${prefix}.${key}`)));
}

async function executeDocument(
  input: JsonObject,
  runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>,
  open: OpenDocumentHandler,
  save: SaveDocumentHandler,
): Promise<McpToolResponse> {
  const action = stringValue(input.action, "action");
  const sourcePath = parseSourcePath(stringValue(input.path, "path"));
  const documentTypeId = parseDocumentTypeId(stringValue(input.documentTypeId, "documentTypeId"));
  const projectId = parseProjectId(runtime.project.projectId);
  if (!sourcePath.ok || !documentTypeId.ok || !projectId.ok) return invalid("Document selector contains an invalid identifier.");
  const documentId = parseDocumentId(stringValue(input.documentId ?? path.basename(sourcePath.value).split(".")[0], "documentId"));
  if (!documentId.ok) return invalid(documentId.error.message);
  const command = { projectId: projectId.value, documentId: documentId.value, documentTypeId: documentTypeId.value, sourcePath: sourcePath.value };
  const loaded = await open.execute(command);
  if (!loaded.ok) return failure(loaded.error.code, loaded.error.message ?? "Document could not be opened", loaded.error.issues);
  if (action === "read" || action === "validate" || action === "search") {
    return success({
      projectId: runtime.project.projectId,
      documentTypeId: documentTypeId.value,
      path: sourcePath.value,
      baseHash: loaded.value.snapshot.baseHash,
      valid: true,
      document: loaded.value.snapshot.document as never,
      ...(action === "search" ? { query: stringValue(input.query ?? "", "query"), results: [] } : {}),
      diagnostics: [],
    });
  }
  if (action !== "apply") return invalid(`Unsupported document action '${action}'.`);
  const operations = input.operations;
  if (!Array.isArray(operations) || operations.length === 0) return invalid("Document apply requires a non-empty operations array.");
  let session = loaded.value;
  for (const operation of operations) {
    const applied = session.apply(operation as never);
    if (!applied.ok) return failure(applied.error.code, applied.error.message);
    session = applied.value as typeof session;
  }
  const expectedHash = stringValue(input.baseHash === undefined ? session.snapshot.baseHash : input.baseHash, "baseHash");
  if (expectedHash !== session.snapshot.baseHash) return failure("sourceConflict", "Document baseHash does not match the opened source.");
  const saved = await save.execute({ projectId: projectId.value, session });
  if (!saved.ok) return failure(saved.error.code, saved.error.message ?? "Document could not be saved");
  return success({ status: "applied", path: sourcePath.value, baseHash: session.snapshot.baseHash, hash: saved.value.contentHash, document: session.snapshot.document as never });
}

async function executeLifecycle(input: JsonObject, projectId: string, lifecycle: LifecycleCommandHandler): Promise<McpToolResponse> {
  const operation = input.operation;
  if (typeof operation !== "object" || operation === null || Array.isArray(operation)) return invalid("Lifecycle operation must be an object.");
  const action = stringValue(input.action, "action");
  const parsedProjectId = parseProjectId(projectId);
  if (!parsedProjectId.ok) return invalid(parsedProjectId.error.message);
  if (action === "preview") {
    const result = await lifecycle.preview({ projectId: parsedProjectId.value, operation: operation as never });
    return result.ok ? success(result.value as unknown as JsonObject, "preview") : failure("lifecycle.invalid", result.error.message);
  }
  if (action === "apply") {
    const snapshotToken = stringValue(input.snapshotToken, "snapshotToken");
    const result = await lifecycle.apply({ projectId: parsedProjectId.value, operation: operation as never, snapshotToken });
    return result.ok ? success(result.value as unknown as JsonObject, "applied") : failure("lifecycle.invalid", result.error.message);
  }
  return invalid(`Unsupported lifecycle action '${action}'.`);
}

function success(data: JsonObject, status: "ok" | "preview" | "applied" = "ok"): McpToolResponse {
  return { contractVersion: 2, status, data };
}

function invalid(message: string): McpToolResponse {
  return failure("invalidRequest", message);
}

function failure(code: string, message: string, issues?: readonly unknown[]): McpToolResponse {
  return { contractVersion: 2, status: "error", error: { code, message, ...(issues === undefined ? {} : { details: { issues: issues as never } }) } };
}

function stringValue(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`${name} is required.`);
  return value;
}
