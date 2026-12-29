import { randomUUID } from "node:crypto";
import { connect, type Socket } from "node:net";
import {
  RuntimeFailure, RuntimeFrames, decodeRuntimeMessage, encodeRuntimeFrame,
  parseWelcome, snapshotDocuments, sourceMappings,
  type RuntimeFrame, type RuntimeInstance, type RuntimeMessage, type RuntimeWelcome, type RuntimeDocument,
} from "./runtime-wire.js";

export type RuntimeAction = "getSnapshot" | "getDocumentSources" | "acquireLease" | "releaseLease";

export interface RuntimeObservers {
  readonly debugFrame?: (frame: RuntimeFrame) => void;
  readonly artifactsChanged?: (documents: readonly RuntimeDocument[]) => void;
  readonly closed?: (reason: Error) => void;
}

interface PendingRequest {
  readonly action: RuntimeAction | "debugQuery";
  readonly resolve: (reply: RuntimeMessage) => void;
  readonly reject: (error: Error) => void;
  readonly timeout: NodeJS.Timeout;
}

type Destination = Pick<RuntimeInstance, "token" | "tcpPort"> & Partial<Pick<RuntimeInstance, "instanceId" | "generation" | "staleReason">>;
const runtimeError = (message: RuntimeMessage) => new RuntimeFailure(
  String(message.code ?? message.error ?? "runtime.invalidMessage"),
  typeof message.detail === "string" ? message.detail : undefined,
);

// socket、半帧、请求表都属于本次连接，前一代的 close/data 不得改变下一代的状态。
export class RuntimeConnection {
  private readonly socket: Socket;
  private readonly frames = new RuntimeFrames();
  private readonly pending = new Map<string, PendingRequest>();
  private queryNumber = 0;
  private heartbeat?: NodeJS.Timeout;
  private sentAt = Date.now();
  private ended = false;
  private readonly observers: RuntimeObservers;
  private readonly timeout: number;
  private handshake: { resolve: (welcome: RuntimeWelcome) => void; reject: (reason: Error) => void; timer: NodeJS.Timeout } | undefined;
  private accepted: RuntimeWelcome | undefined;
  public readonly ready: Promise<RuntimeWelcome>;

