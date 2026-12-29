import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { downloadAndUnzipVSCode, runVSCodeCommand } from "@vscode/test-electron";
import { developmentExtension } from "../../../Tools/Release/stage-vscode.mjs";

const base = fileURLToPath(new URL("./", import.meta.url));
const root = path.resolve(base, "../../..");
const download = {
  cachePath: path.join(root, ".utmp", "vscode-test"),
  version: process.env.VISUALBRIDGE_VSCODE_TEST_VERSION ?? "1.105.1",
};
const environment = { ...process.env };
delete environment.ELECTRON_RUN_AS_NODE;

export async function runHost(mode, packaged) {
  const directory = await mkdtemp(path.join(tmpdir(), "visualbridge-" + mode + "-"));
  const workspace = path.join(directory, "workspace");
  const userData = path.join(directory, "user");
  const extensions = path.join(directory, "extensions");
  const profile = ["--extensions-dir=" + extensions, "--user-data-dir=" + userData];
  const settings = path.join(userData, "User");
  const restricted = mode === "restricted";
  try {
    await mkdir(settings, { recursive: true });
    await mkdir(extensions);
    await writeFile(path.join(settings, "settings.json"), JSON.stringify({
      "security.workspace.trust.enabled": true,
      "security.workspace.trust.startupPrompt": "never",
      "workbench.startupEditor": "none",
      "extensions.autoUpdate": false,
      "update.mode": "none",
    }));
    for (const name of ["EntitySemanticProject", "StructuredSemanticProject"]) {
      await cp(path.join(root, "Tools", "TestSupport", "fixtures", name), path.join(workspace, name), { recursive: true });
    }
    await writeFile(path.join(workspace, "other.ts"), "const original = true;\n");
    let developmentPath = developmentExtension;
    if (mode === "installed") {
      // 只把独立的验证扩展设为开发模式，产品必须通过已安装的 VSIX 自行激活。
      developmentPath = path.join(directory, "probe");
      await mkdir(developmentPath);
      await writeFile(path.join(developmentPath, "package.json"), JSON.stringify({
        name: "activation-probe", publisher: "test", version: "1.0.0", engines: { vscode: "*" }, main: "./probe.cjs",
      }));
      await writeFile(path.join(developmentPath, "probe.cjs"), "exports.activate = () => {};\n");
      const cli = (args) => runVSCodeCommand([...profile, ...args], { ...download, spawn: { env: environment } });
      await cli(["--install-extension", packaged.path, "--force"]);
      const list = await cli(["--list-extensions", "--show-versions"]);
      assert.ok(list.stdout.split(/\r?\n/).includes("kyl.visualbridge@" + packaged.version), list.stdout);
    }
    const executable = await downloadAndUnzipVSCode(download);
    const args = [
      workspace, ...profile, "--skip-welcome", "--skip-release-notes", "--no-sandbox", "--disable-updates",
      "--extensionDevelopmentPath=" + developmentPath,
      "--extensionTestsPath=" + path.join(base, "host", "activation.cjs"),
    ];
    if (!restricted) args.push("--disable-workspace-trust");
    if (mode !== "installed") args.push("--disable-extensions");
    await new Promise((resolve, reject) => {
      const child = spawn(executable, args, {
        windowsHide: true, stdio: "inherit", timeout: 120_000,
        env: { ...environment, VISUALBRIDGE_HOST_MODE: mode, VISUALBRIDGE_HOST_WORKSPACE: workspace,
          VISUALBRIDGE_HOST_EXTENSIONS: extensions, VISUALBRIDGE_TEST_RUNTIME_DIR: path.join(directory, "runtime") },
      });
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0) resolve();
        else reject(new Error("Extension Host " + mode + " exited with " + (signal ?? code)));
      });
    });
    assert.equal(await readFile(path.join(workspace, "host-result"), "utf8"), mode);
  } finally {
    await rm(directory, { force: true, recursive: true, maxRetries: 8, retryDelay: 150 });
  }
}

if (import.meta.main) {
  await runHost("trusted");
  await runHost("restricted");
  if (process.argv.includes("--installed")) {
    const version = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")).version;
    await runHost("installed", { path: path.join(root, "Products", "VSCode", `visualbridge-${version}.vsix`), version });
  }
}
