import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { runTests } from "@vscode/test-electron";
import { developmentExtension } from "../../../Tools/Release/stage-vscode.mjs";
import { openUnityEditor, resolveUnityCliPath } from "../../../Tools/Unity/run-unity-cli.mjs";

const TEST_VERSION = process.env.VISUALBRIDGE_VSCODE_TEST_VERSION ?? "1.105.1";
const DOCUMENT_PATH = "Config/Game.gamesettings";
const REFERENCE_VALUE = "sample.unity.game.settings.default";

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

async function findLockfileHolder() {
  const lockfile = path.join(path.resolve(unityProjectPath), "Temp", "UnityLockfile");
  for (let attempt = 1; ; attempt += 1) {
    try {
      const handle = await open(lockfile, "r+");
      await handle.close();
      return { path: lockfile, held: false };
    } catch (error) {
      const code = error?.code;
      if (code === "ENOENT") return { path: lockfile, held: false };
      if (code === "EBUSY" || code === "EPERM" || code === "EACCES") {
        if (attempt < 3) {
          await new Promise((resolve) => setTimeout(resolve, 500));
          continue;
        }
        return { path: lockfile, held: true, code };
      }
      throw error;
    }
  }
}

async function clearStaleEditorState() {
  const unityRoot = path.resolve(unityProjectPath);
  const tempDirectory = path.resolve(path.join(unityRoot, "Temp"));
  if (!tempDirectory.startsWith(`${unityRoot}${path.sep}`)) {
    throw new Error(`refusing to clean outside the Unity project: ${tempDirectory}`);
  }

  const sceneBackups = path.join(tempDirectory, "__Backupscenes");
  const lockfile = path.join(tempDirectory, "UnityLockfile");
  const probe = await findLockfileHolder();
  if (probe.held) {
    throw new Error(`${probe.path} is held open by a live Unity Editor (${probe.code}). Close that Editor before running the bridge E2E.`);
  }

  const cleared = [];
  for (const [name, target] of [["__Backupscenes", sceneBackups], ["UnityLockfile", lockfile]]) {
    if (await stat(target).then(() => true, () => false)) {
      await rm(target, { recursive: name === "__Backupscenes", force: true });
      cleared.push(name);
    }
  }
  console.log(cleared.length > 0
    ? `[bridge-e2e] cleared stale editor state: ${cleared.join(", ")}`
    : "[bridge-e2e] nothing to clear (no stale scene backups or lockfile)");
}

