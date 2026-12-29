import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, link, mkdir, readdir, rm, cp } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  FileDocumentStore, ProjectConflict, SourceConflictError, checkRuntimeDrift, declaredDocuments, discoverProjects,
  parseProjectFile, projectEntry, projectFilePath, relativeFile, sha256, sourceMappings, sourcePath, withProjectLock,
} from "@visualbridge/adapters-v2";
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createMcpServer } from "@visualbridge/mcp-host-v2/stdio";
import { createV2McpPorts } from "../../Source/Hosts/CLI/dist/v2-runtime.js";

async function sandbox(context) {
  const root = await mkdtemp(join(tmpdir(), "visualbridge-host-adapters-"));
  context.after(() => rm(root, { force: true, recursive: true }));
  return root;
}

test("工程发现仅收录正式目录，包含规则、排除规则与元数据分流一致", async context => {
  const root = await sandbox(context);
  const fixture = join(root, "workspace");
  await cp("Tools/TestSupport/fixtures/StructuredSemanticProject", fixture, { recursive: true });
  await mkdir(join(root, "Library"));
  await writeFile(join(root, "Library", "VisualBridge.vbproject"), "invalid");
  await mkdir(join(fixture, "Config", "Excluded"));
  await writeFile(join(fixture, "Config", "Excluded", "Ignore.gamesettings"), "{}");
  assert.deepEqual(await discoverProjects(root), ["workspace/VisualBridge.vbproject"]);
  const parsed = parseProjectFile(await readFile(join(fixture, "VisualBridge.vbproject"), "utf8"));
  assert.equal(parsed.success, true);
  const project = parsed.value;
  assert.equal(projectEntry(project, "VisualBridge.vbproject"), "metadata");
  assert.equal(projectEntry(project, "Catalog/Game.vbstructuredcatalog"), "metadata");
  assert.equal(projectEntry(project, "Config/Excluded/Ignore.gamesettings"), undefined);
  assert.equal(relativeFile(fixture, join(root, "external.ts")), undefined);
  assert.equal(relativeFile(fixture, join(fixture, "Config", "Game.gamesettings")), "Config/Game.gamesettings");
  assert.deepEqual((await declaredDocuments(fixture, project)).map(doc => doc.path),
    ["Config/Game.gamesettings", "Tables/Skills_Main.skillstable"]);
  const duplicate = { ...project.documentTypes[0], id: "collision" };
  await assert.rejects(() => declaredDocuments(fixture, { ...project, documentTypes: [...project.documentTypes, duplicate] }), /ambiguous/i);
});

test("工程写入拒绝非规范路径与多重硬链接", async context => {
  const root = await sandbox(context);
  for (const path of [".", "../outside", "A\\B", "A:stream", "A//B", "C:/test", "/tmp"]) {
    assert.throws(() => sourcePath(path));
  }
  await writeFile(join(root, "original"), "original");
  await link(join(root, "original"), join(root, "alias"));
  await assert.rejects(() => projectFilePath(root, "alias"), /alias/i);
});

test("跨文件原子提交包含新增、替换、删除与不可重入的写锁", async context => {
  const root = await sandbox(context);
  const original = Buffer.from("original");
  const changed = Buffer.from("changed");
  await writeFile(join(root, "a"), original);
  await writeFile(join(root, "b"), original);
  await withProjectLock(root, async commit => {
    await assert.rejects(() => withProjectLock(root, () => assert.fail("不可覆盖活锁")), ProjectConflict);
    await commit([
      { path: "a", before: sha256(original), bytes: changed },
      { path: "b", before: sha256(original), bytes: null },
      { path: "folder/new", before: null, bytes: original },
    ]);
  });
  assert.deepEqual(await readFile(join(root, "a")), changed);
  assert.deepEqual(await readFile(join(root, "folder", "new")), original);
  await assert.rejects(readFile(join(root, "b")), { code: "ENOENT" });
  assert.deepEqual(await readdir(join(root, ".visualbridge")), []);
});

