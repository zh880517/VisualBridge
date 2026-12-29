import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";

const PROTOCOL_VERSION = 4;
const FRAME_HEADER_BYTES = 6;
const MAX_PAYLOAD_BYTES = 1024 * 1024;
const DISCOVERY_DIRECTORY = "visualbridge-bridge";

export interface EditorBridgeState {
  readonly discoveryDirectory: string;
  readonly recordPath: string;
  readonly windowId: string;
  readonly role: "vscode";
  readonly sessionId: string;
  readonly bootId: string;
  readonly contractHash: string;
  readonly tcpPort: number;
  readonly token: string;
  readonly generation: number;
  readonly projectRoots: readonly string[];
}

export class V2EditorBridgeServer implements vscode.Disposable {
  private readonly server = net.createServer((socket) => this.accept(socket));
  private readonly bootId = randomUUID();
  private readonly windowId = randomUUID();
  private readonly token = randomBytes(24).toString("hex");
  private readonly sessionId = `vscode-${process.pid}#${this.bootId}`;
  private readonly discoveryDirectory = path.join(os.tmpdir(), DISCOVERY_DIRECTORY);
  private readonly recordPath = path.join(this.discoveryDirectory, `${this.windowId}.json`);
  private port = 0;
  private generation = 1;
  private projectRoots: readonly string[] = [];
  private heartbeat: NodeJS.Timeout | undefined;
  private closed = false;

  public async start(): Promise<void> {
    const projectFiles = await vscode.workspace.findFiles("**/VisualBridge.vbproject", "**/node_modules/**");
    this.projectRoots = projectFiles.map((uri) => path.dirname(uri.fsPath).replaceAll("\\", "/"));
    await mkdir(this.discoveryDirectory, { recursive: true });
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(0, "127.0.0.1", () => {
        this.port = (this.server.address() as net.AddressInfo).port;
        resolve();
      });
    });
    await this.publishDiscovery();
    this.heartbeat = setInterval(() => { void this.publishDiscovery().catch(() => undefined); }, 1_000);
  }

  public get state(): EditorBridgeState {
    return {
      discoveryDirectory: this.discoveryDirectory,
      recordPath: this.recordPath,
      windowId: this.windowId,
      role: "vscode",
      sessionId: this.sessionId,
      bootId: this.bootId,
      contractHash: "",
      tcpPort: this.port,
      token: this.token,
      generation: this.generation,
      projectRoots: this.projectRoots,
    };
  }

  public dispose(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.heartbeat !== undefined) clearInterval(this.heartbeat);
    this.server.close();
  }

  private async accept(socket: net.Socket): Promise<void> {
    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= FRAME_HEADER_BYTES) {
        const word = buffer.readUInt32BE(0);
        const payloadLength = word & 0x1fffffff;
        if (payloadLength > MAX_PAYLOAD_BYTES || buffer.length < FRAME_HEADER_BYTES + payloadLength) return;
        const payload = buffer.subarray(FRAME_HEADER_BYTES, FRAME_HEADER_BYTES + payloadLength);
        buffer = buffer.subarray(FRAME_HEADER_BYTES + payloadLength);
        if (((word >>> 29) & 0x3) !== 1) continue;
        try {
          void this.handleMessage(socket, JSON.parse(payload.toString("utf8")) as Record<string, unknown>)
            .catch(() => socket.destroy());
        } catch {
          socket.destroy();
        }
      }
    });
    socket.on("error", () => socket.destroy());
  }

  private async handleMessage(socket: net.Socket, message: Record<string, unknown>): Promise<void> {
    this.trace(`[v2-editor-bridge] ${String(message.type ?? "unknown")}`);
    if (message.type === "hello") {
      if (message.protocolVersion !== PROTOCOL_VERSION || message.role !== "editor" || message.token !== this.token) {
        socket.end(encodeJson({ type: "error", code: "runtime.invalidToken" }));
        return;
      }
      this.generation += 1;
      socket.write(encodeJson({
        type: "welcome",
        protocolVersion: PROTOCOL_VERSION,
        endpointId: `vscode-${process.pid}`,
        sessionId: this.sessionId,
        resumed: false,
        connectType: "editor",
        generation: this.generation,
        bootId: this.bootId,
        contractHash: "",
        payloads: ["json"],
        debugEnabled: true,
        startedAt: new Date().toISOString().replace(/\.\d{3}Z$/u, "Z"),
      }));
      return;
    }
    if (message.type === "open" || message.type === "reveal") {
      const requestId = String(message.requestId ?? "request");
      if (message.type === "open" && typeof message.documentPath === "string") {
        const uri = this.resolveDocumentUri(message.documentPath);
        if (uri === undefined) {
          socket.write(encodeJson({ type: "response", requestId, status: "error", error: "bridge.documentUnresolved" }));
          return;
        }
        await vscode.commands.executeCommand("visualbridge.openDocument", uri);
      }
      socket.write(encodeJson({ type: "response", requestId, status: "ok" }));
    }
  }

  private resolveDocumentUri(documentPath: string): vscode.Uri | undefined {
    if (path.isAbsolute(documentPath)) return vscode.Uri.file(documentPath);
    for (const root of this.projectRoots) {
      const candidate = path.join(root, documentPath);
      if (existsSync(candidate)) return vscode.Uri.file(candidate);
    }
    return undefined;
  }

  private async publishDiscovery(): Promise<void> {
    const temporary = `${this.recordPath}.${process.pid}.tmp`;
    await writeFile(temporary, `${JSON.stringify({ formatVersion: 2, protocolVersion: PROTOCOL_VERSION, role: "vscode", tcpPort: this.port, token: this.token, pid: process.pid, generation: this.generation, windowId: this.windowId, projectRoots: this.state.projectRoots })}\n`, "utf8");
    await rename(temporary, this.recordPath);
  }

  private trace(message: string): void {
    if (process.env.VISUALBRIDGE_BRIDGE_TRACE === undefined) return;
    try { appendFileSync(process.env.VISUALBRIDGE_BRIDGE_TRACE, `${new Date().toISOString()} ${message}\n`, "utf8"); } catch { /* 诊断输出不得影响桥接。 */ }
  }
}

function encodeJson(value: unknown): Buffer {
  const payload = Buffer.from(JSON.stringify(value), "utf8");
  const header = Buffer.alloc(FRAME_HEADER_BYTES);
  header.writeUInt32BE((1 << 29) | payload.length, 0);
  header.writeUInt16BE(crc16(header.subarray(0, 4)), 4);
  return Buffer.concat([header, payload]);
}

function crc16(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (const byte of bytes) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
