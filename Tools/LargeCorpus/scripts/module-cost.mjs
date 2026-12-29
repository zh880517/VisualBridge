/**
 * 单文件与资源分离的成本对照。只写系统临时目录，绝不替换正式 bundle 或分发目标。
 * 使用生产 MCP stdio 服务，子进程的 IPC 通道仅供父进程读取内存。
 */
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const modulesRoot = path.join(root, "Extensions", "Modules");
const marker = "VisualBridge.vbproject";
const projects = ["A", "B", "C", "D"];
const rounds = 5;

if (process.argv[2] === "--serve") {
  process.on("message", () => {
    global.gc();
    const { rss, heapUsed } = process.memoryUsage();
    process.send({ rss, heapUsed });
  });
  process.on("disconnect", () => process.exit(0));
  await import("../../../Source/Hosts/CLI/dist/main.js");
} else {
  const temporary = await mkdtemp(path.join(os.tmpdir(), "vb-module-cost-"));
  try {
    const sizes = await prepare(temporary);
    const samples = { single: [], split: [] };
    for (let round = 0; round < rounds; round++) {
      for (const format of round % 2 ? ["split", "single"] : ["single", "split"]) {
        samples[format].push(await measure(path.join(temporary, format)));
      }
    }
    // 重复取样用独立进程，冷热均按同一四工程顺序串行读取。
    const medians = Object.fromEntries(Object.entries(samples).map(([format, results]) => [
      format,
      Object.fromEntries(Object.keys(results[0]).map((metric) => [
        metric, results.map((result) => result[metric]).sort((a, b) => a - b)[Math.floor(rounds / 2)],
      ])),
    ]));
    console.log(JSON.stringify({
      node: process.version, os: os.release(), cpu: os.cpus()[0].model, projects, rounds, sizes, samples, medians,
    }, undefined, 2));
  } finally {
    await rm(temporary, { recursive: true, force: true, maxRetries: 3 });
  }
}

async function prepare(temporary) {
  const require = createRequire(path.join(modulesRoot, "package.json"));
  const { buildModule } = require("@visualbridge/module-packaging-v2");
  const { modules } = JSON.parse(await readFile(path.join(modulesRoot, "build.targets.json"), "utf8"));
  const source = path.join(root, "UnityProject", "VisualBridgeAuthoring");
  const definition = JSON.parse(await readFile(path.join(source, marker), "utf8"));
  const output = path.join(temporary, "prototype");
  await mkdir(output);
  const sizes = { single: 0, split: 0, sidecars: 0, unpacked: 0, graphOnly: 0 };
  for (const { editor, entry, outfile } of modules) {
    const bundleFile = path.join(modulesRoot, outfile);
    const { webviews } = require(bundleFile);
    const asset = webviews[editor];
    const bytes = Buffer.byteLength(asset.script) + Buffer.byteLength(asset.style);
    sizes.unpacked += bytes;
    if (editor === "graph") sizes.graphOnly = bytes;
    const sidecar = Buffer.from(JSON.stringify(asset));
    const hash = createHash("sha256").update(sidecar).digest("hex");
    const descriptor = path.join(temporary, editor + ".ts");
    // 只保留内容摘要；MCP 不需要拉取资源。原型加载器在首次打开页面时才核验对应字节。
    await writeFile(path.join(output, hash + ".json"), sidecar);
    await writeFile(descriptor, 'globalThis.webviewDigest = "' + hash + '";');
    const built = await buildModule({
      entry, workingDirectory: modulesRoot, outfile: path.join(output, outfile), webviews: { [editor]: descriptor },
    });
    const digest = built.webviews[editor].script.match(/[a-f0-9]{64}/u)?.[0];
    const restored = await readFile(path.join(output, digest + ".json"));
    assert.equal(createHash("sha256").update(restored).digest("hex"), digest);
    assert.deepEqual(JSON.parse(restored.toString()), asset);
    sizes.sidecars += restored.length;
    sizes.single += (await stat(bundleFile)).size;
    sizes.split += built.byteLength;
  }
  for (const format of ["single", "split"]) {
    for (const id of projects) {
      const project = path.join(temporary, format, id);
      await cp(source, project, {
        recursive: true, filter: (file) => path.basename(file) !== "Modules" || format === "single",
      });
      if (format === "split") await cp(output, path.join(project, "Modules"), { recursive: true });
      await writeFile(path.join(project, marker), JSON.stringify({ ...definition, projectId: "bench." + id }));
    }
  }
  return sizes;
}

async function measure(workspace) {
  const child = fork(fileURLToPath(import.meta.url), ["--serve"], {
    cwd: workspace,
    execArgv: ["--expose-gc"],
    silent: true,
    env: { ...process.env, VISUALBRIDGE_WORKSPACE: workspace, VISUALBRIDGE_MODULES_ENABLED: "1" },
  });
  child.stderr.pipe(process.stderr);
  const input = createInterface({ input: child.stdout });
  const lines = input[Symbol.asyncIterator]();
  let sequence = 0;
  async function call(method, params) {
    const id = ++sequence;
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    for (;;) {
      const { done, value } = await lines.next();
      assert.ok(!done, "MCP 服务意外结束");
      const response = JSON.parse(value);
      if (response.id === undefined) continue;
      assert.equal(response.id, id);
      assert.equal(response.error, undefined);
      return response.result;
    }
  }
  async function read() {
    const start = performance.now();
    for (const id of projects) {
      const result = await call("tools/call", {
        name: "visualbridge_project", arguments: { action: "read", projectFile: id + "/" + marker },
      });
      assert.deepEqual(result.structuredContent.data?.supportedEditors, ["entity", "graph", "structured", "table"]);
    }
    return Math.round((performance.now() - start) * 100) / 100;
  }
  try {
    await call("initialize", {
      protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "vb-module-cost", version: "1" },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    const firstMs = await read();
    const cachedMs = await read();
    const usage = once(child, "message");
    child.send("readMemory");
    return { firstMs, cachedMs, ...(await usage)[0] };
  } finally {
    input.close();
    child.stdin.end();
    if (child.connected) child.disconnect();
    if (child.exitCode === null) await once(child, "exit");
  }
}