  public constructor(
    public readonly target: Destination,
    observers: RuntimeObservers = {},
    timeout = 5000,
    contractHash = "",
  ) {
    if (target.staleReason) throw new RuntimeFailure("runtime.staleInstance", target.staleReason);
    this.observers = observers;
    this.timeout = timeout;
    this.socket = connect({ host: "127.0.0.1", port: target.tcpPort });
    this.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.close(new RuntimeFailure("runtime.handshakeTimeout")), timeout);
      this.handshake = { timer, resolve, reject };
    });
    this.socket.once("error", error => this.close(error));
    this.socket.once("close", () => this.close());
    this.socket.setTimeout(30_000, () => this.close(new RuntimeFailure("runtime.heartbeatTimeout")));
    this.socket.on("data", chunk => {
      try {
        for (const frame of this.frames.read(chunk)) {
          if (this.ended) return;
          this.dispatch(frame);
        }
      } catch (error) {
        this.close(error instanceof Error ? error : new RuntimeFailure("runtime.invalidMessage"));
      }
    });
    this.write({
      type: "hello", protocolVersion: 4, role: "vscode", clientEndpointId: "vscode-" + randomUUID(),
      ...(target.token === "" ? {} : { token: target.token }), contractHash, payloads: ["json"],
    });
  }

  public get welcome() { return this.accepted; }

  public async request(action: RuntimeAction, payload: RuntimeMessage = {}): Promise<RuntimeMessage> {
    return this.send(action, payload);
  }

  public async query(payload: RuntimeMessage): Promise<RuntimeMessage> {
    if ([...this.pending.values()].filter(entry => entry.action === "debugQuery").length >= 8) throw new RuntimeFailure("local.queryBusy");
    return this.send("debugQuery", payload);
  }

  private write(message: RuntimeMessage) {
    this.socket.write(encodeRuntimeFrame(message));
    this.sentAt = Date.now();
  }

  private send(action: PendingRequest["action"], payload: RuntimeMessage): Promise<RuntimeMessage> {
    if (!this.accepted) throw new RuntimeFailure("local.notConnected");
    const debug = action === "debugQuery";
    const requestId = "req-" + (debug ? ++this.queryNumber : randomUUID());
    const frame = encodeRuntimeFrame({ type: "request", requestId, action, ...payload }, debug ? 1 : 0);
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(requestId);
        reject(new RuntimeFailure(debug ? "local.queryTimeout" : "runtime.requestTimeout", action));
      }, this.timeout + (debug && this.timeout >= 5000 ? 500 : 0));
      this.pending.set(requestId, { action, timeout, resolve, reject });
      this.socket.write(frame);
      this.sentAt = Date.now();
    });
  }

  private dispatch(frame: RuntimeFrame): void {
    if (frame.channel === 1) {
      if (!this.accepted) throw new RuntimeFailure("runtime.invalidMessage", "握手前收到调试帧");
      this.observers.debugFrame?.(frame);
      if (!this.pending.size) return;
      let debug: RuntimeMessage;
      try { debug = decodeRuntimeMessage(frame); } catch { return; }
      if (debug.type === "debugResult" || debug.type === "response") this.complete(debug, true);
      return;
    }
    const message = decodeRuntimeMessage(frame);
    if (message.type === "error") throw runtimeError(message);
    if (this.handshake) {
      const welcome = parseWelcome(message);
      if ((this.target.instanceId && welcome.endpointId !== this.target.instanceId)
          || (this.target.generation && welcome.generation !== this.target.generation))
        throw new RuntimeFailure("runtime.staleInstance", "发现记录与握手实例不匹配");
      this.accepted = welcome;
      clearTimeout(this.handshake.timer);
      this.handshake.resolve(welcome);
      this.handshake = undefined;
      this.heartbeat = setInterval(() => {
        if (Date.now() - this.sentAt >= 10_000) this.write({ type: "ping" });
      }, 1000);
      return;
    }
    switch (message.type) {
      case "ping": this.write({ type: "pong" }); break;
      case "pong": break;
      case "event":
        if (message.event !== "artifactsChanged") throw new RuntimeFailure("runtime.invalidMessage");
        this.observers.artifactsChanged?.(snapshotDocuments(message.documents));
        break;
      case "response": this.complete(message, false); break;
      case "debugEnabled": break;
      default: throw new RuntimeFailure("runtime.unknownMessageType");
    }
  }

  private complete(message: RuntimeMessage, debug: boolean): void {
    const id = message.requestId;
    if (typeof id !== "string") return;
    const pending = this.pending.get(id);
    if (!pending || debug !== (pending.action === "debugQuery")) return;
    this.pending.delete(id);
    clearTimeout(pending.timeout);
    if (message.status === "error" || message.ok === false) return pending.reject(runtimeError(message));
    try {
      if (debug ? message.type !== "debugResult" || !Array.isArray(message.args) : message.status !== "ok")
        throw new RuntimeFailure("runtime.invalidMessage");
      if (pending.action === "getSnapshot") snapshotDocuments(message.documents);
      if (pending.action === "getDocumentSources") sourceMappings(message.sources);
      pending.resolve(message);
    } catch (error) {
      pending.reject(error as Error);
    }
  }

  public close(reason: Error = new RuntimeFailure("runtime.connectionClosed")): void {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.heartbeat);
    if (this.handshake) {
      clearTimeout(this.handshake.timer);
      this.handshake.reject(reason);
      this.handshake = undefined;
    }
    this.accepted = undefined;
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(reason);
    }
    this.pending.clear();
    this.socket.destroy();
    this.observers.closed?.(reason);
  }
}
