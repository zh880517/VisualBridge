import "./webview.css";

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

const vscode = acquireVsCodeApi();
const instanceId = crypto.randomUUID();
const root = document.getElementById("root")!;
const path = document.createElement("small");
path.textContent = [root.dataset.projectId, root.dataset.relativePath].join("  /  ");
const title = document.createElement("h1");
const identity = document.createElement("p");
const form = document.createElement("form");
const label = document.createElement("label");
const input = document.createElement("input");
const apply = document.createElement("button");
const status = document.createElement("p");
label.htmlFor = input.id = "line";
input.autocomplete = "off";
apply.type = "submit";
apply.disabled = true;
apply.textContent = "应用修改";
status.setAttribute("role", "status");
form.append(label, input, apply);
root.append(path, title, identity, form, status);
let webviewToken: string | undefined;
let documentVersion: number;
let entryId: string;
let editor: string;

function ready() {
  vscode.postMessage({ type: "ready", instanceId, webviewToken });
}
form.addEventListener("submit", (event) => {
  event.preventDefault();
  vscode.postMessage({
    type: "applyOperations", webviewToken, documentVersion, operations: [{ type: editor + ".setText", text: input.value }],
  });
});
window.addEventListener("message", ({ data }) => {
  switch (data.type) {
    case "requestReady":
      webviewToken = data.webviewToken;
      ready();
      break;
    case "lineState":
      title.textContent = data.marker + " · 台词编辑器";
      entryId = data.document?.entryId;
      editor = data.editor;
      label.textContent = "台词 " + (entryId ?? "") + " ";
      identity.textContent = data.document ? "目标文档  ·  " + data.document.target : "";
      apply.disabled = !data.document;
      input.value = data.document?.text ?? "";
      documentVersion = data.documentVersion;
      status.textContent = data.diagnostics[0]?.message ?? "";
      break;
    case "revealLine": {
      const found = entryId === data.target;
      if (found) {
        input.focus();
        input.select();
      }
      status.textContent = found ? "已定位到 " + entryId : "未找到台词。";
      vscode.postMessage({ type: "lineRevealResult", webviewToken, requestId: data.requestId, found });
      break;
    }
    case "operationRejected":
      status.textContent = data.message;
      break;
    case "operationCompleted":
      status.textContent = "已应用修改。";
      break;
  }
});
ready();
