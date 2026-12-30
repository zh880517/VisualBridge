import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import * as vscode from "vscode";
import { matchesReferencePath } from "./reference-path.js";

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

export class EditorBridgeServer implements vscode.Disposable {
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
  private startPromise: Promise<void> | undefined;

  public async start(): Promise<void> {
    if (this.startPromise !== undefined) return this.startPromise;
    this.startPromise = (async () => {
      const projectFiles = await vscode.workspace.findFiles("**/VisualBridge.vbproject", "**/{node_modules,Library,Temp,Logs}/**");
      this.projectRoots = projectFiles.map((uri) => {
        const markerRoot = path.dirname(uri.fsPath);
        return (path.basename(markerRoot).toLocaleLowerCase() === "config" ? path.dirname(markerRoot) : markerRoot).replaceAll("\\", "/");
      });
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
    })();
    return this.startPromise;
  }

  public async waitUntilReady(): Promise<void> { await this.start(); }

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
    const connection = { authenticated: false };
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
          void this.handleMessage(socket, JSON.parse(payload.toString("utf8")) as Record<string, unknown>, connection)
            .catch(() => socket.destroy());
        } catch {
          socket.destroy();
        }
      }
    });
    socket.on("error", () => socket.destroy());
  }

  private async handleMessage(socket: net.Socket, message: Record<string, unknown>, connection: { authenticated: boolean }): Promise<void> {
    this.trace(`[current-editor-bridge] ${String(message.type ?? "unknown")}`);
    if (message.type === "hello") {
      if (message.protocolVersion !== PROTOCOL_VERSION || message.role !== "editor" || message.token !== this.token) {
        socket.end(encodeJson({ type: "error", code: "runtime.invalidToken" }));
        return;
      }
      connection.authenticated = true;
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
    if (!connection.authenticated) {
      socket.end(encodeJson({ type: "error", code: "bridge.invalidMessage" }));
      return;
    }
    if (message.type === "open" || message.type === "reveal") {
      const requestId = String(message.requestId ?? "request");
      if (message.type === "open") {
        if (typeof message.documentPath !== "string") {
          socket.write(encodeJson({ type: "response", requestId, status: "error", error: "bridge.invalidMessage" }));
          return;
        }
        const resolved = this.resolveDocumentUris(message.documentPath);
        if (resolved.length === 0) {
          socket.write(encodeJson({ type: "response", requestId, status: "error", error: "bridge.documentUnresolved" }));
          return;
        }
        if (resolved.length > 1) {
          socket.write(encodeJson({ type: "response", requestId, status: "error", error: "bridge.documentAmbiguous" }));
          return;
        }
        await vscode.commands.executeCommand("visualbridge.openDocument", resolved[0]);
      } else {
        const reference = message.reference;
        if (typeof reference !== "string" && typeof reference !== "number") {
          socket.write(encodeJson({ type: "response", requestId, status: "error", error: "bridge.invalidMessage" }));
          return;
        }
        const resolved = await this.resolveReferenceUris(String(reference));
        if (resolved.length === 0) {
          socket.write(encodeJson({ type: "response", requestId, status: "error", error: "bridge.documentUnresolved" }));
          return;
        }
        if (resolved.length > 1) {
          socket.write(encodeJson({ type: "response", requestId, status: "error", error: "bridge.documentAmbiguous" }));
          return;
        }
        const uri = resolved[0];
        if (uri === undefined) {
          socket.write(encodeJson({ type: "response", requestId, status: "error", error: "bridge.documentUnresolved" }));
          return;
        }
        if (!this.isAuthoringPath(uri.fsPath)) {
          await vscode.commands.executeCommand("vscode.open", uri);
          socket.write(encodeJson({ type: "response", requestId, status: "ok" }));
          return;
        }
        await vscode.commands.executeCommand("visualbridge.openDocument", uri);
        const document = await vscode.workspace.openTextDocument(uri);
        const index = document.getText().indexOf(String(reference));
        const editor = await vscode.window.showTextDocument(document, { preview: false });
        if (index >= 0) {
          const start = document.positionAt(index);
          const end = document.positionAt(index + String(reference).length);
          editor.selection = new vscode.Selection(start, end);
          editor.revealRange(new vscode.Range(start, end));
        }
      }
      socket.write(encodeJson({ type: "response", requestId, status: "ok" }));
    }
  }

  private resolveDocumentUris(documentPath: string): readonly vscode.Uri[] {
    const normalized = documentPath.replaceAll("\\", "/");
    if (!normalized || normalized.includes("//") || normalized.split("/").some((segment) => segment === ".." || segment === ".")) return [];
    const candidates = path.isAbsolute(documentPath)
      ? this.projectRoots.map((root) => path.resolve(documentPath)).filter((candidate) => this.isWithinRoot(candidate))
      : this.projectRoots.map((root) => path.resolve(root, documentPath)).filter((candidate) => this.isWithinRoot(candidate));
    return [...new Set(candidates.filter((candidate) => existsSync(candidate)))].map((candidate) => vscode.Uri.file(candidate));
  }

  private async resolveReferenceUris(reference: string): Promise<readonly vscode.Uri[]> {
    const matches: string[] = [];
    const files = await vscode.workspace.findFiles("**/*", "**/{node_modules,Library,Temp,Logs}/**");
    for (const file of files) {
      if (!this.isWithinRoot(file.fsPath)) continue;
      const relativePaths = this.projectRoots
        .map((root) => path.relative(root, file.fsPath).replaceAll(path.sep, "/"))
        .filter((relative) => relative.length > 0 && relative !== ".." && !relative.startsWith("../"));
      const assetPathMatch = !file.fsPath.toLocaleLowerCase().endsWith(".meta")
        && relativePaths.some((relative) => /^(?:Assets|Packages)(?:\/|$)/u.test(relative) && matchesReferencePath(relative, reference));
      if (!this.isAuthoringPath(file.fsPath) && !assetPathMatch) continue;
      if (assetPathMatch) {
        matches.push(file.fsPath);
        continue;
      }
      try {
        const text = Buffer.from(await vscode.workspace.fs.readFile(file)).toString("utf8");
        if (text.includes(reference)) matches.push(file.fsPath);
      } catch {
        // 二进制或不可读文件不属于可导航的引用来源。
      }
    }
    return [...new Set(matches)].map((file) => vscode.Uri.file(file));
  }

  private isWithinRoot(candidate: string): boolean {
    const resolved = path.resolve(candidate);
    return this.projectRoots.some((root) => {
      const projectRoot = path.resolve(root);
      return resolved === projectRoot || resolved.startsWith(`${projectRoot}${path.sep}`);
    });
  }

  private isAuthoringPath(candidate: string): boolean {
    return /\.(?:vbgraph|vbflow|vbentity|vbconfig|gamesettings|herojson|vbtable|skillstable|csv)$/iu.test(candidate);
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
