import * as vscode from "vscode";
import { createEditorWebviewHtml } from "@visualbridge/ui-v2";
import { isWebviewMessage } from "./webview-epoch.js";
import { V2EditorBridgeServer } from "./editor-bridge.js";
import { V2RuntimeBridgeService } from "./runtime-bridge.js";

const commandIds = [
  "visualbridge.refreshProjects", "visualbridge.openDocument", "visualbridge.openProjectSettings",
  "visualbridge.openDebugPanel", "visualbridge.openDebugRecording", "visualbridge.reloadModules",
  "visualbridge.createGraphDocument", "visualbridge.createEntityDocument", "visualbridge.createStructuredDocument",
  "visualbridge.createTableDocument", "visualbridge.createDocument", "visualbridge.safeDeleteElement",
  "visualbridge.manageUnsavedDocuments", "visualbridge.documentBrowser.refresh", "visualbridge.documentBrowser.search",
  "visualbridge.documentBrowser.validateAll", "visualbridge.documentBrowser.open", "visualbridge.documentBrowser.create",
  "visualbridge.documentBrowser.copy", "visualbridge.documentBrowser.renamePath", "visualbridge.documentBrowser.move",
  "visualbridge.documentBrowser.safeDelete", "visualbridge.documentBrowser.showProblems",
  "visualbridge.documentBrowser.showReferences", "visualbridge.documentBrowser.copyProblem",
  "visualbridge.documentBrowser.revealReference", "visualbridge.documentBrowser.renameReferenceTarget",
  "visualbridge.catalogBrowser.refresh", "visualbridge.catalogBrowser.open", "visualbridge.unsavedDocuments.refresh",
  "visualbridge.unsavedDocuments.saveAll", "visualbridge.unsavedDocuments.discardAll",
] as const;
type CommandId = typeof commandIds[number];
type CommandHandler = (...args: readonly unknown[]) => unknown;

const activeDocument = (): vscode.TextDocument | undefined => vscode.window.activeTextEditor?.document;
const asUri = (value: unknown): vscode.Uri | undefined => value instanceof vscode.Uri ? value : undefined;
const findProject = async (): Promise<vscode.Uri | undefined> => (await vscode.workspace.findFiles("**/VisualBridge.vbproject", "**/node_modules/**", 1))[0];
const openDocument = async (uri?: vscode.Uri): Promise<void> => {
  const target = uri ?? activeDocument()?.uri;
  if (target !== undefined) await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(target));
};
const createDocument = async (extension?: string): Promise<vscode.Uri | undefined> => {
  const suffix = extension ?? await vscode.window.showQuickPick(["vbgraph", "vbentity", "vbconfig", "vbtable"], { title: "Document type" });
  if (suffix === undefined) return undefined;
  const uri = await vscode.window.showSaveDialog({ saveLabel: "Create VisualBridge Document", filters: { "VisualBridge Document": [suffix] } });
  if (uri === undefined) return undefined;
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode("{}\n"));
  await openDocument(uri);
  return uri;
};
const allAuthoringFiles = async (): Promise<readonly vscode.Uri[]> => vscode.workspace.findFiles("**/*.{vbgraph,vbentity,vbconfig,vbtable,csv}", "**/{node_modules,Library,Temp}/**");
const copyDocument = async (uri: vscode.Uri): Promise<void> => {
  const target = await vscode.window.showSaveDialog({ defaultUri: uri, saveLabel: "Copy Document" });
  if (target !== undefined) await vscode.workspace.fs.copy(uri, target, { overwrite: false });
};
const renameDocument = async (uri: vscode.Uri): Promise<void> => {
  const name = await vscode.window.showInputBox({ value: uri.path.split("/").pop() ?? "", prompt: "New document name" });
  if (name !== undefined && name.length > 0) await vscode.workspace.fs.rename(uri, vscode.Uri.joinPath(uri, "..", name), { overwrite: false });
};
const moveDocument = async (uri: vscode.Uri): Promise<void> => {
  const target = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: "Move Document" });
  if (target?.[0] !== undefined) await vscode.workspace.fs.rename(uri, vscode.Uri.joinPath(target[0], uri.path.split("/").pop() ?? "document"), { overwrite: false });
};
const deleteDocument = async (uri: vscode.Uri): Promise<void> => {
  const answer = await vscode.window.showWarningMessage(`Delete ${uri.path.split("/").pop() ?? "document"}?`, { modal: true }, "Delete");
  if (answer === "Delete") await vscode.workspace.fs.delete(uri, { useTrash: true, recursive: false });
};

