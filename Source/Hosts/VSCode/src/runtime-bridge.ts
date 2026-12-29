import { EventEmitter } from "node:events";
import {
  RuntimeConnection, RuntimeFailure, discoverRuntimes, snapshotDocuments, sourceMappings,
  type RuntimeInstance, type RuntimeFrame, type RuntimeWelcome, type RuntimeDocument,
} from "@visualbridge/adapters-v2";
import { RuntimeRecording, readRecording } from "./runtime-recording.js";
import { RuntimeTimeline, type DebugContracts, type DebugQuery } from "./runtime-timeline.js";

export type { RuntimeInstance, RuntimeWelcome as RuntimeBridgeWelcome } from "@visualbridge/adapters-v2";
export type { RuntimeRecordingFooter } from "./runtime-recording.js";
export type { RuntimeDebugTimelineRecord } from "./runtime-timeline.js";

const detail = (error: unknown) => error instanceof Error ? error.message : String(error);

export class V2RuntimeBridgeService {
  private connection: RuntimeConnection | undefined;
  private sdk: DebugContracts | null = null;
  private live = new RuntimeTimeline();
  private playback: Awaited<ReturnType<typeof readRecording>> | undefined;
  private recording: RuntimeRecording | undefined;
  private opening = false;
  private error: string | undefined;
  private snapshots = 0;
  private changes = 0;
  private readonly bus = new EventEmitter();
  private leaseOwner: RuntimeConnection | undefined;
  private nextTransportId = 0;

  public setContracts(contracts: DebugContracts | null) { this.sdk = contracts; }
  public get view() { return this.playback?.timeline ?? this.live; }
  public get leaseHeld() { return !!this.connection && this.leaseOwner === this.connection; }
  public get connected() { return !!this.connection?.welcome; }
  public get recordingActive() { return !!this.recording; }
  public get replay() {
    if (!this.playback) return;
    const { records, damaged, partial, header, footer } = this.playback;
    return { records, damaged, partial, startedAt: header.startedAt, endpointId: header.endpointId, footer };
  }
  public get state() {
    const welcome = this.connection?.welcome;
    return {
      connected: this.connected, instanceId: welcome?.endpointId, kind: welcome?.connectType,
      sessionId: welcome?.sessionId, generation: welcome?.generation, tcpPort: this.connection?.target.tcpPort,
      transportId: this.nextTransportId, leaseHeld: this.leaseHeld, debugEnabled: welcome?.debugEnabled,
      debugFrames: this.live.frames, debugEnvelopes: this.live.data + this.live.control,
      debugControlFrames: this.live.control, debugDataFrames: this.live.data, debugStoredRecords: this.live.stored,
      debugRejectedFrames: this.live.rejected, debugInstances: this.live.instances.length, frame: this.live.frame,
      lastSnapshotCount: this.snapshots, lastEventCount: this.changes,
      instances: this.live.instances, error: this.error,
    };
  }

  public onChange(listener: () => void) {
    this.bus.on("change", listener);
    return { dispose: () => { this.bus.off("change", listener); } };
  }

  public onArtifactsChanged(listener: (documents: readonly RuntimeDocument[]) => void) {
    this.bus.on("artifacts", listener);
    return { dispose: () => { this.bus.off("artifacts", listener); } };
  }

  public enumerateInstances(directory = process.env.VISUALBRIDGE_TEST_RUNTIME_DIR) {
    return discoverRuntimes(directory);
  }

  public async connect(instance: RuntimeInstance, timeout = 5000): Promise<RuntimeWelcome> {
    if (instance.staleReason) throw new RuntimeFailure("runtime.staleInstance", instance.staleReason);
    const target = this.connection?.target;
    if (this.connection && target?.instanceId === instance.instanceId && target.generation === instance.generation
      && target.tcpPort === instance.tcpPort && target.token === instance.token) return this.connection.ready;
    if (this.leaseHeld) throw new RuntimeFailure("runtime.leaseDenied", "调试期间不能切换实例");
    this.disconnect();
    this.error = undefined;
    this.live = new RuntimeTimeline(this.sdk);
    this.changes = 0;
    this.snapshots = 0;
    this.nextTransportId++;
    const client: RuntimeConnection = new RuntimeConnection(instance, {
      debugFrame: frame => this.onDebug(frame),
      artifactsChanged: documents => {
        this.changes++;
        this.bus.emit("artifacts", documents);
        this.bus.emit("change");
      },
      closed: reason => {
        if (this.connection === client) this.disconnect(reason);
      },
    }, timeout, this.sdk?.contractHash);
    this.connection = client;
    const welcome = await client.ready;
    this.bus.emit("change");
    return welcome;
  }

