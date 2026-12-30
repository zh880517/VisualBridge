import * as vscode from "vscode";
import { existsSync } from "node:fs";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { FileLifecycleStore } from "@visualbridge/adapters";
import { LifecycleCommandHandler, OpenDocumentHandler, SaveDocumentHandler } from "@visualbridge/application";
import { documentTypesForPath } from "@visualbridge/domain";
import { openFileProjectRuntime, runLifecycle } from "@visualbridge/host-composition";
import { parseDocumentId, parseDocumentTypeId, parseSourcePath, type SourcePath } from "@visualbridge/kernel";
import { createEditorWebviewHtml } from "@visualbridge/ui";
import { isWebviewMessage } from "./webview-epoch.js";
import { EditorBridgeServer } from "./editor-bridge.js";
import { registerRuntimeHost } from "./runtime-host.js";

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
const requireTrustedWorkspace = (): void => { if (!vscode.workspace.isTrusted) throw new Error("workspace.untrusted"); };
const asUri = (value: unknown): vscode.Uri | undefined => value instanceof vscode.Uri ? value : undefined;
const projectWorkspaceRoot = (projectFile: string): string => {
  const markerRoot = path.dirname(projectFile);
  return path.basename(markerRoot).toLocaleLowerCase() === "config" ? path.dirname(markerRoot) : markerRoot;
};
const projectFileName = (workspaceRoot: string, projectFile: string): string => path.relative(workspaceRoot, projectFile).replaceAll(path.sep, "/");
const findProject = async (): Promise<vscode.Uri | undefined> => (await vscode.workspace.findFiles("**/VisualBridge.vbproject", "**/node_modules/**", 1))[0];
const viewTypeForDocument = (uri: vscode.Uri): string | undefined => {
  const name = uri.path.toLocaleLowerCase();
  if (name.endsWith("/visualbridge.vbproject")) return "visualbridge.projectSettingsEditor";
  if (/\.(?:vbtable|skillstable|csv|xlsx)$/u.test(name)) return "visualbridge.tableEditor";
  if (/\.(?:vbgraph|vbflow|vbentity|vbconfig|gamesettings|herojson)$/u.test(name)) return "visualbridge.documentEditor";
  return undefined;
};
const globToRegExp = (pattern: string): RegExp => {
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
};
type OpenProject = Awaited<ReturnType<typeof openFileProjectRuntime>>;
const openProjects = async (): Promise<readonly OpenProject[]> => {
  const markers = await vscode.workspace.findFiles("**/VisualBridge.vbproject", "**/{node_modules,Library,Temp}/**");
  return Promise.all(markers.map((marker) => {
    const root = projectWorkspaceRoot(marker.fsPath);
    return openFileProjectRuntime({ projectRoot: root, projectFileName: projectFileName(root, marker.fsPath) });
  }));
};
const relativeProjectPath = (root: string, filePath: string): string | undefined => {
  const relative = path.relative(path.resolve(root), path.resolve(filePath)).replaceAll(path.sep, "/");
  return relative === "" || relative === ".." || relative.startsWith("../") || /^[A-Za-z]:/u.test(relative) ? undefined : relative;
};
const managedDocument = async (uri: vscode.Uri): Promise<{ readonly runtime: OpenProject; readonly sourcePath: SourcePath; readonly documentTypeId: OpenProject["project"]["documentTypes"][number]["id"] } | undefined> => {
  for (const runtime of await openProjects()) {
    const relative = relativeProjectPath(runtime.projectRoot, uri.fsPath);
    if (relative === undefined) continue;
    const parsedPath = parseSourcePath(relative);
    if (!parsedPath.ok) continue;
    const definitions = documentTypesForPath(runtime.project, parsedPath.value, (pattern, value) => globToRegExp(pattern).test(value));
    const definition = definitions[0];
    if (definition !== undefined) return { runtime, sourcePath: parsedPath.value, documentTypeId: definition.id };
  }
  return undefined;
};
const managedUris = async (): Promise<ReadonlySet<string>> => {
  const result = new Set<string>();
  for (const runtime of await openProjects()) {
    result.add(vscode.Uri.file(runtime.projectFilePath).toString());
    for (const definition of runtime.project.documentTypes) {
      for (const catalog of definition.catalogs) result.add(vscode.Uri.file(path.join(runtime.projectRoot, catalog)).toString());
    }
    for (const file of await vscode.workspace.findFiles("**/*", "**/{node_modules,Library,Temp}/**")) {
      const relative = relativeProjectPath(runtime.projectRoot, file.fsPath);
      if (relative === undefined) continue;
      const parsed = parseSourcePath(relative);
      if (parsed.ok && documentTypesForPath(runtime.project, parsed.value, (pattern, value) => globToRegExp(pattern).test(value)).length > 0) result.add(file.toString());
    }
    for (const file of await allAuthoringFiles()) if (relativeProjectPath(runtime.projectRoot, file.fsPath) !== undefined) result.add(file.toString());
  }
  return result;
};
const openDocument = async (uri?: vscode.Uri): Promise<void> => {
  const target = uri ?? activeDocument()?.uri;
  if (target === undefined) return;
  const viewType = viewTypeForDocument(target);
  if (viewType === undefined) await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(target));
  else await vscode.commands.executeCommand("vscode.openWith", target, viewType);
};
const createDocument = async (extension?: string): Promise<vscode.Uri | undefined> => {
  requireTrustedWorkspace();
  const suffix = extension ?? await vscode.window.showQuickPick(["vbgraph", "vbentity", "vbconfig", "vbtable"], { title: "Document type" });
  if (suffix === undefined) return undefined;
  const uri = await vscode.window.showSaveDialog({ saveLabel: "Create VisualBridge Document", filters: { "VisualBridge Document": [suffix] } });
  if (uri === undefined) return undefined;
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode("{}\n"));
  await openDocument(uri);
  return uri;
};
const allAuthoringFiles = async (): Promise<readonly vscode.Uri[]> => vscode.workspace.findFiles("**/*.{vbgraph,vbflow,vbentity,vbconfig,gamesettings,herojson,vbtable,skillstable,csv,xlsx}", "**/{node_modules,Library,Temp,Logs}/**");
const revealReference = async (request?: unknown): Promise<unknown> => {
  if (request !== null && typeof request === "object" && !Array.isArray(request)) {
    const value = request as Record<string, unknown>;
    const location = value.location;
    if (value.kind === "unity.asset" && location !== null && typeof location === "object" && !Array.isArray(location)) {
      const relative = (location as Record<string, unknown>).path;
      if (typeof relative === "string" && relative.length > 0) {
        const matches = (await openProjects()).map((runtime) => {
          const candidate = path.resolve(runtime.projectRoot, relative);
          return relativeProjectPath(runtime.projectRoot, candidate) === relative && existsSync(candidate) ? vscode.Uri.file(candidate) : undefined;
        }).filter((uri): uri is vscode.Uri => uri !== undefined);
        if (matches.length === 1) return vscode.commands.executeCommand("vscode.open", matches[0]);
        if (matches.length === 0) throw new Error("Unity asset reference target was not found.");
        throw new Error("Unity asset reference target is ambiguous.");
      }
    }
  }
  return vscode.commands.executeCommand("editor.action.revealDefinition");
};
const copyDocument = async (uri: vscode.Uri): Promise<void> => {
  requireTrustedWorkspace();
  const target = await vscode.window.showSaveDialog({ defaultUri: uri, saveLabel: "Copy Document" });
  if (target !== undefined) await vscode.workspace.fs.copy(uri, target, { overwrite: false });
};
const renameDocument = async (uri: vscode.Uri): Promise<void> => {
  requireTrustedWorkspace();
  const name = await vscode.window.showInputBox({ value: uri.path.split("/").pop() ?? "", prompt: "New document name" });
  if (name !== undefined && name.length > 0) await vscode.workspace.fs.rename(uri, vscode.Uri.joinPath(uri, "..", name), { overwrite: false });
};
const moveDocument = async (uri: vscode.Uri): Promise<void> => {
  requireTrustedWorkspace();
  const target = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: "Move Document" });
  if (target?.[0] !== undefined) await vscode.workspace.fs.rename(uri, vscode.Uri.joinPath(target[0], uri.path.split("/").pop() ?? "document"), { overwrite: false });
};
const safeDeleteDocument = async (uri: vscode.Uri): Promise<void> => {
  requireTrustedWorkspace();
  const document = vscode.workspace.textDocuments.find((candidate) => candidate.uri.toString() === uri.toString());
  if (document?.isDirty === true) throw new Error("Cannot safe-delete a document with unsaved changes. Save or discard it first.");
  const managed = await managedDocument(uri);
  if (managed === undefined) throw new Error("Safe Delete requires a document indexed by a VisualBridge project.");
  const lifecycle = new LifecycleCommandHandler(new FileLifecycleStore(new Map([[managed.runtime.project.projectId, managed.runtime.projectRoot]])));
  const preview = await lifecycle.preview({
    projectId: managed.runtime.project.projectId,
    operation: {
      kind: "delete",
      source: {
        projectId: managed.runtime.project.projectId,
        documentTypeId: managed.documentTypeId,
        editor: managed.runtime.project.documentTypes.find((entry) => entry.id === managed.documentTypeId)?.editor ?? "unknown",
        path: managed.sourcePath,
      },
    },
  });
  if (!preview.ok) throw new Error(`${preview.error.code}: ${preview.error.message}`);
  const answer = await vscode.window.showWarningMessage(
    `Safe Delete '${managed.sourcePath}'?`,
    { modal: true, detail: JSON.stringify(preview.value.mutations, undefined, 2) },
    "Safe Delete",
  );
  if (answer !== "Safe Delete") return;
  const applied = await lifecycle.apply({
    projectId: managed.runtime.project.projectId,
    operation: preview.value.operation,
    snapshotToken: preview.value.snapshotToken,
  });
  if (!applied.ok) throw new Error(`${applied.error.code}: ${applied.error.message}`);
};
const safeDeleteElement = async (request: Record<string, unknown>): Promise<void> => {
  requireTrustedWorkspace();
  const target = request.target;
  if (typeof request.projectId !== "string" || typeof request.documentTypeId !== "string" || typeof request.editor !== "string" || typeof request.path !== "string" || typeof target !== "object" || target === null || Array.isArray(target)) throw new Error("Safe Delete Element requires projectId, documentTypeId, editor, path and target.");
  const runtime = (await openProjects()).find((candidate) => candidate.project.projectId === request.projectId);
  if (runtime === undefined) throw new Error(`Project '${request.projectId}' is not open.`);
  const sourceUri = vscode.Uri.file(path.join(runtime.projectRoot, request.path));
  const openDocument = vscode.workspace.textDocuments.find((document) => document.uri.toString() === sourceUri.toString());
  if (openDocument?.isDirty === true) throw new Error("Cannot safe-delete an element with unsaved changes. Save or discard it first.");
  const operation = { kind: "delete", source: { projectId: request.projectId, documentTypeId: request.documentTypeId, editor: request.editor, path: request.path }, target };
  const preview = await runLifecycle(runtime.projectRoot, { action: "preview", projectFile: runtime.projectFileName, operation });
  if (preview.status !== "preview") throw new Error("Lifecycle preview did not return a preview plan.");
  const blockers = (preview.data as Record<string, unknown>).plan && ((preview.data as Record<string, unknown>).plan as Record<string, unknown>).blockers;
  if (Array.isArray(blockers) && blockers.length > 0) throw new Error(JSON.stringify(blockers));
  const answer = await vscode.window.showWarningMessage(`Safe Delete ${String((target as Record<string, unknown>).kind)} in '${request.path}'?`, { modal: true }, "Safe Delete");
  if (answer !== "Safe Delete") return;
  const data = preview.data as Record<string, unknown>;
  await runLifecycle(runtime.projectRoot, { action: "apply", projectFile: runtime.projectFileName, operation, previewHash: data.previewHash, planPayload: data.planPayload, baseHashes: data.baseHashes, dependencies: data.dependencies });
};class UriTreeProvider implements vscode.TreeDataProvider<vscode.Uri> {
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
class TextEditorProvider implements vscode.CustomTextEditorProvider {
  private readonly ready = new Set<string>();
  private readonly sessions = new Map<string, { readonly runtime: OpenProject; readonly editor: string; readonly documentTypeId: string; readonly catalog?: readonly unknown[]; session: import("@visualbridge/domain").DocumentSession<unknown, unknown> }>();
  public constructor(private readonly onOpen?: () => Promise<void>) {}
  public isReady(uri: vscode.Uri): boolean { return this.ready.has(uri.toString()); }
  public resolveCustomTextEditor(document: vscode.TextDocument, webviewPanel: vscode.WebviewPanel): Thenable<void> {
    void this.onOpen?.();
    this.ready.add(document.uri.toString());
    webviewPanel.onDidDispose(() => this.ready.delete(document.uri.toString()));
    webviewPanel.webview.options = { enableScripts: true };
    const epoch = Date.now();
    const webviewToken = `current-${epoch}`;
    webviewPanel.webview.html = createEditorWebviewHtml(epoch, webviewToken);
    const publish = (): void => {
      const current = this.sessions.get(document.uri.toString());
      const session = current?.session;
      try { void Promise.resolve(webviewPanel.webview.postMessage({ kind: "documentSnapshot", epoch, webviewToken, uri: document.uri.toString(), text: session?.encode() ?? document.getText(), document: session?.snapshot.document, editor: current?.editor, documentTypeId: current?.documentTypeId, catalog: current?.catalog, baseHash: session?.snapshot.baseHash, languageId: document.languageId })).catch(() => undefined); } catch { /* Webview 已关闭时忽略迟到的发布。 */ }
    };
    void (async () => {
      const managed = await managedDocument(document.uri);
      if (managed === undefined) return;
      const id = parseDocumentId(path.basename(managed.sourcePath).split(".")[0] ?? "document");
      if (!id.ok) return;
      const opened = await new OpenDocumentHandler(managed.runtime).execute({ projectId: managed.runtime.project.projectId, documentId: id.value, documentTypeId: managed.documentTypeId, sourcePath: managed.sourcePath });
      const definition = managed.runtime.project.documentTypes.find((entry) => entry.id === managed.documentTypeId);
      const catalog = definition === undefined ? [] : await Promise.all(definition.catalogs.map(async (file) => JSON.parse(await readFile(path.join(managed.runtime.projectRoot, file), "utf8")) as unknown));
      if (opened.ok) this.sessions.set(document.uri.toString(), { runtime: managed.runtime, editor: definition?.editor ?? "", documentTypeId: managed.documentTypeId, catalog, session: opened.value });
      publish();
    })();
    publish();
    webviewPanel.webview.onDidReceiveMessage(async (message: unknown) => {
      if (!isWebviewMessage(message, epoch, webviewToken)) return;
      if (message.kind === "requestSnapshot") publish();
      if (message.kind === "replaceText") {
        if (!vscode.workspace.isTrusted) return;
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), String(message.text ?? ""));
        void vscode.workspace.applyEdit(edit);
      }
      if (message.kind === "applyOperation") {
        const current = this.sessions.get(document.uri.toString());
        if (current === undefined) return;
        const applied = current.session.apply(message.operation);
        if (!applied.ok) { void webviewPanel.webview.postMessage({ kind: "operationRejected", epoch, webviewToken, code: applied.error.code, message: applied.error.message }); return; }
        current.session = applied.value;
        publish();
      }
      if (message.kind === "save") {
        const current = this.sessions.get(document.uri.toString());
        if (current !== undefined) {
          if (!await document.save()) { void webviewPanel.webview.postMessage({ kind: "saveRejected", epoch, webviewToken, message: "Document could not be saved." }); return; }
          const id = parseDocumentId(path.basename(document.uri.path).split(".")[0] ?? "document");
          const managed = await managedDocument(document.uri);
          if (managed !== undefined && id.ok) {
            const opened = await new OpenDocumentHandler(managed.runtime).execute({ projectId: managed.runtime.project.projectId, documentId: id.value, documentTypeId: managed.documentTypeId, sourcePath: managed.sourcePath });
            if (opened.ok) current.session = opened.value;
          }
          publish();
        } else await document.save();
      }
    });
    return Promise.resolve();
  }
}
export function activate(context: vscode.ExtensionContext): void {
  const editorBridge = new EditorBridgeServer();
  void editorBridge.start();
  context.subscriptions.push(editorBridge);
  const runtimeHost = registerRuntimeHost(context);
  const documents = new UriTreeProvider("documents");
  const catalogs = new UriTreeProvider("catalogs");
  const unsaved = new UriTreeProvider("unsaved");
  const details = new DetailsTreeProvider();
  context.subscriptions.push(vscode.window.registerTreeDataProvider("visualbridge.documents", documents), vscode.window.registerTreeDataProvider("visualbridge.catalogs", catalogs), vscode.window.registerTreeDataProvider("visualbridge.documentDetails", details), vscode.window.registerTreeDataProvider("visualbridge.unsavedDocuments", unsaved));
  const provider = new TextEditorProvider(runtimeHost.ensureConnected);
  for (const viewType of ["visualbridge.documentEditor", "visualbridge.documentEditor.option", "visualbridge.tableEditor", "visualbridge.projectSettingsEditor"]) context.subscriptions.push(vscode.window.registerCustomEditorProvider(viewType, provider, { supportsMultipleEditorsPerDocument: false }));
  if (context.extensionMode !== vscode.ExtensionMode.Production) context.subscriptions.push(
    vscode.commands.registerCommand("visualbridge.test.getBridgeServerState", async () => { await editorBridge.waitUntilReady(); return editorBridge.state; }),
    vscode.commands.registerCommand("visualbridge.test.isEditorReady", (uri: unknown) => uri instanceof vscode.Uri && provider.isReady(uri)),
  );
  const refreshTrees = async (): Promise<void> => { await Promise.all([documents.refresh(), catalogs.refresh(), unsaved.refresh()]); };
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor((editor) => {
    if (editor?.document.uri.path.toLocaleLowerCase().endsWith(".vbflow") === true) void runtimeHost.ensureConnected();
  }));
  const handlers: Readonly<Record<CommandId, CommandHandler>> = {
    "visualbridge.refreshProjects": async () => { await refreshTrees(); return (await vscode.workspace.findFiles("**/VisualBridge.vbproject", "**/node_modules/**")).map((uri) => uri.toString()); },
    "visualbridge.openDocument": async (uri?: unknown) => openDocument(asUri(uri)),
    "visualbridge.openProjectSettings": async () => { const uri = await findProject(); if (uri !== undefined) await openDocument(uri); },
    "visualbridge.openDebugPanel": async () => runtimeHost.openPanel(),
    "visualbridge.openDebugRecording": async () => runtimeHost.openRecording(),
    "visualbridge.reloadModules": async () => { requireTrustedWorkspace(); return refreshTrees(); },
    "visualbridge.createGraphDocument": async () => createDocument("vbgraph"),
    "visualbridge.createEntityDocument": async () => createDocument("vbentity"),
    "visualbridge.createStructuredDocument": async () => createDocument("vbconfig"),
    "visualbridge.createTableDocument": async () => createDocument("vbtable"),
    "visualbridge.createDocument": async () => createDocument(),
    "visualbridge.safeDeleteElement": async (request?: unknown) => {
      if (request === undefined || request === null || typeof request !== "object") throw new Error("Safe Delete Element requires an explicit lifecycle target.");
      const value = request as Record<string, unknown>;
      if (value.target !== undefined) { await safeDeleteElement(value); return; }
      const uri = asUri(value.uri);
      if (uri === undefined) throw new Error("Safe Delete Element requires an explicit document URI.");
      await safeDeleteDocument(uri);
    },
    "visualbridge.manageUnsavedDocuments": async () => vscode.commands.executeCommand("workbench.view.visualbridge.unsavedDocuments"),
    "visualbridge.documentBrowser.refresh": async () => refreshTrees(),
    "visualbridge.documentBrowser.search": async () => { const query = await vscode.window.showInputBox({ prompt: "Search VisualBridge documents" }); if (query === undefined) return []; const files = await allAuthoringFiles(); return files.filter((uri) => uri.path.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map((uri) => uri.toString()); },
    "visualbridge.documentBrowser.validateAll": async () => (await allAuthoringFiles()).map((uri) => uri.toString()),
    "visualbridge.documentBrowser.open": async (uri?: unknown) => openDocument(asUri(uri)),
    "visualbridge.documentBrowser.create": async () => createDocument(),
    "visualbridge.documentBrowser.copy": async (uri?: unknown) => { const target = asUri(uri) ?? activeDocument()?.uri; if (target !== undefined) await copyDocument(target); },
    "visualbridge.documentBrowser.renamePath": async (uri?: unknown) => { const target = asUri(uri) ?? activeDocument()?.uri; if (target !== undefined) await renameDocument(target); },
    "visualbridge.documentBrowser.move": async (uri?: unknown) => { const target = asUri(uri) ?? activeDocument()?.uri; if (target !== undefined) await moveDocument(target); },
    "visualbridge.documentBrowser.safeDelete": async (uri?: unknown) => {
      const target = asUri(uri);
      if (target === undefined) throw new Error("Safe Delete requires an explicit document URI.");
      await safeDeleteDocument(target);
      await refreshTrees();
    },
    "visualbridge.documentBrowser.showProblems": async () => vscode.commands.executeCommand("workbench.actions.view.problems"),
    "visualbridge.documentBrowser.showReferences": async () => vscode.commands.executeCommand("editor.action.referenceSearch.trigger"),
    "visualbridge.documentBrowser.copyProblem": async () => vscode.env.clipboard.writeText("VisualBridge problem details"),
    "visualbridge.documentBrowser.revealReference": async (request?: unknown) => revealReference(request),
    "visualbridge.documentBrowser.renameReferenceTarget": async () => { requireTrustedWorkspace(); return vscode.commands.executeCommand("editor.action.rename"); },
    "visualbridge.catalogBrowser.refresh": async () => catalogs.refresh(),
    "visualbridge.catalogBrowser.open": async (uri?: unknown) => openDocument(asUri(uri)),
    "visualbridge.unsavedDocuments.refresh": async () => unsaved.refresh(),
    "visualbridge.unsavedDocuments.saveAll": async () => {
      requireTrustedWorkspace();
      const managed = await managedUris();
      const dirty = vscode.workspace.textDocuments.filter((document) => document.isDirty && managed.has(document.uri.toString()));
      let saved = 0;
      for (const document of dirty) if (await document.save()) saved += 1;
      await unsaved.refresh();
      return saved;
    },
    "visualbridge.unsavedDocuments.discardAll": async () => {
      requireTrustedWorkspace();
      const managed = await managedUris();
      const dirty = vscode.workspace.textDocuments.filter((document) => document.isDirty && managed.has(document.uri.toString()));
      if (dirty.length === 0) { await unsaved.refresh(); return 0; }
      const answer = await vscode.window.showWarningMessage(
        `Discard changes in ${dirty.length} VisualBridge document${dirty.length === 1 ? "" : "s"}?`,
        { modal: true },
        "Discard Changes",
      );
      if (answer !== "Discard Changes") return 0;
      for (const document of dirty) await vscode.commands.executeCommand("workbench.action.files.revert", document.uri);
      await unsaved.refresh();
      return dirty.length;
    },
  };
  for (const commandId of commandIds) context.subscriptions.push(vscode.commands.registerCommand(commandId, (...args: unknown[]) => handlers[commandId](...args)));
  context.subscriptions.push(vscode.workspace.onDidChangeTextDocument(() => { void unsaved.refresh(); }), vscode.workspace.onDidCreateFiles(() => { void refreshTrees(); }), vscode.workspace.onDidDeleteFiles(() => { void refreshTrees(); }));
}
export function deactivate(): void {}
