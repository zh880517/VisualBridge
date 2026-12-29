import { open, readFile, stat, type FileHandle } from "node:fs/promises";
import { crc32, deflate, inflateSync } from "node:zlib";
import { promisify } from "node:util";
import { RuntimeFrames, decodeRuntimeMessage, type RuntimeFrame, type RuntimeWelcome } from "@visualbridge/adapters-v2";
import { RuntimeTimeline, type DebugContracts } from "./runtime-timeline.js";

const compress = promisify(deflate);
const blockSize = 65536;
const maxBlockSize = blockSize + 1024 * 1024 + 6;
const maxWire = 64 * 1024 * 1024;
const maxRecords = 200_000;
const json = (object: object) => Buffer.from(JSON.stringify(object));

interface RecordingHeader {
  recordVersion: number;
  protocolVersion: number;
  contractSchemaVersion: number;
  contractHash: string;
  sessionId: string;
  endpointId: string;
  bootId: string;
  connectType: "editor" | "editor-player" | "player";
  startedAt: string;
  contracts: DebugContracts | null;
}

export interface RuntimeRecordingFooter {
  records: number;
  wireBytes: number;
  droppedRecords: number;
  droppedBytes: number;
  endedAt: string;
  endedReason: "disconnect" | "sizeLimit";
}

async function writeBlock(handle: FileHandle, type: 0 | 1 | 2, bytes: Buffer) {
  if (bytes.length > maxBlockSize) throw new Error("recording.tooLarge");
  const compressed = await compress(bytes);
  const header = Buffer.alloc(9);
  header[0] = type;
  header.writeUInt32BE(compressed.length, 1);
  header.writeUInt32BE(crc32(bytes), 5);
  await handle.writeFile(Buffer.concat([header, compressed]));
  await handle.sync();
}

export class RuntimeRecording {
  private frames: Buffer[] = [];
  private size = 0;
  private queued = 0;
  private pending = Promise.resolve();
  private failure: Error | undefined;
  private records = 0;
  private wireBytes = 0;
  private droppedRecords = 0;
  private droppedBytes = 0;
  private finalizing: Promise<RuntimeRecordingFooter> | undefined;

  private constructor(private readonly handle: FileHandle) {}

