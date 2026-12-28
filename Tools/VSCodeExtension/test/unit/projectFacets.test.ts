import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type * as vscode from "vscode";
import { createBundleModuleSource } from "../../src/modules/bundleModuleSource";
import { documentFacetFor, loadedModuleDependencies, projectModuleGeneration } from "../../src/modules/documentFacetRegistry";
import type { ProjectContext } from "../../src/project/projectRegistry";

const uri = (fsPath: string, scheme = "file") => ({ fsPath, scheme, toString: () => scheme + ":" + fsPath }) as vscode.Uri;
const id = "visualbridge.fixture.good";
const entry = "fixture.vbmodule.js";
const moduleDefinition = (options?: { readonly version: number }) => ({
  id,
  entry,
  typeMetadata: [],
  export: { formatId: "fixture.runtime.bytes", outputRoot: "Compiled/Fixture", extension: ".bytes" },
  ...(options === undefined ? {} : { options }),
});

test("bundle publication replaces exactly one marker and discards superseded or closed preparations", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "vb-registry-"));
  const code = await readFile(path.resolve("../../Tools/TestSupport/fixtures/ModuleLoaderProject/Modules/good.vbmodule.js"), "utf8");
  const log: string[] = [];
  let trusted = true;
  const config = {
    modulesRoot: uri(path.join(root, "assets")),
    isTrusted: () => trusted, toUri: uri,
    output: { appendLine: (line: string) => { log.push(line); } } as vscode.OutputChannel,
  };
  const source = createBundleModuleSource({ ...config, env: {} });
  t.after(async () => {
    source.dispose();
    await rm(root, { recursive: true, force: true });
  });
  const fixture = async (name: string): Promise<ProjectContext> => {
    const directory = path.join(root, name);
    await mkdir(directory);
    await writeFile(path.join(directory, entry), code.replaceAll("Fixture", name));
    return {
      rootUri: uri(directory), markerUri: uri(path.join(directory, "VisualBridge.vbproject")),
      definition: {
        formatVersion: 2, projectId: name, externRoot: ".", typeMetadata: [], documentRoots: ["Docs"], modules: [moduleDefinition()],
        documentTypes: [{ id: "sample", editor: "fixture", include: ["Docs/*"], exclude: [], catalogs: [] }],
        providers: [],
      },
    };
  };
  const a = await fixture("A1"), b = await fixture("B2");
  const marker = a.markerUri.toString();
  const title = (project: ProjectContext) => documentFacetFor(project, "fixture")?.registration.webviewTitle;
  const skipped = createBundleModuleSource({ ...config, env: { VB_SKIP_MODULES: "1" } });
  await skipped.prepare(a);
  skipped.dispose();
  await source.prepare({ ...a, rootUri: uri(a.rootUri.fsPath, "vscode-remote") });
  assert.equal(log.length, 0);
  await Promise.all([source.prepare(a), source.prepare(b)]);
  assert.deepEqual([title(a), title(b)], ["A1", "B2"]);
  const previous = loadedModuleDependencies(a);
  const pinned = documentFacetFor(b, "fixture");
  const changed = { ...a, definition: { ...a.definition, modules: [moduleDefinition({ version: 2 })] } };
  assert.equal(title(changed), undefined);
  await writeFile(path.join(a.rootUri.fsPath, entry), code.replaceAll("Fixture", "A2"));
  assert.deepEqual(await source.refreshStale!(a), [id]);
  assert.equal(title(a), "A1");
  await source.prepare(a, true, () => false);
  assert.equal(title(a), "A1");
  await source.prepare(a, true);
  assert.equal(title(a), "A2");
  assert.notDeepEqual(loadedModuleDependencies(a), previous);
  assert.equal(documentFacetFor(b, "fixture"), pinned);
  source.rejectModule!(marker, id);
  assert.equal(title(a), undefined);
  assert.equal(title(b), "B2");
  const old = source.prepare(a, true);
  const current = source.prepare(changed, true);
  await Promise.all([old, current]);
  assert.equal(title(a), undefined);
  assert.equal(title(changed), "A2");
  assert.ok(projectModuleGeneration(changed));
  // 旧请求进入异步激活后再发起新请求，让前者最后返回。
  let started!: () => void;
  const activation = new Promise<void>((resolve) => { started = resolve; });
  config.output.appendLine = (line: string) => {
    if (line.includes("fixture.good.activate")) started();
    log.push(line);
  };
  await writeFile(path.join(a.rootUri.fsPath, entry), code.replace("activate(host)", "async activate(host)")
    .replace('host.log("info", "fixture.good.activate");', 'host.log("info", "fixture.good.activate"); await new Promise((resolve) => setTimeout(resolve, 200));'));
  const late = source.prepare(a, true);
  await activation;
  await writeFile(path.join(a.rootUri.fsPath, entry), code.replaceAll("Fixture", "Latest"));
  await source.prepare(changed, true);
  assert.equal(title(changed), "Latest");
  await late;
  assert.equal(title(changed), "Latest");
  // 从 activate 回调中关闭，使关闭时间严格落在读取之后、发布之前。
  config.output.appendLine = (line: string) => {
    if (line.includes("fixture.good.activate")) source.disposeProject(marker);
    log.push(line);
  };
  await source.prepare(a, true);
  assert.equal(title(a), undefined);
  assert.equal(title(changed), undefined);
  assert.deepEqual(source.modules(a), []);
  assert.equal(title(b), "B2");
  trusted = false;
  await source.prepare(b);
  assert.equal(title(b), undefined);
  source.dispose();
  source.dispose();
  assert.equal(log.filter((line) => line.includes("fixture.good.activate")).length, 7);
  assert.equal(log.filter((line) => line.includes("fixture.good.dispose")).length, 7);
});
