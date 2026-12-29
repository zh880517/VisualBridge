/**
 * VisualBridge MCP Server（B4 起为模块驱动）。
 *
 * 启动时读取 `VISUALBRIDGE_MODULES_ENABLED` 并登记模块；所有工具都通过 `McpDocumentService`
 * 与模块 facet 工作，本文件不含 editor 分支，只保留契约 Schema 与工具装配。
 */
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import { createMcpServer } from "@visualbridge/mcp-host-v2/stdio";
import { mcpToolNames, type McpApplicationPorts, type McpToolResponse } from "@visualbridge/mcp-host-v2";
import type { DocumentCatalogRequest, DocumentRequest } from "./documentRequests.js";
import { McpDocumentService } from "./documentService.js";
import { DocumentLifecycleService, type DocumentLifecycleHostRequest } from "./lifecycleService.js";
import { McpModuleRegistry } from "./moduleRegistry.js";
import { pageItems } from "./pagination.js";
import { readProjectProviderAuthorization } from "./providerAuthorization.js";
import { McpProjectProviderService } from "./projectProviderService.js";
import { VisualBridgeMcpError, VisualBridgeWorkspace } from "./projectWorkspace.js";
import { ReferenceRefactorService } from "./refactorService.js";
import { VisualBridgeReferenceService, referenceDefinition } from "./referenceService.js";
import { RuntimeService } from "./runtimeService.js";

const CONTRACT_VERSION = 2 as const;
const workspaceRoot = process.env.VISUALBRIDGE_WORKSPACE === undefined
  ? process.cwd()
  : path.resolve(process.env.VISUALBRIDGE_WORKSPACE);
const workspace = await VisualBridgeWorkspace.create(workspaceRoot);
const modules = McpModuleRegistry.fromEnvironment(process.env, workspace.root);
const providerService = new McpProjectProviderService(
  workspace,
  readProjectProviderAuthorization(process.env),
);
const documents = new McpDocumentService(workspace, modules);
const referenceService = new VisualBridgeReferenceService(workspace, modules, providerService);
const refactorService = new ReferenceRefactorService(workspace, referenceService, documents, modules);
const lifecycleService = new DocumentLifecycleService(workspace, referenceService, documents, modules);
const runtimeService = new RuntimeService(workspace);
// 双向注入：Document 读/写要校验 Reference，Reference 装载要读文档。
documents.setReferenceService(referenceService);
referenceService.setDocumentService(documents);

