import { spawn } from "node:child_process";
import { access, open } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";

const DEFAULT_TIMEOUT_MS = 120_000;
const PIPELINE_POLL_MS = 1_000;

/** 解析 Unity Hub 安装的 Unity CLI，并允许 CI 显式指定其它可执行文件。 */
export function resolveUnityCliPath() {
  if (process.env.VISUALBRIDGE_UNITY_CLI) {
    return process.env.VISUALBRIDGE_UNITY_CLI;
  }

  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    return path.join(process.env.LOCALAPPDATA, "Unity", "bin", "unity.exe");
  }

  return "unity";
}

function assertNoEditorBatchArguments(args) {
  const forbidden = new Set(["-batchmode", "--batchmode", "-nographics", "-quit"]);
  const found = args.find((arg) => forbidden.has(String(arg).toLowerCase()));
  if (found) {
    throw new Error(`Unity CLI invocation must use a connected Editor, not ${found}.`);
  }
}

function normalizeProjectPath(projectPath) {
  return path.resolve(projectPath);
}

async function isProjectLockReleased(projectPath) {
  const lockfile = path.join(normalizeProjectPath(projectPath), "Temp", "UnityLockfile");
  try {
    const handle = await open(lockfile, "r+");
    await handle.close();
    return true;
  } catch (error) {
    if (error?.code === "ENOENT") return true;
    if (error?.code === "EBUSY" || error?.code === "EPERM" || error?.code === "EACCES") return false;
    throw error;
  }
}

