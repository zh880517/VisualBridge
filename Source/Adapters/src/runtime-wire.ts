import { createHash } from "node:crypto";
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { parseSourcePath } from "@visualbridge/kernel-v2";

export class RuntimeFailure extends Error {
  public constructor(public readonly code: string, detail = code) {
    super(detail === code ? code : code + ": " + detail);
  }
}

export type RuntimeMessage = Record<string, unknown>;
export interface RuntimeInstance {
  readonly instanceId: string;
  readonly kind: "player" | "editor-play";
  readonly tcpPort: number;
  readonly token: string;
  readonly pid: number;
  readonly generation: number;
  readonly startedAt: string;
  readonly capabilities: readonly string[];
  readonly staleReason?: "runtime.staleRecord" | "runtime.deadPid";
}

export interface RuntimeWelcome {
  readonly type: "welcome";
  readonly endpointId: string;
  readonly protocolVersion: 4;
  readonly connectType: "editor-player" | "player";
  readonly sessionId: string;
  readonly bootId: string;
  readonly resumed: boolean;
  readonly contractHash: string;
  readonly generation: number;
  readonly payloads: readonly string[];
  readonly debugEnabled: boolean;
  readonly startedAt: string;
}

const identifier = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value);
const positive = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const date = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value));
const object = (value: unknown): value is RuntimeMessage => value !== null && typeof value === "object" && !Array.isArray(value);
const knownCapabilities = new Set(["snapshot", "lease", "events", "sources"]);
export function parseRuntimeInstance(value: unknown): RuntimeInstance | undefined {
  if (!object(value) || value.formatVersion !== 1 || value.coreVersion !== 1 || value.protocolVersion !== 4
    || Object.keys(value).length !== 11 || (value.kind !== "editor-play" && value.kind !== "player")
    || typeof value.instanceId !== "string" || !/^(editor|player)-[0-9]+$/.test(value.instanceId)
    || !positive(value.pid) || !positive(value.tcpPort) || value.tcpPort > 65535 || !positive(value.generation)
    || !date(value.startedAt) || typeof value.token !== "string" || !/^([0-9a-f]{48,64})?$/.test(value.token)
    || (value.kind === "editor-play" && !value.token) || !Array.isArray(value.capabilities) || !value.capabilities.length
    || !value.capabilities.every(item => knownCapabilities.has(item)) || new Set(value.capabilities).size !== value.capabilities.length) return;
  const { instanceId, kind, tcpPort, token, pid, generation, startedAt, capabilities } = value;
  return { instanceId, kind, tcpPort, token, pid, generation, startedAt, capabilities };
}

function living(pid: number): boolean {
  try { process.kill(pid, 0); return true; }
  catch (error) { return (error as NodeJS.ErrnoException).code === "EPERM"; }
}

export async function discoverRuntimes(directory = process.env.VISUALBRIDGE_RUNTIME_DIR ?? path.join(tmpdir(), "visualbridge-runtime")): Promise<RuntimeInstance[]> {
  const files = await readdir(directory, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return [];
  });
  const instances: RuntimeInstance[] = [];
  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith(".json")) continue;
    const record = path.join(directory, file.name);
    try {
      const info = await stat(record);
      if (info.size > 65536) continue;
      const instance = parseRuntimeInstance(JSON.parse(await readFile(record, "utf8")));
      if (!instance) continue;
      const staleReason = Date.now() - info.mtimeMs > 5000 ? "runtime.staleRecord" : !living(instance.pid) ? "runtime.deadPid" : undefined;
      instances.push(staleReason ? { ...instance, staleReason } : instance);
    } catch {
      // Unity 正在轮换发现记录时，其他实例仍可枚举。
    }
  }
  return instances.sort((a, b) => a.instanceId.localeCompare(b.instanceId));
}

export function parseWelcome(message: RuntimeMessage): RuntimeWelcome {
  if (message.type !== "welcome" || message.protocolVersion !== 4 || !identifier(message.endpointId)
    || !identifier(message.bootId) || message.sessionId !== message.endpointId + "#" + message.bootId
    || typeof message.resumed !== "boolean" || !positive(message.generation) || typeof message.debugEnabled !== "boolean"
    || (message.connectType !== "editor-player" && message.connectType !== "player")
    || !Array.isArray(message.payloads) || message.payloads.length !== 1 || message.payloads[0] !== "json"
    || typeof message.contractHash !== "string" || !/^([0-9a-f]{16})?$/.test(message.contractHash)
    || Object.keys(message).length !== 12 || !date(message.startedAt)) throw new RuntimeFailure("runtime.invalidMessage", "Runtime welcome 无效");
  return message as unknown as RuntimeWelcome;
}

export type RuntimeDocument = {
  readonly documentTypeId: string;
  readonly documentId: string;
  readonly kind: string;
  readonly data: Record<string, unknown>;
};
export type RuntimeSource = {
  readonly documentTypeId: string;
  readonly documentId: string;
  readonly sourcePath: string;
  readonly sourceSha256: string;
};

