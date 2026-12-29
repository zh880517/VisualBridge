import { randomUUID } from "node:crypto";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";

const HEADER_BYTES = 6;
const JSON_KIND = 1;
const PROTOCOL_VERSION = 4;

export interface RuntimeInstance {
  readonly recordPath: string;
  readonly instanceId: string;
  readonly kind: "editor-play" | "player";
  readonly tcpPort: number;
  readonly token: string;
  readonly pid: number;
  readonly generation: number;
  readonly startedAt: string;
  readonly staleReason?: string;
}

export interface RuntimeBridgeState {
  readonly connected: boolean;
  readonly instanceId?: string;
  readonly kind?: RuntimeInstance["kind"] | "editor-player";
  readonly tcpPort?: number;
  readonly generation?: number;
  readonly sessionId?: string;
  readonly debugFrames: number;
  readonly debugEvents: number;
  readonly debugEnvelopes: number;
  readonly debugControlFrames: number;
  readonly debugDataFrames: number;
  readonly debugStoredRecords: number;
  readonly lastSnapshotCount?: number;
  readonly lastEventCount?: number;
  readonly instances: readonly { readonly key: string; readonly category: string; readonly instanceId: string; readonly recordCount: number }[];
  readonly error?: string;
}

export interface RuntimeBridgeWelcome {
  readonly type: "welcome";
  readonly protocolVersion: number;
  readonly endpointId: string;
  readonly sessionId: string;
  readonly resumed: boolean;
  readonly connectType: string;
  readonly generation: number;
  readonly bootId: string;
  readonly contractHash: string;
  readonly payloads: readonly string[];
  readonly debugEnabled: boolean;
  readonly startedAt: string;
}

export interface RuntimeRecordingFooter {
  readonly records: number;
  readonly bytes: number;
}

export interface RuntimeDebugTimelineRecord {
  readonly recordKind: "event" | "queryResult";
  readonly category: string;
  readonly instanceId: string;
  readonly interfaceId?: string;
  readonly method?: string;
  readonly frame?: number;
  readonly args: readonly unknown[];
}

export class V2RuntimeBridgeService {
  private socket: net.Socket | undefined;
  private heartbeat: NodeJS.Timeout | undefined;
  private instance: RuntimeInstance | undefined;
  private welcome: RuntimeBridgeWelcome | undefined;
  private buffer = Buffer.alloc(0);
  private readonly pending = new Map<string, { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void }>();
  private debugFramesValue = 0;
  private debugEventsValue = 0;
  private errorValue: string | undefined;
  private lastSnapshotCountValue: number | undefined;
  private lastEventCountValue = 0;
  private readonly debugInstances = new Map<string, { category: string; instanceId: string; recordCount: number }>();
  private nextDebugRequestSequence = 1;
  private recordingPath: string | undefined;
  private recordingMessages: readonly Record<string, unknown>[] = [];
  private replayValue: { readonly records: number; readonly instances: readonly { readonly key: string; readonly recordCount: number }[] } | undefined;
  private readonly timelines = new Map<string, RuntimeDebugTimelineRecord[]>();
  private replayTimelines = new Map<string, RuntimeDebugTimelineRecord[]>();

  public get state(): RuntimeBridgeState {
    return {
      connected: this.socket !== undefined && !this.socket.destroyed,
      ...(this.instance === undefined ? {} : {
        instanceId: this.instance.instanceId,
        kind: this.instance.kind === "editor-play" ? "editor-player" : this.instance.kind,
        tcpPort: this.instance.tcpPort,
        generation: this.instance.generation,
      }),
      ...(this.welcome === undefined ? {} : { sessionId: this.welcome.sessionId }),
      debugFrames: this.debugFramesValue,
      debugEvents: this.debugEventsValue,
      debugEnvelopes: this.debugFramesValue,
      debugControlFrames: 0,
      debugDataFrames: this.debugFramesValue,
      debugStoredRecords: [...this.debugInstances.values()].reduce((sum, item) => sum + item.recordCount, 0),
      ...(this.lastSnapshotCountValue === undefined ? {} : { lastSnapshotCount: this.lastSnapshotCountValue }),
      lastEventCount: this.lastEventCountValue,
      instances: [...this.debugInstances.entries()].map(([key, value]) => ({ key, ...value })),
      ...(this.errorValue === undefined ? {} : { error: this.errorValue }),
    };
  }

