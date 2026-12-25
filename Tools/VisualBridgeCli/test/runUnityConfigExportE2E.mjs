import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(testDirectory, "..", "..", "..");
const projectPath = path.join(repositoryRoot, "UnityProject");
const cliPath = path.resolve(testDirectory, "..", "dist", "cli.js");
const unityCliPath = process.env.VISUALBRIDGE_UNITY_CLI ?? "unity";

await stat(projectPath);
await stat(cliPath);
await run(unityCliPath, ["--version"]);

const temporaryDirectory = await mkdtemp(path.join(tmpdir(), "visualbridge-config-export-e2e-"));
const outputDirectory = path.join(temporaryDirectory, "output");
try {
  const result = await run(process.execPath, [
    cliPath,
    "export",
    "--project",
    projectPath,
    "--module",
    "visualbridge.structured",
    "--file",
    "VisualBridgeAuthoring/Config/Game.gamesettings",
    "--out",
    outputDirectory,
    "--unity-cli",
    unityCliPath,
  ], 12 * 60_000);
  if (result.code !== 0) {
    throw new Error(`Node CLI export failed with code ${result.code}.\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`);
  }
  const summary = JSON.parse(result.stdout);
  if (summary.success !== true || summary.exportedCount !== 1) {
    throw new Error(`Unexpected export summary: ${result.stdout}`);
  }
  const files = await listFiles(outputDirectory);
  if (files.length !== 1 || !files[0].endsWith("Game.gamesettings")) {
    throw new Error(`Unexpected exported files: ${files.join(", ")}`);
  }
  const bytes = await readFile(files[0]);
  if (bytes[0] !== 0x5b) {
    throw new Error("The transport writer payload must be a JSON operation array.");
  }
  console.log(`[config-export-e2e] exported ${summary.exportedCount} config to ${files[0]}`);
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true }).catch(() => undefined);
}

async function listFiles(directory) {
  const result = [];
  async function visit(current) {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) await visit(fullPath);
      else if (entry.isFile()) result.push(fullPath);
    }
  }
  await visit(directory);
  return result;
}

function run(command, args, timeoutMs = 60_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    const stdout = [];
    const stderr = [];
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`Timed out running ${command} ${args.join(" ")}`));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") });
    });
  });
}