function createServer(): McpServer {
  const server = new McpServer(
    { name: "visualbridge", version: "2.0.0" },
    {
      instructions:
        "Discover the VisualBridge Project, then use its exact projectFile, projectId, documentTypeId, editor, and normalized path selectors. Catalog and Document tools are read-only. In-document edits use visualbridge_apply_operations with the exact baseHash returned by Document read/validate. Create, copy, path move, and safe delete use visualbridge_document_lifecycle preview followed by apply with the exact returned plan and dependency manifests. Conflicts and invalid operations are structured results and are never retried with stale state.",
    },
  );

  server.registerTool(
    "visualbridge_project",
    {
      title: "Discover and inspect VisualBridge Projects",
      description:
        "Discovers Projects, reads one Project definition, module status and editor capabilities, or lists its declared semantic documents with stable cursor pagination.",
      inputSchema: projectInputSchema,
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ action, projectFile, editor, documentTypeId, query, cursor, limit }) => handle(async () => {
      if (action === "discover") {
        const discovery = await workspace.discoverProjects();
        modules.retainProjects(discovery.projects);
        return {
          projects: discovery.projects.map((project) => ({
            projectFile: project.projectFile,
            projectId: project.definition.projectId,
            formatVersion: project.definition.formatVersion,
          })),
          issues: discovery.issues,
        };
      }
      if (projectFile === undefined) {
        throw new VisualBridgeMcpError("project.selectorRequired", `${action} requires projectFile.`);
      }
      const project = await workspace.resolveProject(projectFile);
      if (action === "read") {
        const moduleSet = await modules.modulesFor(project);
        const editorStatus = new Map<string, string>();
        for (const entry of moduleSet.reports.flatMap((report) => report.editors)) {
          if (editorStatus.get(entry.editor) !== "loaded") editorStatus.set(entry.editor, entry.moduleStatus);
        }
        const supportedEditors = moduleSet.active.map((entry) => entry.editor).sort();
        return {
          projectFile: project.projectFile,
          definition: project.definition,
          documentTypes: project.definition.documentTypes.map((documentType) => ({
            ...documentType,
            adapterAvailable: supportedEditors.includes(documentType.editor),
            moduleStatus: editorStatus.get(documentType.editor) ?? "disabled",
          })),
          modulesEnabled: moduleSet.enabled,
          supportedEditors,
          modules: moduleSet.reports,
          projectProviders: {
            enabled: providerService.authorization.enabled,
            declared: project.definition.providers.map((provider) => ({
              id: provider.id,
              entry: provider.entry,
              capabilities: provider.capabilities,
            })),
          },
        };
      }
      const moduleSet = await modules.modulesFor(project);
      const supportedEditors = moduleSet.active.map((entry) => entry.editor);
      const declared = await workspace.listDeclaredDocuments(project);
      const normalizedQuery = query.toLowerCase();
      const results = declared
        .filter((entry) => editor === undefined || entry.documentType.editor === editor)
        .filter((entry) => documentTypeId === undefined || entry.documentType.id === documentTypeId)
        .filter((entry) => normalizedQuery.length === 0 || entry.path.toLowerCase().includes(normalizedQuery))
        .map((entry) => ({
          projectFile: entry.project.projectFile,
          documentTypeId: entry.documentType.id,
          editor: entry.documentType.editor,
          path: entry.path,
          adapterAvailable: supportedEditors.includes(entry.documentType.editor),
        }));
      const page = pageItems(results, cursor, limit, {
        tool: "visualbridge_project",
        action,
        projectFile: project.projectFile,
        editor,
        documentTypeId,
        query,
      });
      return { query, results: page.items, nextCursor: page.nextCursor };
    }),
  );

  server.registerTool(
    "visualbridge_catalog",
    {
      title: "Read or search a VisualBridge Catalog Registry",
      description:
        "Routes the Document Type through its module's Catalog facet to read one Registry section or search Catalog definitions. Catalog search is distinct from Document instance search.",
      inputSchema: catalogInputSchema,
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ action, projectFile, documentTypeId, editor, kind, query, cursor, limit, selector }) =>
      handle(async () => {
        const request: DocumentCatalogRequest = {
          action,
          projectFile,
          documentTypeId,
          editor,
          ...(kind === undefined ? {} : { kind }),
          query,
          ...(cursor === undefined ? {} : { cursor }),
          limit,
          selector,
        };
        return documents.queryCatalog(request);
      }),
  );

  server.registerTool(
    "visualbridge_document",
    {
      title: "Read, search or validate a VisualBridge Document",
      description:
        "Routes a declared path through its Project Document Type and module facets. Search queries semantic instances; read and validate return the authoritative physical baseHash and diagnostics.",
      inputSchema: documentInputSchema,
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ action, projectFile, documentTypeId, editor, path: documentPath, query, cursor, limit, selector }) =>
      handle(async () => {
        const request: DocumentRequest = {
          action,
          projectFile,
          documentTypeId,
          editor,
          path: documentPath,
          query,
          ...(cursor === undefined ? {} : { cursor }),
          limit,
          selector,
        };
        return documents.executeDocument(request);
      }),
  );

  server.registerTool(
    "visualbridge_apply_operations",
    {
      title: "Atomically apply VisualBridge Document Operations",
      description:
        "Routes one ordered, non-empty Operation batch through the declared Document Type's module. Requires the exact physical baseHash and rejects conflicts or invalid batches without partial semantic writes.",
      inputSchema: applyOperationsInputSchema,
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async ({ projectFile, documentTypeId, editor, path: documentPath, baseHash, operations }) =>
      handle(async () => {
        return documents.executeDocument({
          action: "apply",
          projectFile,
          documentTypeId,
          editor,
          path: documentPath,
          query: "",
          limit: 1,
          selector: {},
          baseHash,
          operations,
        });
      }),
  );

  server.registerTool(
    "visualbridge_references",
    {
      title: "Search or resolve VisualBridge references",
      description:
        "Uses the shared project Reference Service to search candidates or resolve one typed stable value without relying on filenames or display names.",
      inputSchema: referenceInputSchema,
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ projectFile, action, kind, target, allowMissing, query, value, limit, cursor }) => handle(() =>
      referenceService.query({
        projectFile,
        action,
        definition: referenceDefinition(kind, target, allowMissing),
        ...(query === undefined ? {} : { query }),
        ...(value === undefined ? {} : { value }),
        ...(cursor === undefined ? {} : { cursor }),
        limit,
      })),
  );

  server.registerTool(
    "visualbridge_refactor_reference",
    {
      title: "Preview or apply a VisualBridge reference refactor",
      description:
        "Renames one uniquely resolved stable value and all exact semantic references. Apply requires the complete previewHash and baseHashes manifest and performs an atomic project transaction.",
      inputSchema: refactorInputSchema,
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async (request) => handle(() =>
      refactorService.execute({
        projectFile: request.projectFile,
        action: request.action,
        definition: referenceDefinition(request.kind, request.target, false),
        oldValue: request.oldValue,
        newValue: request.newValue,
        ...(request.action === "apply"
          ? { previewHash: request.previewHash, baseHashes: request.baseHashes }
          : {}),
      })),
  );

  server.registerTool(
    "visualbridge_document_lifecycle",
    {
      title: "Preview or apply a VisualBridge Document Lifecycle operation",
      description:
        "Creates, copies, path-moves, or safely deletes a declared Document or module-owned contained target. Apply requires the exact canonical preview payload, base hashes, and Project/Catalog/index dependencies, then commits every physical mutation atomically.",
      inputSchema: documentLifecycleInputSchema,
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    },
    async (request) => handle(() => lifecycleService.execute(request as DocumentLifecycleHostRequest)),
  );

  server.registerTool(
    "visualbridge_runtime",
    {
      title: "Inspect VisualBridge Runtime instances",
      description:
        "Read-only inspection of local Unity Runtime instances: lists discovery records (no connection), reads a runtime snapshot, or acquires a short-lived debug lease to read document source mappings with workspace drift. Each call uses an independent connection and releases its lease on disconnect.",
      inputSchema: runtimeInputSchema,
      outputSchema: toolOutputSchema,
      annotations: { readOnlyHint: true },
    },
    async ({ action, instanceId, documentTypeIds }) => handle(async () => {
      if (action === "listInstances") {
        return { instances: await runtimeService.listInstances() };
      }
      if (action === "getSnapshot") {
        const snapshotDocuments = await runtimeService.getSnapshot(instanceId!, documentTypeIds);
        return { instanceId: instanceId!, documents: snapshotDocuments };
      }
      const sources = await runtimeService.getDocumentSources(instanceId!);
      return { instanceId: instanceId!, sources };
    }),
  );

  return server;
}