test("同批后续文件冲突时不得落盘前序文件，拒绝重复与保留路径", async context => {
  const root = await sandbox(context);
  await writeFile(join(root, "second"), "external");
  const first = { path: "first", before: null, bytes: Buffer.from("first") };
  await assert.rejects(() => withProjectLock(root, commit => commit([first, { ...first, path: "second" }])), ProjectConflict);
  await assert.rejects(() => withProjectLock(root, commit => commit([first, { ...first, path: "FIRST" }])));
  await assert.rejects(() => withProjectLock(root, commit => commit([{ ...first, path: ".visualbridge/write.lock" }])));
  assert.deepEqual((await readdir(root)).sort(), [".visualbridge", "second"]);
  assert.equal(await readFile(join(root, "second"), "utf8"), "external");
});

for (const state of ["prepared", "committed", "external"]) {
  test("恢复事务日志 " + state, async context => {
    const root = await sandbox(context);
    const id = randomUUID();
    const tx = join(root, ".visualbridge");
    const backup = join(root, "source.vbtx-" + id + ".original");
    const file = join(root, "source");
    const journal = join(tx, "transaction.json");
    await mkdir(tx);
    await writeFile(backup, "before");
    await writeFile(file, state === "external" ? "external" : "after");
    await writeFile(journal, JSON.stringify({
      id, committed: state === "committed",
      items: [{ path: "source", before: sha256("before"), after: sha256("after") }],
    }));
    if (state === "external") {
      await assert.rejects(() => withProjectLock(root, () => assert.fail()), /inspection/);
      assert.equal(await readFile(file, "utf8"), "external");
      assert.equal(await readFile(backup, "utf8"), "before");
      assert.equal(JSON.parse(await readFile(journal, "utf8")).id, id);
      return;
    }
    await withProjectLock(root, async () => {
      assert.equal(await readFile(file, "utf8"), state === "committed" ? "after" : "before");
    });
    await assert.rejects(readFile(backup), { code: "ENOENT" });
    assert.deepEqual(await readdir(tx), []);
  });
}

test("文件存储保存必须持有最新哈希，源映射区分相同、漂移和未知", async context => {
  const root = await sandbox(context);
  const store = new FileDocumentStore(new Map([["p", root]]));
  const selector = { projectId: "p", sourcePath: "a" };
  await writeFile(join(root, "a"), "before");
  const snapshot = await store.read(selector);
  assert.equal(snapshot.contentHash, sha256("before"));
  const next = await store.write({ ...selector, expectedHash: snapshot.contentHash, text: "after" });
  assert.equal(next.contentHash, sha256("after"));
  await assert.rejects(() => store.write({ ...selector, expectedHash: snapshot.contentHash, text: "conflict" }), SourceConflictError);
  await assert.rejects(() => store.read({ ...selector, sourcePath: "../a" }));
  await assert.rejects(() => store.read({ ...selector, projectId: "outside" }));
  const mapping = { documentTypeId: "sample", documentId: "demo", sourcePath: "a", sourceSha256: next.contentHash };
  const sources = sourceMappings([mapping, { ...mapping, sourceSha256: snapshot.contentHash }, { ...mapping, sourcePath: "missing" }]);
  assert.deepEqual((await checkRuntimeDrift(sources, [root])).map(entry => entry.drift), [false, true, "unknown"]);
});

test("MCP 注册的真实路由校验工程选择器，拒绝缺少操作判别字段的写请求", async context => {
  const root = await sandbox(context);
  await cp("Tools/TestSupport/fixtures/StructuredSemanticProject", root, { recursive: true });
  const server = createMcpServer(await createV2McpPorts({ projectRoot: root }));
  const client = new Client({ name: "test-client", version: "1" });
  const [left, right] = InMemoryTransport.createLinkedPair();
  context.after(async () => { await client.close(); await server.close(); });
  await Promise.all([client.connect(left), server.connect(right)]);
  assert.equal((await client.listTools()).tools.length, 8);
  const projectFile = "VisualBridge.vbproject";
  const read = await client.callTool({ name: "visualbridge_project", arguments: { projectFile, action: "read" } });
  assert.equal(read.structuredContent.status, "ok");
  assert.match(JSON.stringify(read.structuredContent.data), /visualbridge\.structured-semantics/);
  const file = "Config/Game.gamesettings";
  const before = await readFile(join(root, file));
  const invalid = await client.callTool({ name: "visualbridge_apply_operations", arguments: {
    projectFile, path: file, documentTypeId: "sample.game.settings", editor: "structured", baseHash: sha256(before), operations: [{}],
  } });
  assert.equal(invalid.isError, true);
  assert.deepEqual(await readFile(join(root, file)), before);
});
