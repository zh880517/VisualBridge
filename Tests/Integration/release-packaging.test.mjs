import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import JSZip from "jszip";
import { test } from "node:test";
import {
  assertTargetCompatibility,
  buildMetadataReleaseAssets,
  hashFile,
} from "../../Tools/Release/metadata-release.mjs";
import { installMetadataTools, verifyReleaseManifest } from "../../Tools/Release/install-metadata-tools.mjs";

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, "../..");

test("Metadata Release 资产按 RID、Provider 和 canonical Abstractions 完整且可重复", async t => {
  const output = await mkdtemp(path.join(os.tmpdir(), "visualbridge-t13-assets-"));
  t.after(() => rm(output, { recursive: true, force: true }));
  const first = await buildMetadataReleaseAssets({ version: "9.9.9", outputRoot: output, fixture: true });
  const firstBytes = new Map(await Promise.all(first.map(async asset => [asset.fileName, await readFile(asset.outputPath)])));
  const second = await buildMetadataReleaseAssets({ version: "9.9.9", outputRoot: output, fixture: true });
  assert.deepEqual(second.map(asset => asset.fileName).sort(), first.map(asset => asset.fileName).sort());
  for (const asset of second) assert.deepEqual(await readFile(asset.outputPath), firstBytes.get(asset.fileName));

  const cli = await JSZip.loadAsync(await readFile(path.join(output, "visualbridge-metadata-cli-9.9.9-win-x64.zip")));
  const runtime = JSON.parse(await cli.files["bin/win-x64/metadata-cli.runtime.json"].async("string"));
  assert.deepEqual(runtime, { targetFramework: "net10.0", rid: "win-x64", selfContained: true, version: "9.9.9" });
  const provider = await JSZip.loadAsync(await readFile(path.join(output, "visualbridge-metadata-providers-9.9.9.zip")));
  const abstractions = Object.keys(provider.files).filter(name => name.endsWith("VisualBridge.Metadata.Abstractions.dll"));
  assert.deepEqual(abstractions, ["abstractions/VisualBridge.Metadata.Abstractions.dll"]);
  assert.ok(provider.files["metadata-provider.json"]);
  assert.ok(provider.files["metadata-provider.compatibility.json"]);
  assert.ok(provider.files["schemas/visualbridge-metadata-provider.schema.json"]);
});

test("Release Manifest 收集 metadata 资产并验证 SHA256SUMS", async t => {
  const products = await mkdtemp(path.join(os.tmpdir(), "visualbridge-t13-products-"));
  t.after(() => rm(products, { recursive: true, force: true }));
  for (const directory of ["VSCode", "Packages", "Docs", "SDK/Module", "SDK/MCP", "Modules", "ModuleSources", "ModuleBuilder"]) {
    await cp(path.join(root, "Products", directory), path.join(products, directory), { recursive: true });
  }
  await cp(path.join(root, "Products", "Metadata"), path.join(products, "Metadata"), { recursive: true }).catch(async () => {
    await buildMetadataReleaseAssets({ version: "0.1.0", outputRoot: path.join(products, "Metadata"), fixture: true });
  });
  await writeFile(path.join(products, "VSCode", "visualbridge-0.1.0.vsix"), "vsix\n");
  await writeFile(path.join(products, "Packages", "com.kyle.visualbridge-0.1.0.zip"), "unity\n");
  await writeFile(path.join(products, "Docs", "VisualBridge-TargetProjectDocs-0.1.0.zip"), "docs\n");
  const release = path.join(products, "Release");
  await run(process.execPath, [path.join(root, "Tools/Release/generate-manifest.mjs"), "--version", "0.1.0", "--products-root", products, "--output", release], { cwd: root });
  const { manifest } = await verifyReleaseManifest(release);
  assert.equal(manifest.assets.filter(asset => asset.kind === "metadata-cli").length, 3);
  assert.equal(manifest.assets.filter(asset => asset.kind === "metadata-providers").length, 1);
  for (const asset of manifest.assets) assert.equal(await hashFile(path.join(release, asset.fileName)), asset.sha256);
  assert.equal((await readFile(path.join(release, "SHA256SUMS"), "utf8")).trim().split(/\r?\n/u).length, manifest.assets.length);
});

