import { strict as assert } from "node:assert";
import { test } from "node:test";
import { McpToolRouter, mcpToolNames, type McpApplicationPorts } from "../../Source/Hosts/MCP/dist/index.js";
import { decodeCliOpenCommand } from "../../Source/Hosts/CLI/dist/index.js";
import { EditorSessionController, WebviewEpoch, editorRoute, isCurrentEditorRoute, isWebviewMessage } from "../../Source/Hosts/VSCode/dist/index.js";
import { DocumentSession } from "../../Source/Domain/dist/index.js";
import { parseContentHash, parseDocumentId, parseDocumentTypeId, parseProjectId, parseSourcePath } from "../../Source/Kernel/dist/index.js";
import type { SaveDocumentHandler } from "../../Source/Application/dist/index.js";
import { createEditorWebviewHtml } from "../../Source/UI/dist/index.js";

const okResponse = (name: string) => ({ contractVersion: 2 as const, status: "ok" as const, data: { name } });

test("MCP router exposes the eight stable Current tools and rejects unknown names", async () => {
  const ports = Object.fromEntries(mcpToolNames.map((name) => [name, { execute: async () => okResponse(name) }])) as McpApplicationPorts;
  const router = new McpToolRouter(ports);
  const accepted = await router.execute({ name: "visualbridge_document", input: { action: "read" } });
  assert.equal(accepted.status, "ok");
  const rejected = await router.execute({ name: "legacyTool", input: {} });
  assert.equal(rejected.status, "error");
  if (rejected.status === "error") assert.equal(rejected.error.code, "invalidRequest");
});

test("CLI decoder keeps invalid identifiers at the host boundary", () => {
  const result = decodeCliOpenCommand({ projectId: "project", documentId: "document", documentTypeId: "type", sourcePath: "../outside.vbgraph" });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.error.code, "invalidCommand");
});

test("VS Code session controller gates epoch, trust and operation dispatch", async () => {
  const projectId = parseProjectId("project");
  const documentId = parseDocumentId("document");
  const documentTypeId = parseDocumentTypeId("text");
  const sourcePath = parseSourcePath("Documents/example.txt");
  const contentHash = parseContentHash("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  if (!projectId.ok || !documentId.ok || !documentTypeId.ok || !sourcePath.ok || !contentHash.ok) throw new Error("test value construction failed");
  const type = {
    id: documentTypeId.value,
    editor: "text",
    codec: { decode: () => ({ ok: true as const, value: "a" }), encode: (document: string) => document },
    operations: { apply: ({ document, operation }: { readonly document: string; readonly operation: string }) => ({ ok: true as const, value: `${document}${operation}` }) },
  };
  const session = DocumentSession.open({ type, documentId: documentId.value, sourcePath: sourcePath.value, baseHash: contentHash.value, document: "a" });
  const save = { execute: async () => ({ ok: true as const, value: { contentHash: contentHash.value } }) } as unknown as SaveDocumentHandler;
  const controller = new EditorSessionController({
    session: { epoch: 3, session, dirty: false },
    trust: "trusted",
    save,
    overwrite: save,
    projectId: projectId.value,
    reload: async () => ({ epoch: 3, session, dirty: false }),
  });
  const stale = await controller.dispatch({ epoch: 2, intent: { kind: "save" } });
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.error.code, "staleWebviewEpoch");
  const applied = await controller.dispatch({ epoch: 3, intent: { kind: "applyOperation", operation: "b" } });
  assert.equal(applied.ok, true);
  if (applied.ok) assert.equal(applied.value.session.session.snapshot.document, "ab");
  const saved = await controller.dispatch({ epoch: 3, intent: { kind: "save" } });
  assert.equal(saved.ok, true);
  if (saved.ok) assert.equal(saved.value.result, "saved");
});

test("VS Code host rejects stale message sources and changed editor routes", () => {
  const epoch = new WebviewEpoch();
  epoch.begin("token-1");
  assert.equal(epoch.markReady("token-1"), true);
  assert.equal(isWebviewMessage({ kind: "save", epoch: epoch.capture(), webviewToken: "token-1" }, epoch.capture(), "token-1"), true);
  assert.equal(isWebviewMessage({ kind: "save", epoch: epoch.capture(), webviewToken: "token-old" }, epoch.capture(), "token-1"), false);
  const before = editorRoute({ projectKey: "project", documentTypeId: "graph", editor: "graph", definition: { root: "Documents" } });
  const after = editorRoute({ projectKey: "project", documentTypeId: "graph", editor: "graph", definition: { root: "Other" } });
  assert.equal(isCurrentEditorRoute(before, after), false);
});

test("Current editor Webview keeps the message token and uses the editable shell without textarea", () => {
  const html = createEditorWebviewHtml(7, "token-7", "nonce-7");
  assert.doesNotMatch(html, /<textarea/u);
  assert.match(html, /contenteditable="true"/u);
  assert.match(html, /webviewToken="token-7"/u);
  assert.match(html, /nonce-7/u);
});
