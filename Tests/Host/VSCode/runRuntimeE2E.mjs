import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { runTests } from "@vscode/test-electron";
import { developmentExtension } from "../../../Tools/Release/stage-vscode.mjs";
import { openUnityEditor, resolveUnityCliPath } from "../../../Tools/Unity/run-unity-cli.mjs";

const TEST_VERSION = process.env.VISUALBRIDGE_VSCODE_TEST_VERSION ?? "1.105.1";
const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryPath = path.resolve(testDirectory, "..", "..", "..");
const unityProjectPath = path.join(repositoryPath, "UnityProject");
const cachePath = path.join(repositoryPath, ".utmp", "vscode-test");
const unityVersion = readUnityProjectVersion(unityProjectPath);
const unityEditorPath = process.env.VISUALBRIDGE_UNITY_EDITOR
  ?? path.join("C:\\Program Files", `Unity ${unityVersion}`, "Editor", "Unity.exe");

await stat(unityProjectPath);

function readUnityProjectVersion(projectPath) {
  const projectVersionPath = path.join(projectPath, "ProjectSettings", "ProjectVersion.txt");
  const projectVersion = readFileSync(projectVersionPath, "utf8").match(/^m_EditorVersion:\s*(\S+)/mu)?.[1];
  if (!projectVersion) {
    throw new Error(`Unity project version is missing from ${projectVersionPath}.`);
  }
  return projectVersion;
}