const stableId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
const normalizedPath = z.string().min(1).max(1024).regex(
  /^(?!\/)(?!.*:)(?!.*\\)(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!.*\/\/)(?!.*\/$).+$/,
  "Expected a normalized project-relative path using '/' separators.",
);
const cursorSchema = z.string().min(1).max(256).optional();
const referenceCursorSchema = z.string().min(1).max(256 * 1024).optional();
const selectorSchema = z.record(z.string(), z.json()).default({});
const operationSchema = z.object({ type: stableId }).loose();
const toolOutputSchema = z.discriminatedUnion("status", [
  z.object({
    contractVersion: z.literal(CONTRACT_VERSION),
    status: z.enum(["ok", "preview", "applied", "unchanged", "invalid", "blocked", "conflict"]),
    data: z.record(z.string(), z.unknown()),
  }).strict(),
  z.object({
    contractVersion: z.literal(CONTRACT_VERSION),
    status: z.literal("error"),
    error: z.object({
      code: stableId,
      message: z.string().min(1),
      details: z.unknown().optional(),
    }).strict(),
  }).strict(),
]);

const projectInputSchema = z.object({
  action: z.enum(["discover", "read", "listDocuments"]),
  projectFile: normalizedPath.optional(),
  editor: stableId.optional(),
  documentTypeId: stableId.optional(),
  query: z.string().max(512).default(""),
  cursor: cursorSchema,
  limit: z.number().int().min(1).max(200).default(50),
}).strict().superRefine((value, context) => {
  if (value.action !== "discover" && value.projectFile === undefined) {
    context.addIssue({ code: "custom", path: ["projectFile"], message: `${value.action} requires projectFile.` });
  }
});

const catalogInputSchema = z.object({
  action: z.enum(["read", "search"]),
  projectFile: normalizedPath,
  documentTypeId: stableId,
  editor: stableId,
  kind: stableId.optional(),
  query: z.string().max(512).default(""),
  cursor: cursorSchema,
  limit: z.number().int().min(1).max(200).default(50),
  selector: selectorSchema,
}).strict().superRefine((value, context) => {
  if (value.action === "search" && value.kind === undefined) {
    context.addIssue({ code: "custom", path: ["kind"], message: "Catalog search requires a searchable kind." });
  }
});

const documentInputSchema = z.object({
  action: z.enum(["read", "search", "validate"]),
  projectFile: normalizedPath,
  documentTypeId: stableId,
  editor: stableId,
  path: normalizedPath,
  query: z.string().max(512).default(""),
  cursor: cursorSchema,
  limit: z.number().int().min(1).max(1000).default(100),
  selector: selectorSchema,
}).strict();

