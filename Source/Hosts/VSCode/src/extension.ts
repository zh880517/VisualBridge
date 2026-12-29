import * as vscode from "vscode";
import { createEditorWebviewHtml } from "@visualbridge/ui-v2";
import { isWebviewMessage } from "./webview-epoch.js";

const commandIds = [
  "visualbridge.refreshProjects",
  "visualbridge.openDocument",
  "visualbridge.openProjectSettings",
  "visualbridge.createDocument",
  "visualbridge.documentBrowser.refresh",
  "visualbridge.documentBrowser.open",
  "visualbridge.unsavedDocuments.saveAll",
  "visualbridge.unsavedDocuments.discardAll",
] as const;

const activeDocument = (): vscode.TextDocument | undefined => vscode.window.activeTextEditor?.document;

const openDocument = async (uri?: vscode.Uri): Promise<void> => {
  const target = uri ?? activeDocument()?.uri;
  if (target === undefined) return;
  await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(target));
};

const projectFile = async (): Promise<vscode.Uri | undefined> => {
  const matches = await vscode.workspace.findFiles("**/VisualBridge.vbproject", "**/node_modules/**", 1);
  return matches[0];
};

const createDocument = async (): Promise<void> => {
  const uri = await vscode.window.showSaveDialog({ saveLabel: "Create VisualBridge Document", filters: { "VisualBridge Document": ["vbgraph", "vbentity", "vbconfig", "vbtable"] } });
  if (uri === undefined) return;
  await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode("{}\n"));
  await openDocument(uri);
};

class V2TextEditorProvider implements vscode.CustomTextEditorProvider {
  public resolveCustomTextEditor(document: vscode.TextDocument, webviewPanel: vscode.WebviewPanel): Thenable<void> {
    webviewPanel.webview.options = { enableScripts: true };
    const epoch = Date.now();
    const webviewToken = `v2-${epoch}`;
    webviewPanel.webview.html = createEditorWebviewHtml(epoch, webviewToken);
    const publish = (): void => {
      webviewPanel.webview.postMessage({
        kind: "documentSnapshot",
        epoch,
        webviewToken,
        uri: document.uri.toString(),
        text: document.getText(),
        languageId: document.languageId,
      });
    };
    publish();
    webviewPanel.webview.onDidReceiveMessage((message: unknown) => {
      if (!isWebviewMessage(message, epoch, webviewToken)) return;
      if (message.kind === "requestSnapshot") publish();
      if (message.kind === "replaceText") {
        const text = message.text;
        if (typeof text !== "string") return;
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), text);
        void vscode.workspace.applyEdit(edit);
      }
    });
    return Promise.resolve();
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const provider = new V2TextEditorProvider();
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider("visualbridge.documentEditor", provider, { supportsMultipleEditorsPerDocument: false }),
    vscode.window.registerCustomEditorProvider("visualbridge.documentEditor.option", provider, { supportsMultipleEditorsPerDocument: false }),
    vscode.window.registerCustomEditorProvider("visualbridge.tableEditor", provider, { supportsMultipleEditorsPerDocument: false }),
  );
  const handlers: Readonly<Record<typeof commandIds[number], (...args: readonly unknown[]) => unknown>> = {
    "visualbridge.refreshProjects": async () => (await vscode.workspace.findFiles("**/VisualBridge.vbproject", "**/node_modules/**")).map((uri) => uri.toString()),
    "visualbridge.openDocument": async (uri?: unknown) => await openDocument(uri instanceof vscode.Uri ? uri : undefined),
    "visualbridge.openProjectSettings": async () => { const uri = await projectFile(); if (uri !== undefined) await openDocument(uri); },
    "visualbridge.createDocument": async () => await createDocument(),
    "visualbridge.documentBrowser.refresh": async () => await vscode.commands.executeCommand("visualbridge.refreshProjects"),
    "visualbridge.documentBrowser.open": async (uri?: unknown) => await openDocument(uri instanceof vscode.Uri ? uri : undefined),
    "visualbridge.unsavedDocuments.saveAll": async () => await vscode.workspace.saveAll(false),
    "visualbridge.unsavedDocuments.discardAll": async () => {
      const dirtyDocuments = vscode.workspace.textDocuments.filter((document) => document.isDirty);
      for (const document of dirtyDocuments) {
        await vscode.window.showTextDocument(document);
        await vscode.commands.executeCommand("workbench.action.files.revert");
      }
      return dirtyDocuments.length;
    },
  };
  for (const commandId of commandIds) context.subscriptions.push(vscode.commands.registerCommand(commandId, (...args: unknown[]) => handlers[commandId](...args)));
}

export function deactivate(): void {
}