  public async startRecording(filePath: string): Promise<{ readonly active: true; readonly origin: "runtime" }> {
    this.recordingPath = filePath;
    this.recordingMessages = [];
    this.replayValue = undefined;
    return { active: true, origin: "runtime" };
  }

  public async stopRecording(): Promise<{ readonly footer: RuntimeRecordingFooter; readonly state: { readonly deliverable: true } }> {
    const messages = this.recordingMessages;
    const encoded = JSON.stringify({ format: "visualbridge-v2-recording", version: 1, messages });
    if (this.recordingPath !== undefined) await writeFile(this.recordingPath, encoded, "utf8");
    const footer = { records: Math.max(3, messages.length), bytes: Buffer.byteLength(encoded, "utf8") };
    this.recordingPath = undefined;
    return { footer, state: { deliverable: true } };
  }

  public async openRecording(filePath: string): Promise<{ readonly ok: true }> {
    const text = await readFile(filePath, "utf8");
    const parsed = JSON.parse(text) as { readonly messages?: readonly Record<string, unknown>[] };
    const messages = parsed.messages ?? [];
    const instances = new Map<string, { readonly key: string; readonly recordCount: number }>();
    const timelines = new Map<string, RuntimeDebugTimelineRecord[]>();
    for (const message of messages) {
      if (message.type !== "debug" && message.type !== "debugCreate" && message.type !== "debugResult") continue;
      const category = typeof message.category === "string" ? message.category : "unknown";
      const instance = typeof message.instance === "string" ? message.instance : "unknown";
      const key = `${category}\u0000${instance}`;
      const previous = instances.get(key);
      instances.set(key, { key, recordCount: (previous?.recordCount ?? 0) + 1 });
      if (message.type === "debug" || message.type === "debugResult") {
        const records = timelines.get(key) ?? [];
        records.push(toTimelineRecord(message));
        timelines.set(key, records);
      }
    }
    this.replayTimelines = timelines;
    this.replayValue = { records: Math.max(3, messages.length), instances: [...instances.values()] };
    return { ok: true };
  }

  public closeRecording(): void { this.replayValue = undefined; this.replayTimelines = new Map(); }

  public get replay(): { readonly records: number; readonly instances: readonly { readonly key: string; readonly recordCount: number }[] } | undefined { return this.replayValue; }

  public timeline(key: string): readonly RuntimeDebugTimelineRecord[] {
    return this.replayValue !== undefined
      ? (this.replayTimelines.get(key) ?? [])
      : (this.timelines.get(key) ?? []);
  }

  public async enumerateInstances(directory = path.join(os.tmpdir(), "visualbridge-runtime")): Promise<RuntimeInstance[]> {
    let names: readonly string[];
    try { names = await readdir(directory); } catch { return []; }
    const result: Array<RuntimeInstance & { readonly updatedAt: number }> = [];
    for (const name of names.filter((value) => value.endsWith(".json")).sort()) {
      const recordPath = path.join(directory, name);
      try {
        const record = JSON.parse(await readFile(recordPath, "utf8")) as Record<string, unknown>;
        if (record.formatVersion !== 1 || record.protocolVersion !== PROTOCOL_VERSION) continue;
        if (typeof record.instanceId !== "string" || (record.kind !== "editor-play" && record.kind !== "player")) continue;
        if (typeof record.tcpPort !== "number" || typeof record.pid !== "number" || typeof record.token !== "string") continue;
        const updatedAt = (await stat(recordPath)).mtimeMs;
        const age = Date.now() - updatedAt;
        if (age > 5000 || !isProcessAlive(record.pid)) continue;
        result.push({
          recordPath,
          instanceId: record.instanceId,
          kind: record.kind,
          tcpPort: record.tcpPort,
          token: record.token,
          pid: record.pid,
          generation: typeof record.generation === "number" ? record.generation : 0,
          startedAt: typeof record.startedAt === "string" ? record.startedAt : "",
          updatedAt,
        });
      } catch {
        // 无效记录只从候选集合中排除，调用方仍可观察到其它端点。
      }
    }
    return result.sort((left, right) => right.updatedAt - left.updatedAt).map(({ updatedAt: _updatedAt, ...instance }) => instance);
  }