const applyOperationsInputSchema = z.object({
  projectFile: normalizedPath,
  documentTypeId: stableId,
  editor: stableId,
  path: normalizedPath,
  baseHash: z.string().regex(/^[a-f0-9]{64}$/),
  operations: z.array(operationSchema).min(1),
}).strict();

const referenceInputSchema = z.object({
  projectFile: normalizedPath,
  action: z.enum(["search", "resolve"]),
  kind: stableId,
  target: z.record(z.string(), z.json()).default({}),
  allowMissing: z.boolean().default(false),
  query: z.string().max(512).optional(),
  value: z.union([z.string(), z.number().finite()]).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  cursor: referenceCursorSchema,
}).strict().superRefine((value, context) => {
  if (value.action === "resolve" && value.value === undefined) {
    context.addIssue({ code: "custom", path: ["value"], message: "Resolve requires value." });
  }
  if (value.action === "resolve" && value.cursor !== undefined) {
    context.addIssue({ code: "custom", path: ["cursor"], message: "Resolve does not accept cursor." });
  }
});

const refactorInputBase = {
  projectFile: normalizedPath,
  kind: stableId,
  target: z.record(z.string(), z.json()),
};
const refactorApplyBase = {
  ...refactorInputBase,
  action: z.literal("apply"),
  previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  baseHashes: z.record(normalizedPath, z.string().regex(/^[a-f0-9]{64}$/)),
};
const refactorInputSchema = z.union([
  z.object({
    ...refactorInputBase,
    action: z.literal("preview"),
    oldValue: z.string(),
    newValue: z.string(),
  }).strict(),
  z.object({
    ...refactorInputBase,
    action: z.literal("preview"),
    oldValue: z.number().finite(),
    newValue: z.number().finite(),
  }).strict(),
  z.object({
    ...refactorApplyBase,
    oldValue: z.string(),
    newValue: z.string(),
  }).strict(),
  z.object({
    ...refactorApplyBase,
    oldValue: z.number().finite(),
    newValue: z.number().finite(),
  }).strict(),
]);

const lifecycleSelectorBase = {
  projectId: stableId,
  documentTypeId: stableId,
  path: normalizedPath,
};
const lifecycleSelectorSchema = z.object({
  ...lifecycleSelectorBase,
  editor: stableId,
}).strict();
const stableIdentityValueSchema = z.union([z.string().max(4096), z.number().finite()]);
const stableIdentityRemapSchema = z.object({
  identityKey: z.string().min(1).max(1024),
  from: stableIdentityValueSchema,
  to: stableIdentityValueSchema,
}).strict().superRefine((value, context) => {
  if (typeof value.from !== typeof value.to) {
    context.addIssue({ code: "custom", path: ["to"], message: "Stable identity value type must not change." });
  }
});
// Create 的 parameters 由模块 create facet 校验：MCP 契约只要求是 JSON 对象。
const lifecycleCreateOperationSchema = z.object({
  kind: z.literal("create"),
  target: lifecycleSelectorSchema,
  parameters: z.record(z.string(), z.json()),
}).strict();
const lifecycleCopyOperationSchema = z.object({
  kind: z.literal("copy"),
  source: lifecycleSelectorSchema,
  target: lifecycleSelectorSchema,
  stableIdRemap: z.array(stableIdentityRemapSchema).max(100_000),
}).strict();
const lifecycleMoveOperationSchema = z.object({
  kind: z.literal("move"),
  source: lifecycleSelectorSchema,
  target: lifecycleSelectorSchema,
}).strict();
// Delete 目标由模块 facet 解释：契约只要求带 kind 的 JSON 对象。
const lifecycleDeleteTargetSchema = z.object({ kind: stableId }).loose();
const lifecycleDeleteOperationSchema = z.object({
  kind: z.literal("delete"),
  source: lifecycleSelectorSchema,
  target: lifecycleDeleteTargetSchema,
}).strict();
const lifecycleOperationSchema = z.union([
  lifecycleCreateOperationSchema,
  lifecycleCopyOperationSchema,
  lifecycleMoveOperationSchema,
  lifecycleDeleteOperationSchema,
]);
const lifecycleDependencySchema = z.object({
  kind: z.enum(["project", "catalog", "documentSet", "referenceIndex"]),
  key: z.string().min(1).max(1024),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  paths: z.array(normalizedPath).max(100_000),
}).strict();
const documentLifecyclePreviewInputSchema = z.object({
  action: z.literal("preview"),
  projectFile: normalizedPath,
  operation: lifecycleOperationSchema,
}).strict();
const documentLifecycleApplyInputSchema = z.object({
  action: z.literal("apply"),
  projectFile: normalizedPath,
  operation: lifecycleOperationSchema,
  previewHash: z.string().regex(/^[a-f0-9]{64}$/),
  planPayload: z.string().min(1).max(16 * 1024 * 1024),
  baseHashes: z.record(normalizedPath, z.string().regex(/^[a-f0-9]{64}$/)),
  dependencies: z.array(lifecycleDependencySchema).max(100_000),
}).strict();
const documentLifecycleInputSchema = z.discriminatedUnion("action", [
  documentLifecyclePreviewInputSchema,
  documentLifecycleApplyInputSchema,
]);