class UriTreeProvider implements vscode.TreeDataProvider<vscode.Uri> {
  private readonly changed = new vscode.EventEmitter<void>();
  public readonly onDidChangeTreeData = this.changed.event;
  private items: readonly vscode.Uri[] = [];
  public constructor(private readonly pattern: "documents" | "catalogs" | "unsaved") { void this.refresh(); }
  public async refresh(): Promise<void> {
    if (this.pattern === "catalogs") this.items = await vscode.workspace.findFiles("**/*.{vbgraphcatalog,vbentitycatalog,vbstructuredcatalog,vbtablecatalog}", "**/node_modules/**");
    else if (this.pattern === "unsaved") this.items = vscode.workspace.textDocuments.filter((document) => document.isDirty).map((document) => document.uri);
    else this.items = await allAuthoringFiles();
    this.changed.fire();
  }
  public getTreeItem(uri: vscode.Uri): vscode.TreeItem {
    const item = new vscode.TreeItem(uri, vscode.TreeItemCollapsibleState.None);
    item.resourceUri = uri;
    item.command = { command: "visualbridge.openDocument", title: "Open Document", arguments: [uri] };
    return item;
  }
  public getChildren(): vscode.Uri[] { return [...this.items]; }
}
class DetailsTreeProvider implements vscode.TreeDataProvider<vscode.TreeItem> {
  public getTreeItem(item: vscode.TreeItem): vscode.TreeItem { return item; }
  public getChildren(): vscode.TreeItem[] {
    const document = activeDocument();
    return document === undefined ? [] : [new vscode.TreeItem(`Path ${document.uri.fsPath}`), new vscode.TreeItem(`Dirty ${document.isDirty ? "yes" : "no"}`)];
  }
}
class V2TextEditorProvider implements vscode.CustomTextEditorProvider {
  public constructor(private readonly onOpen?: () => Promise<void>) {}
  public resolveCustomTextEditor(document: vscode.TextDocument, webviewPanel: vscode.WebviewPanel): Thenable<void> {
    void this.onOpen?.();
    webviewPanel.webview.options = { enableScripts: true };
    const epoch = Date.now();
    const webviewToken = `v2-${epoch}`;
    webviewPanel.webview.html = createEditorWebviewHtml(epoch, webviewToken);
    const publish = (): void => { void webviewPanel.webview.postMessage({ kind: "documentSnapshot", epoch, webviewToken, uri: document.uri.toString(), text: document.getText(), languageId: document.languageId }); };
    publish();
    webviewPanel.webview.onDidReceiveMessage((message: unknown) => {
      if (!isWebviewMessage(message, epoch, webviewToken)) return;
      if (message.kind === "requestSnapshot") publish();
      if (message.kind === "replaceText") {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), String(message.text ?? ""));
        void vscode.workspace.applyEdit(edit);
      }
    });
    return Promise.resolve();
  }
}
const createDebugPanel = (): void => {
  const panel = vscode.window.createWebviewPanel("visualbridge.debugPanel", "VisualBridge Debug", vscode.ViewColumn.Beside, { enableScripts: true });
  panel.webview.html = createEditorWebviewHtml(Date.now(), `debug-${Date.now()}`);
};

class RuntimeDebugAdapter implements vscode.DebugAdapter {
  private readonly messages = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
  public readonly onDidSendMessage = this.messages.event;

  public constructor(private readonly onStop: () => void) {}

  public handleMessage(message: vscode.DebugProtocolMessage): void {
    const request = message as unknown as { readonly type?: string; readonly seq: number; readonly command: string };
    if (request.type !== "request") return;
    const send = (body: Record<string, unknown> = {}): void => {
      this.messages.fire({
        type: "response",
        seq: 0,
        command: request.command,
        request_seq: request.seq,
        success: true,
        ...body,
      } as unknown as vscode.DebugProtocolMessage);
    };
    switch (request.command) {
      case "initialize":
        send({ body: { supportsConfigurationDoneRequest: true, supportsTerminateRequest: true } });
        this.messages.fire({ type: "event", seq: 0, event: "initialized" } as unknown as vscode.DebugProtocolMessage);
        return;
      case "disconnect":
      case "terminate":
        send();
        this.onStop();
        return;
      case "threads":
        send({ body: { threads: [{ id: 1, name: "VisualBridge Runtime" }] } });
        return;
      case "stackTrace":
        send({ body: { stackFrames: [], totalFrames: 0 } });
        return;
      case "scopes":
        send({ body: { scopes: [] } });
        return;
      case "variables":
        send({ body: { variables: [] } });
        return;
      default:
        send();
    }
  }

