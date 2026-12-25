import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { withProjectTransaction, type ProjectTransactionMutation } from "./projectTransaction";

export const CONFIG_EXPORT_PROTOCOL_VERSION = 1;

export interface ConfigExportRequest {
  readonly type: "configExportRequest";
  readonly version: 1;
  readonly requestId?: string;
  readonly moduleId: string;
  readonly configIds?: readonly string[];
  readonly configPaths?: readonly string[];
}

export interface ConfigExportDiagnostic {
  readonly code: string;
  readonly message: string;
  readonly path?: string | null;
}

export interface ConfigExportWrittenEvent {
  readonly type: "configWritten";
  readonly version: 1;
  readonly moduleId: string;
  readonly configId: string;
  readonly relativePath: string;
  readonly payloadBase64: string;
  readonly byteLength: number;
  readonly sha256: string;
}

export interface ConfigExportEndEvent {
  readonly type: "exportEnd";
  readonly version: 1;
  readonly success: boolean;
  readonly exportedCount: number;
  readonly diagnostics: readonly ConfigExportDiagnostic[];
}

export type ConfigExportEvent =
  | { readonly type: "exportBegin"; readonly version: 1; readonly moduleId: string; readonly requestId?: string | null }
  | { readonly type: "moduleBegin"; readonly version: 1; readonly moduleId: string; readonly configRootPath: string }
  | { readonly type: "configBegin"; readonly version: 1; readonly moduleId: string; readonly configId: string; readonly relativePath: string }
  | ConfigExportWrittenEvent
  | { readonly type: "configSkipped"; readonly version: 1; readonly moduleId: string; readonly configId: string; readonly relativePath?: string; readonly diagnostic: ConfigExportDiagnostic }
  | { readonly type: "configEnd"; readonly version: 1; readonly moduleId: string; readonly configId: string }
  | { readonly type: "moduleEnd"; readonly version: 1; readonly moduleId: string }
  | ConfigExportEndEvent;

export interface ConfigExportRunOptions {
  readonly projectPath: string;
  readonly moduleId: string;
  readonly configIds?: readonly string[];
  readonly configPaths?: readonly string[];
  readonly outputDirectory?: string;
  readonly outputExtension?: string;
  readonly unityCliPath?: string;
  readonly timeoutMs?: number;
  readonly environment?: NodeJS.ProcessEnv;
}

export interface ConfigExportRunResult {
  readonly request: ConfigExportRequest;
  readonly events: readonly ConfigExportEvent[];
  readonly exportEnd: ConfigExportEndEvent;
  readonly committedPaths: readonly string[];
  readonly stdout: string;
  readonly stderr: string;
}

export class ConfigExportCliError extends Error {
  public constructor(
    message: string,
    public readonly details: {
      readonly code: string;
      readonly stdout?: string;
      readonly stderr?: string;
      readonly events?: readonly ConfigExportEvent[];
    },
  ) {
    super(message);
    this.name = "ConfigExportCliError";
  }
}