async function withTimeout(promise, timeoutMilliseconds, message) {
  let handle;
  const timeout = new Promise((_, reject) => {
    handle = setTimeout(() => reject(new Error(message)), timeoutMilliseconds);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(handle);
  }
}

const lockfileProbe = await findLockfileHolder();
if (lockfileProbe.held) {
  console.log(`[bridge-e2e] live UnityLockfile detected for ${unityProjectPath}; reusing the active Unity Editor and skipping stale editor cleanup`);
} else {
  await clearStaleEditorState();
}

const temporaryPath = await mkdtemp(path.join(tmpdir(), "visualbridge-bridge-e2e-"));
const userDataPath = path.join(temporaryPath, "user-data");
const extensionsPath = path.join(temporaryPath, "extensions");
const resultPath = path.join(temporaryPath, "unity-result.txt");
const bridgeTracePath = path.join(temporaryPath, "bridge-trace.log");
const unityLogPath = path.join(temporaryPath, "unity.log");
const cliScriptPath = path.join(temporaryPath, "bridge-e2e-cli.cs");
const stagedExtensionPath = developmentExtension;
await Promise.all([
  mkdir(userDataPath, { recursive: true }),
  mkdir(extensionsPath, { recursive: true }),
  mkdir(cachePath, { recursive: true }),
  stat(path.join(stagedExtensionPath, "package.json")),
]);
await writeFile(cliScriptPath, `
using System;
using VisualBridge.Editor;
public static class VisualBridgeBridgeCliE2E
{
    public static int Main(string resultPath, string documentPath, string referenceValue, string tracePath)
    {
        // Unity CLI 可能复用已经运行的 Editor，此时启动时传入的环境变量不会进入当前进程。
        // 在脚本进程内显式设置，保证复用和新启动两条路径使用同一份 E2E 配置。
        Environment.SetEnvironmentVariable("VISUALBRIDGE_BRIDGE_E2E_RESULT", resultPath);
        Environment.SetEnvironmentVariable("VISUALBRIDGE_BRIDGE_E2E_DOCUMENT", documentPath);
        Environment.SetEnvironmentVariable("VISUALBRIDGE_BRIDGE_E2E_REFERENCE", referenceValue);
        Environment.SetEnvironmentVariable("VISUALBRIDGE_BRIDGE_TRACE", tracePath);
        return VisualBridgeBridgeBatch.RunE2EForCli();
    }
}
`, "utf8");

const unityEnvironment = {
  VISUALBRIDGE_BRIDGE_E2E_RESULT: resultPath,
  VISUALBRIDGE_BRIDGE_E2E_DOCUMENT: DOCUMENT_PATH,
  VISUALBRIDGE_BRIDGE_E2E_REFERENCE: REFERENCE_VALUE,
  VISUALBRIDGE_BRIDGE_TRACE: bridgeTracePath,
};
let unitySession;
let completed = false;
let unityCommandPromise;
try {
  console.log("[bridge-e2e] opening the real Unity Editor through Unity CLI");
  unitySession = await openUnityEditor(unityProjectPath, {
    executable: resolveUnityCliPath(),
    editorPath: unityEditorPath,
    editorArgs: ["-logFile", unityLogPath],
    env: unityEnvironment,
    timeoutMs: 180_000,
  });
  unityCommandPromise = unitySession.runScript(cliScriptPath, {
    entry: "VisualBridgeBridgeCliE2E.Main",
    args: [resultPath, DOCUMENT_PATH, REFERENCE_VALUE, bridgeTracePath],
    timeoutSeconds: 180,
    timeoutMs: 190_000,
  });

  console.log(`[bridge-e2e] launching isolated VS Code ${TEST_VERSION} with the Unity project workspace`);
  await runTests({
    version: TEST_VERSION,
    cachePath,
    extensionDevelopmentPath: stagedExtensionPath,
    extensionTestsPath: path.join(testDirectory, "e2e", "bridgeE2ESuite.cjs"),
    extensionTestsEnv: {
      ELECTRON_RUN_AS_NODE: undefined,
      VISUALBRIDGE_TEST_WORKSPACE: unityProjectPath,
      VISUALBRIDGE_BRIDGE_E2E_RESULT: resultPath,
      VISUALBRIDGE_BRIDGE_E2E_DOCUMENT: DOCUMENT_PATH,
      VISUALBRIDGE_BRIDGE_TRACE: bridgeTracePath,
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

  const unityResult = await withTimeout(
    unityCommandPromise,
    120_000,
    "Unity CLI bridge E2E command did not finish.",
  );
  const resultContent = await readFile(resultPath, "utf8").catch(() => "(no result file)");
  console.log(`[bridge-e2e] Unity result: ${resultContent.trim().replaceAll("\n", "; ")}`);
  const exitCode = Number(unityResult?.data?.result?.result ?? unityResult?.data?.result);
  if (!Number.isInteger(exitCode) || exitCode !== 0) {
    throw new Error(`Unity CLI bridge E2E returned exit code ${String(exitCode)}.`);
  }

  completed = true;
  console.log("[bridge-e2e] Unity Editor and VS Code Extension Host completed the open/reveal round trip.");
} finally {
  const bridgeTrace = await readFile(bridgeTracePath, "utf8").catch(() => "(no bridge trace)");
  console.log(`[bridge-e2e] Bridge trace: ${bridgeTrace.trim().replaceAll("\n", "; ")}`);
  const unityLog = await readFile(unityLogPath, "utf8").catch(() => "(no unity log)");
  console.log(`[bridge-e2e] Unity log tail: ${unityLog.slice(-4000).replaceAll("\n", " | ")}`);
  const resultContent = await readFile(resultPath, "utf8").catch(() => "(no result file)");
  console.log(`[bridge-e2e] Unity result: ${resultContent.trim().replaceAll("\n", "; ")}`);
  if (unitySession) {
    await unitySession.close();
  }
  await rm(temporaryPath, { recursive: true, force: true }).catch(() => undefined);
}
