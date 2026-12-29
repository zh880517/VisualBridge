import { randomBytes } from "node:crypto";
import * as vscode from "vscode";
import type { V2RuntimeBridgeService } from "./runtime-bridge.js";
import type { DebugQuery } from "./runtime-timeline.js";

export class RuntimePanel {
  private panel: vscode.WebviewPanel | undefined;
  private timer: NodeJS.Timeout | undefined;
  private readonly subscription;
  private cursor: number | undefined;
  private step: "frame" | "record" = "record";
  private notice = "";

  public constructor(private readonly bridge: V2RuntimeBridgeService, private readonly connect: () => Promise<void>) {
    this.subscription = bridge.onChange(() => this.schedule());
  }

  public show() {
    if (this.panel) {
      this.panel.reveal();
      this.schedule();
      return;
    }
    const panel = vscode.window.createWebviewPanel("visualbridge.debugPanel", "VisualBridge Debug", vscode.ViewColumn.Beside, {
      enableScripts: true, localResourceRoots: [],
    });
    this.panel = panel;
    const messages = panel.webview.onDidReceiveMessage(event => {
      void this.command(event.command, event).catch(error => {
        this.notice = String(error);
        this.schedule();
      });
    });
    panel.onDidDispose(() => {
      messages.dispose();
      this.panel = undefined;
    });
    panel.webview.html = panelHtml();
  }

  public close() { this.panel?.dispose(); }

  public async openRecording() {
    const files = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { "VisualBridge Recording": ["vbdrec"] } });
    if (!files?.[0]) return;
    await this.bridge.openRecording(files[0].fsPath);
    this.cursor = undefined;
    this.show();
  }

  public get state() {
    const view = this.bridge.view;
    const selected = view.selected;
    const state = this.bridge.state;
    const replay = this.bridge.replay;
    const records = selected ? view.records(selected) : [];
    let index = records.length - 1;
    if (this.cursor !== undefined) {
      index = -1;
      for (let candidate = records.length - 1; candidate >= 0; candidate -= 1) {
        if (records[candidate]!.id <= this.cursor) { index = candidate; break; }
      }
      index = Math.max(0, index);
    }
    const start = Math.max(0, index - 99);
    return {
      connection: {
        state: state.connected ? "connected" : "disconnected", sources: { runtime: state.connected, editor: false },
        endpointId: state.instanceId, target: state.tcpPort === undefined ? undefined : "127.0.0.1:" + state.tcpPort,
        frame: view.frame, canRequestEnable: false, detail: state.error, debugEnabled: state.debugEnabled,
      },
      instances: view.instances.map(entry => ({ ...entry, origin: replay ? "recording" : "runtime", originConflict: false })),
      query: { available: selected ? this.bridge.canQuery(selected) : false },
      timeline: { selected: !!selected, key: selected, records: records.slice(start, index + 1),
        cursor: index, total: records.length, paused: this.cursor !== undefined, step: this.step },
      recording: this.bridge.recordingActive, replay, notice: this.notice,
    };
  }

  public async query(input: DebugQuery) {
    try {
      return await this.bridge.query(input);
    } catch (error) {
      return { ok: false, error: String(error), code: error instanceof Error && "code" in error ? error.code : "local.queryFailed" };
    }
  }

  public async command(command: string, payload: Record<string, unknown> = {}) {
    const view = this.bridge.view;
    const records = view.selected ? view.records(view.selected) : [];
    switch (command) {
      case "ready": break;
      case "retry": await this.connect(); break;
      case "select":
        if (typeof payload.key === "string" && view.instances.some(row => row.key === payload.key)) {
          view.selected = payload.key;
          this.cursor = undefined;
        }
        break;
      case "clear": view.clear(); this.cursor = undefined; break;
      case "pause": this.cursor = records.at(-1)?.id ?? 0; break;
      case "resume": this.cursor = undefined; break;
      case "stepMode": this.step = payload.mode === "frame" ? "frame" : "record"; break;
      case "previous":
      case "next": {
        const direction = command === "previous" ? -1 : 1;
        let index = this.state.timeline.cursor;
        const current = records[index];
        if (!current) break;
        do {
          if (!records[index + direction]) break;
          index += direction;
        } while (this.step === "frame" && current.frame !== -1 && records[index]?.frame === current.frame);
        this.cursor = records[index]?.id;
        break;
      }
      case "seek":
        if (typeof payload.id === "number") this.cursor = payload.id;
        break;
      case "record": {
        if (this.bridge.recordingActive) {
          const result = await this.bridge.stopRecording();
          this.notice = "录制完成，写入 " + result.footer.records + " 帧，丢弃 " + result.footer.droppedRecords + " 帧";
        } else {
          const file = await vscode.window.showSaveDialog({ filters: { "VisualBridge Recording": ["vbdrec"] } });
          if (file) {
            await this.bridge.startRecording(file.fsPath);
            this.notice = "正在录制 " + file.fsPath;
          }
        }
        break;
      }
      case "query": {
        if (!view.selected || typeof payload.interfaceId !== "string" || typeof payload.method !== "string"
          || !Array.isArray(payload.args)) throw new Error("无效的调试查询");
        const result = await this.query({
          key: view.selected, interfaceId: payload.interfaceId, method: payload.method,
          ...(typeof payload.methodId === "number" ? { methodId: payload.methodId } : {}), args: payload.args,
        });
        this.notice = "value" in result ? "查询结果 " + JSON.stringify(result.value) : String(result.error);
        break;
      }
      case "open": await this.openRecording(); break;
      case "closeRecording":
      case "live": this.cursor = undefined; this.bridge.closeRecording(); break;
      default: throw new Error("未知的调试面板操作");
    }
    this.schedule();
  }

  private schedule() {
    if (!this.panel || this.timer) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.panel) void this.panel.webview.postMessage(this.state);
    }, 80);
  }

  public dispose() {
    clearTimeout(this.timer);
    this.subscription.dispose();
    this.close();
  }
}

