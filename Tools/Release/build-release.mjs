import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { stageExtension } from "./stage-vscode.mjs";
import { buildMetadataReleaseAssets } from "./metadata-release.mjs";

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
const docsOutput = path.join(repositoryRoot, "Products", "Docs");
const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "visualbridge-release-"));

try {
  await mkdir(vscodeOutput, { recursive: true });
  await mkdir(packagesOutput, { recursive: true });
  await mkdir(docsOutput, { recursive: true });
  const vsixPath = await packageVscodeExtension(version, temporaryRoot);
  // 两份离线包共用知识库原文，构建时不改写 UPM 源目录。
  const stagedPackage = path.join(temporaryRoot, "com.kyle.visualbridge");
  const stagedDocs = path.join(stagedPackage, "Documentation~");
  await cp(path.join(repositoryRoot, "Packages", "com.kyle.visualbridge"), stagedPackage, { recursive: true });
  const guide = "AgentInstallation.md";
  await cp(path.join(repositoryRoot, guide), path.join(stagedDocs, guide));
  const unityPackagePath = await packageUnityPackage(version, packagesOutput, stagedPackage);
  const documentationPath = await packageTargetDocumentation(version, docsOutput, stagedDocs);
  const metadataAssets = await buildMetadataReleaseAssets({
    version,
    outputRoot: path.join(repositoryRoot, "Products", "Metadata"),
    fixture: process.env.VISUALBRIDGE_METADATA_FIXTURE === "1",
  });
  await writeFile(path.join(vscodeOutput, `.release-${version}.json`), JSON.stringify({
    source: "Source/Hosts/VSCode",
    version,
    vsix: path.basename(vsixPath),
  }, null, 2) + "\n", "utf8");

  await runNode(path.join(repositoryRoot, "Tools", "Release", "generate-manifest.mjs"), ["--version", version, "--output", outputRoot], repositoryRoot);
  console.log(`[release] VSIX ${path.relative(repositoryRoot, vsixPath)}`);
  console.log(`[release] Unity package ${path.relative(repositoryRoot, unityPackagePath)}`);
  console.log(`[release] Target-project docs ${path.relative(repositoryRoot, documentationPath)}`);
  console.log(`[release] Metadata assets ${metadataAssets.map(asset => asset.fileName).join(", ")}`);
  console.log(`[release] manifest ${path.relative(repositoryRoot, path.join(outputRoot, "visualbridge-release.json"))}`);
} finally {
  await rm(temporaryRoot, { recursive: true, force: true });
}

async function packageTargetDocumentation(releaseVersion, outputDirectory, sourceDirectory) {
  await assertDirectory(sourceDirectory, "Target-project documentation source is missing.");
  const zip = new JSZip();
  const names = (await readdir(sourceDirectory)).filter(name => name.endsWith(".md")).sort();
  for (const name of names) {
    zip.file(name, await readFile(path.join(sourceDirectory, name)), { date: new Date(0), createFolders: false });
  }
  const outputPath = path.join(outputDirectory, `VisualBridge-TargetProjectDocs-${releaseVersion}.zip`);
  const bytes = await zip.generateAsync({
    type: "nodebuffer",
    platform: "DOS",
    compression: "DEFLATE",
    compressionOptions: { level: 9 },
  });
  await writeFile(outputPath, bytes);
  return outputPath;
}

async function packageVscodeExtension(releaseVersion, temporaryDirectory) {
  const sourceRoot = path.join(repositoryRoot, "Source", "Hosts", "VSCode");
  await assertFile(path.join(sourceRoot, "dist", "extension.cjs"), "VS Code host is not built. Run the platform build first.");
  const stagingRoot = path.join(temporaryDirectory, "visualbridge-vscode");
  await mkdir(stagingRoot, { recursive: true });
  await stageExtension(stagingRoot, releaseVersion);
  const outputPath = path.join(vscodeOutput, `visualbridge-${releaseVersion}.vsix`);
  await runNode(path.join(repositoryRoot, "node_modules", "@vscode", "vsce", "vsce"), [
    "package", "--no-dependencies", "--skip-license", "--out", outputPath,
  ], stagingRoot);
  return outputPath;
}

async function packageUnityPackage(releaseVersion, packagesDirectory, sourceDirectory) {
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