  public async probe(input: { host?: string; portRangeStart: number; portRangeEnd: number; token?: string }) {
    // 只尝试已发布的本机端点。探测观察者不得抢占当前面板连接。
    if (input.host !== "127.0.0.1" && input.host !== "localhost" && input.host !== undefined)
      throw new RuntimeFailure("runtime.noEndpoint");
    const candidates = (await this.enumerateInstances()).filter(entry => !entry.staleReason && entry.tcpPort >= input.portRangeStart
      && entry.tcpPort <= input.portRangeEnd && (input.token === undefined || input.token === entry.token));
    const target = candidates.find(entry => entry.instanceId === this.state.instanceId) ?? candidates[0];
    if (!target) throw new RuntimeFailure("runtime.noEndpoint");
    const welcome = await this.connect(target);
    return { ...welcome, kind: welcome.connectType, instanceId: welcome.endpointId, port: target.tcpPort };
  }

  private get client(): RuntimeConnection {
    if (!this.connection?.welcome) throw new RuntimeFailure("local.notConnected");
    return this.connection;
  }

  public async acquireLease() {
    const client = this.client;
    const response = await client.request("acquireLease");
    if (this.connection !== client) throw new RuntimeFailure("runtime.connectionClosed");
    this.leaseOwner = client;
    return response;
  }

  public async releaseLease() {
    const client = this.client;
    const response = await client.request("releaseLease");
    if (this.leaseOwner === client) this.leaseOwner = undefined;
    return response;
  }

  public async snapshot(documentTypeIds?: readonly string[]) {
    const response = await this.client.request("getSnapshot", documentTypeIds ? { documentTypeIds } : {});
    this.snapshots++;
    return snapshotDocuments(response.documents);
  }

  public async sources() { return sourceMappings((await this.client.request("getDocumentSources")).sources); }

  private onDebug(frame: RuntimeFrame) {
    if (this.recording && !this.recording.add(frame)) this.finalize("sizeLimit");
    this.live.accept(frame);
    this.bus.emit("change");
  }

  public canQuery(key: string): boolean { return !this.playback && this.connected && this.live.owns(key); }

  public async query(input: DebugQuery) {
    if (!this.canQuery(input.key)) throw new RuntimeFailure("local.noOwner");
    const [category, instance] = input.key.split("\u0000");
    const description = this.live.contracts?.methods.find(method =>
      method.category === category && method.interfaceId === input.interfaceId && method.name === input.method);
    const methodId = input.methodId ?? description?.methodId;
    if (!methodId || !Number.isInteger(methodId) || methodId < 10 || methodId > 65535
      || (description && methodId !== description.methodId) || !input.method || !input.interfaceId)
      throw new RuntimeFailure("runtime.invalidArgument", "请输入契约中的查询方法或有效方法号");
    const live = this.live;
    const frame = live.frame;
    const result = await this.client.query({
      category, instance, iface: input.interfaceId, method: input.method, methodId, args: input.args ?? [],
    });
    const record = live.result(input, result, frame);
    this.bus.emit("change");
    return { ok: true, kind: record.recordKind, frame, value: record.args[0]?.value };
  }

  public async startRecording(file: string) {
    if (this.opening || this.recording) throw new Error("recording.alreadyActive");
    const client = this.client;
    this.opening = true;
    try {
      const writer = await RuntimeRecording.start(file, client.welcome!, this.live.contracts);
      if (client !== this.connection) {
        await writer.stop();
        throw new RuntimeFailure("runtime.connectionClosed");
      }
      this.recording = writer;
      this.closeRecording();
      return { active: true, origin: "runtime" };
    } finally {
      this.opening = false;
    }
  }

  public async stopRecording(reason: "disconnect" | "sizeLimit" = "disconnect") {
    const writer = this.recording;
    if (!writer) throw new Error("recording.notActive");
    this.recording = undefined;
    const footer = await writer.stop(reason);
    this.bus.emit("change");
    return { footer, state: { deliverable: footer.records > 0 } };
  }

  private finalize(reason: "disconnect" | "sizeLimit") {
    if (this.recording) void this.stopRecording(reason).catch(error => {
      this.error = detail(error);
      this.bus.emit("change");
    });
  }

  public async openRecording(file: string) {
    this.playback = await readRecording(file);
    this.bus.emit("change");
    return { ok: true };
  }

  public closeRecording() {
    this.playback = undefined;
    this.bus.emit("change");
  }

  public disconnect(reason?: Error) {
    const client = this.connection;
    this.connection = undefined;
    this.leaseOwner = undefined;
    this.live.finish();
    this.finalize("disconnect");
    this.error = reason?.message;
    client?.close();
    this.bus.emit("change");
  }

  public dispose() {
    this.disconnect();
    this.bus.removeAllListeners();
  }
}
