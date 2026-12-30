import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { McpApplicationPorts, McpToolResponse } from "@visualbridge/mcp-host";
import type { JsonObject } from "@visualbridge/contracts";
import type { McpToolDescriptor, McpToolDefinition, ModuleExportConfig, ModuleExportSerializer } from "@visualbridge/mcp-sdk";
import { LifecycleCommandHandler } from "@visualbridge/application";
import { openFileProjectRuntime } from "@visualbridge/host-composition";
import { indexProject, runLifecycle, runRefactor } from "@visualbridge/host-composition";
import { FileLifecycleStore, loadModuleArtifacts, parseProjectFile, projectFilePath } from "@visualbridge/adapters";
import { parseDocumentId, parseDocumentTypeId, parseProjectId, parseSourcePath } from "@visualbridge/kernel";
import { OpenDocumentHandler, SaveDocumentHandler } from "@visualbridge/application";
import { executeRuntime as executeRuntimeTool } from "./runtime-tools.js";
import type { DynamicMcpTools } from "./stdio.js";

export interface McpRuntimeOptions {
  readonly projectRoot: string;
  readonly projectFileName?: string;
}

function projectWorkspaceRoot(projectPath: string): string {
  const markerRoot = path.dirname(projectPath);
  return path.basename(markerRoot).toLocaleLowerCase() === "config" ? path.dirname(markerRoot) : markerRoot;
}

function projectFileName(workspaceRoot: string, projectPath: string): string {
  return path.relative(workspaceRoot, projectPath).split(path.sep).join("/");
}

function moduleExportConfig(runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>, moduleId: string): ModuleExportConfig | undefined {
  const definition = runtime.project.modules.find((entry) => entry.id === moduleId);
  if (definition === undefined) return undefined;
  const configRoot = path.resolve(path.dirname(runtime.projectFilePath), definition.export.outputRoot);
  const projectRoot = path.resolve(runtime.projectRoot);
  if (configRoot !== projectRoot && !configRoot.startsWith(`${projectRoot}${path.sep}`)) {
    throw new Error(`Module export root '${definition.export.outputRoot}' escapes the project root.`);
  }
  return {
    formatId: definition.export.formatId,
    extension: definition.export.extension,
    outputRoot: path.relative(projectRoot, configRoot).split(path.sep).join("/") || ".",
  };
}

/**
 * 组合 Application 端口。
 *
 * 这里故意只处理已经进入 正式契约的 Project、Document 和 Lifecycle 请求。Catalog、Reference、
 * Refactor 与 Runtime 端口必须由对应 Application 服务接入后才会暴露，避免把旧宿主实现偷偷带入 Current。
 */
