export const createEditorWebviewHtml = (epoch: number, webviewToken = `v2-${epoch}`, nonce = webviewToken): string => `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${escapeHtml(nonce)}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>VisualBridge</title>
<style>
body{color:var(--vscode-editor-foreground);background:var(--vscode-editor-background);font-family:var(--vscode-font-family);margin:0;padding:12px}
header{display:flex;gap:8px;align-items:center;margin-bottom:8px}button{color:var(--vscode-button-foreground);background:var(--vscode-button-background);border:0;padding:5px 10px}.editor{box-sizing:border-box;width:100%;height:calc(100vh - 70px);overflow:auto;padding:12px;white-space:pre-wrap;outline:none;color:var(--vscode-editor-foreground);background:var(--vscode-textCodeBlock-background);font-family:var(--vscode-editor-font-family);font-size:var(--vscode-editor-font-size)}
</style>
</head>
<body>
<header><strong id="title">VisualBridge</strong><button id="save">Save</button><button id="reload">Reload</button><span id="status"></span></header>
<div id="document" class="editor" contenteditable="true" role="textbox" aria-multiline="true" spellcheck="false"></div>
<script nonce="${escapeHtml(nonce)}">
const vscode=acquireVsCodeApi();const epoch=${epoch};const webviewToken=${JSON.stringify(webviewToken).replaceAll("<", "\\u003c")};const editor=document.getElementById('document');const status=document.getElementById('status');
window.addEventListener('message',event=>{const message=event.data;if(message.epoch!==epoch||message.webviewToken!==webviewToken)return;if(message.kind==='documentSnapshot'){editor.textContent=message.text;document.getElementById('title').textContent=message.uri;status.textContent='';}});
editor.addEventListener('input',()=>{status.textContent='Unsaved';});document.getElementById('save').addEventListener('click',()=>vscode.postMessage({kind:'replaceText',epoch,webviewToken,text:editor.textContent??''}));document.getElementById('reload').addEventListener('click',()=>vscode.postMessage({kind:'requestSnapshot',epoch,webviewToken}));
vscode.postMessage({kind:'requestSnapshot',epoch,webviewToken});
</script>
</body>
</html>`;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}