export async function runConfigExport(options: ConfigExportRunOptions): Promise<ConfigExportRunResult> {
  validateSelection(options);
  const request: ConfigExportRequest = {
    type: "configExportRequest",
    version: CONFIG_EXPORT_PROTOCOL_VERSION,
    requestId: randomUUID(),
    moduleId: options.moduleId,
    ...(options.configIds === undefined ? {} : { configIds: [...options.configIds] }),
    ...(options.configPaths === undefined ? {} : { configPaths: [...options.configPaths] }),
  };
  const temporaryDirectory = await mkdtemp(path.join(tmpdir(), "visualbridge-config-export-"));
  const requestPath = path.join(temporaryDirectory, "request.json");
  const eventsPath = path.join(temporaryDirectory, "events.ndjson");
  await writeFile(requestPath, `${JSON.stringify(request)}\n`, "utf8");
  try {
    const processResult = await invokeUnityCli({
      unityCliPath: options.unityCliPath ?? process.env.VISUALBRIDGE_UNITY_CLI ?? "unity",
      projectPath: path.resolve(options.projectPath),
      requestPath,
      eventsPath,
      timeoutMs: options.timeoutMs ?? 10 * 60_000,
      ...(options.environment === undefined ? {} : { environment: options.environment }),
    });
    let events: readonly ConfigExportEvent[];
    try {
      events = await readConfigExportEvents(eventsPath);
    } catch (errorValue) {
      if (errorValue instanceof ConfigExportCliError) throw errorValue;
      throw new ConfigExportCliError("Unity CLI did not produce a config export event file.", {
        code: "configExport.missingEvents",
        stdout: processResult.stdout,
        stderr: processResult.stderr,
      });
    }
    let exportEnd: ConfigExportEndEvent | undefined;
    for (let index = events.length - 1; index >= 0; index -= 1) {
      const event = events[index];
      if (event?.type === "exportEnd") {
        exportEnd = event;
        break;
      }
    }
    if (exportEnd === undefined) {
      throw new ConfigExportCliError(
        "Unity CLI completed without an exportEnd event.",
        { code: "configExport.missingEnd", stdout: processResult.stdout, stderr: processResult.stderr, events },
      );
    }
    if (processResult.exitCode !== 0 || !exportEnd.success) {
      throw new ConfigExportCliError(
        `Unity CLI config export failed with exit code ${processResult.exitCode}.`,
        { code: "configExport.failed", stdout: processResult.stdout, stderr: processResult.stderr, events },
      );
    }

    const committedPaths = options.outputDirectory === undefined
      ? []
      : await commitConfigExport(events, path.resolve(options.outputDirectory), options.outputExtension);
    return { request, events, exportEnd, committedPaths, stdout: processResult.stdout, stderr: processResult.stderr };
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function readConfigExportEvents(eventsPath: string): Promise<readonly ConfigExportEvent[]> {
  const text = await readFile(eventsPath, "utf8");
  const events: ConfigExportEvent[] = [];
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (line.trim().length === 0) continue;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch (errorValue) {
      throw new ConfigExportCliError(`Invalid config export event JSON at line ${index + 1}.`, {
        code: "configExport.invalidEventJson",
        stderr: errorValue instanceof Error ? errorValue.message : String(errorValue),
        events,
      });
    }
    events.push(parseConfigExportEvent(value, index + 1));
  }
  return events;
}

async function commitConfigExport(
  events: readonly ConfigExportEvent[],
  outputDirectory: string,
  outputExtension: string | undefined,
): Promise<readonly string[]> {
  const written = events.filter((event): event is ConfigExportWrittenEvent => event.type === "configWritten");
  if (written.length === 0) return [];
  await mkdir(outputDirectory, { recursive: true });
  const mutations: ProjectTransactionMutation[] = [];
  for (const event of written) {
    const relativePath = outputRelativePath(event.relativePath, outputExtension);
    const absolutePath = path.resolve(outputDirectory, ...relativePath.split("/"));
    const payload = Buffer.from(event.payloadBase64, "base64");
    const before = await readFile(absolutePath).catch(() => undefined);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    mutations.push({
      path: relativePath,
      absolutePath,
      ...(before === undefined ? {} : { before }),
      after: payload,
    });
  }
  await withProjectTransaction(outputDirectory, async (transaction) => transaction.mutate(mutations));
  return mutations.map((mutation) => mutation.path);
}

function parseConfigExportEvent(value: unknown, line: number): ConfigExportEvent {
  if (!isRecord(value) || typeof value.type !== "string" || value.version !== CONFIG_EXPORT_PROTOCOL_VERSION) {
    throw new ConfigExportCliError(`Invalid config export event at line ${line}.`, { code: "configExport.invalidEvent" });
  }
  if (value.type === "configWritten") {
    const event = value as Partial<ConfigExportWrittenEvent>;
    if (typeof event.moduleId !== "string" || typeof event.configId !== "string" || typeof event.relativePath !== "string"
      || typeof event.payloadBase64 !== "string" || typeof event.byteLength !== "number" || typeof event.sha256 !== "string") {
      throw new ConfigExportCliError(`Invalid configWritten event at line ${line}.`, { code: "configExport.invalidWritten" });
    }
    const payload = Buffer.from(event.payloadBase64, "base64");
    const actualHash = createHash("sha256").update(payload).digest("hex");
    if (payload.length !== event.byteLength || actualHash !== event.sha256) {
      throw new ConfigExportCliError(`configWritten payload integrity check failed at line ${line}.`, { code: "configExport.payloadMismatch" });
    }
  }
  if (value.type === "exportEnd") {
    const event = value as Partial<ConfigExportEndEvent>;
    if (typeof event.success !== "boolean" || typeof event.exportedCount !== "number" || !Array.isArray(event.diagnostics)) {
      throw new ConfigExportCliError(`Invalid exportEnd event at line ${line}.`, { code: "configExport.invalidEnd" });
    }
  }
  return value as ConfigExportEvent;
}

function outputRelativePath(relativePath: string, outputExtension: string | undefined): string {
  const normalized = relativePath.replaceAll("\\", "/");
  if (normalized.startsWith("/") || normalized.split("/").some((segment) => segment === ".." || segment.length === 0)) {
    throw new ConfigExportCliError(`Config export path '${relativePath}' is outside the output directory.`, { code: "configExport.pathOutsideOutput" });
  }
  if (outputExtension === undefined || outputExtension.length === 0) return normalized;
  const extension = outputExtension.startsWith(".") ? outputExtension : `.${outputExtension}`;
  const parsed = path.posix.parse(normalized);
  return path.posix.join(parsed.dir, `${parsed.name}${extension}`);
}

function validateSelection(options: ConfigExportRunOptions): void {
  if (options.configIds !== undefined && options.configPaths !== undefined) {
    throw new ConfigExportCliError("configIds and configPaths cannot be used together.", { code: "configExport.selectionConflict" });
  }
  if (options.moduleId.trim().length === 0) {
    throw new ConfigExportCliError("moduleId is required.", { code: "configExport.moduleRequired" });
  }
}

async function invokeUnityCli(options: {
  readonly unityCliPath: string;
  readonly projectPath: string;
  readonly requestPath: string;
  readonly eventsPath: string;
  readonly timeoutMs: number;
  readonly environment?: NodeJS.ProcessEnv;
}): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  const args = [
    "run",
    options.projectPath,
    "--command",
    "visualbridge.config_export",
    "--non-interactive",
    "--no-banner",
    "--format",
    "json",
    "--",
    "--request-path",
    options.requestPath,
    "--events-path",
    options.eventsPath,
  ];
  return await new Promise((resolve, reject) => {
    const child = spawn(options.unityCliPath, args, {
      cwd: options.projectPath,
      env: { ...process.env, ...options.environment },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    const timer = setTimeout(() => {
      child.kill();
      reject(new ConfigExportCliError("Unity CLI config export timed out.", {
        code: "configExport.timeout",
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      }));
    }, options.timeoutMs);
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.once("error", (errorValue) => {
      clearTimeout(timer);
      reject(new ConfigExportCliError(`Unable to start Unity CLI: ${errorValue.message}`, {
        code: "configExport.spawnFailed",
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      }));
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({
        exitCode: code ?? (signal === null ? 1 : 1),
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      });
    });
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
