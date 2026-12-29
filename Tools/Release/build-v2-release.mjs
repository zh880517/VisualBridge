import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const rootManifest = JSON.parse(await readFile(path.join(repositoryRoot, "package.json"), "utf8"));
const args = new Map();
for (let index = 2; index < process.argv.length; index += 2) args.set(process.argv[index], process.argv[index + 1]);
const version = args.get("--version") ?? process.env.RELEASE_VERSION ?? rootManifest.version;
if (/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/u.test(version) === false) {
  throw new Error(`Release version must be semver, received '${version}'.`);
}
const outputRoot = path.resolve(args.get("--output") ?? path.join(repositoryRoot, "Products", "Release", version));
const vscodeOutput = path.join(repositoryRoot, "Products", "VSCode");
const packagesOutput = path.join(repositoryRoot, "Products", "Packages");
const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "visualbridge-release-"));

try {
  await mkdir(vscodeOutput, { recursive: true });
  await mkdir(packagesOutput, { recursive: true });
  const vsixPath = await packageVscodeExtension(version, temporaryRoot);
  const unityPackagePath = await packageUnityPackage(version, packagesOutput);
  await writeFile(path.join(vscodeOutput, `.release-${version}.json`), JSON.stringify({
    source: "Source/Hosts/VSCode",
    version,
    vsix: path.basename(vsixPath),
  }, null, 2) + "\n", "utf8");

  await runNode(path.join(repositoryRoot, "Tools", "Release", "generate-manifest.mjs"), ["--version", version, "--output", outputRoot], repositoryRoot);
  console.log(`[release:v2] VSIX ${path.relative(repositoryRoot, vsixPath)}`);
  console.log(`[release:v2] Unity package ${path.relative(repositoryRoot, unityPackagePath)}`);
  console.log(`[release:v2] manifest ${path.relative(repositoryRoot, path.join(outputRoot, "visualbridge-release.json"))}`);
} finally {
  await rm(temporaryRoot, { recursive: true, force: true });
}

async function packageVscodeExtension(releaseVersion, temporaryDirectory) {
  const sourceRoot = path.join(repositoryRoot, "Source", "Hosts", "VSCode");
  await assertFile(path.join(sourceRoot, "dist", "extension.js"), "V2 VS Code host is not built. Run npm run build:v2 first.");
  const stagingRoot = path.join(temporaryDirectory, "visualbridge-vscode");
  await mkdir(path.join(stagingRoot, "dist"), { recursive: true });
  await cp(path.join(sourceRoot, "dist"), path.join(stagingRoot, "dist"), { recursive: true });
  if (await exists(path.join(sourceRoot, "assets"))) await cp(path.join(sourceRoot, "assets"), path.join(stagingRoot, "assets"), { recursive: true });
  const packageJson = JSON.parse(await readFile(path.join(sourceRoot, "package.json"), "utf8"));
  packageJson.name = "visualbridge";
  packageJson.version = releaseVersion;
  packageJson.private = false;
  packageJson.dependencies = {};
  packageJson.devDependencies = {};
  packageJson.files = ["dist/**", "assets/**", "package.json"];
  await writeFile(path.join(stagingRoot, "package.json"), JSON.stringify(packageJson, null, 2) + "\n", "utf8");
  const outputPath = path.join(vscodeOutput, `visualbridge-${releaseVersion}.vsix`);
  await runNode(path.join(repositoryRoot, "node_modules", "@vscode", "vsce", "vsce"), [
    "package", "--no-dependencies", "--skip-license", "--out", outputPath,
  ], stagingRoot);
  return outputPath;
}

async function packageUnityPackage(releaseVersion, packagesDirectory) {
  const sourceDirectory = path.join(repositoryRoot, "Packages", "com.kyle.visualbridge");
  await assertDirectory(sourceDirectory, "Unity package source is missing.");
  const outputPath = path.join(packagesDirectory, `com.kyle.visualbridge-${releaseVersion}.zip`);
  if (process.platform === "win32") {
    const escapedSource = sourceDirectory.replaceAll("'", "''");
    const escapedOutput = outputPath.replaceAll("'", "''");
    await runCommand("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-ExecutionPolicy",
      "Bypass",
      "-Command",
      `$ErrorActionPreference = 'Stop'; Import-Module Microsoft.PowerShell.Archive; Compress-Archive -Path '${escapedSource}' -DestinationPath '${escapedOutput}' -CompressionLevel Optimal -Force`,
    ], repositoryRoot);
  } else {
    await runCommand("tar", ["-a", "-c", "-f", outputPath, "--mtime", "1970-01-01", "-C", path.dirname(sourceDirectory), path.basename(sourceDirectory)], repositoryRoot);
  }
  return outputPath;
}

async function runNode(script, argumentsList, cwd) {
  return runCommand(process.execPath, [script, ...argumentsList], cwd);
}

async function runCommand(command, argumentsList, cwd) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, argumentsList, { cwd, stdio: "inherit", shell: false, windowsHide: true });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} failed with ${signal ?? `exit code ${code}`}.`));
    });
  });
}

async function exists(filePath) {
  try { await stat(filePath); return true; } catch { return false; }
}
async function assertFile(filePath, message) {
  try { const entry = await stat(filePath); if (!entry.isFile()) throw new Error(message); } catch { throw new Error(message); }
}
async function assertDirectory(directoryPath, message) {
  try { const entry = await stat(directoryPath); if (!entry.isDirectory()) throw new Error(message); } catch { throw new Error(message); }
}