export async function createMcpPorts(options: McpRuntimeOptions): Promise<McpApplicationPorts> {
  const runtimes = new Map<string, Awaited<ReturnType<typeof openFileProjectRuntime>>>();
  const runtimeFor = async (input: JsonObject): Promise<Awaited<ReturnType<typeof openFileProjectRuntime>>> => {
    const projectFile = typeof input.projectFile === "string"
      ? input.projectFile
      : options.projectFileName
        ?? (await stat(path.join(options.projectRoot, "VisualBridge.vbproject")).then(() => "VisualBridge.vbproject", () => "Config/VisualBridge.vbproject"));
    const projectPath = resolveProjectFile(options.projectRoot, projectFile);
    const existing = runtimes.get(projectPath);
    if (existing !== undefined) return existing;
    const projectRoot = projectWorkspaceRoot(projectPath);
    const runtime = await openFileProjectRuntime({ projectRoot, projectFileName: projectFileName(projectRoot, projectPath) });
    runtimes.set(projectPath, runtime);
    return runtime;
  };
  const withRuntime = async (input: JsonObject, execute: (runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>) => Promise<McpToolResponse>): Promise<McpToolResponse> => {
    try { return await execute(await runtimeFor(input)); }
    catch (errorValue) { return failure("project.openFailed", errorValue instanceof Error ? errorValue.message : String(errorValue)); }
  };
  return {
    visualbridge_project: { execute: async (input) => {
      const runtime = await runtimeFor(input);
      const action = stringValue(input.action, "action");
      if (action === "discover" || action === "read") {
        return success({
          projectFile: runtime.projectFilePath,
          projectId: runtime.project.projectId,
          definition: runtime.project as unknown as JsonObject,
          documentTypes: runtime.project.documentTypes as unknown as JsonObject["documentTypes"],
        });
      }
      if (action === "listDocuments") {
        const documents = await listProjectDocuments(runtime);
        return success({ projectId: runtime.project.projectId, documents: documents as never });
      }
      return invalid(`Unsupported project action '${action}'.`);
    } },
    visualbridge_document: { execute: async (input) => withRuntime(input, async (runtime) => executeDocument(input, runtime, new OpenDocumentHandler(runtime), new SaveDocumentHandler(runtime))) },
    visualbridge_document_lifecycle: { execute: async (input) => withRuntime(input, async (runtime) => executeCompositionLifecycle(input, runtime)) },
    visualbridge_catalog: { execute: async (input) => withRuntime(input, async (runtime) => executeCatalog(input, runtime)) },
    visualbridge_references: { execute: async (input) => withRuntime(input, async (runtime) => executeReferences(input, runtime)) },
    visualbridge_refactor_reference: { execute: async (input) => withRuntime(input, async (runtime) => executeCompositionRefactor(input, runtime)) },
    visualbridge_apply_operations: { execute: async (input) => withRuntime(input, async (runtime) => executeDocument({ ...input, action: "apply" }, runtime, new OpenDocumentHandler(runtime), new SaveDocumentHandler(runtime))) },
    visualbridge_runtime: { execute: async (input) => withRuntime(input, async (runtime) => executeRuntime(input, runtime)) },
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

async function executeCompositionLifecycle(input: JsonObject, runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>): Promise<McpToolResponse> {
  const result = await runLifecycle(runtime.projectRoot, input);
  return { contractVersion: 2, status: result.status, data: result.data as JsonObject } as McpToolResponse;
}

async function executeCompositionRefactor(input: JsonObject, runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>): Promise<McpToolResponse> {
  const result = await runRefactor(runtime.projectRoot, input);
  return { contractVersion: 2, status: result.status, data: result.data as JsonObject } as McpToolResponse;
}

async function executeReferences(input: JsonObject, runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>): Promise<McpToolResponse> {
  const action = stringValue(input.action, "action");
  const index = await indexProject(runtime);
  const kind = stringValue(input.kind, "kind");
  const target = typeof input.target === "object" && input.target !== null && !Array.isArray(input.target) ? input.target as Record<string, unknown> : {};
  const value = input.value;
  const candidates = kind === "unity.asset"
    ? index.providers.unityAsset.search({ target, ...(typeof input.query === "string" ? { query: input.query } : {}), ...(typeof value === "string" || typeof value === "number" ? { value } : {}) })
    : index.identities.filter((item) => item.kind === kind
      && Object.entries(target).every(([key, expected]) => item.target[key] === expected)
      && (value === undefined || item.value === value));
  const results = candidates.map((item) => ({ value: item.value, kind: item.kind, target: item.target, title: item.title, location: item.location }));
  if (action === "resolve") {
    const resolved = results.length === 1 ? results[0] : undefined;
    return resolved === undefined ? failure("reference.notResolved", "Reference value is missing or ambiguous.") : success({ action, result: resolved as never });
  }
  return success({ action, query: String(input.query ?? ""), results: results as never });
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
  return executeRuntimeTool(input, { projectRoots: [runtime.projectRoot], ...(process.env.VISUALBRIDGE_RUNTIME_DIR === undefined ? {} : { discoveryDirectory: process.env.VISUALBRIDGE_RUNTIME_DIR }) });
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

async function listProjectDocuments(runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>): Promise<readonly JsonObject[]> {
  const files = await authoringFiles(runtime.projectRoot, runtime.project.documentRoots);
  return files.flatMap((file) => runtime.project.documentTypes
    .filter((definition) => definition.include.some((pattern) => globToRegExp(pattern).test(file.relative)) && !definition.exclude.some((pattern) => globToRegExp(pattern).test(file.relative)))
    .map((definition) => ({ projectId: runtime.project.projectId, documentTypeId: definition.id, editor: definition.editor, path: file.relative } as unknown as JsonObject)));
}

function resolveWithin(root: string, relative: string): string {
  const absolute = path.resolve(root, relative);
  if (absolute !== path.resolve(root) && !absolute.startsWith(`${path.resolve(root)}${path.sep}`)) throw new Error(`Path '${relative}' escapes the project root.`);
  return absolute;
}

function resolveProjectFile(root: string, relative: string): string {
  const absoluteRoot = path.resolve(root);
  const absolute = path.resolve(absoluteRoot, relative);
  if (absolute !== absoluteRoot && !absolute.startsWith(`${absoluteRoot}${path.sep}`)) throw new Error(`Project file '${relative}' escapes the workspace root.`);
  return absolute;
}

function globToRegExp(pattern: string): RegExp {
  let source = "^";
  for (let index = 0; index < pattern.length;) {
    if (pattern.startsWith("**/", index)) { source += "(?:.*/)?"; index += 3; continue; }
    if (pattern.startsWith("**", index)) { source += ".*"; index += 2; continue; }
    const character = pattern[index++] ?? "";
    if (character === "*") source += "[^/]*";
    else if (character === "?") source += "[^/]";
    else source += character.replace(/[.+^${}()|[\]\\]/gu, "\\$&");
  }
  return new RegExp(`${source}$`, "u");
}

function hashText(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hashBytes(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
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
    const applied = session.apply(toDomainOperation(operation));
    if (!applied.ok) return failure(applied.error.code, applied.error.message);
    session = applied.value as typeof session;
  }
  const expectedHash = stringValue(input.baseHash === undefined ? session.snapshot.baseHash : input.baseHash, "baseHash");
  if (expectedHash !== session.snapshot.baseHash) return failure("sourceConflict", "Document baseHash does not match the opened source.");
  const saved = await save.execute({ projectId: projectId.value, session });
  if (!saved.ok) return failure(saved.error.code, saved.error.message ?? "Document could not be saved");
  return success({ status: "applied", path: sourcePath.value, baseHash: session.snapshot.baseHash, hash: saved.value.contentHash, document: session.snapshot.document as never });
}

function toDomainOperation(operation: unknown): never {
  if (typeof operation !== "object" || operation === null || Array.isArray(operation)) throw new Error("Document operation must be an object.");
  const value = operation as Record<string, unknown>;
  if (typeof value.kind === "string") return value as never;
  if (typeof value.type !== "string") throw new Error("Document operation requires a type discriminator.");
  if (value.type.startsWith("graph.") || value.type.startsWith("entity.") || value.type.startsWith("structured.") || value.type.startsWith("table.")) return value as never;
  const type = value.type;
  const fields = { ...value };
  delete fields.type;
  switch (type) {
    case "graph.addEdge": return { ...fields, kind: "connect" } as never;
    case "graph.removeEdge": return { ...fields, kind: "disconnect", connectionId: fields.edgeId } as never;
    case "graph.updateGraph": return { ...fields, kind: "renameGraph" } as never;
    case "structured.setField": return { ...fields, kind: "setValue" } as never;
    case "table.setCell": return { ...fields, kind: "setCell" } as never;
    case "table.insertRow": return { ...fields, kind: "addRow", row: { key: fields.rowId, values: fields.cells ?? {} } } as never;
    case "table.removeRow": return { ...fields, kind: "removeRow", rowKey: fields.rowId } as never;
    case "entity.addComponent": {
      const component = fields.component;
      if (typeof component !== "object" || component === null || Array.isArray(component)) return { ...fields, kind: "addComponent" } as never;
      const value = component as Record<string, unknown>;
      return { kind: "addComponent", component: { id: value.id, typeId: value.componentTypeId, enabled: value.enabled, values: value.properties ?? {} } } as never;
    }
    default: {
      const separator = type.indexOf(".");
      return { ...fields, kind: separator < 0 ? type : type.slice(separator + 1) } as never;
    }
  }
}

async function executeLifecycle(input: JsonObject, runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>): Promise<McpToolResponse> {
  const lifecycle = new LifecycleCommandHandler(new FileLifecycleStore(new Map([[runtime.project.projectId, runtime.projectRoot]])));
  const rawOperation = input.operation as Record<string, unknown>;
  if (typeof rawOperation !== "object" || rawOperation === null || Array.isArray(rawOperation)) return invalid("Lifecycle operation must be an object.");
  const action = stringValue(input.action, "action");
  const parsedProjectId = parseProjectId(runtime.project.projectId);
  if (!parsedProjectId.ok) return invalid(parsedProjectId.error.message);
  if (rawOperation.kind === "delete" && typeof rawOperation.target === "object" && rawOperation.target !== null && !Array.isArray(rawOperation.target) && (rawOperation.target as Record<string, unknown>).kind !== "document") {
    return executeElementLifecycle(input, runtime, rawOperation);
  }
  const normalized = normalizeLifecycleOperation(rawOperation, runtime);
  if ("ok" in normalized) return failure(normalized.error.code, normalized.error.message);
  if (action === "preview") {
    const result = await lifecycle.preview({ projectId: parsedProjectId.value, operation: normalized });
    if (!result.ok) return failure("lifecycle.invalid", result.error.message);
    const envelope = await lifecycleEnvelope(input, runtime, result.value);
    return success(envelope as unknown as JsonObject, "preview");
  }
  if (action === "apply") {
    const result = await lifecycle.preview({ projectId: parsedProjectId.value, operation: normalized });
    if (!result.ok) return failure("lifecycle.invalid", result.error.message);
    const envelope = await lifecycleEnvelope(input, runtime, result.value);
    if (typeof input.previewHash !== "string" || input.previewHash !== envelope.previewHash || typeof input.planPayload !== "string" || input.planPayload !== envelope.planPayload) {
      return failure("lifecycle.previewStale", "Lifecycle preview hash or plan payload does not match.");
    }
    if (!sameJson(input.baseHashes, envelope.baseHashes) || !sameJson(input.dependencies, envelope.dependencies)) return failure("lifecycle.previewStale", "Lifecycle base hashes or dependencies do not match.");
    const applied = await lifecycle.apply({ projectId: parsedProjectId.value, operation: normalized, snapshotToken: result.value.snapshotToken });
    return applied.ok
      ? success({ projectFile: input.projectFile as never, previewHash: envelope.previewHash, operation: normalized as never, mutations: applied.value.plan.mutations as never } as unknown as JsonObject, "applied")
      : failure("lifecycle.invalid", applied.error.message);
  }
  return invalid(`Unsupported lifecycle action '${action}'.`);
}

async function executeElementLifecycle(input: JsonObject, runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>, rawOperation: Record<string, unknown>): Promise<McpToolResponse> {
  const source = rawOperation.source;
  if (typeof source !== "object" || source === null || Array.isArray(source)) return invalid("Lifecycle source selector must be an object.");
  const selector = source as Record<string, unknown>;
  const documentTypeId = parseDocumentTypeId(stringValue(selector.documentTypeId, "operation.documentTypeId"));
  const sourcePath = parseSourcePath(stringValue(selector.path, "operation.path"));
  const projectId = parseProjectId(runtime.project.projectId);
  const documentId = parseDocumentId(path.basename(sourcePath.ok ? sourcePath.value : "document").split(".")[0] ?? "document");
  if (!documentTypeId.ok || !sourcePath.ok || !projectId.ok || !documentId.ok) return invalid("Lifecycle source selector is invalid.");
  const opened = await new OpenDocumentHandler(runtime).execute({ projectId: projectId.value, documentId: documentId.value, documentTypeId: documentTypeId.value, sourcePath: sourcePath.value });
  if (!opened.ok) return failure(opened.error.code, opened.error.message ?? "Lifecycle source could not be opened", opened.error.issues);
  const target = rawOperation.target as Record<string, unknown>;
  const operation = target.kind === "entity.component"
    ? { type: "entity.removeComponent", componentId: String(target.componentId ?? "") }
    : target.kind === "graph.element" && target.elementKind === "node"
      ? { type: "graph.removeNode", nodeId: String(target.elementId ?? "") }
      : target.kind === "table.row"
        ? { type: "table.removeRow", sheetId: String(target.sheetId ?? ""), rowId: String(target.rowId ?? "") }
        : undefined;
  if (operation === undefined) return failure("lifecycle.unsupportedTarget", `Element-level lifecycle delete '${String(target.kind)}' is not supported.`);
  const next = opened.value.apply(operation as never);
  if (!next.ok) return failure("lifecycle.invalid", next.error.message);
  const text = next.value.encode();
  const baseHashes = { [sourcePath.value]: opened.value.snapshot.baseHash };
  const dependencies = await lifecycleDependencies(runtime, baseHashes);
  const planPayload = JSON.stringify({ operation: rawOperation, mutations: [{ kind: "replace", source: sourcePath.value, target: sourcePath.value, text }], baseHashes, dependencies });
  const previewHash = hashText(planPayload);
  const envelope = { projectFile: input.projectFile, previewHash, planPayload, plan: { operation: rawOperation, mutations: [{ kind: "replace", source: sourcePath.value, target: sourcePath.value, text }], baseHashes, dependencies }, baseHashes, dependencies };
  if (stringValue(input.action, "action") === "preview") return success(envelope as unknown as JsonObject, "preview");
  if (input.previewHash !== previewHash || input.planPayload !== planPayload || !sameJson(input.baseHashes, baseHashes) || !sameJson(input.dependencies, dependencies)) return failure("lifecycle.previewStale", "Lifecycle preview hash, payload, base hashes or dependencies do not match.");
  const saved = await new SaveDocumentHandler(runtime).execute({ projectId: projectId.value, session: next.value });
  if (!saved.ok) return failure(saved.error.code, saved.error.message ?? "Lifecycle element delete could not be saved");
  return success({ projectFile: input.projectFile as never, previewHash, operation: rawOperation as never, mutations: [{ kind: "replace", source: sourcePath.value, target: sourcePath.value }] as never }, "applied");
}

function normalizeLifecycleOperation(input: object, runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>): import("@visualbridge/domain").LifecycleOperation | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } } {
  const value = input as Record<string, unknown>;
  const kind = value.kind;
  const selector = (entry: unknown): import("@visualbridge/domain").LifecycleTarget => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw new Error("Lifecycle selector must be an object.");
    const item = entry as Record<string, unknown>;
    const projectId = parseProjectId(stringValue(item.projectId, "operation.projectId"));
    const documentTypeId = parseDocumentTypeId(stringValue(item.documentTypeId, "operation.documentTypeId"));
    const sourcePath = parseSourcePath(stringValue(item.path, "operation.path"));
    if (!projectId.ok || !documentTypeId.ok || !sourcePath.ok) throw new Error("Lifecycle selector contains an invalid identifier or path.");
    if (projectId.value !== runtime.project.projectId) throw new Error("Lifecycle selector belongs to another project.");
    const definition = runtime.project.documentTypes.find((entry) => entry.id === documentTypeId.value);
    if (definition === undefined || definition.editor !== stringValue(item.editor, "operation.editor")) throw new Error("Lifecycle selector does not match the Project File.");
    return { projectId: projectId.value, documentTypeId: documentTypeId.value, editor: definition.editor, path: sourcePath.value };
  };
  try {
    if (kind === "create") {
      const target = selector(value.target);
      const parameters = value.parameters;
      if (typeof parameters !== "object" || parameters === null || Array.isArray(parameters)) throw new Error("Create parameters must be a JSON object.");
      return { kind: "create", target, parameters: parameters as never, text: `${JSON.stringify(parameters, undefined, 2)}\n` };
    }
    const source = selector(value.source);
    if (kind === "copy" || kind === "move") {
      const target = selector(value.target);
      return kind === "copy" ? { kind, source, target } : { kind, source, target };
    }
    if (kind === "delete") {
      const target = value.target;
      if (typeof target !== "object" || target === null || Array.isArray(target) || (target as Record<string, unknown>).kind !== "document") return { ok: false, error: { code: "lifecycle.unsupportedTarget", message: "Element-level lifecycle delete requires a domain lifecycle adapter." } };
      return { kind, source };
    }
    return { ok: false, error: { code: "invalidRequest", message: `Unsupported lifecycle operation '${String(kind)}'.` } };
  } catch (errorValue) {
    return { ok: false, error: { code: "invalidRequest", message: errorValue instanceof Error ? errorValue.message : String(errorValue) } };
  }
}

