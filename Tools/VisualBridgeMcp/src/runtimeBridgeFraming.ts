/** Runtime Bridge 的 6 字节帧头与增量解码。与 VS Code 侧 framing.ts 保持逐字节一致。 */

export const RUNTIME_BRIDGE_FRAME_HEADER_BYTES = 6;
export const RUNTIME_BRIDGE_MAX_MESSAGE_BYTES = 1024 * 1024;
const MAX_PAYLOAD_LENGTH = 0x1fffffff;
const CRC16_POLYNOMIAL = 0x1021;
const CRC16_INITIAL = 0xffff;
const CHANNEL_SHIFT = 31;
const PAYLOAD_KIND_SHIFT = 29;
const PAYLOAD_LENGTH_MASK = 0x1fffffff;
const CRC16_TABLE = buildCrc16Table();

export enum RuntimeBridgeChannel {
  Control = 0,
  Debug = 1,
}

export enum RuntimeBridgePayloadKind {
  Binary = 0,
  Json = 1,
}

export interface RuntimeBridgeFrame {
  readonly channel: RuntimeBridgeChannel;
  readonly payloadKind: RuntimeBridgePayloadKind;
  readonly payload: Buffer;
}

export class RuntimeBridgeFrameError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "RuntimeBridgeFrameError";
  }
}

/** 编码完整帧。Runtime Bridge 的控制面 JSON 必须通过此函数发送。 */
export function encodeRuntimeBridgeFrame(
  channel: RuntimeBridgeChannel,
  payloadKind: RuntimeBridgePayloadKind,
  payload: Uint8Array,
): Buffer {
  validateChannel(channel);
  validatePayloadKind(payloadKind);
  if (payload.length > MAX_PAYLOAD_LENGTH || payload.length > RUNTIME_BRIDGE_MAX_MESSAGE_BYTES) {
    throw new RuntimeBridgeFrameError(`Payload length ${payload.length} exceeds the Runtime Bridge message limit.`);
  }

  const word = ((channel << CHANNEL_SHIFT) | (payloadKind << PAYLOAD_KIND_SHIFT) | payload.length) >>> 0;
  const header = Buffer.allocUnsafe(RUNTIME_BRIDGE_FRAME_HEADER_BYTES);
  header.writeUInt32BE(word, 0);
  header.writeUInt16BE(crc16CcittFalse(header.subarray(0, 4)), 4);
  return Buffer.concat([header, Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength)]);
}

/** 增量解码任意 TCP 分包，帧头或长度错误时锁定为失败状态。 */
export class RuntimeBridgeFrameDecoder {
  private buffer = Buffer.alloc(0);
  private failure: RuntimeBridgeFrameError | undefined;

  public push(chunk: Uint8Array): RuntimeBridgeFrame[] {
    if (this.failure !== undefined) throw this.failure;
    if (chunk.length > 0) {
      this.buffer = this.buffer.length === 0 ? Buffer.from(chunk) : Buffer.concat([this.buffer, Buffer.from(chunk)]);
    }

    const frames: RuntimeBridgeFrame[] = [];
    let offset = 0;
    try {
      while (this.buffer.length - offset >= RUNTIME_BRIDGE_FRAME_HEADER_BYTES) {
        const header = this.buffer.subarray(offset, offset + RUNTIME_BRIDGE_FRAME_HEADER_BYTES);
        const expected = header.readUInt16BE(4);
        const actual = crc16CcittFalse(header.subarray(0, 4));
        if (expected !== actual) {
          throw new RuntimeBridgeFrameError(`Frame header CRC mismatch: expected 0x${expected.toString(16)}, computed 0x${actual.toString(16)}.`);
        }

        const word = header.readUInt32BE(0);
        const channel = word >>> CHANNEL_SHIFT;
        const payloadKind = (word >>> PAYLOAD_KIND_SHIFT) & 0x3;
        const payloadLength = word & PAYLOAD_LENGTH_MASK;
        validateChannel(channel);
        validatePayloadKind(payloadKind);
        if (payloadLength > RUNTIME_BRIDGE_MAX_MESSAGE_BYTES) {
          throw new RuntimeBridgeFrameError(`Payload length ${payloadLength} exceeds the Runtime Bridge message limit.`);
        }

        const frameEnd = offset + RUNTIME_BRIDGE_FRAME_HEADER_BYTES + payloadLength;
        if (this.buffer.length < frameEnd) break;
        frames.push({
          channel,
          payloadKind,
          payload: Buffer.from(this.buffer.subarray(offset + RUNTIME_BRIDGE_FRAME_HEADER_BYTES, frameEnd)),
        });
        offset = frameEnd;
      }
    } catch (errorValue) {
      this.failure = errorValue instanceof RuntimeBridgeFrameError
        ? errorValue
        : new RuntimeBridgeFrameError(String(errorValue));
      throw this.failure;
    } finally {
      this.buffer = offset === 0 ? this.buffer : Buffer.from(this.buffer.subarray(offset));
    }

    return frames;
  }

  public finish(): void {
    if (this.failure !== undefined) throw this.failure;
    if (this.buffer.length > 0) {
      this.failure = new RuntimeBridgeFrameError(
        `Connection closed with ${this.buffer.length} pending byte(s) of an incomplete frame.`,
      );
      throw this.failure;
    }
  }

  public reset(): void {
    this.buffer = Buffer.alloc(0);
    this.failure = undefined;
  }
}

function crc16CcittFalse(bytes: Uint8Array): number {
  let crc = CRC16_INITIAL;
  for (const byte of bytes) {
    crc = CRC16_TABLE[((crc >>> 8) ^ byte) & 0xff]! ^ ((crc << 8) & 0xffff);
  }
  return crc & 0xffff;
}

function validateChannel(value: number): asserts value is RuntimeBridgeChannel {
  if (value !== RuntimeBridgeChannel.Control && value !== RuntimeBridgeChannel.Debug) {
    throw new RuntimeBridgeFrameError(`Unknown Runtime Bridge channel ${value}.`);
  }
}

function validatePayloadKind(value: number): asserts value is RuntimeBridgePayloadKind {
  if (value !== RuntimeBridgePayloadKind.Binary && value !== RuntimeBridgePayloadKind.Json) {
    throw new RuntimeBridgeFrameError(`Unknown Runtime Bridge payload kind ${value}.`);
  }
}

function buildCrc16Table(): Uint16Array {
  const table = new Uint16Array(256);
  for (let index = 0; index < table.length; index++) {
    let value = index << 8;
    for (let bit = 0; bit < 8; bit++) {
      value = (value & 0x8000) !== 0 ? ((value << 1) ^ CRC16_POLYNOMIAL) & 0xffff : (value << 1) & 0xffff;
    }
    table[index] = value;
  }
  return table;
}