test("离线目标工程安装采用 staging，canonical copy 唯一且坏包不破坏旧工具", async t => {
  const products = await mkdtemp(path.join(os.tmpdir(), "visualbridge-t13-install-products-"));
  const target = await mkdtemp(path.join(os.tmpdir(), "visualbridge-t13-install-target-"));
  t.after(async () => { await rm(products, { recursive: true, force: true }); await rm(target, { recursive: true, force: true }); });
  for (const directory of ["VSCode", "Packages", "Docs", "SDK/Module", "SDK/MCP", "Modules", "ModuleSources", "ModuleBuilder"]) {
    await cp(path.join(root, "Products", directory), path.join(products, directory), { recursive: true });
  }
  await buildMetadataReleaseAssets({ version: "0.1.0", outputRoot: path.join(products, "Metadata"), fixture: true });
  await writeFile(path.join(products, "VSCode", "visualbridge-0.1.0.vsix"), "vsix\n");
  await writeFile(path.join(products, "Packages", "com.kyle.visualbridge-0.1.0.zip"), "unity\n");
  await writeFile(path.join(products, "Docs", "VisualBridge-TargetProjectDocs-0.1.0.zip"), "docs\n");
  const release = path.join(products, "Release");
  await run(process.execPath, [path.join(root, "Tools/Release/generate-manifest.mjs"), "--version", "0.1.0", "--products-root", products, "--output", release], { cwd: root });

  const oldTools = path.join(target, "VisualBridge", "Tools", "Metadata");
  await mkdir(oldTools, { recursive: true });
  await writeFile(path.join(oldTools, "old-tool.txt"), "keep\n");
  const installed = await installMetadataTools({ releaseRoot: release, targetProject: target, rid: "win-x64" });
  assert.equal(installed.rid, "win-x64");
  assert.equal(await readFile(path.join(target, "VisualBridge", "Tools", "Metadata", "bin", "win-x64", "visualbridge-metadata-cli.exe"), "utf8").then(value => value.includes("win-x64")), true);
  assert.equal(await stat(path.join(target, "VisualBridge", "Source", "Contracts")) instanceof Object, true);
  assert.equal(await stat(path.join(target, "VisualBridge", "entries", "shared.ts")) instanceof Object, true);
  const installedAbstractions = await findFiles(path.join(target, "VisualBridge", "Tools", "Metadata"), "VisualBridge.Metadata.Abstractions.dll");
  assert.deepEqual(installedAbstractions, [path.join(target, "VisualBridge", "Tools", "Metadata", "bin", "win-x64", "VisualBridge.Metadata.Abstractions.dll")]);
  assert.equal(JSON.parse(await readFile(path.join(oldTools, "visualbridge-metadata-tools-manifest.json"), "utf8")).metadataCli.rid, "win-x64");

  const sentinel = path.join(target, "VisualBridge", "Tools", "Metadata", "sentinel.txt");
  await writeFile(sentinel, "preserve\n");
  const manifestPath = path.join(release, "visualbridge-release.json");
  const originalManifest = await readFile(manifestPath, "utf8");
  const mismatchedManifest = JSON.parse(originalManifest);
  mismatchedManifest.assets.find(asset => asset.kind === "metadata-cli" && asset.fileName.endsWith("-win-x64.zip")).version = "9.9.9";
  await writeFile(manifestPath, JSON.stringify(mismatchedManifest, null, 2) + "\n");
  await assert.rejects(() => installMetadataTools({ releaseRoot: release, targetProject: target, rid: "win-x64" }), /Release version/u);
  await writeFile(manifestPath, originalManifest);
  const providerAsset = (await readdir(release)).find(name => name.startsWith("visualbridge-metadata-providers-"));
  await writeFile(path.join(release, providerAsset), Buffer.from("tampered"));
  await assert.rejects(() => installMetadataTools({ releaseRoot: release, targetProject: target, rid: "win-x64" }), /SHA-256 mismatch/u);
  assert.equal(await readFile(sentinel, "utf8"), "preserve\n");
});

test("Provider target framework 和 RID 必须在 CLI 兼容矩阵内", () => {
  assert.equal(assertTargetCompatibility({ rid: "linux-x64" }), true);
  assert.throws(() => assertTargetCompatibility({ providerTargetFramework: "net9.0", rid: "linux-x64" }), /incompatible/u);
  assert.throws(() => assertTargetCompatibility({ providerRids: ["win-x64"], rid: "linux-x64" }), /does not support/u);
  assert.throws(() => assertTargetCompatibility({ rid: "linux-arm64" }), /Unsupported/u);
});

async function findFiles(directory, suffix) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await findFiles(full, suffix));
    else if (entry.name === suffix) result.push(full);
  }
  return result.sort();
}