async function readProcessCommandLine(pid) {
  if (process.platform !== "win32") return null;
  return await new Promise((resolve) => {
    const child = spawn(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter \"ProcessId = ${pid}\").CommandLine`],
      { stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
    );
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.once("error", () => resolve(null));
    child.once("exit", () => resolve(stdout.trim() || null));
  });
}

function quoteEditorArgument(value) {
  const text = String(value);
  return /[\s"]/.test(text) ? `"${text.replaceAll('"', '\\"')}"` : text;
}

function parseJsonOutput(stdout, command) {
  const trimmed = stdout.trim();
  if (!trimmed) {
    throw new Error(`Unity CLI command '${command}' returned no JSON output.`);
  }

  try {
    return JSON.parse(trimmed);
  } catch (error) {
    throw new Error(`Unity CLI command '${command}' returned invalid JSON: ${error.message}\n${trimmed}`);
  }
}

/** 执行独立 Unity CLI 并返回捕获的输出。 */
export async function runUnityCli(args, options = {}) {
  const normalizedArgs = args.map((arg) => String(arg));
  assertNoEditorBatchArguments(normalizedArgs);

  const executable = options.executable ?? resolveUnityCliPath();
  if (path.isAbsolute(executable)) {
    await access(executable).catch(() => {
      throw new Error(`Unity CLI was not found at ${executable}. Set VISUALBRIDGE_UNITY_CLI to override it.`);
    });
  }

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const command = [executable, ...normalizedArgs].join(" ");
  return await new Promise((resolve, reject) => {
    const child = spawn(executable, normalizedArgs, {
      cwd: options.cwd,
      env: { ...process.env, UNITY_NO_PAGER: "1", UNITY_NO_BANNER: "1", ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      child.kill();
      finish(new Error(`Unity CLI command timed out after ${timeoutMs} ms: ${command}`));
    }, timeoutMs);

    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
      } else {
        resolve({ ...result, stdout, stderr, command });
      }
    };

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.once("error", (error) => finish(new Error(`Could not start Unity CLI '${command}': ${error.message}`)));
    child.once("exit", (code, signal) => {
      if (code === 0) {
        finish(null, { code, signal });
        return;
      }

      const error = new Error(`Unity CLI command failed with exit code ${code ?? "null"}${signal ? ` (${signal})` : ""}: ${command}`);
      error.code = code;
      error.signal = signal;
      finish(error);
    });
  });
}

async function pipelineInstance(projectPath, executable) {
  const result = await runUnityCli(["--format", "json", "pipeline", "list"], { executable, timeoutMs: 30_000 });
  const payload = parseJsonOutput(result.stdout, "pipeline list");
  const normalized = normalizeProjectPath(projectPath);
  return payload?.data?.instances?.find((instance) => normalizeProjectPath(instance.projectPath) === normalized) ?? null;
}

export async function waitForUnityEditor(projectPath, options = {}) {
  const executable = options.executable ?? resolveUnityCliPath();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deadline = Date.now() + timeoutMs;
  let lastError;

  while (Date.now() < deadline) {
    try {
      const instance = await pipelineInstance(projectPath, executable);
      if (instance?.pipelineServer?.isReachable) {
        const statusResponse = await runUnityCli(
          ["--format", "json", "command", "--project-path", normalizeProjectPath(projectPath), "editor", "status"],
          { executable, timeoutMs: Math.max(30_000, deadline - Date.now()) },
        );
        const status = parseJsonOutput(statusResponse.stdout, "command editor status");
        const editorStatus = status?.data?.result;
        if (editorStatus?.status === "ready" && !editorStatus.compiling && !editorStatus.domainReloadInProgress) {
          return instance;
        }
      }
      if (instance?.safeMode) {
        throw new Error(`Unity Editor opened in Safe Mode: ${JSON.stringify(instance.safeMode)}`);
      }
    } catch (error) {
      lastError = error;
    }
    await delay(PIPELINE_POLL_MS);
  }

  throw new Error(`Unity Editor Pipeline was not ready within ${timeoutMs} ms for ${projectPath}.${lastError ? ` Last error: ${lastError.message}` : ""}`);
}

export class UnityCliSession {
  #projectPath;
  #executable;
  #startedByHarness;
  #pid;
  #env;
  #closed = false;

  constructor(projectPath, executable, startedByHarness, env = undefined, pid = undefined) {
    this.#projectPath = normalizeProjectPath(projectPath);
    this.#executable = executable;
    this.#startedByHarness = startedByHarness;
    this.#pid = pid;
    this.#env = env;
  }

  get projectPath() {
    return this.#projectPath;
  }

  get executable() {
    return this.#executable;
  }

  get startedByHarness() {
    return this.#startedByHarness;
  }

  async command(commandArgs, options = {}) {
    const args = ["--format", options.format ?? "json", "command", "--project-path", this.#projectPath, ...commandArgs];
    const result = await runUnityCli(args, {
      executable: this.#executable,
      timeoutMs: options.timeoutMs,
      env: { ...this.#env, ...options.env },
    });
    return options.format === "json" || options.format === undefined
      ? parseJsonOutput(result.stdout, `command ${commandArgs.join(" ")}`)
      : result;
  }

  async test(options = {}) {
    const args = ["test", "run", "--mode", options.mode ?? "editor"];
    if (options.filter) args.push("--filter", options.filter);
    if (options.filterType) args.push("--filter-type", options.filterType);
    if (options.includeExplicit) args.push("--include-explicit", "true");
    if (options.asyncTests) args.push("--async-tests", "true");
    if (options.timeoutSeconds !== undefined) args.push("--timeout", String(options.timeoutSeconds));
    return await this.command(args, { timeoutMs: options.timeoutMs ?? ((options.timeoutSeconds ?? 600) + 30) * 1_000 });
  }

  async runScript(file, options = {}) {
    const args = ["script", "run", "--file", file];
    if (options.entry) args.push("--entry", options.entry);
    if (options.args) args.push("--args", JSON.stringify(options.args));
    if (options.timeoutSeconds !== undefined) args.push("--timeout", String(options.timeoutSeconds));
    if (options.dryRun) args.push("--dry-run", "true");
    return await this.command(args, { timeoutMs: options.timeoutMs ?? ((options.timeoutSeconds ?? 60) + 30) * 1_000 });
  }

  async close(options = {}) {
    if (this.#closed || !this.#startedByHarness) return;
    const timeoutMs = options.timeoutMs ?? 30_000;
    const args = ["--format", "json", "close", this.#projectPath, "--timeout", String(Math.ceil(timeoutMs / 1_000))];
    // 只有本 harness 启动的 Editor 才允许在正常通道失效时强制结束，避免留下锁文件阻塞下一门禁。
    if (options.force !== false) args.push("--force");
    let closeError;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await runUnityCli(args, { executable: this.#executable, timeoutMs, env: this.#env });
        closeError = undefined;
        break;
      } catch (error) {
        closeError = error;
        if (attempt === 0) await delay(500);
      }
    }
    this.#closed = true;

    const deadline = Date.now() + timeoutMs;
    let releasedChecks = 0;
    while (Date.now() < deadline) {
      const instance = await pipelineInstance(this.#projectPath, this.#executable).catch(() => null);
      if (!instance?.isRunning && await isProjectLockReleased(this.#projectPath)) {
        releasedChecks += 1;
        if (releasedChecks >= 3) return;
      } else {
        releasedChecks = 0;
      }
      await delay(500);
    }

    // Test Runner 失败态可能让 Editor 的正常关闭通道失效。此时只允许结束本 harness
    // 通过项目 Pipeline 记录确认过的 PID，避免触碰其它 Unity 工程。
    if (this.#pid) {
      const instance = await pipelineInstance(this.#projectPath, this.#executable).catch(() => null);
      if (instance?.isRunning && instance.pid === this.#pid) {
        const commandLine = await readProcessCommandLine(this.#pid);
        const normalizedProject = normalizeProjectPath(this.#projectPath).replaceAll("\\", "/").toLowerCase();
        const normalizedCommandLine = commandLine?.replaceAll("\\", "/").toLowerCase() ?? "";
        if (!normalizedCommandLine.includes(normalizedProject)) {
          if (!options.ignoreErrors) {
            throw new Error(`Refusing to stop Unity PID ${this.#pid} because its command line does not target ${this.#projectPath}.`);
          }
          return;
        }
        try {
          process.kill(this.#pid, "SIGKILL");
        } catch (error) {
          if (error?.code !== "ESRCH" && !options.ignoreErrors) throw error;
        }
        const killDeadline = Date.now() + timeoutMs;
        while (Date.now() < killDeadline) {
          const current = await pipelineInstance(this.#projectPath, this.#executable).catch(() => null);
          if (!current?.isRunning && await isProjectLockReleased(this.#projectPath)) return;
          await delay(250);
        }
      }
    }
    if (!options.ignoreErrors) {
      throw closeError ?? new Error(`Unity Editor did not stop within ${timeoutMs} ms after CLI close.`);
    }
  }
}

export async function openUnityEditor(projectPath, options = {}) {
  const normalizedProjectPath = normalizeProjectPath(projectPath);
  const executable = options.executable ?? resolveUnityCliPath();
  const existing = await pipelineInstance(normalizedProjectPath, executable).catch(() => null);
  if (existing?.isRunning) {
    const ready = await waitForUnityEditor(normalizedProjectPath, {
      executable,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    });
    return new UnityCliSession(normalizedProjectPath, executable, false, options.env, ready.pid);
  }

  const openArgs = ["--format", "json", "--non-interactive", "open", normalizedProjectPath];
  if (options.editorPath) openArgs.push("--editor-path", options.editorPath);
  if (options.editorArgs?.length) {
    openArgs.push("--args", options.editorArgs.map((arg) => quoteEditorArgument(arg)).join(" "));
  }
  await runUnityCli(openArgs, {
    executable,
    timeoutMs: options.openTimeoutMs ?? 30_000,
    env: options.env,
  });
  const ready = await waitForUnityEditor(normalizedProjectPath, {
    executable,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  });
  return new UnityCliSession(normalizedProjectPath, executable, true, options.env, ready.pid);
}

export async function withUnityEditor(projectPath, callback, options = {}) {
  const session = await openUnityEditor(projectPath, options);
  try {
    return await callback(session);
  } finally {
    await session.close();
  }
}

export function parseUnityCliResult(stdout, command = "Unity CLI") {
  return parseJsonOutput(stdout, command);
}

if (import.meta.url === `file://${process.argv[1]?.replaceAll("\\", "/")}`) {
  const projectPath = process.argv[2];
  if (!projectPath) {
    console.error("Usage: node Tools/Unity/run-unity-cli.mjs <UnityProject>");
    process.exitCode = 2;
  } else {
    const session = await openUnityEditor(projectPath);
    console.log(JSON.stringify({ projectPath: session.projectPath, startedByHarness: session.startedByHarness }));
  }
}