const runtimeInputSchema = z.object({
  action: z.enum(["listInstances", "getSnapshot", "getDocumentSources"]),
  instanceId: z.string().regex(/^(editor|player)-[0-9]+$/).optional(),
  documentTypeIds: z.array(stableId).min(1).optional(),
}).strict().superRefine((value, context) => {
  // 跨字段条件约束只在运行时生效：live JSON Schema 不暴露，两边保持一致。
  if (value.action !== "listInstances" && value.instanceId === undefined) {
    context.addIssue({ code: "custom", path: ["instanceId"], message: `${value.action} requires instanceId.` });
  }
  if (value.action !== "getSnapshot" && value.documentTypeIds !== undefined) {
    context.addIssue({ code: "custom", path: ["documentTypeIds"], message: "Only getSnapshot accepts documentTypeIds." });
  }
  if (value.documentTypeIds !== undefined && new Set(value.documentTypeIds).size !== value.documentTypeIds.length) {
    context.addIssue({ code: "custom", path: ["documentTypeIds"], message: "documentTypeIds must be unique." });
  }
});

async function handle(action: () => Promise<Record<string, unknown>>) {
  try {
    const result = await modules.withRequest(action);
    const status = typeof result.status === "string" && ["preview", "applied", "unchanged", "invalid", "blocked", "conflict"].includes(result.status)
      ? result.status as "preview" | "applied" | "unchanged" | "invalid" | "blocked" | "conflict"
      : "ok";
    const data = status === "ok"
      ? result
      : Object.fromEntries(Object.entries(result).filter(([key]) => key !== "status"));
    return toolResult({ contractVersion: CONTRACT_VERSION, status, data });
  } catch (errorValue) {
    const error = errorValue instanceof VisualBridgeMcpError
      ? { code: errorValue.code, message: errorValue.message, details: errorValue.details }
      : { code: "internal", message: errorValue instanceof Error ? errorValue.message : String(errorValue) };
    return toolResult({ contractVersion: CONTRACT_VERSION, status: "error", error }, true);
  }
}

function toolResult(value: z.infer<typeof toolOutputSchema>, isError = false) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, undefined, 2) }],
    structuredContent: value,
    ...(isError ? { isError: true } : {}),
  };
}

function createV2Server() {
  const legacyServer = createServer();
  const registeredTools = (legacyServer as unknown as {
    readonly _registeredTools: Readonly<Record<string, { readonly handler: (input: unknown, context: unknown) => Promise<unknown> }>>;
  })._registeredTools;
  const ports = Object.fromEntries(mcpToolNames.map((name) => [name, {
    execute: async (input: Record<string, unknown>): Promise<McpToolResponse> => {
      const tool = registeredTools[name];
      if (tool === undefined) throw new Error(`Legacy MCP tool '${name}' is not registered.`);
      const result = await tool.handler(input, undefined);
      if (!isRecord(result) || !isRecord(result.structuredContent)) throw new Error(`Legacy MCP tool '${name}' returned no structured result.`);
      return result.structuredContent as McpToolResponse;
    },
  }])) as McpApplicationPorts;
  return createMcpServer(ports, { name: "visualbridge", version: "2.0.0" });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const serverHandle = serveStdio(createV2Server, {
  onerror: (error) => console.error(`[visualbridge-mcp] ${error.message}`),
});

let providerShutdown: Promise<void> | undefined;
const shutdownProviders = (): Promise<void> => {
  providerShutdown ??= providerService.dispose().finally(() => modules.dispose());
  return providerShutdown;
};
process.stdin.once("end", () => {
  void shutdownProviders();
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void shutdownProviders()
      .finally(() => serverHandle.close())
      .finally(() => process.exit(0));
  });
}