export function snapshotDocuments(input: unknown): RuntimeDocument[] {
  if (!Array.isArray(input) || !input.every(item => object(item) && identifier(item.documentTypeId) && identifier(item.documentId)
    && typeof item.kind === "string" && /^visualbridge\.(graph|entity|structured|table)\.compiled$/.test(item.kind)
    && object(item.data) && Object.keys(item).length === 4)) throw new RuntimeFailure("runtime.invalidMessage", "无效的运行时快照");
  return input;
}

export function sourceMappings(input: unknown): RuntimeSource[] {
  if (!Array.isArray(input) || !input.every(item => object(item) && identifier(item.documentTypeId) && identifier(item.documentId)
    && typeof item.sourcePath === "string" && item.sourcePath !== "." && !item.sourcePath.includes(":") && parseSourcePath(item.sourcePath).ok
    && typeof item.sourceSha256 === "string" && /^[0-9a-f]{64}$/.test(item.sourceSha256)
    && Object.keys(item).length === 4)) throw new RuntimeFailure("runtime.invalidMessage", "无效的运行时源映射");
  return input;
}

export type CheckedSource = RuntimeSource & { readonly drift: boolean | "unknown" };
export async function checkRuntimeDrift(sources: readonly RuntimeSource[], projectRoots: readonly string[]): Promise<CheckedSource[]> {
  const result: CheckedSource[] = [];
  const roots = new Set(await Promise.all(projectRoots.map(root => realpath(root))));
  for (const source of sources) {
    const matches: string[] = [];
    for (const root of roots) {
      const file = path.resolve(root, source.sourcePath);
      const actual = await realpath(file).catch(() => undefined);
      if (actual && path.relative(root, actual).replaceAll(path.sep, "/") === source.sourcePath) matches.push(actual);
    }
    const bytes = matches.length === 1 ? await readFile(matches[0]!).catch(() => undefined) : undefined;
    const drift = bytes ? createHash("sha256").update(bytes).digest("hex") !== source.sourceSha256 : "unknown";
    result.push({ ...source, drift });
  }
  return result;
}

const maxPayload = 1024 * 1024;
function headerChecksum(header: Buffer): number {
  let checksum = 65535;
  for (const byte of header.subarray(0, 4)) {
    checksum ^= byte << 8;
    for (let i = 0; i < 8; i++) checksum = ((checksum << 1) ^ ((checksum & 32768) ? 0x1021 : 0)) & 65535;
  }
  return checksum;
}

export type RuntimeFrame = { readonly channel: 0 | 1; readonly bytes: Buffer; readonly payloadKind: number };
export function encodeRuntimeFrame(value: RuntimeMessage, channel: 0 | 1 = 0): Buffer {
  const data = Buffer.from(JSON.stringify(value));
  if (data.length > maxPayload) throw new RuntimeFailure("runtime.invalidMessage", "超出消息长度限制");
  const header = Buffer.alloc(6);
  header.writeUInt32BE((channel === 0 ? 0x20000000 : 0xa0000000) + data.length);
  header.writeUInt16BE(headerChecksum(header), 4);
  return Buffer.concat([header, data]);
}

export function decodeRuntimeMessage(frame: RuntimeFrame): RuntimeMessage {
  if (frame.payloadKind !== 1) throw new RuntimeFailure("runtime.invalidMessage", "未协商的载荷类型");
  const data: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(frame.bytes.subarray(6)));
  if (!object(data) || typeof data.type !== "string") throw new RuntimeFailure("runtime.invalidMessage");
  return data;
}

// 每条 TCP 连接独占一个解码器。校验帧头后才使用长度分配载荷。
export class RuntimeFrames {
  private bytes: Buffer = Buffer.alloc(6);
  private offset = 0;

  public get incomplete(): boolean { return this.offset !== 0; }
  public *read(chunk: Buffer): Generator<RuntimeFrame> {
    let start = 0;
    while (start < chunk.length) {
      const size = Math.min(this.bytes.length - this.offset, chunk.length - start);
      chunk.copy(this.bytes, this.offset, start, start + size);
      start += size;
      this.offset += size;
      if (this.offset !== this.bytes.length) continue;
      const word = this.bytes.readUInt32BE();
      const channel = (word >>> 31) as 0 | 1;
      const payloadKind = word >>> 29 & 3;
      if (this.offset === 6) {
        const length = word & 0x1fffffff;
        if (headerChecksum(this.bytes) !== this.bytes.readUInt16BE(4) || length === 0 || length > maxPayload || payloadKind > 1)
          throw new RuntimeFailure("runtime.invalidMessage", "帧头校验失败");
        const frame = Buffer.allocUnsafe(6 + length);
        this.bytes.copy(frame);
        this.bytes = frame;
      } else {
        const bytes = this.bytes;
        this.bytes = Buffer.alloc(6);
        this.offset = 0;
        yield { channel, bytes, payloadKind };
      }
    }
  }
}