function panelHtml() {
  const nonce = randomBytes(18).toString("base64");
  return `<!doctype html><html lang="zh"><head>
<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<style nonce="${nonce}">
body{margin:0;padding:0;color:var(--vscode-foreground);background:var(--vscode-editor-background);font:var(--vscode-font-size) var(--vscode-font-family)}
header,footer,section,form{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px;border-bottom:1px solid var(--vscode-panel-border)}
button,input,select{font:inherit;padding:5px 9px;color:var(--vscode-input-foreground);background:var(--vscode-input-background);border:1px solid transparent;border-radius:3px;min-width:0}
button{cursor:pointer;background:var(--vscode-button-secondaryBackground);color:var(--vscode-button-secondaryForeground)}
button:hover{background:var(--vscode-button-secondaryHoverBackground)}button:disabled{opacity:.5;cursor:default}
button[aria-pressed=true]{color:var(--vscode-list-activeSelectionForeground);background:var(--vscode-list-activeSelectionBackground)}
button:focus-visible,input:focus-visible,select:focus-visible{outline:1px solid var(--vscode-focusBorder)}
main{display:grid;grid-template-columns:minmax(130px,28%) 1fr;min-height:50vh}
aside{background:var(--vscode-sideBar-background);padding:8px;border-right:1px solid var(--vscode-panel-border)}
aside input{box-sizing:border-box;width:100%;margin-bottom:8px}
nav,article{max-height:53vh;overflow:auto}nav button,article button{display:block;width:100%;text-align:left;overflow-wrap:anywhere;border-radius:0;background:transparent}
article{padding:6px;min-width:0}article button{font-family:var(--vscode-editor-font-family)}
pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:9px;color:var(--vscode-editor-foreground)}
#position,#notice{color:var(--vscode-descriptionForeground)}form input{flex:1;min-width:80px}
</style></head>
<body><header><button disabled title="Runtime 连接由 Unity 控制上报">Debug 上报</button>
<button id="retry">重试连接</button><button id="clear">清空</button><button id="pause">暂停</button>
<button id="record">录制</button><button id="open">打开录制</button><button id="live">返回实时</button>
<select id="mode" aria-label="步进粒度"><option value="record">按记录</option><option value="frame">按帧</option></select>
<button id="previous">上一步</button><button id="next">下一步</button><span id="position"></span></header>
<section id="connection" role="status"></section><main><aside><input id="filter" placeholder="筛选实例" aria-label="筛选实例"><nav id="instances"></nav></aside>
<article id="timeline" aria-label="消息队列"></article></main>
<form id="query"><input name="interfaceId" required placeholder="接口"><input name="method" required placeholder="方法"><input name="methodId" type="number" min="10" max="65535" placeholder="方法号"><input name="args" value="[]" aria-label="参数数组"><button id="send">查询</button></form>
<footer id="notice" role="status"></footer><pre id="detail"></pre>
<script nonce="${nonce}">
const vscode=acquireVsCodeApi(), el=id=>document.getElementById(id), send=(command,data={})=>vscode.postMessage({command,...data});
let state;
for (const id of ["retry","clear","record","open","live","previous","next"]) el(id).onclick=()=>send(id);
el("pause").onclick=()=>send(state.timeline.paused?"resume":"pause");
el("mode").onchange=()=>send("stepMode",{mode:el("mode").value});
el("filter").oninput=draw;
el("query").onsubmit=event=>{
  event.preventDefault();
  try {
    const input=Object.fromEntries(new FormData(event.target));
    send("query",{...input,methodId:input.methodId?Number(input.methodId):undefined,args:JSON.parse(input.args)});
  } catch(error){el("notice").textContent=String(error)}
};
function row(label,selected,onclick) {
  const button=document.createElement("button");button.textContent=label;button.setAttribute("aria-pressed",String(selected));button.onclick=onclick;return button;
}
function draw(){
 if(!state)return;
 const {instances,connection:c,timeline:t,replay:r,query,recording,notice}=state;
 el("connection").textContent=r?"回看 · "+r.endpointId+" · "+r.records+" 帧"+(r.partial?" · 部分数据缺失":""):[c.state==="connected"?"已连接 · Runtime":"未连接",c.endpointId,c.target,"帧 "+c.frame,c.detail].filter(Boolean).join(" · ");
 el("notice").textContent=notice;
 el("live").disabled=!r;el("record").disabled=!recording&&(!c.sources.runtime||!!r);el("record").textContent=recording?"停止录制":"录制";
 el("pause").textContent=t.paused?"继续":"暂停";el("position").textContent=(t.total?t.cursor+1:0)+" / "+t.total;
 el("mode").value=t.step;el("retry").disabled=c.sources.runtime;el("send").disabled=!query.available;
 el("previous").disabled=t.cursor<=0; el("next").disabled=t.cursor>=t.total-1;
 const filter=el("filter").value.toLowerCase();
 el("instances").replaceChildren(...instances.filter(i=>[i.instanceId,i.resName,i.category,i.interfaces,i.debugInfo].join(" ").toLowerCase().includes(filter)).map(i=>row(i.category+" · "+i.resName+" ("+i.recordCount+")",t.key===i.key,()=>send("select",{key:i.key}))));
 const list=el("timeline");
 list.replaceChildren(...t.records.map(item=>row(item.frame+"  "+item.interfaceId+"."+item.method+"  "+item.recordKind,item===t.records.at(-1),()=>send("seek",{id:item.id}))));
 if(!t.records.length) list.textContent=t.selected?"暂无消息":"选择实例查看事件";
 if(!t.paused) list.scrollTop=list.scrollHeight;
 const last=t.records.at(-1);
 el("detail").textContent=last?JSON.stringify({contract:last.contractState,frame:last.frame,args:last.args,named:last.named},null,2):"";
}
window.addEventListener("message",event=>{state=event.data;draw()});send("ready");
</script></body></html>`;
}
