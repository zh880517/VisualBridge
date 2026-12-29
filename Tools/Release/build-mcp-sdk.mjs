import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { archive } from "./sdk-archive.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const sdkVersion = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")).config.visualbridgeVersions.sdk;
const output = path.join(root, "Products", "SDK", "MCP", `visualbridge-mcp-sdk-${sdkVersion}.tgz`);
const sourceRoot = path.join(root, "SDK", "MCP", "dist");
const files = {
  "package.json": JSON.stringify({
    name: "@visualbridge/mcp-sdk",
    version: sdkVersion,
    type: "module",
    license: "UNLICENSED",
    types: "./index.d.ts",
    exports: { ".": { types: "./index.d.ts", import: "./index.js" } },
  }, null, 2) + "\n",
  "index.js": (await readFile(path.join(sourceRoot, "index.js"), "utf8")).replace(/\/\/# sourceMappingURL=.*/g, "").trimEnd() + "\n",
  "index.d.ts": (await readFile(path.join(sourceRoot, "index.d.ts"), "utf8")).replace(/\/\/# sourceMappingURL=.*/g, "").trimEnd() + "\n",
};
const bytes = archive(files);
if (process.argv.includes("--check")) {
  const current = await readFile(output);
  assert.deepEqual(current, bytes, "MCP SDK 归档与当前 SDK 源码不一致");
  await checkExternal(output);
  console.log("[mcp-sdk] 字节基线、独立安装和类型装载通过");
} else {
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, bytes);
  console.log("[mcp-sdk] " + path.relative(root, output));
}

async function checkExternal(archivePath) {
  const cwd = await mkdtemp(path.join(tmpdir(), "visualbridge-mcp-sdk-"));
  try {
    await writeFile(path.join(cwd, "package.json"), JSON.stringify({ private: true, type: "module" }));
    const npm = process.env.npm_execpath;
    if (!npm) throw new Error("请通过 npm run check:sdk 执行独立安装检查");
    execFileSync(process.execPath, [npm, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", archivePath], { cwd, stdio: "inherit" });
    const probe = await import(pathToFileURL(path.join(cwd, "node_modules", "@visualbridge", "mcp-sdk", "index.js")).href);
    assert.equal(probe.mcpToolNames.length, 8);
    assert.equal(probe.decodeMcpToolRequest({ name: probe.mcpToolNames[0], input: {} }).name, probe.mcpToolNames[0]);
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
