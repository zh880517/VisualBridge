import {
  createUnknownCatalogSource,
  type DocumentOperationResult,
  type EditorRegistration,
  type JsonValue,
  type OwnedStableIdentity,
  type ReferenceCandidate,
  type RevealMailbox,
} from "@visualbridge/module-sdk";

type Line = { documentId: string; entryId: string; text: string; target: string };
type Registry = { marker: string };

function parsed<T>(document: T) {
  return { success: true as const, document, diagnostics: [] };
}

function invalid(message: string) {
  return {
    success: false as const,
    diagnostics: [{ severity: "error" as const, path: "text", code: "line.invalid", message }],
  };
}

function parse(text: string): DocumentOperationResult<Line> {
  try {
    const line = JSON.parse(text);
    if (line && ["documentId", "entryId", "target", "text"].every((key) => typeof line[key] === "string")) {
      return parsed(line);
    }
  } catch {
    // 语法错误与字段缺失均通过宿主诊断展示。
  }
  return invalid("台词格式错误。");
}

function render(line: Line): string {
  return JSON.stringify(line, null, 2) + "\n";
}

function identities(line: Line, documentTypeId: string): OwnedStableIdentity[] {
  return [{
    identityKey: "document",
    kind: "document",
    value: line.documentId,
    collisionScope: documentTypeId,
    reference: { definition: { kind: "document", target: { documentTypeId }, allowMissing: false } },
  }];
}

function createMailbox(): RevealMailbox {
  let ready = false;
  let next = 0;
  let pending: { requestId: string; target: unknown } | undefined;
  return {
    enqueue(target) {
      pending = { requestId: "line-" + (++next), target };
      return pending;
    },
    markReady() { ready = true; },
    markUnavailable() { ready = false; },
    get deliverable() { return ready ? pending : undefined; },
    acknowledge(requestId) {
      if (pending?.requestId !== requestId) return false;
      pending = undefined;
      return true;
    },
  };
}

