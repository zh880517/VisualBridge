import * as vscode from "vscode";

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

class V2TextEditorProvider implements vscode.CustomTextEditorProvider {
  public resolveCustomTextEditor(document: vscode.TextDocument, webviewPanel: vscode.WebviewPanel): Thenable<void> {
    webviewPanel.webview.options = { enableScripts: true };
    const epoch = Date.now();
    const publish = (): void => {
      webviewPanel.webview.postMessage({
        kind: "documentSnapshot",
        epoch,
        uri: document.uri.toString(),
        text: document.getText(),
        languageId: document.languageId,
      });
    };
    publish();
    webviewPanel.webview.onDidReceiveMessage((message: unknown) => {
      if (isEpochMessage(message, epoch) && message.kind === "requestSnapshot") publish();
    });
    return Promise.resolve();
  }
}

const isEpochMessage = (value: unknown, epoch: number): value is { readonly kind: string; readonly epoch: number } => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const message = value as Record<string, unknown>;
  return typeof message.kind === "string" && message.epoch === epoch;
};

export function activate(context: vscode.ExtensionContext): void {
  const provider = new V2TextEditorProvider();
  context.subscriptions.push(
    vscode.window.registerCustomEditorProvider("visualbridge.documentEditor", provider, { supportsMultipleEditorsPerDocument: false }),
    vscode.window.registerCustomEditorProvider("visualbridge.documentEditor.option", provider, { supportsMultipleEditorsPerDocument: false }),
    vscode.window.registerCustomEditorProvider("visualbridge.tableEditor", provider, { supportsMultipleEditorsPerDocument: false }),
  );
  for (const commandId of commandIds) context.subscriptions.push(vscode.commands.registerCommand(commandId, () => undefined));
}

export function deactivate(): void {
}
