import path from "node:path";
import * as vscode from "vscode";
import { RuntimeBridgeService, type RuntimeInstance } from "./runtime-bridge.js";
import { RuntimeInspection } from "./runtime-inspection.js";
import { RuntimePanel } from "./runtime-panel.js";
import { loadDebugContracts, type DebugQuery } from "./runtime-timeline.js";

const debugType = "visualbridge-runtime";
interface DebugRequest { readonly type: "request"; readonly seq: number; readonly command: string; readonly arguments?: Record<string, unknown> }

class RuntimeInspectionAdapter implements vscode.DebugAdapter {
  private readonly messages = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
  public readonly onDidSendMessage = this.messages.event;
  private seq = 0;
  private queue = Promise.resolve();

  public constructor(
    private readonly session: RuntimeInspection,
    private readonly target: () => Promise<string>,
    private readonly attached: () => void,
  ) {}

  public handleMessage(message: vscode.DebugProtocolMessage): void {
    const request = message as unknown as DebugRequest;
    if (request.type === "request") this.queue = this.queue.then(() => this.respond(request));
  }

  private event(event: string, body = {}) {
    this.messages.fire({ type: "event", seq: ++this.seq, event, body });
  }

  private async respond(request: DebugRequest) {
    const send = (body = {}, error?: string) => this.messages.fire({
      type: "response", seq: ++this.seq, command: request.command, request_seq: request.seq,
      success: error === undefined, body, ...(error ? { message: error } : {}),
    });
    try {
      switch (request.command) {
        case "initialize":
          send({ supportsConfigurationDoneRequest: true, supportsTerminateRequest: true });
          this.event("initialized");
          return;
        case "attach":
          await this.session.attach(await this.target());
          this.attached();
          send();
          this.event("stopped", { reason: "attach", threadId: 1, allThreadsStopped: true });
          return;
        case "configurationDone":
        case "setExceptionBreakpoints": send(); return;
        case "setBreakpoints":
        case "setFunctionBreakpoints": {
          const points = request.arguments?.breakpoints;
          send({ breakpoints: Array.isArray(points) ? points.map(() => ({ verified: false, message: "运行时只支持只读检查" })) : [] });
          return;
        }
        case "threads": send({ threads: [{ id: 1, name: "VisualBridge Runtime" }] }); return;
        case "stackTrace": send({ stackFrames: [{ id: 1, name: "Runtime Snapshot", line: 1, column: 1 }], totalFrames: 1 }); return;
        case "scopes":
          send({ scopes: [{ name: "Runtime Documents", variablesReference: this.session.tree.root, expensive: false }] });
          return;
        case "variables":
          send({ variables: this.session.tree.list(Number(request.arguments?.variablesReference)) });
          return;
        case "disconnect":
        case "terminate":
          await this.session.stop();
          send();
          this.event("terminated");
          return;
        default: send({}, "只读检查不支持 " + request.command);
      }
    } catch (error) {
      send({}, error instanceof Error ? error.message : String(error));
      if (request.command === "attach") this.event("terminated");
    }
  }

  public dispose() {
    void this.queue.then(() => this.session.stop()).catch(error => console.error(error));
    this.messages.dispose();
  }
}

async function roots() {
  const projects = await vscode.workspace.findFiles("**/VisualBridge.vbproject", "**/{node_modules,Library,Temp,Logs}/**");
  return projects.filter(uri => uri.scheme === "file").map(uri => {
    const markerRoot = path.dirname(uri.fsPath);
    return path.basename(markerRoot).toLocaleLowerCase() === "config" ? path.dirname(markerRoot) : markerRoot;
  });
}

async function contracts() {
  const primary = new Set((await roots()).map(root => path.resolve(root, "Assets/VisualBridgeGenerated/Debug/debug-contracts.json")));
  const files = new Set(primary);
  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const configured = vscode.workspace.getConfiguration("visualbridge.debug", folder).get<string[]>("contractDirectories", []);
    for (const directory of configured) {
      if (path.isAbsolute(directory) || directory.split(/[\\/]/).includes("..")) continue;
      const pattern = new vscode.RelativePattern(vscode.Uri.joinPath(folder.uri, directory), "**/debug-contracts.json");
      for (const uri of await vscode.workspace.findFiles(pattern)) files.add(uri.fsPath);
    }
  }
  return loadDebugContracts([...files], primary);
}

async function pickInstance(bridge: RuntimeBridgeService) {
  const instances = (await bridge.enumerateInstances()).filter(instance => !instance.staleReason);
  if (!instances.length) return;
  if (instances.length === 1) return instances[0];
  const options = instances.map(instance => ({ label: instance.instanceId, description: instance.kind + " · " + instance.tcpPort, instance }));
  return (await vscode.window.showQuickPick(options, { title: "选择 VisualBridge Runtime 实例" }))?.instance;
}