async function withTimeout(promise, timeoutMilliseconds, message) {
  let handle;
  const timeout = new Promise((_, reject) => {
    handle = setTimeout(() => reject(new Error(typeof message === "function" ? message() : message)), timeoutMilliseconds);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(handle);
  }
}

async function waitForFile(filePath, timeoutMilliseconds) {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    if (await stat(filePath).then(() => true, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Unity CLI runtime E2E did not write ${filePath} within ${timeoutMilliseconds} ms.`);
}

const temporaryPath = await mkdtemp(path.join(tmpdir(), "visualbridge-runtime-e2e-"));
const userDataPath = path.join(temporaryPath, "user-data");
const extensionsPath = path.join(temporaryPath, "extensions");
const quitPath = path.join(temporaryPath, "quit.txt");
const controlPath = path.join(temporaryPath, "e2e-control.txt");
const resultPath = path.join(temporaryPath, "unity-result.txt");
const stagedExtensionPath = developmentExtension;
const traceDirectory = process.env.VISUALBRIDGE_DEBUG_TRACE === "1"
  ? await mkdtemp(path.join(tmpdir(), "visualbridge-unity-trace-"))
  : temporaryPath;
const unityLogPath = path.join(traceDirectory, "unity.log");
const cliScriptPath = path.join(temporaryPath, "runtime-e2e-cli.cs");
await Promise.all([
  mkdir(userDataPath, { recursive: true }),
  mkdir(extensionsPath, { recursive: true }),
  mkdir(cachePath, { recursive: true }),
  stat(path.join(stagedExtensionPath, "package.json")),
]);
await writeFile(cliScriptPath, `
using System;
using VisualBridge.Editor;
public static class VisualBridgeRuntimeCliE2E
{
    public static int Main(string quitPath, string controlPath, string resultPath, string portRange)
    {
        // Unity CLI 可能复用已经运行的 Editor，此时启动时传入的环境变量不会进入当前进程。
        Environment.SetEnvironmentVariable("VISUALBRIDGE_RUNTIME_E2E_QUIT", quitPath);
        Environment.SetEnvironmentVariable("VISUALBRIDGE_RUNTIME_E2E_CONTROL", controlPath);
        Environment.SetEnvironmentVariable("VISUALBRIDGE_RUNTIME_E2E_RESULT", resultPath);
        Environment.SetEnvironmentVariable("VISUALBRIDGE_RUNTIME_E2E_PORT_RANGE", portRange);
        return VisualBridgeRuntimeBridgeBatch.StartHostedPlayModeForCli();
    }
}
`, "utf8");

const unityEnvironment = {
  VISUALBRIDGE_RUNTIME_E2E_QUIT: quitPath,
  VISUALBRIDGE_RUNTIME_E2E_CONTROL: controlPath,
  VISUALBRIDGE_RUNTIME_E2E_RESULT: resultPath,
  VISUALBRIDGE_RUNTIME_E2E_PORT_RANGE: process.env.VISUALBRIDGE_RUNTIME_E2E_PORT_RANGE ?? "28300-28349",
};
let unitySession;
let hostedStarted = false;
let completed = false;
if (process.env.VISUALBRIDGE_DEBUG_TRACE === "1") {
  const traceTail = () => {
    try {
      const content = readFileSync(unityLogPath, "utf8");
      for (const line of content.split(/\r?\n/)) {
        if (line.includes("[debug-session]") || line.includes("[graph-debug]")) {
          console.log(`[unity-trace] ${line}`);
        }
      }
    } catch {
      // Unity 日志可能尚未生成。
    }
  };
  process.on("exit", traceTail);
}

try {
  console.log("[runtime-e2e] opening the real Unity Editor through Unity CLI");
  unitySession = await openUnityEditor(unityProjectPath, {
    executable: resolveUnityCliPath(),
    editorPath: unityEditorPath,
    editorArgs: ["-logFile", unityLogPath],
    env: unityEnvironment,
    timeoutMs: 180_000,
  });
  const startResult = await unitySession.runScript(cliScriptPath, {
    entry: "VisualBridgeRuntimeCliE2E.Main",
    args: [quitPath, controlPath, resultPath, unityEnvironment.VISUALBRIDGE_RUNTIME_E2E_PORT_RANGE],
    timeoutSeconds: 60,
    timeoutMs: 90_000,
  });
  const startCode = Number(startResult?.data?.result?.result ?? startResult?.data?.result);
  if (!Number.isInteger(startCode) || startCode !== 0) {
    throw new Error(`Unity CLI runtime E2E start returned exit code ${String(startCode)}.`);
  }
  hostedStarted = true;

  console.log(`[runtime-e2e] launching isolated VS Code ${TEST_VERSION} with the Unity project workspace`);
  await runTests({
    version: TEST_VERSION,
    cachePath,
    extensionDevelopmentPath: stagedExtensionPath,
    extensionTestsPath: path.join(testDirectory, "e2e", "runtimeE2ESuite.cjs"),
    extensionTestsEnv: {
      ELECTRON_RUN_AS_NODE: undefined,
      VISUALBRIDGE_REPOSITORY_ROOT: repositoryPath,
      VISUALBRIDGE_RUNTIME_E2E_CONTROL: controlPath,
      VISUALBRIDGE_RUNTIME_E2E_LOG: unityLogPath,
      ...(process.env.VISUALBRIDGE_DEBUG_TRACE === "1" ? { VISUALBRIDGE_TEST_LOG: "1" } : {}),
      ...(process.env.VISUALBRIDGE_RUNTIME_E2E_ONLY === undefined
        ? {}
        : { VISUALBRIDGE_RUNTIME_E2E_ONLY: process.env.VISUALBRIDGE_RUNTIME_E2E_ONLY }),
    },
    launchArgs: [
      unityProjectPath,
      "--disable-extensions",
      "--disable-workspace-trust",
      "--skip-welcome",
      "--skip-release-notes",
      `--user-data-dir=${userDataPath}`,
      `--extensions-dir=${extensionsPath}`,
    ],
  });

  console.log("[runtime-e2e] VS Code suite finished; signalling the Unity Editor to stop");
  await writeFile(quitPath, "quit\n", "utf8");
  await waitForFile(resultPath, 30_000);
  const resultContent = await readFile(resultPath, "utf8");
  console.log(`[runtime-e2e] Unity result: ${resultContent.trim().replaceAll("\n", "; ")}`);
  if (!/^hosted=ok(?:\r?\n|$)/u.test(resultContent)) {
    throw new Error(`Unity CLI runtime E2E reported failure: ${resultContent.trim()}`);
  }

  completed = true;
  console.log("[runtime-e2e] Unity Editor Play mode and VS Code Extension Host completed the snapshot and event round trips.");
} finally {
  if (unitySession && hostedStarted) {
    await writeFile(quitPath, "quit\n", "utf8").catch(() => undefined);
    await unitySession.command(["editor", "playmode", "stop"], { timeoutMs: 30_000 }).catch(() => undefined);
  }
  if (unitySession) {
    await unitySession.close();
  }
  if (process.env.VISUALBRIDGE_DEBUG_TRACE === "1") {
    console.log(`[runtime-e2e] unity log kept at ${unityLogPath}`);
  } else {
    await rm(temporaryPath, { recursive: true, force: true }).catch(() => undefined);
  }
  if (!completed) {
    const unityLog = await readFile(unityLogPath, "utf8").catch(() => "(no unity log)");
    console.log(`[runtime-e2e] Unity log tail: ${unityLog.slice(-4000).replaceAll("\n", " | ")}`);
  }
}