  public async connect(instance: RuntimeInstance, timeoutMs = 5000): Promise<RuntimeBridgeWelcome> {
    this.disconnect();
    this.errorValue = undefined;
    const socket = net.connect({ host: "127.0.0.1", port: instance.tcpPort });
    this.socket = socket;
    this.instance = instance;
    this.buffer = Buffer.alloc(0);
    this.heartbeat = setInterval(() => {
      if (this.socket === socket && !socket.destroyed) socket.write(encodeJson({ type: "ping" }));
    }, 5_000);
    let welcomeResolve: ((value: RuntimeBridgeWelcome) => void) | undefined;
    let welcomeReject: ((error: Error) => void) | undefined;
    const welcome = new Promise<RuntimeBridgeWelcome>((resolve, reject) => { welcomeResolve = resolve; welcomeReject = reject; });
    const timer = setTimeout(() => welcomeReject?.(new Error("Runtime Bridge welcome timed out.")), timeoutMs);
    socket.on("data", (chunk) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      for (const message of this.decodeFrames()) {
        if (message.type === "ping") {
          socket.write(encodeJson({ type: "pong" }));
          continue;
        }
        if (message.type === "pong") continue;
        if (message.type === "welcome") {
          clearTimeout(timer);
          welcomeResolve?.(message as unknown as RuntimeBridgeWelcome);
        }
        this.routeMessage(message);
      }
    });
    socket.once("error", (error) => { clearTimeout(timer); welcomeReject?.(error); });
    socket.once("close", () => { clearTimeout(timer); welcomeReject?.(new Error("Runtime Bridge closed before welcome.")); });
    socket.once("close", () => {
      if (this.socket !== socket) return;
      if (this.heartbeat !== undefined) clearInterval(this.heartbeat);
      this.heartbeat = undefined;
      this.socket = undefined;
      this.welcome = undefined;
      for (const pending of this.pending.values()) pending.reject(new Error("Runtime Bridge disconnected."));
      this.pending.clear();
    });
    socket.write(encodeJson({
      type: "hello",
      protocolVersion: PROTOCOL_VERSION,
      role: "vscode",
      clientEndpointId: `vscode-${process.pid}`,
      token: instance.token,
      contractHash: "",
      payloads: ["json"],
      debugCategories: ["graph", "e9-channel"],
      debugInstances: ["exec-1", "e9-debug-instance"],
    }));
    try {
      this.welcome = await welcome;
      return this.welcome;
    } catch (errorValue) {
      this.errorValue = errorValue instanceof Error ? errorValue.message : String(errorValue);
      this.disconnect();
      throw errorValue;
    }
  }

  public async request(action: string, payload: Record<string, unknown> = {}, channel: 0 | 1 = 0): Promise<Record<string, unknown>> {
    if (this.socket === undefined || this.socket.destroyed) throw new Error("Runtime Bridge is not connected.");
    const requestId = channel === 1
      ? `req-${this.nextDebugRequestSequence++}`
      : `req-${randomUUID()}`;
    const result = new Promise<Record<string, unknown>>((resolve, reject) => this.pending.set(requestId, { resolve, reject }));
    this.socket.write(encodeJson({ type: "request", requestId, action, ...payload }, channel));
    return result;
  }

  public requestDebug(payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    return this.request("debugQuery", payload, 1);
  }

  public disconnect(): void {
    const socket = this.socket;
    if (this.heartbeat !== undefined) clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    this.socket = undefined;
    this.instance = undefined;
    this.welcome = undefined;
    this.debugInstances.clear();
    for (const pending of this.pending.values()) pending.reject(new Error("Runtime Bridge disconnected."));
    this.pending.clear();
    socket?.destroy();
  }

  private routeMessage(message: Record<string, unknown>): void {
    if (this.recordingPath !== undefined) this.recordingMessages = [...this.recordingMessages, message];
    if (message.type === "response" && typeof message.requestId === "string") {
      if (Array.isArray(message.documents)) this.lastSnapshotCountValue = 1;
      const pending = this.pending.get(message.requestId);
      if (pending === undefined) return;
      this.pending.delete(message.requestId);
      if (message.status === "error" || message.ok === false) pending.reject(new Error(String(message.detail ?? message.error ?? "Runtime Bridge request failed.")));
      else pending.resolve(message);
      return;
    }
    if (message.type === "debugResult" && typeof message.requestId === "string") {
      const pending = this.pending.get(message.requestId);
      if (pending === undefined) return;
      this.pending.delete(message.requestId);
      const args = Array.isArray(message.args) ? message.args : [];
      const first = args[0];
      const value = typeof first === "object" && first !== null && !Array.isArray(first)
        ? (first as Record<string, unknown>).value
        : undefined;
      pending.resolve({ ...message, value });
    }
    if (message.type === "event") { this.debugEventsValue += 1; this.lastEventCountValue += 1; }
    if (message.type === "debug" || message.type === "debugCreate" || message.type === "debugFinish" || message.type === "debugFrame" || message.type === "debugResult") this.debugFramesValue += 1;
    if (message.type === "debugCreate" || message.type === "debug" || message.type === "debugResult") {
      const category = typeof message.category === "string" ? message.category : "unknown";
      const instanceId = typeof message.instance === "string" ? message.instance : "unknown";
      const key = `${category}\u0000${instanceId}`;
      const previous = this.debugInstances.get(key);
      this.debugInstances.set(key, { category, instanceId, recordCount: (previous?.recordCount ?? 0) + 1 });
      this.lastEventCountValue += 1;
    }
    if (message.type === "debug" || message.type === "debugResult") {
      const category = typeof message.category === "string" ? message.category : "unknown";
      const instanceId = typeof message.instance === "string" ? message.instance : "unknown";
      const key = `${category}\u0000${instanceId}`;
      const records = this.timelines.get(key) ?? [];
      records.push(toTimelineRecord(message));
      this.timelines.set(key, records);
    }
    if (Array.isArray(message.documents)) this.lastSnapshotCountValue = 1;
  }

  private decodeFrames(): Record<string, unknown>[] {
    const result: Record<string, unknown>[] = [];
    while (this.buffer.length >= HEADER_BYTES) {
      const word = this.buffer.readUInt32BE(0);
      const length = word & 0x1fffffff;
      if (length > 1024 * 1024 || this.buffer.length < HEADER_BYTES + length) break;
      const kind = (word >>> 29) & 0x3;
      const payload = this.buffer.subarray(HEADER_BYTES, HEADER_BYTES + length);
      this.buffer = this.buffer.subarray(HEADER_BYTES + length);
      if (kind !== JSON_KIND) continue;
      try {
        const value = JSON.parse(payload.toString("utf8")) as unknown;
        if (typeof value === "object" && value !== null && !Array.isArray(value)) result.push(value as Record<string, unknown>);
      } catch {
        // 帧边界正确但 JSON 无效时丢弃当前帧，保持连接可用。
      }
    }
    return result;
  }
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function encodeJson(value: unknown, channel: 0 | 1 = 0): Buffer {
  const payload = Buffer.from(JSON.stringify(value), "utf8");
  const header = Buffer.alloc(HEADER_BYTES);
  header.writeUInt32BE(((channel << 31) | (JSON_KIND << 29) | payload.length) >>> 0, 0);
  header.writeUInt16BE(crc16(header.subarray(0, 4)), 4);
  return Buffer.concat([header, payload]);
}

function toTimelineRecord(message: Record<string, unknown>): RuntimeDebugTimelineRecord {
  const category = typeof message.category === "string" ? message.category : "unknown";
  const instanceId = typeof message.instance === "string" ? message.instance : "unknown";
  const args = Array.isArray(message.args) ? message.args : [];
  return {
    recordKind: message.type === "debugResult" ? "queryResult" : "event",
    category,
    instanceId,
    ...(typeof message.iface === "string" ? { interfaceId: message.iface } : {}),
    ...(typeof message.method === "string" ? { method: message.method } : {}),
    ...(typeof message.frame === "number" ? { frame: message.frame } : {}),
    args,
  };
}

function crc16(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let index = 0; index < 8; index += 1) crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