async function startInspection(instance: RuntimeInstance) {
  let subscription: vscode.Disposable | undefined;
  let timeout: NodeJS.Timeout | undefined;
  const ready = new Promise<vscode.DebugSession>(resolve => {
    subscription = vscode.debug.onDidStartDebugSession(session => {
      if (session.type === debugType && session.configuration.instanceId === instance.instanceId) resolve(session);
    });
  });
  try {
    const started = await vscode.debug.startDebugging(vscode.workspace.workspaceFolders?.[0], {
      type: debugType, request: "attach", name: "VisualBridge Runtime", instanceId: instance.instanceId,
    });
    if (!started) throw new Error("visualbridge.runtimeDebugStartFailed");
    return await Promise.race([ready, new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error("visualbridge.runtimeDebugStartTimeout")), 5000);
    })]);
  } finally {
    clearTimeout(timeout);
    subscription?.dispose();
  }
}

export function registerRuntimeHost(context: vscode.ExtensionContext) {
  const bridge = new RuntimeBridgeService();
  const prepare = async () => {
    if (!vscode.workspace.isTrusted) throw new Error("请先信任工作区，再连接运行时。");
    bridge.setContracts(await contracts());
  };
  let connecting: Promise<void> | undefined;
  const ensureConnected = async () => {
    if (bridge.connected || !vscode.workspace.isTrusted) return;
    connecting ??= (async () => {
      const target = await pickInstance(bridge);
      if (!target) return;
      await prepare();
      await bridge.connect(target);
    })().catch(error => { void vscode.window.showWarningMessage(String(error)); }).finally(() => { connecting = undefined; });
    await connecting;
  };
  const panel = new RuntimePanel(bridge, ensureConnected);
  let inspected = new RuntimeInspection(bridge, roots);
  const factory = vscode.debug.registerDebugAdapterDescriptorFactory(debugType, {
    createDebugAdapterDescriptor(session) {
      const inspection = new RuntimeInspection(bridge, roots);
      return new vscode.DebugAdapterInlineImplementation(new RuntimeInspectionAdapter(inspection, async () => {
        await prepare();
        const id = session.configuration.instanceId ?? (await pickInstance(bridge))?.instanceId;
        if (typeof id !== "string") throw new Error("未选择运行时实例");
        return id;
      }, () => { inspected = inspection; }));
    },
  });
  context.subscriptions.push(bridge, panel, factory);
  if (context.extensionMode !== vscode.ExtensionMode.Production) {
    const commands = {
      enumerateRuntimeInstances: () => bridge.enumerateInstances(),
      getRuntimeBridgeState: () => bridge.state,
      connectRuntimeInstance: async (instance: RuntimeInstance) => {
        await prepare();
        const welcome = await bridge.connect(instance);
        return { ...bridge.state, payloads: welcome.payloads, resumed: welcome.resumed };
      },
      probeRuntimePorts: (input: Parameters<typeof bridge.probe>[0]) => bridge.probe(input),
      disconnectRuntimeInstance: () => bridge.disconnect(),
      runtimeSnapshot: (ids?: readonly string[]) => bridge.snapshot(ids),
      runtimeSources: () => bridge.sources(),
      acquireRuntimeLease: () => bridge.acquireLease(),
      releaseRuntimeLease: () => bridge.releaseLease(),
      runtimeAcquireLease: () => bridge.acquireLease(),
      runtimeReleaseLease: () => bridge.releaseLease(),
      getRuntimeSnapshot: (ids?: readonly string[]) => bridge.snapshot(ids),
      getRuntimeDocumentSources: () => bridge.sources(),
      getRuntimeDebugSessionState: () => inspected.state,
      attachRuntimeInstance: startInspection,
      "debugPanel.state": () => panel.state,
      "debugPanel.close": () => panel.close(),
      "debugPanel.command": (command: string, payload?: Record<string, unknown>) => panel.command(command, payload),
      "debugPanel.queryDebug": (input: DebugQuery) => panel.query(input),
      "debugPanel.recordingStart": (file: string) => bridge.startRecording(file),
      "debugPanel.recordingStop": () => bridge.stopRecording(),
      "debugPanel.openRecording": (file: string) => bridge.openRecording(file),
      "debugPanel.closeRecording": () => bridge.closeRecording(),
    };
    for (const [name, execute] of Object.entries(commands))
      context.subscriptions.push(vscode.commands.registerCommand("visualbridge.test." + name, execute));
  }
  return {
    bridge, ensureConnected,
    openPanel: async () => { panel.show(); await ensureConnected(); },
    openRecording: () => panel.openRecording(),
  };
}