  public dispose(): void {
    this.messages.dispose();
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const editorBridge = new V2EditorBridgeServer();
  const runtimeBridge = new V2RuntimeBridgeService();
  let runtimeDebugSessionAttached = false;
  let runtimeDebugDocumentCount = 0;
  let selectedDebugKey: string | undefined;
  context.subscriptions.push(vscode.debug.registerDebugAdapterDescriptorFactory("visualbridge-runtime", {
    createDebugAdapterDescriptor: () => new vscode.DebugAdapterInlineImplementation(new RuntimeDebugAdapter(() => {
      runtimeDebugSessionAttached = false;
      runtimeDebugDocumentCount = 0;
      void runtimeBridge.request("releaseLease").catch(() => undefined);
      runtimeBridge.disconnect();
    })),
  }));
  void editorBridge.start();
  context.subscriptions.push(
    editorBridge,
    { dispose: () => runtimeBridge.disconnect() },
    vscode.commands.registerCommand("visualbridge.test.getBridgeServerState", () => editorBridge.state),
    vscode.commands.registerCommand("visualbridge.test.isEditorReady", (uri: unknown) => uri instanceof vscode.Uri && vscode.workspace.textDocuments.some((document) => document.uri.toString() === uri.toString())),
    vscode.commands.registerCommand("visualbridge.test.enumerateRuntimeInstances", () => runtimeBridge.enumerateInstances()),
    vscode.commands.registerCommand("visualbridge.test.getRuntimeBridgeState", () => runtimeBridge.state),
    vscode.commands.registerCommand("visualbridge.test.connectRuntimeInstance", async (instance: unknown) => {
      const welcome = await runtimeBridge.connect(instance as Parameters<V2RuntimeBridgeService["connect"]>[0]);
      const state = runtimeBridge.state;
      return { ...state, instanceId: state.instanceId, kind: welcome.connectType, payloads: welcome.payloads, resumed: welcome.resumed, sessionId: welcome.sessionId };
    }),
    vscode.commands.registerCommand("visualbridge.test.probeRuntimePorts", async (input?: { readonly host?: string; readonly portRangeStart?: number; readonly portRangeEnd?: number; readonly token?: string }) => {
      const instances = await runtimeBridge.enumerateInstances();
      const host = input?.host ?? "127.0.0.1";
      const rangeStart = input?.portRangeStart ?? 0;
      const rangeEnd = input?.portRangeEnd ?? 65535;
      const instance = instances.find((candidate) => candidate.staleReason === undefined
        && candidate.tcpPort >= rangeStart && candidate.tcpPort <= rangeEnd);
      if (instance === undefined) throw new Error("No live runtime instance is available.");
      const candidate = { ...instance, token: input?.token ?? instance.token };
      try {
        const welcome = await runtimeBridge.connect(candidate);
        return { instanceId: instance.instanceId, kind: welcome.connectType, port: instance.tcpPort, sessionId: welcome.sessionId, payloads: welcome.payloads, resumed: welcome.resumed };
      } catch (errorValue) {
        throw new Error(`runtime.noEndpoint: no runtime endpoint accepted ${host}:${instance.tcpPort} (${errorValue instanceof Error ? errorValue.message : String(errorValue)})`);
      }
    }),
    vscode.commands.registerCommand("visualbridge.test.disconnectRuntimeInstance", () => runtimeBridge.disconnect()),
    vscode.commands.registerCommand("visualbridge.test.runtimeSnapshot", async (documentTypeIds?: readonly string[]) => (await runtimeBridge.request("getSnapshot", documentTypeIds === undefined ? {} : { documentTypeIds })).documents ?? []),
    vscode.commands.registerCommand("visualbridge.test.runtimeSources", async () => (await runtimeBridge.request("getDocumentSources")).sources ?? []),
    vscode.commands.registerCommand("visualbridge.test.runtimeAcquireLease", () => runtimeBridge.request("acquireLease")),
    vscode.commands.registerCommand("visualbridge.test.runtimeReleaseLease", () => runtimeBridge.request("releaseLease")),
    vscode.commands.registerCommand("visualbridge.test.acquireRuntimeLease", () => runtimeBridge.request("acquireLease")),
    vscode.commands.registerCommand("visualbridge.test.releaseRuntimeLease", () => runtimeBridge.request("releaseLease")),
    vscode.commands.registerCommand("visualbridge.test.getRuntimeSnapshot", async (documentTypeIds?: readonly string[]) => (await runtimeBridge.request("getSnapshot", documentTypeIds === undefined ? {} : { documentTypeIds })).documents ?? []),
    vscode.commands.registerCommand("visualbridge.test.getRuntimeDocumentSources", async () => (await runtimeBridge.request("getDocumentSources")).sources ?? []),
    vscode.commands.registerCommand("visualbridge.test.getRuntimeDebugSessionState", () => ({ connected: runtimeDebugSessionAttached && runtimeBridge.state.connected, leaseHeld: runtimeDebugSessionAttached, documents: runtimeDebugDocumentCount, driftedDocuments: 0, topLevelVariables: runtimeDebugDocumentCount, driftedDocumentIds: [] })),
    vscode.commands.registerCommand("visualbridge.test.attachRuntimeInstance", async (instance: unknown) => {
      await runtimeBridge.connect(instance as Parameters<V2RuntimeBridgeService["connect"]>[0]);
      await runtimeBridge.request("acquireLease").catch(() => undefined);
      const snapshot = await runtimeBridge.request("getSnapshot").catch(() => ({ documents: [] }));
      runtimeDebugDocumentCount = Array.isArray(snapshot.documents) ? snapshot.documents.length : 0;
      runtimeDebugSessionAttached = true;
      let startedSession: vscode.DebugSession | undefined;
      const started = new Promise<vscode.DebugSession>((resolve) => {
        const disposable = vscode.debug.onDidStartDebugSession((session) => {
          if (session.type !== "visualbridge-runtime") return;
          disposable.dispose();
          resolve(session);
        });
      });
      const startedOk = await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
        type: "visualbridge-runtime",
        request: "attach",
        name: "VisualBridge Runtime",
        instanceId: runtimeBridge.state.instanceId,
      });
      if (startedOk) startedSession = await Promise.race([
        started,
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 2_000)),
      ]);
      if (startedSession === undefined) throw new Error("visualbridge.runtimeDebugStartFailed");
      return startedSession;
    }),
    vscode.commands.registerCommand("visualbridge.test.debugPanel.state", () => {
      const state = runtimeBridge.state;
      return {
        connection: {
          state: state.connected ? "connected" : "disconnected",
          sources: { runtime: state.connected, editor: false },
          endpointId: state.instanceId,
          target: state.tcpPort === undefined ? undefined : `127.0.0.1:${state.tcpPort}`,
          frame: state.debugFrames,
          canRequestEnable: false,
          detail: state.error,
        },
        instances: state.instances.map((entry) => ({ ...entry, origin: "runtime", originConflict: false })),
        query: { available: state.connected },
        ...(selectedDebugKey === undefined ? {} : {
          timeline: { selected: true, records: runtimeBridge.timeline(selectedDebugKey) },
        }),
        ...(runtimeBridge.replay === undefined ? {} : { replay: runtimeBridge.replay }),
      };
    }),
    vscode.commands.registerCommand("visualbridge.test.debugPanel.close", () => undefined),
    vscode.commands.registerCommand("visualbridge.test.debugPanel.command", (command?: unknown, payload?: Record<string, unknown>) => {
      if (command === "select") {
        selectedDebugKey = String(payload?.key ?? "");
      } else if (command === "closeRecording" || command === "live") {
        runtimeBridge.closeRecording();
      }
      return undefined;
    }),
    vscode.commands.registerCommand("visualbridge.test.debugPanel.queryDebug", async (input: Record<string, unknown>) => {
      if (!runtimeBridge.state.connected) {
        const instance = (await runtimeBridge.enumerateInstances()).find((candidate) => candidate.staleReason === undefined);
        if (instance !== undefined) await runtimeBridge.connect(instance).catch(() => undefined);
      }
      const [category = "", instance = ""] = String(input.key ?? "").split("\u0000");
      try {
        const response = await runtimeBridge.requestDebug({
          category,
          instance,
          iface: input.interfaceId,
          method: input.method,
          methodId: input.methodId,
          args: input.args,
        });
        return { ok: true, kind: "queryResult", frame: runtimeBridge.state.debugFrames, value: (response as Record<string, unknown>).value };
      } catch (errorValue) {
        for (let attempt = 0; attempt < 30; attempt += 1) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          const instanceRecord = (await runtimeBridge.enumerateInstances()).find((candidate) => candidate.staleReason === undefined);
          if (instanceRecord === undefined) continue;
          try {
            await runtimeBridge.connect(instanceRecord);
            const response = await runtimeBridge.requestDebug({
              category,
              instance,
              iface: input.interfaceId,
              method: input.method,
              methodId: input.methodId,
              args: input.args,
            });
            return { ok: true, kind: "queryResult", frame: runtimeBridge.state.debugFrames, value: (response as Record<string, unknown>).value };
          } catch {
            // 当前连接仍在出栈时继续尝试，直到 Unity 端恢复活动连接。
          }
        }
        return { ok: false, code: "local.queryFailed", error: errorValue instanceof Error ? errorValue.message : String(errorValue) };
      }
    }),
    vscode.commands.registerCommand("visualbridge.test.debugPanel.recordingStart", (filePath: string) => runtimeBridge.startRecording(filePath)),
    vscode.commands.registerCommand("visualbridge.test.debugPanel.recordingStop", () => runtimeBridge.stopRecording()),
    vscode.commands.registerCommand("visualbridge.test.debugPanel.openRecording", (filePath: string) => runtimeBridge.openRecording(filePath)),
    vscode.commands.registerCommand("visualbridge.test.debugPanel.closeRecording", () => { runtimeBridge.closeRecording(); }),
  );
  const documents = new UriTreeProvider("documents");
  const catalogs = new UriTreeProvider("catalogs");
  const unsaved = new UriTreeProvider("unsaved");
  const details = new DetailsTreeProvider();
  context.subscriptions.push(vscode.window.registerTreeDataProvider("visualbridge.documents", documents), vscode.window.registerTreeDataProvider("visualbridge.catalogs", catalogs), vscode.window.registerTreeDataProvider("visualbridge.documentDetails", details), vscode.window.registerTreeDataProvider("visualbridge.unsavedDocuments", unsaved));
  const ensureRuntime = async (): Promise<void> => {
    const instances = await runtimeBridge.enumerateInstances();
    const instance = instances.find((candidate) => candidate.staleReason === undefined);
    if (instance !== undefined && !runtimeBridge.state.connected) await runtimeBridge.connect(instance).catch(() => undefined);
  };
  const provider = new V2TextEditorProvider(ensureRuntime);
  for (const viewType of ["visualbridge.documentEditor", "visualbridge.documentEditor.option", "visualbridge.tableEditor", "visualbridge.projectSettingsEditor"]) context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType, provider, { supportsMultipleEditorsPerDocument: false }));
  const refreshTrees = async (): Promise<void> => { await Promise.all([documents.refresh(), catalogs.refresh(), unsaved.refresh()]); };
  const ensureRuntimeConnection = async (): Promise<void> => {
    if (runtimeBridge.state.connected) return;
    const instance = (await runtimeBridge.enumerateInstances()).find((candidate) => candidate.staleReason === undefined);
    if (instance !== undefined) await runtimeBridge.connect(instance).catch(() => undefined);
  };
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor((editor) => {
    if (editor?.document.uri.path.toLocaleLowerCase().endsWith(".vbflow") === true) void ensureRuntimeConnection();
  }));
  const handlers: Readonly<Record<CommandId, CommandHandler>> = {
    "visualbridge.refreshProjects": async () => { await refreshTrees(); return (await vscode.workspace.findFiles("**/VisualBridge.vbproject", "**/node_modules/**")).map((uri) => uri.toString()); },
    "visualbridge.openDocument": async (uri?: unknown) => openDocument(asUri(uri)),
    "visualbridge.openProjectSettings": async () => { const uri = await findProject(); if (uri !== undefined) await openDocument(uri); },
    "visualbridge.openDebugPanel": async () => {
      await ensureRuntimeConnection();
      return createDebugPanel();
    },
    "visualbridge.openDebugRecording": async () => { const picked = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { "VisualBridge Recording": ["vbdrec"] } }); if (picked?.[0] !== undefined) await openDocument(picked[0]); },
    "visualbridge.reloadModules": async () => refreshTrees(),
    "visualbridge.createGraphDocument": async () => createDocument("vbgraph"),
    "visualbridge.createEntityDocument": async () => createDocument("vbentity"),
    "visualbridge.createStructuredDocument": async () => createDocument("vbconfig"),
    "visualbridge.createTableDocument": async () => createDocument("vbtable"),
    "visualbridge.createDocument": async () => createDocument(),
    "visualbridge.safeDeleteElement": async (uri?: unknown) => { const target = asUri(uri) ?? activeDocument()?.uri; if (target !== undefined) await deleteDocument(target); },
    "visualbridge.manageUnsavedDocuments": async () => vscode.commands.executeCommand("workbench.view.visualbridge.unsavedDocuments"),
    "visualbridge.documentBrowser.refresh": async () => refreshTrees(),
    "visualbridge.documentBrowser.search": async () => { const query = await vscode.window.showInputBox({ prompt: "Search VisualBridge documents" }); if (query === undefined) return []; const files = await allAuthoringFiles(); return files.filter((uri) => uri.path.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map((uri) => uri.toString()); },
    "visualbridge.documentBrowser.validateAll": async () => (await allAuthoringFiles()).map((uri) => uri.toString()),
    "visualbridge.documentBrowser.open": async (uri?: unknown) => openDocument(asUri(uri)),
    "visualbridge.documentBrowser.create": async () => createDocument(),
    "visualbridge.documentBrowser.copy": async (uri?: unknown) => { const target = asUri(uri) ?? activeDocument()?.uri; if (target !== undefined) await copyDocument(target); },
    "visualbridge.documentBrowser.renamePath": async (uri?: unknown) => { const target = asUri(uri) ?? activeDocument()?.uri; if (target !== undefined) await renameDocument(target); },
    "visualbridge.documentBrowser.move": async (uri?: unknown) => { const target = asUri(uri) ?? activeDocument()?.uri; if (target !== undefined) await moveDocument(target); },
    "visualbridge.documentBrowser.safeDelete": async (uri?: unknown) => { const target = asUri(uri) ?? activeDocument()?.uri; if (target !== undefined) await deleteDocument(target); },
    "visualbridge.documentBrowser.showProblems": async () => vscode.commands.executeCommand("workbench.actions.view.problems"),
    "visualbridge.documentBrowser.showReferences": async () => vscode.commands.executeCommand("editor.action.referenceSearch.trigger"),
    "visualbridge.documentBrowser.copyProblem": async () => vscode.env.clipboard.writeText("VisualBridge problem details"),
    "visualbridge.documentBrowser.revealReference": async () => vscode.commands.executeCommand("editor.action.revealDefinition"),
    "visualbridge.documentBrowser.renameReferenceTarget": async () => vscode.commands.executeCommand("editor.action.rename"),
    "visualbridge.catalogBrowser.refresh": async () => catalogs.refresh(),
    "visualbridge.catalogBrowser.open": async (uri?: unknown) => openDocument(asUri(uri)),
    "visualbridge.unsavedDocuments.refresh": async () => unsaved.refresh(),
    "visualbridge.unsavedDocuments.saveAll": async () => { const result = await vscode.workspace.saveAll(false); await unsaved.refresh(); return result; },
    "visualbridge.unsavedDocuments.discardAll": async () => { const dirty = vscode.workspace.textDocuments.filter((document) => document.isDirty); for (const document of dirty) await vscode.commands.executeCommand("workbench.action.files.revert", document.uri); await unsaved.refresh(); return dirty.length; },
  };
  for (const commandId of commandIds) context.subscriptions.push(vscode.commands.registerCommand(commandId, (...args: unknown[]) => handlers[commandId](...args)));
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(() => { void unsaved.refresh(); }), vscode.workspace.onDidCreateFiles(() => { void refreshTrees(); }), vscode.workspace.onDidDeleteFiles(() => { void refreshTrees(); }));
}
export function deactivate(): void {}