  public static async start(file: string, welcome: RuntimeWelcome, contracts: DebugContracts | null) {
    const header: RecordingHeader = {
      recordVersion: 1, protocolVersion: welcome.protocolVersion, contractSchemaVersion: 2,
      contractHash: welcome.contractHash, sessionId: welcome.sessionId, endpointId: welcome.endpointId,
      bootId: welcome.bootId, connectType: welcome.connectType, startedAt: new Date().toISOString(), contracts,
    };
    const handle = await open(file, "wx");
    try {
      await writeBlock(handle, 0, json(header));
      return new RuntimeRecording(handle);
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  // 只缓存原始入站帧，不把解析、压缩或磁盘等待串入 socket 接收回调。
  public add(frame: RuntimeFrame): boolean {
    if (frame.channel !== 1 || this.finalizing) return false;
    try {
      const message = decodeRuntimeMessage(frame);
      if (["response", "dropped"].includes(String(message.type))) return false;
    } catch {
      this.droppedRecords++;
      this.droppedBytes += frame.bytes.length;
      return false;
    }
    if (this.failure || this.records + this.frames.length >= maxRecords || this.wireBytes + frame.bytes.length > maxWire) {
      this.droppedRecords++;
      this.droppedBytes += frame.bytes.length;
      return false;
    }
    this.frames.push(frame.bytes);
    this.wireBytes += frame.bytes.length;
    this.size += frame.bytes.length;
    if (this.size >= blockSize) this.flush();
    return true;
  }

  private flush() {
    if (!this.frames.length) return;
    const frames = this.frames;
    this.frames = [];
    const size = this.size;
    this.size = 0;
    if (this.queued >= 16) {
      this.droppedRecords += frames.length;
      this.droppedBytes += size;
      return;
    }
    this.queued++;
    this.records += frames.length;
    this.pending = this.pending.then(async () => {
      if (!this.failure) await writeBlock(this.handle, 1, Buffer.concat(frames));
    }).catch(error => { this.failure = error; }).finally(() => { this.queued--; });
  }

  public stop(reason: RuntimeRecordingFooter["endedReason"] = "disconnect"): Promise<RuntimeRecordingFooter> {
    this.finalizing ??= this.finish(reason);
    return this.finalizing;
  }

  private async finish(endedReason: RuntimeRecordingFooter["endedReason"]) {
    this.flush();
    try {
      await this.pending;
      if (this.failure) throw this.failure;
      const footer = {
        records: this.records, wireBytes: this.wireBytes, droppedRecords: this.droppedRecords, droppedBytes: this.droppedBytes,
        endedAt: new Date().toISOString(), endedReason,
      };
      await writeBlock(this.handle, 2, json(footer));
      return footer;
    } finally {
      await this.handle.close();
    }
  }
}

function readHeader(bytes: Buffer): RecordingHeader {
  const header = JSON.parse(bytes.toString("utf8")) as RecordingHeader;
  if (header.recordVersion !== 1) throw new Error("recording.unsupportedVersion");
  if (header.protocolVersion !== 4 || header.contractSchemaVersion !== 2
    || !["editor", "editor-player", "player"].includes(header.connectType)
    || ![header.contractHash, header.sessionId, header.endpointId, header.bootId, header.startedAt].every(item => typeof item === "string")
    || (header.contracts !== null && (!Array.isArray(header.contracts.methods)
      || header.contracts.methods.some(method => !Array.isArray(method.parameters))))) throw new Error("recording.invalidHeader");
  return header;
}

export async function readRecording(file: string) {
  if ((await stat(file)).size > 128 * 1024 * 1024) throw new Error("recording.tooLarge");
  const bytes = await readFile(file);
  let count = 0;
  let wireSize = 0;
  let damaged = 0;
  let timeline: RuntimeTimeline | undefined;
  let header: RecordingHeader | undefined;
  let footer: RuntimeRecordingFooter | undefined;
  let offset = 0;
  while (offset + 9 <= bytes.length) {
    const type = bytes[offset];
    const length = bytes.readUInt32BE(offset + 1);
    const checksum = bytes.readUInt32BE(offset + 5);
    offset += 9;
    if (!length || length > maxBlockSize + blockSize || offset + length > bytes.length) {
      damaged++;
      break;
    }
    const compressed = bytes.subarray(offset, offset + length);
    offset += length;
    let payload: Buffer;
    try {
      payload = inflateSync(compressed, { maxOutputLength: maxBlockSize });
      if (crc32(payload) !== checksum) throw new Error("recording.corruptBlock");
    } catch {
      if (!header) throw new Error("recording.invalidHeader");
      damaged++;
      continue;
    }
    if (!header) {
      if (type !== 0) throw new Error("recording.invalidHeader");
      header = readHeader(payload);
      timeline = new RuntimeTimeline(header.contracts, true);
    } else if (type === 2) {
      footer = JSON.parse(payload.toString("utf8"));
      if (!footer || !["disconnect", "sizeLimit"].includes(footer.endedReason)
        || ![footer.records, footer.wireBytes, footer.droppedRecords, footer.droppedBytes].every(value => Number.isSafeInteger(value) && value >= 0)
        || typeof footer.endedAt !== "string" || offset !== bytes.length) throw new Error("recording.invalidFooter");
      break;
    } else if (type === 1) {
      wireSize += payload.length;
      if (wireSize > maxWire) throw new Error("recording.tooLarge");
      // 块内损坏的帧头不可用于定位下一帧，只能跳到下一个压缩块。
      const decoder = new RuntimeFrames();
      try {
        for (const frame of decoder.read(payload)) {
          if (++count > maxRecords) throw new Error("recording.tooLarge");
          if (frame.channel === 1) timeline!.accept(frame);
        }
        if (decoder.incomplete) damaged++;
      } catch (error) {
        if (count > maxRecords) throw error;
        damaged++;
      }
    } else throw new Error("recording.invalidHeader");
  }
  if (!header || !timeline) throw new Error("recording.invalidHeader");
  if (footer && !damaged && (count !== footer.records || wireSize > footer.wireBytes)) throw new Error("recording.invalidFooter");
  timeline.finish();
  return { timeline, header, footer, records: count, damaged, partial: !footer || damaged > 0 || footer.droppedRecords > 0 };
}