async function lifecycleEnvelope(input: JsonObject, runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>, plan: import("@visualbridge/domain").LifecyclePlan): Promise<Record<string, unknown>> {
  const baseHashes = await lifecycleBaseHashes(runtime, plan.operation);
  const dependencies = await lifecycleDependencies(runtime, baseHashes);
  const planPayload = JSON.stringify({ operation: plan.operation, mutations: plan.mutations, baseHashes, dependencies });
  return {
    projectFile: input.projectFile,
    previewHash: hashText(planPayload),
    planPayload,
    plan: { operation: plan.operation, mutations: plan.mutations, baseHashes, dependencies },
    baseHashes,
    dependencies,
  };
}

async function lifecycleBaseHashes(runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>, operation: import("@visualbridge/domain").LifecycleOperation): Promise<Record<string, string>> {
  if (operation.kind === "create") return {};
  const source = resolveWithin(runtime.projectRoot, operation.source.path);
  return { [operation.source.path]: hashBytes(await readFile(source)) };
}

async function lifecycleDependencies(runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>, baseHashes: Readonly<Record<string, string>>): Promise<readonly Record<string, unknown>[]> {
  const projectFile = runtime.projectFilePath;
  const catalogPaths = [...new Set(runtime.project.documentTypes.flatMap((entry) => entry.catalogs))].sort();
  const documentPaths = Object.keys(baseHashes).sort();
  return [
    { kind: "project", key: runtime.project.projectId, hash: hashBytes(await readFile(projectFile)), paths: [runtime.projectFileName] },
    { kind: "catalog", key: runtime.project.projectId, hash: hashText(catalogPaths.join("\n")), paths: catalogPaths },
    { kind: "documentSet", key: runtime.project.projectId, hash: hashText(JSON.stringify(baseHashes)), paths: documentPaths },
    { kind: "referenceIndex", key: runtime.project.projectId, hash: hashText(documentPaths.join("\n")), paths: documentPaths },
  ];
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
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

interface DynamicBundleExports {
  readonly registry: {
    readonly list: () => readonly McpToolDefinition[];
    readonly get: (name: string) => McpToolDefinition;
  };
  readonly serializers?: readonly ModuleExportSerializer[];
}

/** 加载目标工程 MCP Bundle，并把模块工具接到宿主注入的工程上下文。 */
export async function createDynamicMcpTools(options: McpRuntimeOptions): Promise<DynamicMcpTools> {
  const cache = new Map<string, { readonly runtime: Awaited<ReturnType<typeof openFileProjectRuntime>>; readonly bundle: DynamicBundleExports }>();
  const load = async (input: JsonObject) => {
    const projectFile = typeof input.projectFile === "string"
      ? input.projectFile
      : options.projectFileName
        ?? (await stat(path.join(options.projectRoot, "VisualBridge.vbproject")).then(() => "VisualBridge.vbproject", () => "Config/VisualBridge.vbproject"));
    const projectPath = resolveProjectFile(options.projectRoot, projectFile);
    const existing = cache.get(projectPath);
    if (existing !== undefined) return existing;
    const parsed = parseProjectFile(await readFile(projectPath, "utf8"));
    if (!parsed.success) throw new Error(parsed.issues.map((entry) => `${entry.path} ${entry.message}`).join("\n"));
    const projectRoot = projectWorkspaceRoot(projectPath);
    const externRoot = path.resolve(path.dirname(projectPath), parsed.value.externRoot);
    const artifacts = {
      shared: await projectFilePath(externRoot, parsed.value.artifacts.shared.entry),
      modules: await projectFilePath(externRoot, parsed.value.artifacts.modules.entry),
      mcp: await projectFilePath(externRoot, parsed.value.artifacts.mcp.entry),
    };
    const loaded = await loadModuleArtifacts(artifacts, {
      shared: parsed.value.artifacts.shared.hash,
      modules: parsed.value.artifacts.modules.hash,
      mcp: parsed.value.artifacts.mcp.hash,
    });
    if (loaded.mcp === undefined) throw new Error("Project MCP artifact is missing.");
    const runtime = await openFileProjectRuntime({ projectRoot, projectFileName: projectFileName(projectRoot, projectPath) });
    const bundle = loaded.mcp as unknown as DynamicBundleExports;
    if (bundle.registry === undefined || typeof bundle.registry.list !== "function" || typeof bundle.registry.get !== "function") throw new Error("MCP artifact does not export a tool registry.");
    const result = { runtime, bundle };
    cache.set(projectPath, result);
    return result;
  };
  const initial = await load({});
  const descriptor = (tool: McpToolDefinition): McpToolDescriptor => ({
    name: tool.name,
    ...(tool.moduleId === undefined ? {} : { moduleId: tool.moduleId }),
    facet: tool.facet,
    version: tool.version,
    inputSchema: tool.inputSchema,
    outputSchema: tool.outputSchema,
    readOnly: tool.readOnly,
    destructive: tool.destructive,
    idempotent: tool.idempotent,
  });
  return {
    list: () => initial.bundle.registry.list().map(descriptor),
    execute: async (name, input) => {
      const selected = await load(input);
      const tool = selected.bundle.registry.get(name);
      const serializer = tool.moduleId === undefined ? undefined : selected.bundle.serializers?.find((entry) => entry.moduleId === tool.moduleId);
      const moduleOptions = tool.moduleId === undefined ? undefined : selected.runtime.project.modules.find((entry) => entry.id === tool.moduleId)?.options as JsonObject | undefined;
      const moduleExport = tool.moduleId === undefined ? undefined : moduleExportConfig(selected.runtime, tool.moduleId);
      const context = {
        projectId: selected.runtime.project.projectId,
        project: selected.runtime.project as unknown as JsonObject,
        ...(tool.moduleId === undefined ? {} : { moduleId: tool.moduleId }),
        ...(moduleOptions === undefined ? {} : { moduleOptions }),
        ...(moduleExport === undefined ? {} : { moduleExport }),
        ...(input.document === undefined ? {} : { document: input.document }),
        ...(serializer === undefined ? {} : { serializer }),
        artifacts: {
          write: async (relativePath: string, bytes: Uint8Array) => {
            const target = resolveWithin(selected.runtime.projectRoot, relativePath);
            await mkdir(path.dirname(target), { recursive: true });
            await writeFile(target, bytes);
            return { path: path.relative(selected.runtime.projectRoot, target).split(path.sep).join("/"), hash: hashBytes(bytes) };
          },
        },
      };
      return tool.execute(context, input);
    },
  };
}