export function lineEditor(editor: string, marker: string): EditorRegistration<Line, Registry> {
  const kind = editor + ".line";
  const operation = editor + ".setText";
  const type = { kind: "line", id: editor, title: marker, aliases: [] };
  const presentation = { displayName: marker, icon: "comment-discussion", createTitle: "新建 " + marker };
  function apply(line: Line, operations: unknown): DocumentOperationResult<Line> {
    if (!Array.isArray(operations) || operations.length === 0) return invalid("缺少台词操作。");
    for (const item of operations) {
      if (item?.type !== operation || typeof item.text !== "string" || !item.text.trim()
        || Object.keys(item).some((key) => key !== "type" && key !== "text")) {
        return invalid(marker + " 需要非空台词。");
      }
      line = { ...line, text: item.text };
    }
    return parsed(line);
  }
  return {
    editor,
    presentation,
    webview: "line",
    webviewTitle: marker,
    catalog: {
      editor,
      extensions: [".vb" + editor + "catalog"],
      parse(text) {
        return text.trim() === editor
          ? parsed({ catalogId: editor, title: marker, source: createUnknownCatalogSource() })
          : invalid("台词 Catalog 不匹配。");
      },
      build: () => parsed({ marker }),
      createRegistry: () => ({ marker }),
      definitions: () => [type],
      registryDefinitions: () => [type],
    },
    semantic: {
      editor,
      storage: "text",
      parseText(text, context) {
        const result = parse(text);
        if (!result.success) return result;
        const { projectId, documentTypeId, path } = context;
        const { documentId, entryId } = result.document;
        const referenceData: ReferenceCandidate = {
          kind, target: {}, value: entryId, title: marker,
          location: { projectId, documentTypeId, path, documentId, elementKind: "line", elementId: entryId },
        };
        return { ...result, referenceData };
      },
      references: [{
        kind,
        createProvider(load) {
          const lines = async () => await load() as readonly ReferenceCandidate[];
          return {
            kind,
            async resolve({ value }) { return (await lines()).filter((entry) => entry.value === value); },
            async search({ query, limit }) {
              return (await lines()).filter((entry) => entry.title.includes(query)).slice(0, limit);
            },
          };
        },
      }],
      async renderSources(line, sources) {
        return [{ path: sources[0]!.path, bytes: new TextEncoder().encode(render(line)) }];
      },
      describe: (line) => ({ documentId: line.documentId, title: marker }),
      validate: (line) => line.text.trim() ? [] : invalid(marker + " 需要非空台词。").diagnostics,
      collectReferences: (line, { documentTypeId }) => [{
        path: "target", value: line.target,
        definition: { kind: "document", target: { documentTypeId }, allowMissing: false },
      }],
      replaceReferenceValues(line, _context, paths, replacement) {
        return parsed(paths.has("target") ? { ...line, target: String(replacement) } : line);
      },
      renameDocumentId: (line, documentId) => parsed({ ...line, documentId }),
      applyOperations: apply,
      collectOwnedIdentities: (line, context) => identities(line, context.documentTypeId),
      remapOwnedIdentities(line, _context, remap) {
        const id = remap[0]?.to;
        return typeof id === "string" ? parsed({ ...line, documentId: id }) : invalid("文档 ID 无效。");
      },
      deleteOwnedTarget: () => invalid("台词不能为空。"),
      incomingReference(line, { projectId, documentTypeId, path }) {
        return {
          title: marker,
          location: { projectId, documentTypeId, path, documentId: line.documentId, elementKind: "line", elementId: line.entryId },
        };
      },
    },
    create: {
      prepare(input) {
        return {
          kind: "ready", questions: [], fallbackExtension: editor, defaultFileName: () => "New" + marker,
          parameters: () => ({ documentId: input.newStableId(editor) }),
        };
      },
      async createDocument({ parameters, documentType, targetPath }) {
        const id = parameters.documentId;
        if (typeof id !== "string" || !id) return { success: false, message: "文档 ID 无效。" };
        const line = { documentId: id, entryId: id + "-line", text: marker, target: editor + "-main" };
        return {
          success: true,
          sources: [{ path: targetPath, bytes: new TextEncoder().encode(render(line)) }],
          ownedIdentities: identities(line, documentType.id),
        };
      },
    },
    operationSchema: {
      title: marker, type: "object", required: ["type", "text"], additionalProperties: false,
      properties: { type: { const: operation }, text: { type: "string", pattern: "\\S" } },
    },
    mcp: {
      editor,
      queryCatalog: (registry) => ({ kind: "definitions", definitions: [type], fields: { marker: registry.marker } }),
      queryDocument(mode, line, request) {
        return mode === "read" ? { kind: "read", fields: { marker } }
          : { kind: "results", results: line.text.includes(request.query) ? [line] : [] };
      },
    },
    session: {
      createController: () => ({
        async state(snapshot, host): Promise<JsonValue> {
          const line = parse(snapshot.text);
          const catalog = await host.loadCatalog();
          return {
            type: "lineState", marker, editor, catalogMarker: (catalog.registry as Registry).marker,
            document: line.success ? line.document : null,
            diagnostics: line.diagnostics.map((entry) => ({ ...entry })),
          };
        },
        async handle(message, snapshot) {
          if (message.type !== "applyOperations") return [];
          const line = parse(snapshot.text);
          const result = line.success ? apply(line.document, message.operations) : line;
          return result.success ? [
            { kind: "apply", operations: { kind: "text", text: render(result.document) } },
            { kind: "post", message: { type: "operationCompleted", changed: true } },
          ] : [
            { kind: "post", message: { type: "operationRejected", message: result.diagnostics[0]!.message } },
          ];
        },
      }),
    },
    reveal: {
      messageType: "revealLine",
      resultMessageType: "lineRevealResult",
      readTarget: (location) => location.elementKind === "line" && location.elementId ? location.elementId : undefined,
      createMailbox,
    },
  };
}
