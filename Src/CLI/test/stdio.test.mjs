import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, unlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { createIsolationProjects } from "../../../Tools/TestSupport/fixtures/ProjectModuleIsolation/fixture.mjs";
import {
  createProviderFixture,
  readProviderEvents,
  waitForProviderEvent,
} from "../../../Src/Common/NodeHost/test/providerFixture.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(packageRoot, "../..");
const serverPath = path.join(packageRoot, "dist", "cli.js");

test("MCP isolation keeps schemas project-local across A, B and A in one stdio connection", async () => {
  await withIsolation(async ({ client, a, a2, b, projectA, projectB }) => {
    const read = (projectFile) => call(client, "visualbridge_project", { action: "read", projectFile });
    const probe = (project) => project.modules[0].editors[0].operationSchema.title;
    const first = await read(projectA);
    const other = await read(projectB);
    const last = await read(projectA);
    assert.deepEqual([probe(first), probe(other), probe(last)], ["A1", "B2", "A1"]);
    assert.equal(first.modules[0].sdkVersion, "0.2.0");
    assert.deepEqual(first, last);
    assert.equal(await readFile(path.join(a, "Modules/probe.evaluated"), "utf8"), "1");
    const entry = path.join(a, "Modules/probe.vbmodule.js");
    const operation = {
      kind: "move",
      source: { projectId: "IsolationA", documentTypeId: "probe", editor: "probe", path: "Docs/Main.probe" },
      target: { projectId: "IsolationA", documentTypeId: "probe", editor: "probe", path: "Docs/Moved.probe" },
    };
    const preview = await call(client, "visualbridge_document_lifecycle", {
      projectFile: projectA, action: "preview", operation,
    });
    // Core 已将计划和依赖规范化为字符串，两端必须直接散列完全相同的 UTF-8 字节。
    assert.equal(preview.previewHash, hash(Buffer.from(preview.planPayload)));
    assert.equal(preview.dependencies.find((item) => item.kind === "project").hash, hash(Buffer.from(JSON.stringify({
      modules: [{ hash: first.modules[0].sha256, path: first.modules[0].entry }],
      project: { hash: hash(await readFile(path.join(a, "VisualBridge.vbproject"))), path: "VisualBridge.vbproject" },
    }))));
    const rename = {
      projectFile: projectA, kind: "document", target: { documentTypeId: "probe" },
      oldValue: "probe-main", newValue: "probe-renamed",
    };
    const refactor = await call(client, "visualbridge_refactor_reference", { ...rename, action: "preview" });
    await writeFile(entry, a2);
    const [updated, concurrent] = await Promise.all([read(projectA), read(projectA)]);
    assert.deepEqual(updated, concurrent);
    assert.equal(probe(updated), "A2");
    assert.equal(await readFile(path.join(a, "Modules/probe.evaluated"), "utf8"), "11");
    const moved = await call(client, "visualbridge_document_lifecycle", lifecycleApply(projectA, operation, preview));
    assert.equal(moved.status, "conflict");
    const renamed = await call(client, "visualbridge_refactor_reference", {
      ...rename, action: "apply", previewHash: refactor.previewHash, baseHashes: refactor.baseHashes,
    });
    assert.equal(renamed.status, "conflict");
    assert.equal(renamed.reason, "previewHashMismatch");
    assert.equal(JSON.parse(await readFile(path.join(a, operation.source.path), "utf8")).documentId, "probe-main");
    await assert.rejects(readFile(path.join(a, operation.target.path)), { code: "ENOENT" });
    assert.notEqual(updated.modules[0].sha256, first.modules[0].sha256);
    assert.equal(updated.modules[0].version, first.modules[0].version);
    assert.equal(probe(await read(projectB)), "B2");
    assert.equal(await readFile(path.join(b, "Modules/probe.evaluated"), "utf8"), "1");
    await unlink(entry);
    const missing = await read(projectA);
    assert.equal(missing.modules[0].status, "failed");
    assert.deepEqual(missing.supportedEditors, []);
    assert.equal(await expectToolError(client, "visualbridge_document", {
      projectFile: projectA, action: "read", documentTypeId: "probe", editor: "probe", path: "Docs/Main.probe",
    }), "document.editorUnsupported");
    await writeFile(entry, a2);
    assert.equal(probe(await read(projectA)), "A2");
    assert.deepEqual(await read(projectB), other);
  });
});

test("MCP isolation rejects a bundle replacement during an in-flight transaction", async () => {
  await withIsolation(async ({ client, a, a2, projectA }) => {
    const entry = path.join(a, "Modules/probe.vbmodule.js");
    const original = await readFile(entry, "utf8");
    // 在临时副本的 render 返回前精确切换实现，不依赖文件轮询或并发时序。
    await writeFile(entry, original + `
      const original = module.exports;
      module.exports = {
        ...original,
        activate(host) {
          const registration = original.activate(host);
          const facet = registration.editors.find(item => item.editor === "probe").semantic;
          const render = facet.renderSources.bind(facet);
          facet.renderSources = async (...args) => {
            const result = await render(...args);
            require("node:fs").writeFileSync(${JSON.stringify(entry)}, ${JSON.stringify(a2)});
            return result;
          };
          return registration;
        },
      };
    `);
    const document = { projectFile: projectA, documentTypeId: "probe", editor: "probe", path: "Docs/Main.probe" };
    const bytes = await readFile(path.join(a, document.path));
    const read = () => call(client, "visualbridge_document", { ...document, action: "read" });
    const before = await read();
    assert.equal(before.marker, "A1");
    const commit = await call(client, "visualbridge_apply_operations", {
      ...document, baseHash: before.baseHash, operations: [{ type: "probe.setText", text: "Updated" }],
    });
    assert.equal(commit.status, "conflict");
    assert.equal(commit.reason, "dependencyChanged");
    assert.deepEqual(await readFile(path.join(a, document.path)), bytes);
    assert.equal((await read()).marker, "A2");
  });
});

test("MCP isolation reports SDK drift, missing capabilities, and rejects incompatible API before activation", async () => {
  await withIsolation(async ({ client, a, projectA }) => {
    const entry = path.join(a, "Modules/probe.vbmodule.js");
    const original = await readFile(entry, "utf8");
    const events = path.join(a, "events.txt");
    async function version(manifest, activation = "") {
      await writeFile(entry, original + `
        const original = module.exports;
        const event = name => require("node:fs").appendFileSync(${JSON.stringify(events)}, name);
        module.exports = {
          ...original,
          manifest: { ...original.manifest, ${manifest} },
          activate(host) {
            event("+");
            const registration = original.activate(host);
            ${activation}
            return { ...registration, dispose() { event("-"); } };
          },
        };
      `);
      return call(client, "visualbridge_project", { action: "read", projectFile: projectA });
    }
    const legacy = await version("sdkVersion: undefined");
    assert.deepEqual(legacy.supportedEditors, ["probe", "second"]);
    assert.deepEqual(legacy.modules[0].diagnostics, []);
    const drift = await version("sdkVersion: '0.1.0'", "delete registration.editors[1].mcp;");
    assert.deepEqual(drift.supportedEditors, ["probe"]);
    assert.equal(drift.modules[0].sdkVersion, "0.1.0");
    assert.deepEqual(drift.modules[0].diagnostics.map(({ severity, code }) => [severity, code]), [
      ["warning", "module.sdkVersionMismatch"],
    ]);
    const second = drift.modules[0].editors[1];
    assert.equal(second.adapterAvailable, false);
    assert.equal(second.operationSchema.title, "A1-second");
    assert.deepEqual(second.missingCapabilities, ["mcp"]);
    const read = await client.callTool({
      name: "visualbridge_document",
      arguments: {
        action: "read", projectFile: projectA, documentTypeId: "second", editor: "second", path: "Docs/Main.second",
      },
    });
    assert.equal(read.structuredContent.error.details.reason, "missingCapabilities");
    assert.deepEqual(read.structuredContent.error.details.missingCapabilities, ["mcp"]);
    const invalid = await version("apiVersion: 2");
    assert.deepEqual(invalid.supportedEditors, []);
    assert.equal(invalid.modules[0].status, "disabled");
    assert.equal(invalid.modules[0].diagnostics[0].code, "module.apiVersionMismatch");
    assert.equal(await readFile(events, "utf8"), "++--");
    await version("version: '3.0.0'");
    await unlink(path.join(a, "VisualBridge.vbproject"));
    await call(client, "visualbridge_project", { action: "discover" });
    await call(client, "visualbridge_project", { action: "discover" });
    assert.equal(await readFile(events, "utf8"), "++--+-");
  });
});

test("MCP isolation routes both editors and Dialogue through create, lookup, refactor and apply", async () => {
  await withIsolation(async ({ client, a, b, projectA, projectB }) => {
    const project = await call(client, "visualbridge_project", { action: "read", projectFile: projectB });
    assert.deepEqual(project.modules[0].editors.map((entry) => entry.operationSchema.title), ["B2", "B2-second"]);
    assert.deepEqual(project.supportedEditors, ["dialogue", "probe", "second"]);
    const declared = await call(client, "visualbridge_project", { action: "listDocuments", projectFile: projectB });
    assert.equal(declared.results.length, 3);
    assert.ok(declared.results.every((entry) => entry.adapterAvailable));
    for (const [editor, marker] of [["probe", "B2"], ["second", "B2-second"], ["dialogue", "Dialogue"]]) {
      const selector = { projectFile: projectB, documentTypeId: editor, editor };
      const document = { ...selector, path: "Docs/Main." + editor };
      const bytes = await readFile(path.join(b, document.path));
      const catalog = await call(client, "visualbridge_catalog", { ...selector, action: "read" });
      assert.equal(catalog.marker, marker);
      const read = await call(client, "visualbridge_document", { ...document, action: "read" });
      assert.equal(read.marker, marker);
      assert.equal(read.valid, true);
      assert.deepEqual(read.diagnostics, []);
      const line = await call(client, "visualbridge_references", {
        projectFile: projectB, action: "resolve", kind: editor + ".line", target: {}, value: "line1",
      });
      assert.equal(line.status, "resolved");
      assert.equal(line.candidates[0].title, marker);
      assert.deepEqual(line.candidates[0].location, {
        projectId: "IsolationB", documentTypeId: editor, path: document.path,
        documentId: editor + "-main", elementKind: "line", elementId: "line1",
      });
      const operation = {
        kind: "create",
        target: { projectId: "IsolationB", documentTypeId: editor, editor, path: "Docs/New." + editor },
        parameters: { documentId: editor + "-new" },
      };
      const preview = await call(client, "visualbridge_document_lifecycle", {
        projectFile: projectB, action: "preview", operation,
      });
      const created = await call(client, "visualbridge_document_lifecycle", lifecycleApply(projectB, operation, preview));
      assert.equal(created.status, "applied");
      assert.equal(JSON.parse(await readFile(path.join(b, operation.target.path), "utf8")).text, marker);
      const newDocument = { ...selector, path: operation.target.path };
      const current = await call(client, "visualbridge_document", { ...newDocument, action: "read" });
      const apply = (text, baseHash) => call(client, "visualbridge_apply_operations", {
        ...newDocument, baseHash, operations: [{ type: editor + ".setText", text }],
      });
      assert.equal((await apply("Updated", current.baseHash)).status, "applied");
      const expected = { documentId: editor + "-new", entryId: editor + "-new-line", text: "Updated", target: editor + "-main" };
      const reopened = await call(client, "visualbridge_document", { ...newDocument, action: "read" });
      assert.deepEqual(reopened.document, expected);
      assert.deepEqual(reopened.diagnostics, []);
      const invalid = await apply("", reopened.baseHash);
      assert.equal(invalid.status, "invalid");
      assert.equal(invalid.diagnostics[0].code, "line.invalid");
      assert.equal(await readFile(path.join(b, newDocument.path), "utf8"), JSON.stringify(expected, null, 2) + "\n");
      assert.deepEqual(await readFile(path.join(b, document.path)), bytes);
      const rename = {
        projectFile: projectB, kind: "document", target: { documentTypeId: editor },
        oldValue: editor + "-main", newValue: "renamed-" + editor,
      };
      const refactor = await call(client, "visualbridge_refactor_reference", { ...rename, action: "preview" });
      assert.deepEqual(refactor.sources.map((entry) => entry.path), [document.path, newDocument.path]);
      const renamed = await call(client, "visualbridge_refactor_reference", {
        ...rename, action: "apply", previewHash: refactor.previewHash, baseHashes: refactor.baseHashes,
      });
      assert.equal(renamed.status, "applied");
      assert.deepEqual(JSON.parse(await readFile(path.join(b, newDocument.path), "utf8")), {
        ...expected, target: rename.newValue,
      });
      assert.deepEqual(JSON.parse(await readFile(path.join(b, document.path), "utf8")), {
        ...read.document, target: rename.newValue, documentId: rename.newValue,
      });
      if (editor !== "dialogue") {
        const original = await call(client, "visualbridge_document", { ...document, projectFile: projectA, action: "read" });
        assert.equal(original.marker, marker.replace("B2", "A1"));
        assert.deepEqual(await readFile(path.join(a, document.path)), bytes);
      }
    }
  });
});

test("MCP isolation evaluates no module when not enabled and rejects request overrides", async () => {
  await withIsolation(async ({ client, b, projectB }) => {
    const project = await call(client, "visualbridge_project", { action: "read", projectFile: projectB });
    assert.equal(project.modulesEnabled, false);
    assert.deepEqual(project.supportedEditors, []);
    const args = {
      action: "read", projectFile: projectB, documentTypeId: "dialogue", editor: "dialogue", path: "Docs/Main.dialogue",
    };
    assert.equal(await expectToolError(client, "visualbridge_document", args), "document.editorUnsupported");
    const escalation = await client.callTool({ name: "visualbridge_document", arguments: { ...args, modulesEnabled: true } });
    assert.equal(escalation.isError, true);
    for (const name of ["probe", "dialogue"]) {
      await assert.rejects(readFile(path.join(b, "Modules", name + ".evaluated")), { code: "ENOENT" });
    }
  }, { VISUALBRIDGE_MODULES_ENABLED: "" });
});

async function withIsolation(action, environment) {
  const root = await mkdtemp(path.join(tmpdir(), "vb-mcp-isolation-"));
  let running;
  try {
    const projects = await createIsolationProjects(root);
    running = await startClient(root, environment);
    const { client } = running;
    const discovered = await call(client, "visualbridge_project", { action: "discover" });
    assert.deepEqual(discovered.issues, []);
    const [projectA, projectB] = discovered.projects.map((project) => project.projectFile);
    await action({ client, ...projects, projectA, projectB });
  } finally {
    await running?.client.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
}

test("MCP V2 exposes eight stable tools and routes Graph semantics with real cross-process conflicts", async () => {
  await withFixture("GraphSemanticProject", async ({ temporaryRoot, projectRoot, client, stderr }) => {
    const listed = await client.listTools();
    assert.deepEqual(
      listed.tools.map((tool) => tool.name).sort(),
      [
        "visualbridge_apply_operations",
        "visualbridge_catalog",
        "visualbridge_document",
        "visualbridge_document_lifecycle",
        "visualbridge_project",
        "visualbridge_refactor_reference",
        "visualbridge_references",
        "visualbridge_runtime",
      ],
    );
    for (const tool of listed.tools) {
      const inputBranches = tool.inputSchema.oneOf ?? tool.inputSchema.anyOf ?? [tool.inputSchema];
      assert.ok(inputBranches.every((branch) => branch.type === "object"), `${tool.name} input must be structured.`);
      assert.ok(
        inputBranches.every((branch) => branch.additionalProperties === false),
        `${tool.name} input must reject unknown keys in every action branch.`,
      );
      const outputBranches = tool.outputSchema.anyOf ?? tool.outputSchema.oneOf;
      assert.equal(outputBranches.length, 2, `${tool.name} output must discriminate success and error.`);
      assert.ok(outputBranches.every((branch) => branch.type === "object" && branch.additionalProperties === false));
    }
    assert.equal(
      listed.tools.find((tool) => tool.name === "visualbridge_apply_operations")?.annotations?.destructiveHint,
      true,
    );

    const discovery = await call(client, "visualbridge_project", { action: "discover" });
    assert.equal(discovery.projects.length, 1);
    const projectFile = discovery.projects[0].projectFile;
    const project = await call(client, "visualbridge_project", { action: "read", projectFile });
    assert.equal(project.definition.projectId, "GraphSemanticProject");
    // supportedEditors 由生效模块给出：该工程只声明 graph + table 两个模块。
    assert.deepEqual(project.supportedEditors, ["graph", "table"]);
    assert.equal(project.modulesEnabled, true);
    assert.deepEqual(project.modules.map((module) => [module.id, module.status]), [
      ["visualbridge.graph", "loaded"],
      ["visualbridge.table", "loaded"],
    ]);
    for (const module of project.modules) {
      assert.equal(module.version, "0.1.0");
      assert.equal(module.editors.length, 1);
      assert.equal(module.editors[0].editor, module.id.split(".")[1]);
      // C1 的 bundle 已分发到 Tools/TestSupport/fixtures 工程：entry 存在就必须报出它的真实字节 Hash，
      // 而不是继续用"还没构建"的空值。
      assert.equal(
        module.sha256,
        hash(await readFile(path.join(
          projectRoot,
          ...project.definition.externRoot.split("/"),
          ...module.entry.split("/"),
        ))),
      );
      const operationSchema = module.editors[0].operationSchema;
      assert.equal(operationSchema.type, "object");
      assert.deepEqual(operationSchema.required, ["type"]);
      assert.ok(operationSchema.properties.type.enum.length > 0);
      assert.ok(operationSchema.properties.type.enum.every((type) => (
        type.startsWith(`${module.editors[0].editor}.`)
      )));
    }
    const documents = await call(client, "visualbridge_project", {
      action: "listDocuments",
      projectFile,
      editor: "graph",
      query: "semantic",
    });
    assert.deepEqual(documents.results.map((entry) => entry.path), ["Graph/SemanticSample.vbgraph"]);

    const selector = { projectFile, documentTypeId: "logicGraph", editor: "graph" };
    const catalog = await call(client, "visualbridge_catalog", {
      ...selector,
      action: "read",
      kind: "summary",
    });
    assert.deepEqual(catalog.counts, { dataTypes: 5, graphTypes: 2, nodeTypes: 15 });
    const catalogSearch = await call(client, "visualbridge_catalog", {
      ...selector,
      action: "search",
      kind: "nodeTypes",
      query: "legacy.step",
      selector: { graphTypeId: "legacy.root" },
    });
    assert.deepEqual(catalogSearch.results.map((entry) => entry.id), ["sample.step"]);
    assert.deepEqual(await call(client, "visualbridge_catalog", {
      ...selector,
      action: "search",
      kind: "nodeTypes",
      query: "legacy.step",
      selector: { graphTypeId: "legacy.root" },
    }), catalogSearch);

    const graphPath = "Graph/SemanticSample.vbgraph";
    const graph = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: graphPath,
    });
    assert.equal(graph.valid, true);
    assert.match(graph.baseHash, /^[a-f0-9]{64}$/);
    assert.equal(graph.document.documentId, "semantic-sample");
    const defaultTableReference = await call(client, "visualbridge_references", {
      projectFile,
      action: "resolve",
      kind: "table.row",
      target: { tableTypeId: "sample.table.skills", sheetId: "skills" },
      value: 101,
    });
    assert.equal(defaultTableReference.status, "resolved");
    assert.equal(defaultTableReference.candidates.length, 1);
    const search = await call(client, "visualbridge_document", {
      ...selector,
      action: "search",
      path: graphPath,
      query: "step_b",
      selector: { kind: "node" },
      limit: 1,
    });
    assert.deepEqual(search.results.map((entry) => entry.nodeId), ["step_b"]);
    assert.deepEqual(await call(client, "visualbridge_document", {
      ...selector,
      action: "search",
      path: graphPath,
      query: "step_b",
      selector: { kind: "node" },
      limit: 1,
    }), search);
    const validation = await call(client, "visualbridge_document", {
      ...selector,
      action: "validate",
      path: graphPath,
    });
    assert.equal(validation.valid, true);
    assert.equal(validation.baseHash, graph.baseHash);

    const graphCopySelector = {
      projectId: "GraphSemanticProject",
      documentTypeId: "logicGraph",
      editor: "graph",
    };
    const invalidLifecyclePreview = await client.callTool({
      name: "visualbridge_document_lifecycle",
      arguments: {
        action: "preview",
        projectFile,
        operation: {
          kind: "copy",
          source: { ...graphCopySelector, path: graphPath },
          target: { ...graphCopySelector, path: "Graph/EdgeCollisionCopy.vbgraph" },
          stableIdRemap: [],
        },
        previewHash: "a".repeat(64),
      },
    });
    assert.equal(invalidLifecyclePreview.isError, true);
    const graphCopySeed = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: {
        kind: "copy",
        source: { ...graphCopySelector, path: graphPath },
        target: { ...graphCopySelector, path: "Graph/EdgeCollisionCopy.vbgraph" },
        stableIdRemap: [],
      },
    });
    const graphEdges = graphCopySeed.plan.ownedIdentities.filter((identity) => identity.kind === "edge");
    assert.ok(graphEdges.length >= 2);
    const collidingEdge = graphEdges[0];
    const existingEdge = graphEdges[1];
    const graphCollisionPreview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: {
        kind: "copy",
        source: { ...graphCopySelector, path: graphPath },
        target: { ...graphCopySelector, path: "Graph/EdgeCollisionCopy.vbgraph" },
        stableIdRemap: graphCopySeed.plan.ownedIdentities.map((identity, index) => ({
          identityKey: identity.identityKey,
          from: identity.value,
          to: identity.identityKey === collidingEdge.identityKey ? existingEdge.value : `copy${index}`,
        })),
      },
    });
    assert.ok(graphCollisionPreview.plan.blockers.some((blocker) => (
      blocker.code === "identity.targetCollision" && blocker.identityKey === collidingEdge.identityKey
    )), JSON.stringify(graphCollisionPreview.plan.blockers));

    const wrongEditor = await client.callTool({
      name: "visualbridge_document",
      arguments: { ...selector, editor: "entity", action: "read", path: graphPath },
    });
    assert.equal(wrongEditor.isError, true);
    assert.equal(wrongEditor.structuredContent.status, "error");
    assert.equal(Object.hasOwn(wrongEditor.structuredContent, "data"), false);
    assert.equal(Object.hasOwn(wrongEditor.structuredContent, "error"), true);
    const unknownInput = await client.callTool({
      name: "visualbridge_document",
      arguments: { ...selector, action: "read", path: graphPath, unknown: true },
    });
    assert.equal(unknownInput.isError, true);
    const driveQualifiedPath = await client.callTool({
      name: "visualbridge_apply_operations",
      arguments: {
        ...selector,
        path: "Graph/C:/secret.vbgraph",
        baseHash: graph.baseHash,
        operations: [{ type: "graph.updateGraph", graphId: "root", title: "Unsafe", properties: {} }],
      },
    });
    assert.equal(driveQualifiedPath.isError, true);
    const trailingSlashPath = await client.callTool({
      name: "visualbridge_document",
      arguments: { ...selector, action: "read", path: `${graphPath}/` },
    });
    assert.equal(trailingSlashPath.isError, true);
    const wrongCatalogEditor = await client.callTool({
      name: "visualbridge_catalog",
      arguments: { ...selector, editor: "entity", action: "read", kind: "summary" },
    });
    assert.equal(wrongCatalogEditor.isError, true);
    const wrongApplyEditor = await client.callTool({
      name: "visualbridge_apply_operations",
      arguments: {
        ...selector,
        editor: "entity",
        path: graphPath,
        baseHash: graph.baseHash,
        operations: [{ type: "graph.updateGraph", graphId: "root", title: "Wrong", properties: {} }],
      },
    });
    assert.equal(wrongApplyEditor.isError, true);

    const documentReference = await call(client, "visualbridge_references", {
      projectFile,
      action: "resolve",
      kind: "document",
      target: { documentTypeId: "logicGraph" },
      value: "semantic-sample",
    });
    assert.equal(documentReference.status, "resolved");
    const refactorPreviewArguments = {
      projectFile,
      action: "preview",
      kind: "graph.element",
      target: { documentTypeId: "logicGraph", elementKind: "node" },
      oldValue: "step_b",
      newValue: "step_second",
    };
    const invalidRefactorPreview = await client.callTool({
      name: "visualbridge_refactor_reference",
      arguments: { ...refactorPreviewArguments, previewHash: "a".repeat(64) },
    });
    assert.equal(invalidRefactorPreview.isError, true);
    const refactor = await call(client, "visualbridge_refactor_reference", refactorPreviewArguments);
    assert.match(refactor.previewHash, /^[a-f0-9]{64}$/);
    assert.equal(refactor.sources.length, 1);

    const graphFile = path.join(projectRoot, "Graph", "SemanticSample.vbgraph");
    const beforeInvalid = await readFile(graphFile);
    const invalid = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: graphPath,
      baseHash: graph.baseHash,
      operations: [
        { type: "graph.updateGraph", graphId: "root", title: "Must Roll Back", properties: {} },
        { type: "graph.removeNode", graphId: "root", nodeId: "missing" },
      ],
    });
    assert.equal(invalid.status, "invalid");
    assert.deepEqual(await readFile(graphFile), beforeInvalid);

    const second = await startClient(temporaryRoot);
    try {
      const secondRead = await call(second.client, "visualbridge_document", {
        ...selector,
        action: "read",
        path: graphPath,
      });
      assert.equal(secondRead.baseHash, graph.baseHash);
      const applied = await call(client, "visualbridge_apply_operations", {
        ...selector,
        path: graphPath,
        baseHash: graph.baseHash,
        operations: [{
          type: "graph.updateGraph",
          graphId: "root",
          title: "Updated Through MCP V2",
          properties: { priority: 2 },
        }],
      });
      assert.equal(applied.status, "applied");
      const conflict = await call(second.client, "visualbridge_apply_operations", {
        ...selector,
        path: graphPath,
        baseHash: secondRead.baseHash,
        operations: [{
          type: "graph.updateGraph",
          graphId: "root",
          title: "Stale Writer",
          properties: { priority: 3 },
        }],
      });
      assert.equal(conflict.status, "conflict");
      assert.equal(conflict.reason, "baseHashMismatch");
      const reread = await call(client, "visualbridge_document", {
        ...selector,
        action: "read",
        path: graphPath,
      });
      assert.equal(reread.document.graphs.find((entry) => entry.id === "root").title, "Updated Through MCP V2");
    } finally {
      await second.client.close().catch(() => undefined);
      assert.equal(second.stderr(), "", second.stderr());
    }

    const invalidPath = path.join(projectRoot, "Graph", "Invalid.vbgraph");
    await writeFile(invalidPath, '{"formatVersion":3}\n', "utf8");
    const invalidRead = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: "Graph/Invalid.vbgraph",
    });
    assert.equal(invalidRead.valid, false);
    assert.ok(invalidRead.diagnostics.some((diagnostic) => diagnostic.severity === "error"));
    assert.equal(stderr(), "", stderr());
  });
});


test("MCP runtime tool inspects a live Runtime instance and releases its debug lease per call", async () => {
  await withFixture("GraphSemanticProject", async ({ temporaryRoot, projectRoot, stderr }) => {
    const discoveryDirectory = await mkdtemp(path.join(tmpdir(), "visualbridge-runtime-mcp-"));
    const instanceId = `editor-${process.pid}`;
    const token = "0123456789abcdef0123456789abcdef0123456789abcdef";
    const recordPath = path.join(discoveryDirectory, `${instanceId}.json`);
    const graphSourcePath = "Graph/SemanticSample.vbgraph";
    const graphBytes = await readFile(path.join(projectRoot, "Graph", "SemanticSample.vbgraph"));
    const documents = [
      { documentTypeId: "game.graph", documentId: "graph.sample", kind: "visualbridge.graph.compiled", data: { title: "Sample" } },
      { documentTypeId: "game.table", documentId: "table.skills", kind: "visualbridge.table.compiled", data: { rows: 2 } },
    ];
    const sources = [
      { documentTypeId: "game.graph", documentId: "graph.sample", sourcePath: graphSourcePath, sourceSha256: hash(graphBytes) },
      { documentTypeId: "game.graph", documentId: "graph.drifted", sourcePath: graphSourcePath, sourceSha256: "0".repeat(64) },
      { documentTypeId: "game.table", documentId: "table.missing", sourcePath: "Tables/Missing.skillstable", sourceSha256: "1".repeat(64) },
    ];
    const runtime = await startFakeRuntime({ instanceId, token, documents, sources });
    const writeRecord = async () => {
      await writeFile(recordPath, `${JSON.stringify({
        formatVersion: 1,
        protocolVersion: 4,
        coreVersion: 1,
        instanceId,
        kind: "editor-play",
        capabilities: ["snapshot", "events", "lease", "sources"],
        tcpPort: runtime.port,
        token,
        pid: process.pid,
        generation: 1,
        startedAt: runtime.startedAt,
      })}\n`, "utf8");
    };
    await writeRecord();
    // 心跳：每秒 touch 记录 mtime，避免测试期间被判陈旧。
    const heartbeat = setInterval(() => {
      const now = new Date();
      void utimes(recordPath, now, now).catch(() => undefined);
    }, 1000);
    const running = await startClient(temporaryRoot, { VISUALBRIDGE_RUNTIME_DIR: discoveryDirectory });
    try {
      const listed = await call(running.client, "visualbridge_runtime", { action: "listInstances" });
      assert.equal(listed.instances.length, 1);
      const view = listed.instances[0];
      assert.equal(view.instanceId, instanceId);
      assert.equal(view.kind, "editor-play");
      assert.equal(view.tcpPort, runtime.port);
      assert.deepEqual(view.capabilities, ["snapshot", "events", "lease", "sources"]);
      assert.equal(Object.hasOwn(view, "token"), false, "listInstances must not expose the discovery token.");
      assert.equal(Object.hasOwn(view, "staleReason"), false);

      const snapshot = await call(running.client, "visualbridge_runtime", { action: "getSnapshot", instanceId });
      assert.deepEqual(snapshot.documents.map((document) => document.documentId), ["graph.sample", "table.skills"]);
      const filtered = await call(running.client, "visualbridge_runtime", {
        action: "getSnapshot",
        instanceId,
        documentTypeIds: ["game.graph"],
      });
      assert.deepEqual(filtered.documents.map((document) => document.documentId), ["graph.sample"]);

      const missing = await running.client.callTool({
        name: "visualbridge_runtime",
        arguments: { action: "getSnapshot", instanceId: "player-4294967294" },
      });
      assert.equal(missing.isError, true);
      assert.equal(missing.structuredContent.error.code, "runtime.instanceNotFound");

      // 跨字段条件约束在分发前被拒绝：非 listInstances 必须带 instanceId；documentTypeIds 仅 getSnapshot 接受。
      const missingSelector = await running.client.callTool({
        name: "visualbridge_runtime",
        arguments: { action: "getSnapshot" },
      });
      assert.equal(missingSelector.isError, true);
      const wrongFilterAction = await running.client.callTool({
        name: "visualbridge_runtime",
        arguments: { action: "getDocumentSources", instanceId, documentTypeIds: ["game.graph"] },
      });
      assert.equal(wrongFilterAction.isError, true);

      // 外部客户端持有租约时，MCP 的 getDocumentSources 被显式拒绝。
      const holder = await connectRuntimeClient(runtime.port, token);
      const acquired = await holder.request("acquireLease");
      assert.equal(acquired.status, "ok");
      const denied = await running.client.callTool({
        name: "visualbridge_runtime",
        arguments: { action: "getDocumentSources", instanceId },
      });
      assert.equal(denied.isError, true);
      assert.equal(denied.structuredContent.error.code, "runtime.leaseDenied");
      await holder.close();
      await untilLeaseAvailable(runtime.port, token);

      // 漂移：同一源路径 sha 匹配为 false、不匹配为 true；不存在路径为 unknown。
      const sourceResult = await call(running.client, "visualbridge_runtime", { action: "getDocumentSources", instanceId });
      assert.deepEqual(sourceResult.sources.map((source) => [source.sourcePath, source.drift]), [
        [graphSourcePath, false],
        [graphSourcePath, true],
        ["Tables/Missing.skillstable", "unknown"],
      ]);

      // MCP 调用完成后租约已随连接释放：新客户端可立即接管。
      const successor = await connectRuntimeClient(runtime.port, token);
      assert.equal((await successor.request("acquireLease")).status, "ok");
      await successor.close();
      await untilLeaseAvailable(runtime.port, token);

      // 无租约连接上的 getDocumentSources 得到 runtime.leaseRequired（协议语义）。
      const leaseless = await connectRuntimeClient(runtime.port, token);
      const required = await leaseless.request("getDocumentSources");
      assert.equal(required.status, "error");
      assert.equal(required.error, "runtime.leaseRequired");
      await leaseless.close();

      // 心跳超时的记录被判陈旧且不可连接。
      clearInterval(heartbeat);
      const staleTime = new Date(Date.now() - 60_000);
      await utimes(recordPath, staleTime, staleTime);
      const stale = await running.client.callTool({
        name: "visualbridge_runtime",
        arguments: { action: "getSnapshot", instanceId },
      });
      assert.equal(stale.isError, true);
      assert.equal(stale.structuredContent.error.code, "runtime.staleInstance");
      const staleListed = await call(running.client, "visualbridge_runtime", { action: "listInstances" });
      assert.equal(staleListed.instances[0].staleReason, "runtime.staleRecord");

      assert.equal(running.stderr(), "", running.stderr());
      assert.equal(stderr(), "", stderr());
    } finally {
      clearInterval(heartbeat);
      await running.client.close().catch(() => undefined);
      runtime.close();
      await rm(discoveryDirectory, { recursive: true, force: true });
    }
  });
});

test("MCP V2 Entity adapter reads custom extensions, searches Catalog/Documents and applies atomic batches", async () => {
  await withFixture("EntitySemanticProject", async ({ projectRoot, client }) => {
    const discovery = await call(client, "visualbridge_project", { action: "discover" });
    const projectFile = discovery.projects[0].projectFile;
    const selector = { projectFile, documentTypeId: "hero-config", editor: "entity" };
    const catalog = await call(client, "visualbridge_catalog", {
      ...selector,
      action: "read",
      kind: "summary",
    });
    assert.deepEqual(catalog.counts, { componentGroups: 3, entityTypes: 1, componentTypes: 4 });
    const componentTypes = await call(client, "visualbridge_catalog", {
      ...selector,
      action: "search",
      kind: "componentTypes",
      query: "health",
      selector: { entityTypeId: "sample.entity.player" },
    });
    assert.deepEqual(componentTypes.results.map((entry) => entry.id), ["sample.component.health"]);

    const entityPath = "Config/Entities/Player.herojson";
    const entity = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: entityPath,
    });
    assert.equal(entity.valid, true);
    assert.equal(entity.document.documentId, "sample.player");
    const fieldSearch = await call(client, "visualbridge_document", {
      ...selector,
      action: "search",
      path: entityPath,
      query: "Knight",
    });
    assert.ok(fieldSearch.results.some((entry) => entry.path === "properties.displayName"));
    const validation = await call(client, "visualbridge_document", {
      ...selector,
      action: "validate",
      path: entityPath,
    });
    assert.equal(validation.valid, true);

    const entityFile = path.join(projectRoot, "Config", "Entities", "Player.herojson");
    const beforeInvalid = await readFile(entityFile);
    const invalid = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: entityPath,
      baseHash: entity.baseHash,
      operations: [
        { type: "entity.setTitle", title: "Must Roll Back" },
        { type: "entity.removeComponent", componentId: "missing" },
      ],
    });
    assert.equal(invalid.status, "invalid");
    assert.deepEqual(await readFile(entityFile), beforeInvalid);

    const applied = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: entityPath,
      baseHash: entity.baseHash,
      operations: [
        { type: "entity.setTitle", title: "Player MCP V2" },
        { type: "entity.setComponentEnabled", componentId: "move", enabled: true },
        { type: "entity.setComponentProperty", componentId: "health", propertyId: "regeneration", value: 3.5 },
      ],
    });
    assert.equal(applied.status, "applied", JSON.stringify(applied.diagnostics));
    const updated = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: entityPath,
    });
    assert.equal(updated.document.title, "Player MCP V2");
    assert.equal(updated.document.components.find((component) => component.id === "move").enabled, true);
    assert.equal(updated.document.components.find((component) => component.id === "health").properties.regeneration, 3.5);

    const renamePreview = await call(client, "visualbridge_refactor_reference", {
      projectFile,
      action: "preview",
      kind: "entity.component",
      target: { documentTypeId: "hero-config" },
      oldValue: "health",
      newValue: "health_primary",
    });
    const renamed = await call(client, "visualbridge_refactor_reference", {
      projectFile,
      action: "apply",
      kind: "entity.component",
      target: { documentTypeId: "hero-config" },
      oldValue: "health",
      newValue: "health_primary",
      previewHash: renamePreview.previewHash,
      baseHashes: renamePreview.baseHashes,
    });
    assert.equal(renamed.status, "applied");
    const refactored = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: entityPath,
    });
    assert.equal(refactored.document.properties.primaryComponentId, "health_primary");
    assert.ok(refactored.document.components.some((component) => component.id === "health_primary"));

    const stale = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: entityPath,
      baseHash: entity.baseHash,
      operations: [{ type: "entity.setTitle", title: "Stale" }],
    });
    assert.equal(stale.status, "conflict");
  });
});

test("MCP document lifecycle copies, moves, and safely deletes Entity content with strict preview conflicts", async () => {
  await withFixture("EntitySemanticProject", async ({ projectRoot, client }) => {
    const discovery = await call(client, "visualbridge_project", { action: "discover" });
    const projectFile = discovery.projects[0].projectFile;
    const projectId = "visualbridge.entity-semantics";
    const selector = { projectId, documentTypeId: "hero-config", editor: "entity" };
    const sourcePath = "Config/Entities/Player.herojson";
    const copyPath = "Config/Entities/PlayerCopy.herojson";
    const movedPath = "Config/Entities/PlayerMoved.herojson";
    const sourceFile = path.join(projectRoot, ...sourcePath.split("/"));
    const copyFile = path.join(projectRoot, ...copyPath.split("/"));
    const movedFile = path.join(projectRoot, ...movedPath.split("/"));
    const sourceBefore = await readFile(sourceFile);
    const copyOperation = {
      kind: "copy",
      source: { ...selector, path: sourcePath },
      target: { ...selector, path: copyPath },
      stableIdRemap: [{ identityKey: "document", from: "sample.player", to: "sample.player.copy" }, {
        identityKey: "component:health",
        from: "health",
        to: "health_copy",
      }, {
        identityKey: "component:move",
        from: "move",
        to: "move_copy",
      }],
    };
    const copyPreview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: copyOperation,
    });
    assert.equal(copyPreview.status, "preview");
    assert.equal(copyPreview.plan.blockers.length, 0, JSON.stringify(copyPreview.plan.blockers));
    assert.deepEqual(copyPreview.plan.stableIdRemap.map((entry) => entry.identityKey), [
      "component:health",
      "component:move",
      "document",
    ]);
    assert.ok(copyPreview.plan.referenceImpacts.some((impact) => (
      impact.kind === "internalRetarget" && impact.occurrence.path === "properties.primaryComponentId"
    )));
    assert.ok(copyPreview.plan.referenceImpacts.some((impact) => (
      impact.kind === "outboundPreserved" && impact.occurrence.path === "properties.primarySkillId"
    )));
    assert.ok(copyPreview.plan.referenceImpacts.every((impact) => impact.kind !== "targetLocationChanged"));
    assert.deepEqual(copyPreview.plan.baseHashes, { [sourcePath]: hash(sourceBefore) });
    assert.deepEqual(copyPreview.plan.dependencies.map((dependency) => dependency.kind), [
      "catalog",
      "documentSet",
      "project",
      "referenceIndex",
    ]);
    const copied = await call(client, "visualbridge_document_lifecycle", lifecycleApply(
      projectFile,
      copyOperation,
      copyPreview,
    ));
    assert.equal(copied.status, "applied");
    assert.deepEqual(await readFile(sourceFile), sourceBefore, "Copy must not mutate its source document.");
    const copyDocument = await call(client, "visualbridge_document", {
      action: "read",
      projectFile,
      documentTypeId: selector.documentTypeId,
      editor: selector.editor,
      path: copyPath,
    });
    assert.equal(copyDocument.document.documentId, "sample.player.copy");
    assert.deepEqual(copyDocument.document.components.map((component) => component.id), ["health_copy", "move_copy"]);
    assert.equal(copyDocument.document.properties.primaryComponentId, "health_copy");
    assert.equal(copyDocument.document.properties.primarySkillId, 101);

    const blockedCopyPreview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: copyOperation,
    });
    assert.ok(blockedCopyPreview.plan.blockers.some((blocker) => blocker.code === "target.exists"));
    assert.equal(blockedCopyPreview.plan.mutations.length, 1, "Blocked Copy still exposes its canonical mutation plan.");
    assert.deepEqual(blockedCopyPreview.plan.baseHashes, { [sourcePath]: hash(sourceBefore) });
    const invalidBlockedCopyPreview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: { ...copyOperation, stableIdRemap: [] },
    });
    assert.ok(invalidBlockedCopyPreview.plan.blockers.some((blocker) => blocker.code === "target.exists"));
    assert.ok(invalidBlockedCopyPreview.plan.blockers.some((blocker) => blocker.code === "identity.remapMissing"));

    const moveOperation = {
      kind: "move",
      source: { ...selector, path: copyPath },
      target: { ...selector, path: movedPath },
    };
    const staleMovePreview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: moveOperation,
    });
    const externallyChanged = JSON.parse(await readFile(copyFile, "utf8"));
    externallyChanged.title = "Changed after lifecycle preview";
    await writeFile(copyFile, `${JSON.stringify(externallyChanged, undefined, 2)}\n`, "utf8");
    const staleMove = await call(client, "visualbridge_document_lifecycle", lifecycleApply(
      projectFile,
      moveOperation,
      staleMovePreview,
    ));
    assert.equal(staleMove.status, "conflict");
    assert.equal(staleMove.reason, "baseHashMismatch");
    assert.equal(await readFile(copyFile, "utf8"), `${JSON.stringify(externallyChanged, undefined, 2)}\n`);
    await assert.rejects(readFile(movedFile), { code: "ENOENT" });

    const movePreview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: moveOperation,
    });
    const moved = await call(client, "visualbridge_document_lifecycle", lifecycleApply(projectFile, moveOperation, movePreview));
    assert.equal(moved.status, "applied");
    await assert.rejects(readFile(copyFile), { code: "ENOENT" });
    assert.equal(JSON.parse(await readFile(movedFile, "utf8")).title, "Changed after lifecycle preview");

    // 组件删除是普通单文件 Operation：临时添加一个不同类型组件再直接删除，不影响后续 lifecycle 用例。
    const documentSelector = { projectFile, documentTypeId: selector.documentTypeId, editor: selector.editor };
    const addBase = await call(client, "visualbridge_document", {
      ...documentSelector,
      action: "read",
      path: sourcePath,
    });
    const added = await call(client, "visualbridge_apply_operations", {
      ...documentSelector,
      path: sourcePath,
      baseHash: addBase.baseHash,
      operations: [{ type: "entity.addComponent", componentId: "temporary_attack", componentTypeId: "sample.component.attack" }],
    });
    assert.equal(added.status, "applied", JSON.stringify(added.diagnostics));
    const removeBase = await call(client, "visualbridge_document", {
      ...documentSelector,
      action: "read",
      path: sourcePath,
    });
    const removed = await call(client, "visualbridge_apply_operations", {
      ...documentSelector,
      path: sourcePath,
      baseHash: removeBase.baseHash,
      operations: [{ type: "entity.removeComponent", componentId: "temporary_attack" }],
    });
    assert.equal(removed.status, "applied", JSON.stringify(removed.diagnostics));
    // Component 按 Entity 单实例：重复添加同类型组件被校验拒绝。
    const duplicateBase = await call(client, "visualbridge_document", {
      ...documentSelector,
      action: "read",
      path: sourcePath,
    });
    const duplicate = await call(client, "visualbridge_apply_operations", {
      ...documentSelector,
      path: sourcePath,
      baseHash: duplicateBase.baseHash,
      operations: [{ type: "entity.addComponent", componentId: "temporary_move", componentTypeId: "sample.component.move" }],
    });
    assert.equal(duplicate.status, "invalid");
    assert.ok(duplicate.diagnostics.some((diagnostic) => diagnostic.code === "entity.duplicateComponentType"));
    // 被同文档字段引用的组件（primaryComponentId -> health）仍被 Reference 校验拒绝。
    const referencedBase = await call(client, "visualbridge_document", {
      ...documentSelector,
      action: "read",
      path: sourcePath,
    });
    const referencedRemoval = await call(client, "visualbridge_apply_operations", {
      ...documentSelector,
      path: sourcePath,
      baseHash: referencedBase.baseHash,
      operations: [{ type: "entity.removeComponent", componentId: "health" }],
    });
    assert.equal(referencedRemoval.status, "invalid");
    assert.ok(referencedRemoval.diagnostics.some((diagnostic) => diagnostic.code === "entity.removedComponentReferenced"));

    const deleteOperation = {
      kind: "delete",
      source: { ...selector, path: sourcePath },
      target: { kind: "entity.component", componentId: "move" },
    };
    const staleDeletePreview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: deleteOperation,
    });
    const catalogFile = path.join(projectRoot, "Catalog", "Common.vbentitycatalog");
    await writeFile(catalogFile, `${await readFile(catalogFile, "utf8")}\n`, "utf8");
    const staleDelete = await call(client, "visualbridge_document_lifecycle", lifecycleApply(
      projectFile,
      deleteOperation,
      staleDeletePreview,
    ));
    assert.equal(staleDelete.status, "conflict");
    assert.equal(staleDelete.reason, "dependencyChanged");
    assert.ok(JSON.parse(await readFile(sourceFile, "utf8")).components.some((component) => component.id === "move"));

    const deletePreview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: deleteOperation,
    });
    assert.equal(deletePreview.plan.blockers.length, 0, JSON.stringify(deletePreview.plan.blockers));
    assert.deepEqual(deletePreview.plan.ownedIdentities.map((identity) => identity.identityKey), ["component:move"]);
    const deleted = await call(client, "visualbridge_document_lifecycle", lifecycleApply(
      projectFile,
      deleteOperation,
      deletePreview,
    ));
    assert.equal(deleted.status, "applied");
    const afterDelete = JSON.parse(await readFile(sourceFile, "utf8"));
    assert.deepEqual(afterDelete.components.map((component) => component.id), ["health"]);
  });
});

test("MCP lifecycle preserves allowMissing outbound values while copying", async () => {
  await withFixture("EntitySemanticProject", async ({ projectRoot, client }) => {
    const catalogFile = path.join(projectRoot, "Catalog", "Common.vbentitycatalog");
    const catalog = JSON.parse(await readFile(catalogFile, "utf8"));
    const primarySkill = catalog.entityTypes[0].properties.find((property) => property.id === "primarySkillId");
    primarySkill.reference.allowMissing = true;
    await writeFile(catalogFile, `${JSON.stringify(catalog, undefined, 2)}\n`, "utf8");

    const sourcePath = "Config/Entities/Player.herojson";
    const sourceFile = path.join(projectRoot, ...sourcePath.split("/"));
    const source = JSON.parse(await readFile(sourceFile, "utf8"));
    source.properties.primarySkillId = 999999;
    await writeFile(sourceFile, `${JSON.stringify(source, undefined, 2)}\n`, "utf8");

    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const selector = {
      projectId: "visualbridge.entity-semantics",
      documentTypeId: "hero-config",
      editor: "entity",
    };
    const targetPath = "Config/Entities/PlayerAllowMissing.herojson";
    const operation = {
      kind: "copy",
      source: { ...selector, path: sourcePath },
      target: { ...selector, path: targetPath },
      stableIdRemap: [{ identityKey: "document", from: "sample.player", to: "sample.player.allow-missing" }, {
        identityKey: "component:health",
        from: "health",
        to: "health_allow_missing",
      }, {
        identityKey: "component:move",
        from: "move",
        to: "move_allow_missing",
      }],
    };
    const preview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation,
    });
    assert.equal(preview.plan.blockers.length, 0, JSON.stringify(preview.plan.blockers));
    const impact = preview.plan.referenceImpacts.find((entry) => (
      entry.kind === "outboundPreserved" && entry.occurrence.path === "properties.primarySkillId"
    ));
    assert.ok(impact, JSON.stringify(preview.plan.referenceImpacts));
    assert.equal(Object.hasOwn(impact, "target"), false);

    const applied = await call(client, "visualbridge_document_lifecycle", lifecycleApply(projectFile, operation, preview));
    assert.equal(applied.status, "applied");
    const copied = JSON.parse(await readFile(path.join(projectRoot, ...targetPath.split("/")), "utf8"));
    assert.equal(copied.properties.primarySkillId, 999999);
  });
});

test("MCP safe delete fails closed for invalid semantic sources and unavailable reference providers", async () => {
  await withFixture("EntitySemanticProject", async ({ projectRoot, client }) => {
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const selector = {
      projectId: "visualbridge.entity-semantics",
      documentTypeId: "hero-config",
      editor: "entity",
      path: "Config/Entities/Player.herojson",
    };
    const operation = {
      kind: "delete",
      source: selector,
      target: { kind: "entity.component", componentId: "move" },
    };
    const source = JSON.parse(await readFile(path.join(projectRoot, ...selector.path.split("/")), "utf8"));
    source.documentId = "sample.invalid.external";
    source.entityTypeId = "missing.entity.type";
    const invalidFile = path.join(projectRoot, "Config", "Entities", "Invalid.herojson");
    await writeFile(invalidFile, `${JSON.stringify(source, undefined, 2)}\n`, "utf8");

    const semanticError = await client.callTool({
      name: "visualbridge_document_lifecycle",
      arguments: { action: "preview", projectFile, operation },
    });
    assert.equal(semanticError.isError, true);
    assert.equal(semanticError.structuredContent.error.code, "lifecycle.invalidSource");
    assert.ok(semanticError.structuredContent.error.details.some((diagnostic) => diagnostic.severity === "error"));

    await unlink(invalidFile);
    const catalogFile = path.join(projectRoot, "Catalog", "Common.vbentitycatalog");
    const catalog = JSON.parse(await readFile(catalogFile, "utf8"));
    const primarySkill = catalog.entityTypes[0].properties.find((property) => property.id === "primarySkillId");
    primarySkill.reference.kind = "missing.provider";
    await writeFile(catalogFile, `${JSON.stringify(catalog, undefined, 2)}\n`, "utf8");
    const providerError = await client.callTool({
      name: "visualbridge_document_lifecycle",
      arguments: { action: "preview", projectFile, operation },
    });
    assert.equal(providerError.isError, true);
    assert.equal(providerError.structuredContent.error.code, "lifecycle.invalidSource");
    assert.ok(providerError.structuredContent.error.details.some((diagnostic) => (
      diagnostic.code === "reference.providerUnavailable"
    )));

    primarySkill.reference.kind = "table.row";
    primarySkill.reference.target = {
      tableTypeId: "sample.table.skills",
      sheetId: "skills",
      unsupportedSelector: "invalid",
    };
    await writeFile(catalogFile, `${JSON.stringify(catalog, undefined, 2)}\n`, "utf8");
    const invalidTarget = await client.callTool({
      name: "visualbridge_document_lifecycle",
      arguments: { action: "preview", projectFile, operation },
    });
    assert.equal(invalidTarget.isError, true);
    assert.equal(invalidTarget.structuredContent.error.code, "lifecycle.invalidSource");
    assert.ok(invalidTarget.structuredContent.error.details.some((diagnostic) => (
      diagnostic.code === "reference.invalidTarget"
    )));
  });
});

test("MCP Table lifecycle resolves key aliases for safe delete", async () => {
  await withFixture("EntitySemanticProject", async ({ projectRoot, client }) => {
    const catalogFile = path.join(projectRoot, "Catalog", "Skills.vbtablecatalog");
    const catalog = JSON.parse(await readFile(catalogFile, "utf8"));
    const sheetDefinition = catalog.tableTypes[0].sheets[0];
    sheetDefinition.columns.find((column) => column.id === "id").aliases = ["skillId"];
    sheetDefinition.keyColumnId = "skillId";
    sheetDefinition.partition.deduplicateByColumnId = "skillId";
    await writeFile(catalogFile, `${JSON.stringify(catalog, undefined, 2)}\n`, "utf8");

    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const selector = {
      projectId: "visualbridge.entity-semantics",
      documentTypeId: "sample.table.skills",
      editor: "table",
      path: "Tables/Skills_Main.skillstable",
    };
    const table = await call(client, "visualbridge_document", {
      action: "read",
      projectFile,
      documentTypeId: selector.documentTypeId,
      editor: selector.editor,
      path: selector.path,
    });
    const physicalSheet = table.sheets[0];
    const tablePage = await call(client, "visualbridge_document", {
      action: "read",
      projectFile,
      documentTypeId: selector.documentTypeId,
      editor: selector.editor,
      path: selector.path,
      selector: { sheetId: physicalSheet.id },
    });
    const referencedRow = tablePage.page.rows.find((row) => row.cells.id === 101);
    const deletePreview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: {
        kind: "delete",
        source: selector,
        target: { kind: "table.row", sheetId: physicalSheet.id, rowId: referencedRow.id },
      },
    });
    assert.ok(deletePreview.plan.blockers.some((blocker) => (
      blocker.code === "reference.inbound"
      && blocker.identityKey === 'table.row:["skills","number",101]'
    )), JSON.stringify(deletePreview.plan.blockers));
  });
});

test("MCP Table lifecycle copies physical-only rows while protecting effective identities", async () => {
  await withFixture("EntitySemanticProject", async ({ projectRoot, client }) => {
    const catalogFile = path.join(projectRoot, "Catalog", "Skills.vbtablecatalog");
    const catalog = JSON.parse(await readFile(catalogFile, "utf8"));
    const sheetDefinition = catalog.tableTypes[0].sheets[0];
    sheetDefinition.partition.deduplicateByColumnId = "name";
    sheetDefinition.partition.duplicatePolicy = "keepFirst";
    await writeFile(catalogFile, `${JSON.stringify(catalog, undefined, 2)}\n`, "utf8");

    const projectFilePath = path.join(projectRoot, "VisualBridge.vbproject");
    const projectDefinition = JSON.parse(await readFile(projectFilePath, "utf8"));
    projectDefinition.documentTypes.find((documentType) => documentType.id === "sample.table.skills")
      .include.push("Tables/Copies/Skills_*.skillstable");
    await writeFile(projectFilePath, `${JSON.stringify(projectDefinition, undefined, 2)}\n`, "utf8");
    await writeFile(
      path.join(projectRoot, "Tables", "Skills_Override.skillstable"),
      "Skill name\tSkill ID\nName\tId\nFireball\t901\n",
      "utf8",
    );
    await mkdir(path.join(projectRoot, "Tables", "Copies"), { recursive: true });

    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const selector = {
      projectId: "visualbridge.entity-semantics",
      documentTypeId: "sample.table.skills",
      editor: "table",
    };
    const operation = {
      kind: "copy",
      source: { ...selector, path: "Tables/Skills_Main.skillstable" },
      target: { ...selector, path: "Tables/Copies/Skills_Main.skillstable" },
      stableIdRemap: [
        ["table.row", 101, 1101],
        ["table.row", 102, 1102],
        ["table.row", 901, 1901],
        ["table.dedup", "Fireball", "Fireball Copy"],
        ["table.dedup", "Blink", "Blink Copy"],
      ].map(([kind, from, to]) => ({
        identityKey: `${kind}:${JSON.stringify(["skills", typeof from, from])}`,
        from,
        to,
      })),
    };
    const collisionOperation = {
      ...operation,
      stableIdRemap: operation.stableIdRemap.map((entry) => (
        entry.identityKey === 'table.row:["skills","number",901]'
          ? { ...entry, to: 101 }
          : entry
      )),
    };
    const collisionPreview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: collisionOperation,
    });
    assert.ok(collisionPreview.plan.blockers.some((blocker) => (
      blocker.code === "identity.targetCollision"
      && blocker.identityKey === 'table.row:["skills","number",901]'
    )), JSON.stringify(collisionPreview.plan.blockers));
    const dedupCollisionPreview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: {
        ...operation,
        stableIdRemap: operation.stableIdRemap.map((entry) => (
          entry.identityKey === 'table.dedup:["skills","string","Fireball"]'
            ? { ...entry, to: "Blink" }
            : entry
        )),
      },
    });
    assert.ok(dedupCollisionPreview.plan.blockers.some((blocker) => (
      blocker.code === "identity.targetCollision"
      && blocker.identityKey === 'table.dedup:["skills","string","Fireball"]'
    )), JSON.stringify(dedupCollisionPreview.plan.blockers));

    const preview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation,
    });
    assert.equal(preview.plan.blockers.length, 0, JSON.stringify(preview.plan.blockers));
    const physicalOnly = preview.plan.ownedIdentities.find((identity) => identity.identityKey === 'table.row:["skills","number",901]');
    assert.ok(physicalOnly);
    assert.equal(physicalOnly.reference.definition.kind, "table.row");
    assert.equal(Object.hasOwn(physicalOnly.reference, "location"), false);
    const effective = preview.plan.ownedIdentities.find((identity) => identity.identityKey === 'table.row:["skills","number",101]');
    assert.equal(effective.reference.location.rowId.includes("101"), true);

    const applied = await call(client, "visualbridge_document_lifecycle", lifecycleApply(projectFile, operation, preview));
    assert.equal(applied.status, "applied");
    assert.match(await readFile(path.join(projectRoot, "Tables", "Copies", "Skills_Main.skillstable"), "utf8"), /Fireball Copy\t1101/);
    assert.match(await readFile(path.join(projectRoot, "Tables", "Copies", "Skills_Override.skillstable"), "utf8"), /Fireball Copy\t1901/);
  });
});

test("MCP V2 Structured adapter uses one read/search/validate/apply contract", async () => {
  await withFixture("StructuredSemanticProject", async ({ projectRoot, client }) => {
    const discovery = await call(client, "visualbridge_project", { action: "discover" });
    const projectFile = discovery.projects[0].projectFile;
    const selector = {
      projectFile,
      documentTypeId: "sample.game.settings",
      editor: "structured",
    };
    const catalog = await call(client, "visualbridge_catalog", {
      ...selector,
      action: "search",
      kind: "configTypes",
      query: "settings",
    });
    assert.deepEqual(catalog.results.map((entry) => entry.id), ["sample.game.settings"]);

    const documentPath = "Config/Game.gamesettings";
    const document = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: documentPath,
    });
    assert.equal(document.valid, true);
    assert.equal(document.document.properties.maxPlayers, 5);
    const search = await call(client, "visualbridge_document", {
      ...selector,
      action: "search",
      path: documentPath,
      query: "maxPlayers 5",
    });
    assert.deepEqual(search.results.map((entry) => entry.path), ["properties.maxPlayers"]);
    const validation = await call(client, "visualbridge_document", {
      ...selector,
      action: "validate",
      path: documentPath,
    });
    assert.equal(validation.valid, true);
    assert.equal(validation.baseHash, document.baseHash);

    const sourceFile = path.join(projectRoot, "Config", "Game.gamesettings");
    const beforeInvalid = await readFile(sourceFile);
    const invalid = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: documentPath,
      baseHash: document.baseHash,
      operations: [
        { type: "structured.setField", fieldId: "maxPlayers", value: 8 },
        { type: "structured.setField", fieldId: "missing", value: 1 },
      ],
    });
    assert.equal(invalid.status, "invalid");
    assert.deepEqual(await readFile(sourceFile), beforeInvalid);

    const applied = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: documentPath,
      baseHash: document.baseHash,
      operations: [
        { type: "structured.setField", fieldId: "maxPlayers", value: 8 },
        { type: "structured.setField", fieldId: "accent", value: "#112233FF" },
      ],
    });
    assert.equal(applied.status, "applied");
    const updated = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: documentPath,
    });
    assert.equal(updated.document.properties.maxPlayers, 8);
    assert.equal(updated.document.properties.accent, "#112233FF");

    const createOperation = {
      kind: "create",
      target: {
        projectId: "visualbridge.structured-semantics",
        documentTypeId: selector.documentTypeId,
        editor: selector.editor,
        path: "Config/CreatedByMcp.gamesettings",
      },
      parameters: { documentId: "sample.created.by-mcp" },
    };
    const createPreview = await call(client, "visualbridge_document_lifecycle", {
      action: "preview",
      projectFile,
      operation: createOperation,
    });
    assert.deepEqual(createPreview.plan.baseHashes, {});
    assert.ok(createPreview.plan.ownedIdentities.every((identity) => (
      identity.reference === undefined || Object.hasOwn(identity.reference, "location") === false
    )));
    assert.deepEqual(createPreview.plan.dependencies.map((dependency) => dependency.kind), [
      "catalog",
      "documentSet",
      "project",
      "referenceIndex",
    ]);
  });
});

test("MCP V2 Table adapter preserves CSV families and XLSX through the shared contract", async (context) => {
  await withFixture("TableSemanticProject", async ({ projectRoot, client }) => {
    const discovery = await call(client, "visualbridge_project", { action: "discover" });
    const projectFile = discovery.projects[0].projectFile;
    const selector = { projectFile, documentTypeId: "game.table.skills", editor: "table" };
    const catalog = await call(client, "visualbridge_catalog", {
      ...selector,
      action: "read",
      kind: "summary",
    });
    assert.deepEqual(catalog.counts, { tableTypes: 1, sheets: 1, columns: 5 });
    const columns = await call(client, "visualbridge_catalog", {
      ...selector,
      action: "search",
      kind: "columns",
      query: "rewards",
    });
    assert.deepEqual(columns.results.map((entry) => entry.id), ["rewards"]);
    const catalogFirstPage = await call(client, "visualbridge_catalog", {
      ...selector,
      action: "search",
      kind: "columns",
      query: "",
      limit: 1,
    });
    assert.equal(catalogFirstPage.results.length, 1);
    assert.equal(typeof catalogFirstPage.nextCursor, "string");
    const normalizedCatalogFirstPage = await call(client, "visualbridge_catalog", {
      ...selector,
      action: "search",
      kind: "columns",
      query: "  I  ",
      limit: 1,
    });
    assert.equal(typeof normalizedCatalogFirstPage.nextCursor, "string");
    const normalizedCatalogSecondPage = await call(client, "visualbridge_catalog", {
      ...selector,
      action: "search",
      kind: "columns",
      query: "i",
      limit: 1,
      cursor: normalizedCatalogFirstPage.nextCursor,
    });
    assert.equal(normalizedCatalogSecondPage.results.length, 1);

    const csvPath = "Tables/Skills_A.csv";
    const csv = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: csvPath,
      selector: { sheetId: "skills:Skills_A" },
    });
    assert.equal(csv.valid, true);
    assert.equal(csv.format, "csv");
    assert.equal(csv.sources.length, 2);
    assert.equal(csv.page.rows[0].cells.name, "Fireball");
    const rowSearch = await call(client, "visualbridge_document", {
      ...selector,
      action: "search",
      path: csvPath,
      query: "  BLINK  ",
      selector: { sheetDefinitionId: "skills", effectiveOnly: true },
    });
    assert.deepEqual(rowSearch.results.map((entry) => entry.rowId), ["Skills_A:key-102", "Skills_B:key-202"]);
    // 搜索响应顶层回显表身份与生效行范围（改造前的响应形状）。
    assert.equal(rowSearch.format, "csv");
    assert.equal(rowSearch.sheetDefinitionId, "skills");
    assert.equal(rowSearch.effectiveOnly, true);
    const firstPage = await call(client, "visualbridge_document", {
      ...selector,
      action: "search",
      path: csvPath,
      query: "Blink",
      selector: { sheetDefinitionId: "skills", effectiveOnly: true },
      limit: 1,
    });
    assert.deepEqual(firstPage.results.map((entry) => entry.rowId), ["Skills_A:key-102"]);
    assert.equal(typeof firstPage.results[0].cells.id, "number");
    assert.equal(typeof firstPage.results[0].cells.name, "string");
    assert.equal(typeof firstPage.nextCursor, "string");
    assert.ok(firstPage.nextCursor.length <= 256);
    const secondPage = await call(client, "visualbridge_document", {
      ...selector,
      action: "search",
      path: csvPath,
      query: "  BLINK  ",
      selector: { sheetDefinitionId: "skills", effectiveOnly: true },
      limit: 1,
      cursor: firstPage.nextCursor,
    });
    assert.deepEqual(secondPage.results.map((entry) => entry.rowId), ["Skills_B:key-202"]);
    assert.equal(secondPage.nextCursor, undefined);
    const mismatchedCursor = await client.callTool({
      name: "visualbridge_document",
      arguments: {
        ...selector,
        action: "search",
        path: csvPath,
        query: "Fireball",
        selector: { sheetDefinitionId: "skills", effectiveOnly: true },
        limit: 1,
        cursor: firstPage.nextCursor,
      },
    });
    assert.equal(mismatchedCursor.isError, true);
    assert.equal(mismatchedCursor.structuredContent.error.code, "cursor.queryMismatch");
    const mismatchedSelector = await client.callTool({
      name: "visualbridge_document",
      arguments: {
        ...selector,
        action: "search",
        path: csvPath,
        query: "Blink",
        selector: { sheetDefinitionId: "skills", effectiveOnly: false },
        limit: 1,
        cursor: firstPage.nextCursor,
      },
    });
    assert.equal(mismatchedSelector.isError, true);
    assert.equal(mismatchedSelector.structuredContent.error.code, "cursor.queryMismatch");

    const csvBFile = path.join(projectRoot, "Tables", "Skills_B.csv");
    const originalCsvB = await readFile(csvBFile, "utf8");
    try {
      const changedCsvB = originalCsvB.replace("Blink\t202", "Blink Changed\t202");
      assert.notEqual(changedCsvB, originalCsvB);
      await writeFile(csvBFile, changedCsvB, "utf8");
      const changedSourceCursor = await client.callTool({
        name: "visualbridge_document",
        arguments: {
          ...selector,
          action: "search",
          path: csvPath,
          query: "Blink",
          selector: { sheetDefinitionId: "skills", effectiveOnly: true },
          limit: 1,
          cursor: firstPage.nextCursor,
        },
      });
      assert.equal(changedSourceCursor.isError, true);
      assert.equal(changedSourceCursor.structuredContent.error.code, "cursor.snapshotChanged");
    } finally {
      await writeFile(csvBFile, originalCsvB, "utf8");
    }

    const catalogFile = path.join(projectRoot, "Catalog", "Gameplay.vbtablecatalog");
    const originalCatalog = await readFile(catalogFile, "utf8");
    try {
      const catalogPayload = JSON.parse(originalCatalog);
      catalogPayload.tableTypes[0].sheets[0].rowDisplayNamePattern = "{name}_{id}";
      await writeFile(catalogFile, `${JSON.stringify(catalogPayload, null, 2)}\n`, "utf8");
      const changedCatalogCursor = await client.callTool({
        name: "visualbridge_document",
        arguments: {
          ...selector,
          action: "search",
          path: csvPath,
          query: "Blink",
          selector: { sheetDefinitionId: "skills", effectiveOnly: true },
          limit: 1,
          cursor: firstPage.nextCursor,
        },
      });
      assert.equal(changedCatalogCursor.isError, true);
      assert.equal(changedCatalogCursor.structuredContent.error.code, "cursor.snapshotChanged");
      const changedCatalogPage = await client.callTool({
        name: "visualbridge_catalog",
        arguments: {
          ...selector,
          action: "search",
          kind: "columns",
          query: "",
          limit: 1,
          cursor: catalogFirstPage.nextCursor,
        },
      });
      assert.equal(changedCatalogPage.isError, true);
      assert.equal(changedCatalogPage.structuredContent.error.code, "cursor.snapshotChanged");
    } finally {
      await writeFile(catalogFile, originalCatalog, "utf8");
    }
    const validation = await call(client, "visualbridge_document", {
      ...selector,
      action: "validate",
      path: csvPath,
    });
    assert.equal(validation.valid, true);

    // 行删除已不受 Lifecycle guard：未知名直接得到语义错误（而非 lifecycle.required），
    // 文件保持不变，后续用例继续使用该 baseHash。
    const unguardedRowDelete = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: csvPath,
      baseHash: csv.baseHash,
      operations: [{
        type: "table.removeRow",
        sheetId: "skills:Skills_A",
        rowId: "missing",
      }],
    });
    assert.equal(unguardedRowDelete.status, "invalid");
    assert.ok(unguardedRowDelete.diagnostics.some((diagnostic) => diagnostic.severity === "error"));
    assert.ok(unguardedRowDelete.diagnostics.every((diagnostic) => diagnostic.code !== "lifecycle.required"));
    const guardedKeyRename = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: csvPath,
      baseHash: csv.baseHash,
      operations: [{
        type: "table.setCell",
        sheetId: "skills:Skills_A",
        rowId: "Skills_A:key-101",
        columnId: "id",
        value: 999,
      }],
    });
    assert.equal(guardedKeyRename.status, "invalid");
    assert.ok(guardedKeyRename.diagnostics.some((diagnostic) => diagnostic.code === "lifecycle.required"));

    const beforeInvalid = await readFile(csvBFile);
    const invalid = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: csvPath,
      baseHash: csv.baseHash,
      operations: [
        {
          type: "table.setCell",
          sheetId: "skills:Skills_B",
          rowId: "Skills_B:key-202",
          columnId: "name",
          value: "Must Roll Back",
        },
        {
          type: "table.setCell",
          sheetId: "skills:Skills_B",
          rowId: "missing",
          columnId: "name",
          value: "Invalid",
        },
      ],
    });
    assert.equal(invalid.status, "invalid");
    assert.deepEqual(await readFile(csvBFile), beforeInvalid);

    const appliedCsv = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: csvPath,
      baseHash: csv.baseHash,
      operations: [{
        type: "table.setCell",
        sheetId: "skills:Skills_B",
        rowId: "Skills_B:key-202",
        columnId: "name",
        value: "Frost Nova MCP V2",
      }],
    });
    assert.equal(appliedCsv.status, "applied");
    const updatedCsv = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: csvPath,
      selector: { sheetId: "skills:Skills_B" },
    });
    assert.equal(updatedCsv.page.rows.find((row) => row.id === "Skills_B:key-202").cells.name, "Frost Nova MCP V2");

    const recoverableBytes = await readFile(csvBFile);
    const interruptedBytes = Buffer.from("broken during interrupted table transaction\n", "utf8");
    const interruptedId = "00000000-0000-4000-8000-000000000005";
    const interruptedTemporary = `${csvBFile}.visualbridge-${interruptedId}.tmp`;
    const interruptedBackup = `${csvBFile}.visualbridge-${interruptedId}.rollback`;
    await writeFile(interruptedTemporary, interruptedBytes);
    await writeFile(interruptedBackup, recoverableBytes);
    await unlink(csvBFile);
    await writeFile(path.join(projectRoot, ".visualbridge-transaction.json"), `${JSON.stringify({
      version: 1,
      transactionId: interruptedId,
      phase: "prepared",
      entries: [{
        path: "Tables/Skills_B.csv",
        absolutePath: csvBFile,
        temporaryPath: interruptedTemporary,
        backupPath: interruptedBackup,
        beforeHash: hash(recoverableBytes),
        afterHash: hash(interruptedBytes),
      }],
    }, null, 2)}\n`, "utf8");
    const deadTableOwner = spawn(process.execPath, ["-e", "process.exit(0)"]);
    const deadTablePid = deadTableOwner.pid;
    await once(deadTableOwner, "exit");
    await writeFile(path.join(projectRoot, ".visualbridge-transaction.lock"), `${JSON.stringify({
      version: 1,
      token: "dead-table-owner",
      pid: deadTablePid,
      startedAt: new Date(0).toISOString(),
    })}\n`, "utf8");
    const recoveredBeforeTableLoad = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: csvPath,
      baseHash: updatedCsv.baseHash,
      operations: [{
        type: "table.setCell",
        sheetId: "skills:Skills_A",
        rowId: "missing",
        columnId: "name",
        value: "Invalid",
      }],
    });
    assert.equal(recoveredBeforeTableLoad.status, "invalid");
    assert.deepEqual(await readFile(csvBFile), recoverableBytes);
    await assertNoActiveTransactionArtifacts(projectRoot);

    const xlsxPath = "Tables/Skills.xlsx";
    const xlsx = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: xlsxPath,
      selector: { sheetId: "skills:Skills_A" },
    });
    assert.equal(xlsx.format, "xlsx");
    assert.equal(xlsx.sources.length, 1);
    assert.equal(xlsx.page.rows[0].cells.name, "Ice Bolt");
    const appliedXlsx = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: xlsxPath,
      baseHash: xlsx.baseHash,
      operations: [{
        type: "table.setCell",
        sheetId: "skills:Skills_A",
        rowId: "Skills_A:key-301",
        columnId: "name",
        value: "Ice Bolt MCP V2",
      }],
    });
    assert.equal(appliedXlsx.status, "applied");
    const updatedXlsx = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: xlsxPath,
      selector: { sheetId: "skills:Skills_A" },
    });
    assert.equal(updatedXlsx.page.rows[0].cells.name, "Ice Bolt MCP V2");
    // 行删除是普通单文件 Operation：直接提交即可生效。
    const rowDeleted = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: xlsxPath,
      baseHash: updatedXlsx.baseHash,
      operations: [{
        type: "table.removeRow",
        sheetId: "skills:Skills_A",
        rowId: "Skills_A:key-301",
      }],
    });
    assert.equal(rowDeleted.status, "applied", JSON.stringify(rowDeleted.diagnostics));
    const afterRowDelete = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: xlsxPath,
      selector: { sheetId: "skills:Skills_A" },
    });
    assert.ok(!afterRowDelete.page.rows.some((row) => row.id === "Skills_A:key-301"));
    const tableEntries = await readdir(path.join(projectRoot, "Tables"));
    assert.ok(!tableEntries.some((name) => name.includes(".visualbridge")));

    await writeFile(csvBFile, "broken\n", "utf8");
    const invalidRead = await call(client, "visualbridge_document", {
      ...selector,
      action: "read",
      path: csvPath,
    });
    assert.equal(invalidRead.valid, false);
    assert.ok(invalidRead.diagnostics.some((diagnostic) => diagnostic.severity === "error"));
    const invalidSearch = await call(client, "visualbridge_document", {
      ...selector,
      action: "search",
      path: csvPath,
      query: "anything",
    });
    assert.equal(invalidSearch.valid, false);
    assert.deepEqual(invalidSearch.results, []);
    const invalidWrongCursor = await client.callTool({
      name: "visualbridge_document",
      arguments: {
        ...selector,
        action: "search",
        path: csvPath,
        query: "anything",
        cursor: firstPage.nextCursor,
      },
    });
    assert.equal(invalidWrongCursor.isError, true);
    const invalidApply = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: csvPath,
      baseHash: invalidRead.baseHash,
      operations: [{
        type: "table.setCell",
        sheetId: "skills:Skills_A",
        rowId: "missing",
        columnId: "name",
        value: "Invalid",
      }],
    });
    assert.equal(invalidApply.status, "invalid");
  }, { trustedRootAliasContext: context });
});

test("MCP Table search preserves typed cells when number and string values have the same text", async () => {
  await withFixture("TableSemanticProject", async ({ projectRoot, client }) => {
    const skillsAFile = path.join(projectRoot, "Tables", "Skills_A.csv");
    const original = await readFile(skillsAFile, "utf8");
    const changed = original.replace("Fireball\t101", "101\t101");
    assert.notEqual(changed, original);
    await writeFile(skillsAFile, changed, "utf8");

    const discovery = await call(client, "visualbridge_project", { action: "discover" });
    const results = await call(client, "visualbridge_document", {
      projectFile: discovery.projects[0].projectFile,
      documentTypeId: "game.table.skills",
      editor: "table",
      action: "search",
      path: "Tables/Skills_A.csv",
      query: "101",
      selector: { sheetDefinitionId: "skills", effectiveOnly: true },
    });
    const row = results.results.find((entry) => entry.rowId === "Skills_A:key-101");
    assert.notEqual(row, undefined);
    assert.equal(row.displayName, "101_101");
    assert.equal(row.cells.id, 101);
    assert.equal(typeof row.cells.id, "number");
    assert.equal(row.cells.name, "101");
    assert.equal(typeof row.cells.name, "string");
  });
});

test("MCP project transactions recover dead-owner journals and preserve unknown external bytes", async () => {
  await withFixture("GraphSemanticProject", async ({ projectRoot, client }) => {
    const projectPath = path.join(projectRoot, "VisualBridge.vbproject");
    const projectDefinition = JSON.parse(await readFile(projectPath, "utf8"));
    projectDefinition.documentRoots = ["."];
    projectDefinition.documentTypes[0].include.push(".visualbridge-*", "**/*.tmp", "**/*.rollback");
    await writeFile(projectPath, `${JSON.stringify(projectDefinition, null, 2)}\n`, "utf8");
    const discovery = await call(client, "visualbridge_project", { action: "discover" });
    const projectFile = discovery.projects[0].projectFile;
    const selector = { projectFile, documentTypeId: "logicGraph", editor: "graph" };
    const graphPath = "Graph/SemanticSample.vbgraph";
    const graphFile = path.join(projectRoot, "Graph", "SemanticSample.vbgraph");
    const baseline = await call(client, "visualbridge_document", { ...selector, action: "read", path: graphPath });
    const before = await readFile(graphFile);
    const outsideSentinel = path.join(projectRoot, "..", "outside-transaction-sentinel.txt");
    await writeFile(outsideSentinel, "outside must survive\n", "utf8");
    const internalSentinel = path.join(projectRoot, "Graph", "victim.tmp");
    const internalRollbackSentinel = path.join(projectRoot, "Graph", "victim.rollback");
    await writeFile(internalSentinel, "internal temp must survive\n", "utf8");
    await writeFile(internalRollbackSentinel, "internal rollback must survive\n", "utf8");
    const unsafeTransactionId = "ignored/../victim";
    await writeFile(path.join(projectRoot, ".visualbridge-transaction.json"), `${JSON.stringify({
      version: 1,
      transactionId: unsafeTransactionId,
      phase: "committed",
      entries: [{
        path: graphPath,
        absolutePath: graphFile,
        temporaryPath: `${graphFile}.visualbridge-${unsafeTransactionId}.tmp`,
        backupPath: `${graphFile}.visualbridge-${unsafeTransactionId}.rollback`,
        beforeHash: hash(Buffer.from("before")),
        afterHash: hash(before),
      }],
    }, null, 2)}\n`, "utf8");
    const unsafeIdRecovery = await client.callTool({
      name: "visualbridge_apply_operations",
      arguments: {
        ...selector,
        path: graphPath,
        baseHash: baseline.baseHash,
        operations: [{ type: "graph.updateGraph", graphId: "root", title: "Must not run", properties: {} }],
      },
    });
    assert.equal(unsafeIdRecovery.isError, true);
    assert.equal(await readFile(internalSentinel, "utf8"), "internal temp must survive\n");
    assert.equal(await readFile(internalRollbackSentinel, "utf8"), "internal rollback must survive\n");
    await unlink(path.join(projectRoot, ".visualbridge-transaction.json"));
    await unlink(internalSentinel);
    await unlink(internalRollbackSentinel);

    const maliciousId = "00000000-0000-4000-8000-000000000001";
    await writeFile(path.join(projectRoot, ".visualbridge-transaction.json"), `${JSON.stringify({
      version: 1,
      transactionId: maliciousId,
      phase: "committed",
      entries: [{
        path: graphPath,
        absolutePath: outsideSentinel,
        temporaryPath: `${outsideSentinel}.visualbridge-${maliciousId}.tmp`,
        backupPath: `${outsideSentinel}.visualbridge-${maliciousId}.rollback`,
        beforeHash: hash(Buffer.from("before")),
        afterHash: hash(Buffer.from("after")),
      }],
    }, null, 2)}\n`, "utf8");
    const maliciousRecovery = await client.callTool({
      name: "visualbridge_apply_operations",
      arguments: {
        ...selector,
        path: graphPath,
        baseHash: baseline.baseHash,
        operations: [{ type: "graph.updateGraph", graphId: "root", title: "Must not run", properties: {} }],
      },
    });
    assert.equal(maliciousRecovery.isError, true);
    assert.equal(await readFile(outsideSentinel, "utf8"), "outside must survive\n");
    await unlink(path.join(projectRoot, ".visualbridge-transaction.json"));
    await unlink(outsideSentinel);

    const committedId = "00000000-0000-4000-8000-000000000002";
    const committedTemporary = `${graphFile}.visualbridge-${committedId}.tmp`;
    const committedBackup = `${graphFile}.visualbridge-${committedId}.rollback`;
    await writeFile(committedBackup, Buffer.from("old backup"));
    await writeFile(path.join(projectRoot, ".visualbridge-transaction.json"), `${JSON.stringify({
      version: 1,
      transactionId: committedId,
      phase: "committed",
      entries: [{
        path: graphPath,
        absolutePath: graphFile,
        temporaryPath: committedTemporary,
        backupPath: committedBackup,
        beforeHash: hash(Buffer.from("old backup")),
        afterHash: hash(before),
      }],
    }, null, 2)}\n`, "utf8");
    const finalized = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: graphPath,
      baseHash: baseline.baseHash,
      operations: [{ type: "graph.removeNode", graphId: "root", nodeId: "missing" }],
    });
    assert.equal(finalized.status, "invalid");
    await assertNoActiveTransactionArtifacts(projectRoot);

    const malformedLockPath = path.join(projectRoot, ".visualbridge-transaction.lock");
    await writeFile(malformedLockPath, "", "utf8");
    const oldTime = new Date(Date.now() - 10 * 60_000);
    await utimes(malformedLockPath, oldTime, oldTime);
    const recoveredMalformedLock = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: graphPath,
      baseHash: baseline.baseHash,
      operations: [{ type: "graph.removeNode", graphId: "root", nodeId: "missing" }],
    });
    assert.equal(recoveredMalformedLock.status, "invalid");
    const lockedPreview = await call(client, "visualbridge_refactor_reference", {
      projectFile,
      action: "preview",
      kind: "graph.element",
      target: { documentTypeId: "logicGraph", elementKind: "node" },
      oldValue: "step_b",
      newValue: "locked_step",
    });
    const lockPath = path.join(projectRoot, ".visualbridge-transaction.lock");
    await writeFile(lockPath, `${JSON.stringify({
      version: 1,
      token: "live-owner",
      pid: process.pid,
      startedAt: new Date().toISOString(),
    })}\n`, "utf8");
    const blockedApply = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: graphPath,
      baseHash: baseline.baseHash,
      operations: [{ type: "graph.updateGraph", graphId: "root", title: "Blocked", properties: {} }],
    });
    assert.equal(blockedApply.status, "conflict");
    assert.equal(blockedApply.reason, "writeInProgress");
    const blockedRefactor = await call(client, "visualbridge_refactor_reference", {
      projectFile,
      action: "apply",
      kind: "graph.element",
      target: { documentTypeId: "logicGraph", elementKind: "node" },
      oldValue: "step_b",
      newValue: "locked_step",
      previewHash: lockedPreview.previewHash,
      baseHashes: lockedPreview.baseHashes,
    });
    assert.equal(blockedRefactor.status, "conflict");
    assert.equal(blockedRefactor.reason, "writeInProgress");
    await unlink(lockPath);
    const interruptedDocument = JSON.parse(before.toString("utf8"));
    interruptedDocument.graphs[0].title = "Interrupted replacement";
    const interrupted = Buffer.from(`${JSON.stringify(interruptedDocument, null, 2)}\n`, "utf8");
    const transactionId = "00000000-0000-4000-8000-000000000003";
    const temporaryPath = `${graphFile}.visualbridge-${transactionId}.tmp`;
    const backupPath = `${graphFile}.visualbridge-${transactionId}.rollback`;
    await writeFile(temporaryPath, interrupted);
    await writeFile(backupPath, before);
    await unlink(graphFile);
    await writeFile(path.join(projectRoot, ".visualbridge-transaction.json"), `${JSON.stringify({
      version: 1,
      transactionId,
      phase: "prepared",
      entries: [{
        path: graphPath,
        absolutePath: graphFile,
        temporaryPath,
        backupPath,
        beforeHash: hash(before),
        afterHash: hash(interrupted),
      }],
    }, null, 2)}\n`, "utf8");
    const child = spawn(process.execPath, ["-e", "process.exit(0)"]);
    const deadPid = child.pid;
    await once(child, "exit");
    await writeFile(path.join(projectRoot, ".visualbridge-transaction.lock"), `${JSON.stringify({
      version: 1,
      token: "dead-owner",
      pid: deadPid,
      startedAt: new Date(0).toISOString(),
    })}\n`, "utf8");
    const recoveredApply = await call(client, "visualbridge_apply_operations", {
      ...selector,
      path: graphPath,
      baseHash: baseline.baseHash,
      operations: [{ type: "graph.updateGraph", graphId: "root", title: "Recovered", properties: {} }],
    });
    assert.equal(recoveredApply.status, "applied");
    await assertNoActiveTransactionArtifacts(projectRoot);

    const committed = await readFile(graphFile);
    const plannedDocument = JSON.parse(committed.toString("utf8"));
    plannedDocument.graphs[0].title = "Planned";
    const planned = Buffer.from(`${JSON.stringify(plannedDocument, null, 2)}\n`, "utf8");
    const externalDocument = JSON.parse(committed.toString("utf8"));
    externalDocument.graphs[0].title = "External bytes";
    const external = Buffer.from(`${JSON.stringify(externalDocument, null, 2)}\n`, "utf8");
    const unsafeId = "00000000-0000-4000-8000-000000000004";
    const unsafeTemporary = `${graphFile}.visualbridge-${unsafeId}.tmp`;
    const unsafeBackup = `${graphFile}.visualbridge-${unsafeId}.rollback`;
    await writeFile(unsafeBackup, committed);
    await writeFile(unsafeTemporary, planned);
    await writeFile(graphFile, external);
    await writeFile(path.join(projectRoot, ".visualbridge-transaction.json"), `${JSON.stringify({
      version: 1,
      transactionId: unsafeId,
      phase: "prepared",
      entries: [{
        path: graphPath,
        absolutePath: graphFile,
        temporaryPath: unsafeTemporary,
        backupPath: unsafeBackup,
        beforeHash: hash(committed),
        afterHash: hash(planned),
      }],
    }, null, 2)}\n`, "utf8");
    const rejected = await client.callTool({
      name: "visualbridge_apply_operations",
      arguments: {
        ...selector,
        path: graphPath,
        baseHash: recoveredApply.hash,
        operations: [{ type: "graph.updateGraph", graphId: "root", title: "Must not write", properties: {} }],
      },
    });
    assert.equal(rejected.isError, true);
    assert.deepEqual(await readFile(graphFile), external);
  });
});

test("MCP stale-lock recovery elects one writer across concurrent processes", async () => {
  await withFixture("GraphSemanticProject", async ({ temporaryRoot, projectRoot, client }) => {
    const second = await startClient(temporaryRoot);
    try {
      const discovery = await call(client, "visualbridge_project", { action: "discover" });
      const projectFile = discovery.projects[0].projectFile;
      const selector = { projectFile, documentTypeId: "logicGraph", editor: "graph" };
      const graphPath = "Graph/SemanticSample.vbgraph";
      const baseline = await call(client, "visualbridge_document", { ...selector, action: "read", path: graphPath });
      const deadOwner = spawn(process.execPath, ["-e", "process.exit(0)"]);
      const deadPid = deadOwner.pid;
      await once(deadOwner, "exit");
      await writeFile(path.join(projectRoot, ".visualbridge-transaction.lock"), `${JSON.stringify({
        version: 1,
        token: "dead-concurrent-owner",
        pid: deadPid,
        startedAt: new Date(0).toISOString(),
      })}\n`, "utf8");
      const operation = (title) => ({
        ...selector,
        path: graphPath,
        baseHash: baseline.baseHash,
        operations: [{ type: "graph.updateGraph", graphId: "root", title, properties: {} }],
      });
      const results = await Promise.all([
        call(client, "visualbridge_apply_operations", operation("Concurrent A")),
        call(second.client, "visualbridge_apply_operations", operation("Concurrent B")),
      ]);
      assert.deepEqual(results.map((result) => result.status).sort(), ["applied", "conflict"]);
      const current = await call(client, "visualbridge_document", { ...selector, action: "read", path: graphPath });
      assert.ok(["Concurrent A", "Concurrent B"].includes(
        current.document.graphs.find((entry) => entry.id === "root").title,
      ));
      await assertNoActiveTransactionArtifacts(projectRoot);
    } finally {
      await second.client.close().catch(() => undefined);
    }
  });
});

test("MCP Project Providers stay disabled by default and tools cannot elevate authorization", async () => {
  const fixture = await createProviderFixture();
  const running = await startClient(fixture.temporaryRoot);
  try {
    const projectFile = `ProviderSemanticProject/VisualBridge.vbproject`;
    const result = await call(running.client, "visualbridge_references", {
      projectFile,
      action: "search",
      kind: "sample.asset",
      target: { scope: "weapons" },
      query: "sword",
      limit: 20,
    });
    assert.equal(result.status, "providerUnavailable");
    assert.deepEqual(result.results, []);
    assert.deepEqual(await readProviderEvents(fixture.stateDirectory), []);
  } finally {
    await running.client.close().catch(() => undefined);
    await fixture.dispose();
  }
});

test("MCP explicit startup authorization enables Provider reference and validator semantics", async () => {
  const fixture = await createProviderFixture();
  const running = await startClient(fixture.temporaryRoot, {
    VISUALBRIDGE_PROVIDER_ENABLED: "1",
    VISUALBRIDGE_PROVIDER_ALLOWLIST: JSON.stringify([fixture.entryPath]),
  });
  try {
    const projectFile = `ProviderSemanticProject/VisualBridge.vbproject`;
    const references = await call(running.client, "visualbridge_references", {
      projectFile,
      action: "search",
      kind: "sample.asset",
      target: { scope: "weapons" },
      query: "sword",
      limit: 20,
    });
    assert.equal(references.status, "ok");
    assert.deepEqual(references.results.map((candidate) => candidate.value), ["asset.sword"]);
    assert.equal(Object.hasOwn(references, "candidates"), false);

    const typedFirstPage = await call(running.client, "visualbridge_references", {
      projectFile,
      action: "search",
      kind: "sample.asset",
      target: { scope: "weapons" },
      query: "typed",
      limit: 1,
    });
    assert.deepEqual(typedFirstPage.results.map((candidate) => candidate.value), [1]);
    assert.equal(typeof typedFirstPage.results[0].value, "number");
    assert.equal(typeof typedFirstPage.nextCursor, "string");
    const typedSecondPage = await call(running.client, "visualbridge_references", {
      projectFile,
      action: "search",
      kind: "sample.asset",
      target: { scope: "weapons" },
      query: "  TYPED  ",
      limit: 1,
      cursor: typedFirstPage.nextCursor,
    });
    assert.deepEqual(typedSecondPage.results.map((candidate) => candidate.value), ["1"]);
    assert.equal(typeof typedSecondPage.results[0].value, "string");
    assert.equal(typedSecondPage.nextCursor, undefined);

    const bulkValues = [];
    let bulkCursor;
    do {
      const bulkPage = await call(running.client, "visualbridge_references", {
        projectFile,
        action: "search",
        kind: "sample.asset",
        target: { scope: "weapons" },
        query: "bulk",
        limit: 73,
        ...(bulkCursor === undefined ? {} : { cursor: bulkCursor }),
      });
      bulkValues.push(...bulkPage.results.map((candidate) => candidate.value));
      bulkCursor = bulkPage.nextCursor;
    } while (bulkCursor !== undefined);
    assert.equal(bulkValues.length, 260);
    assert.equal(new Set(bulkValues).size, 260);
    assert.equal(bulkValues[0], "asset.bulk.000");
    assert.equal(bulkValues.at(-1), "asset.bulk.259");

    const mismatchedReferenceCursor = await running.client.callTool({
      name: "visualbridge_references",
      arguments: {
        projectFile,
        action: "search",
        kind: "sample.asset",
        target: { scope: "weapons" },
        query: "sword",
        limit: 1,
        cursor: typedFirstPage.nextCursor,
      },
    });
    assert.equal(mismatchedReferenceCursor.isError, true);
    assert.equal(mismatchedReferenceCursor.structuredContent.error.code, "cursor.queryMismatch");
    const invalidReferenceCursor = await running.client.callTool({
      name: "visualbridge_references",
      arguments: {
        projectFile,
        action: "search",
        kind: "sample.asset",
        target: { scope: "weapons" },
        query: "typed",
        cursor: "not-a-reference-cursor",
      },
    });
    assert.equal(invalidReferenceCursor.isError, true);
    assert.equal(invalidReferenceCursor.structuredContent.error.code, "cursor.invalid");

    const providerSnapshotPath = path.join(fixture.stateDirectory, "reference-snapshot.txt");
    await writeFile(providerSnapshotPath, "changed", "utf8");
    try {
      const providerSnapshotChanged = await running.client.callTool({
        name: "visualbridge_references",
        arguments: {
          projectFile,
          action: "search",
          kind: "sample.asset",
          target: { scope: "weapons" },
          query: "typed",
          limit: 1,
          cursor: typedFirstPage.nextCursor,
        },
      });
      assert.equal(providerSnapshotChanged.isError, true);
      assert.equal(providerSnapshotChanged.structuredContent.error.code, "cursor.snapshotChanged");
    } finally {
      await rm(providerSnapshotPath, { force: true });
    }

    const sourcePath = path.join(fixture.projectRoot, "Config", "ProviderSettings.providerconfig");
    const sourceBeforeCursorChange = await readFile(sourcePath);
    try {
      await writeFile(sourcePath, Buffer.concat([sourceBeforeCursorChange, Buffer.from("\n")]));
      const changedReferenceCursor = await running.client.callTool({
        name: "visualbridge_references",
        arguments: {
          projectFile,
          action: "search",
          kind: "sample.asset",
          target: { scope: "weapons" },
          query: "typed",
          limit: 1,
          cursor: typedFirstPage.nextCursor,
        },
      });
      assert.equal(changedReferenceCursor.isError, true);
      assert.equal(changedReferenceCursor.structuredContent.error.code, "cursor.snapshotChanged");
    } finally {
      await writeFile(sourcePath, sourceBeforeCursorChange);
    }

    const validated = await call(running.client, "visualbridge_document", {
      action: "validate",
      projectFile,
      documentTypeId: "sample.provider.settings",
      editor: "structured",
      path: "Config/ProviderSettings.providerconfig",
    });
    assert.ok(
      validated.diagnostics.some((diagnostic) => diagnostic.code === "sample.provider.displayNameReview"),
      JSON.stringify(validated, undefined, 2),
    );
    const sourceBeforeRejectedOperation = await readFile(sourcePath);
    const rejected = await call(running.client, "visualbridge_apply_operations", {
      projectFile,
      documentTypeId: "sample.provider.settings",
      editor: "structured",
      path: "Config/ProviderSettings.providerconfig",
      baseHash: validated.baseHash,
      operations: [{
        type: "structured.setField",
        fieldId: "displayName",
        value: "Rejected By Provider",
      }],
    });
    assert.equal(rejected.status, "invalid");
    assert.ok(rejected.diagnostics.some((diagnostic) => diagnostic.code === "sample.provider.displayNameRejected"));
    assert.deepEqual(await readFile(sourcePath), sourceBeforeRejectedOperation);
    const events = await readProviderEvents(fixture.stateDirectory);
    assert.ok(events.some((event) => event.method === "initialize"));
    assert.ok(events.some((event) => event.method === "capabilities"));
    assert.ok(events.some((event) => event.method === "reference/search"));
    assert.ok(events.some((event) => event.method === "validator/diagnostics"));
  } finally {
    await running.client.close().catch(() => undefined);
    try {
      await waitForProviderEvent(fixture.stateDirectory, (event) => event.type === "shutdown");
    } finally {
      await fixture.dispose();
    }
  }
});

test("MCP Provider Reference cursors reject a restarted Provider process generation", async () => {
  const fixture = await createProviderFixture({ mode: "crashOnContinuation" });
  const running = await startClient(fixture.temporaryRoot, {
    VISUALBRIDGE_PROVIDER_ENABLED: "1",
    VISUALBRIDGE_PROVIDER_ALLOWLIST: JSON.stringify([fixture.entryPath]),
  });
  try {
    const projectFile = "ProviderSemanticProject/VisualBridge.vbproject";
    const first = await call(running.client, "visualbridge_references", {
      projectFile,
      action: "search",
      kind: "sample.asset",
      target: { scope: "weapons" },
      query: "bulk",
      limit: 50,
    });
    assert.equal(typeof first.nextCursor, "string");

    const crashed = await running.client.callTool({
      name: "visualbridge_references",
      arguments: {
        projectFile,
        action: "search",
        kind: "sample.asset",
        target: { scope: "weapons" },
        query: "bulk",
        limit: 50,
        cursor: first.nextCursor,
      },
    });
    assert.notEqual(crashed.isError, true);
    assert.equal(crashed.structuredContent.status, "ok");
    assert.equal(crashed.structuredContent.data.status, "providerUnavailable");

    const restarted = await running.client.callTool({
      name: "visualbridge_references",
      arguments: {
        projectFile,
        action: "search",
        kind: "sample.asset",
        target: { scope: "weapons" },
        query: "bulk",
        limit: 50,
        cursor: first.nextCursor,
      },
    });
    assert.equal(restarted.isError, true);
    assert.equal(restarted.structuredContent.error.code, "cursor.snapshotChanged");
  } finally {
    await running.client.close().catch(() => undefined);
    await fixture.dispose();
  }
});

test("MCP can round-trip a large legal Provider continuation without outer-cursor truncation", async () => {
  const fixture = await createProviderFixture({ mode: "largeContinuation" });
  const running = await startClient(fixture.temporaryRoot, {
    VISUALBRIDGE_PROVIDER_ENABLED: "1",
    VISUALBRIDGE_PROVIDER_ALLOWLIST: JSON.stringify([fixture.entryPath]),
  });
  try {
    const projectFile = "ProviderSemanticProject/VisualBridge.vbproject";
    const first = await call(running.client, "visualbridge_references", {
      projectFile,
      action: "search",
      kind: "sample.asset",
      target: { scope: "weapons" },
      query: "bulk",
      limit: 1,
    });
    assert.equal(typeof first.nextCursor, "string");
    assert.ok(first.nextCursor.length > 16 * 1024);
    assert.ok(first.nextCursor.length <= 256 * 1024);

    const second = await call(running.client, "visualbridge_references", {
      projectFile,
      action: "search",
      kind: "sample.asset",
      target: { scope: "weapons" },
      query: "bulk",
      limit: 1,
      cursor: first.nextCursor,
    });
    assert.deepEqual(second.results.map((candidate) => candidate.value), ["asset.bulk.001"]);
  } finally {
    await running.client.close().catch(() => undefined);
    await fixture.dispose();
  }
});

test("MCP rejects non-allowlisted Provider entries and reports direct Authoring writes", async () => {
  const unauthorized = await createProviderFixture();
  const unauthorizedClient = await startClient(unauthorized.temporaryRoot, {
    VISUALBRIDGE_PROVIDER_ENABLED: "1",
    VISUALBRIDGE_PROVIDER_ALLOWLIST: JSON.stringify([unauthorized.projectFile]),
  });
  try {
    const result = await call(unauthorizedClient.client, "visualbridge_references", {
      projectFile: "ProviderSemanticProject/VisualBridge.vbproject",
      action: "search",
      kind: "sample.asset",
      target: { scope: "weapons" },
      query: "",
      limit: 20,
    });
    assert.equal(result.status, "providerUnavailable");
    assert.match(result.message, /not authorized|unavailable/ui);
    assert.deepEqual(await readProviderEvents(unauthorized.stateDirectory), []);
  } finally {
    await unauthorizedClient.client.close().catch(() => undefined);
    await unauthorized.dispose();
  }

  const rewriting = await createProviderFixture({
    mode: "rewriteAuthoring",
    faultMethod: "validator/diagnostics",
    rewriteSourceRelative: "Config/ProviderSettings.providerconfig",
  });
  const rewritingClient = await startClient(rewriting.temporaryRoot, {
    VISUALBRIDGE_PROVIDER_ENABLED: "1",
    VISUALBRIDGE_PROVIDER_ALLOWLIST: JSON.stringify([rewriting.entryPath]),
  });
  try {
    const result = await rewritingClient.client.callTool({
      name: "visualbridge_document",
      arguments: {
        action: "validate",
        projectFile: "ProviderSemanticProject/VisualBridge.vbproject",
        documentTypeId: "sample.provider.settings",
        editor: "structured",
        path: "Config/ProviderSettings.providerconfig",
      },
    });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error.code, "provider.externalModification");
    assert.match(result.structuredContent.error.message, /outside the VisualBridge transaction boundary/u);
  } finally {
    await rewritingClient.client.close().catch(() => undefined);
    await rewriting.dispose();
  }
});

// ── 模块平台授权（B4 / 附录 D.6） ────────────────────────────────────────────

test("MCP refuses domain requests when the module platform is disabled", async () => {
  await withFixture(
    "GraphSemanticProject",
    async ({ client }) => {
      const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
      const project = await call(client, "visualbridge_project", { action: "read", projectFile });
      assert.equal(project.modulesEnabled, false);
      // 关掉模块平台后没有生效模块：领域 editor 一律不可用，但 Project 自身仍完整可读。
      assert.deepEqual(project.supportedEditors, []);
      assert.deepEqual(project.modules.map((module) => [module.id, module.status]), [
        ["visualbridge.graph", "disabled"],
        ["visualbridge.table", "disabled"],
      ]);
      assert.deepEqual(
        project.documentTypes.map((documentType) => [
          documentType.id,
          documentType.adapterAvailable,
          documentType.moduleStatus,
        ]),
        [
          ["logicGraph", false, "disabled"],
          ["sample.table.skills", false, "disabled"],
        ],
      );

      const document = await client.callTool({
        name: "visualbridge_document",
        arguments: {
          action: "read",
          projectFile,
          documentTypeId: "logicGraph",
          editor: "graph",
          path: "Graph/SemanticSample.vbgraph",
        },
      });
      assert.equal(document.isError, true);
      assert.equal(document.structuredContent.error.code, "document.editorUnsupported");
      assert.equal(document.structuredContent.error.details.reason, "modulesDisabled");

      const catalog = await client.callTool({
        name: "visualbridge_catalog",
        arguments: {
          action: "read",
          projectFile,
          documentTypeId: "sample.table.skills",
          editor: "table",
          kind: "summary",
        },
      });
      assert.equal(catalog.isError, true);
      assert.equal(catalog.structuredContent.error.code, "document.editorUnsupported");
      assert.equal(catalog.structuredContent.error.details.reason, "modulesDisabled");
    },
    { environment: { VISUALBRIDGE_MODULES_ENABLED: "0" } },
  );
});

test("MCP rejects module entries that leave the workspace or are not readable files", async () => {
  // ① 目录 junction 逃逸：词法路径在工程内，真实路径在工作区外 ⇒ untrusted（不是警告）。
  const outsideRoot = await mkdtemp(path.join(tmpdir(), "visualbridge-mcp-module-outside-"));
  try {
    for (const name of ["graph.vbmodule.js", "table.vbmodule.js"]) {
      await writeFile(path.join(outsideRoot, name), "export {};\n", "utf8");
    }
    await withFixture("GraphSemanticProject", async ({ projectRoot, client }) => {
      // 夹具已带上分发好的 bundle；先删掉 `Extensions/Modules/` 才能用别名目录替换它。
      await rm(path.join(projectRoot, "Modules"), { recursive: true, force: true });
      try {
        await symlink(outsideRoot, path.join(projectRoot, "Modules"), process.platform === "win32" ? "junction" : "dir");
      } catch (error) {
        if (!["EPERM", "EACCES", "ENOSYS", "ENOTSUP"].includes(error?.code)) throw error;
        return;
      }
      const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
      const project = await call(client, "visualbridge_project", { action: "read", projectFile });
      assert.equal(project.modulesEnabled, true);
      assert.deepEqual(project.supportedEditors, []);
      assert.deepEqual(project.modules.map((module) => [module.id, module.status]), [
        ["visualbridge.graph", "untrusted"],
        ["visualbridge.table", "untrusted"],
      ]);
      for (const module of project.modules) {
        assert.ok(module.diagnostics.some((diagnostic) => diagnostic.code === "module.entryAlias"));
        assert.equal(Object.hasOwn(module, "sha256"), false);
      }
      const document = await client.callTool({
        name: "visualbridge_document",
        arguments: {
          action: "read",
          projectFile,
          documentTypeId: "logicGraph",
          editor: "graph",
          path: "Graph/SemanticSample.vbgraph",
        },
      });
      assert.equal(document.isError, true);
      assert.equal(document.structuredContent.error.code, "document.editorUnsupported");
      assert.equal(document.structuredContent.error.details.reason, "moduleUntrusted");
    });
  } finally {
    await rm(outsideRoot, { recursive: true, force: true });
  }

  // ② realpath 成功但不可读（entry 是目录，readFile 报 EISDIR）⇒ failed，不能被当成"待构建"。
  await withFixture("GraphSemanticProject", async ({ projectRoot, client }) => {
    const graphEntry = path.join(projectRoot, "Modules", "graph.vbmodule.js");
    // 夹具已带上分发好的 bundle：先删文件再建同名目录，才能造出 EISDIR。
    await rm(graphEntry, { force: true });
    await mkdir(graphEntry, { recursive: true });
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const project = await call(client, "visualbridge_project", { action: "read", projectFile });
    assert.deepEqual(project.modules.map((module) => [module.id, module.status]), [
      ["visualbridge.graph", "failed"],
      ["visualbridge.table", "loaded"],
    ]);
    const graph = project.modules.find((module) => module.id === "visualbridge.graph");
    assert.ok(graph.diagnostics.some((diagnostic) => diagnostic.code === "module.loadFailed"));
    assert.equal(Object.hasOwn(graph, "sha256"), false);
    // 另一个模块不受影响：table 的 entry 真实存在，必须报出它的字节 Hash。
    const table = project.modules.find((module) => module.id === "visualbridge.table");
    assert.equal(project.supportedEditors.includes("table"), true);
    assert.deepEqual(table.diagnostics, []);
    assert.equal(table.sha256, hash(await readFile(path.join(projectRoot, ...table.entry.split("/")))));

    const document = await client.callTool({
      name: "visualbridge_document",
      arguments: {
        action: "read",
        projectFile,
        documentTypeId: "logicGraph",
        editor: "graph",
        path: "Graph/SemanticSample.vbgraph",
      },
    });
    assert.equal(document.isError, true);
    assert.equal(document.structuredContent.error.details.reason, "moduleFailed");
  });

  // ③ entry 不存在（ENOENT）⇒ failed + `module.notFound`，不再是"待构建"。
  await withFixture("GraphSemanticProject", async ({ projectRoot, client }) => {
    await rm(path.join(projectRoot, "Modules", "table.vbmodule.js"), { force: true });
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const project = await call(client, "visualbridge_project", { action: "read", projectFile });
    assert.deepEqual(project.modules.map((module) => [module.id, module.status]), [
      ["visualbridge.graph", "loaded"],
      ["visualbridge.table", "failed"],
    ]);
    const table = project.modules.find((module) => module.id === "visualbridge.table");
    assert.deepEqual(table.diagnostics.map((entry) => [entry.code, entry.path]), [
      ["module.notFound", "modules.visualbridge.table.entry"],
    ]);
    assert.equal(Object.hasOwn(table, "sha256"), false);
    assert.equal(project.supportedEditors.includes("table"), false);
    // 其它模块与"模块失败"的可用性口径不变：graph 仍可读，table 报 moduleFailed。
    const document = await client.callTool({
      name: "visualbridge_document",
      arguments: {
        action: "read",
        projectFile,
        documentTypeId: "sample.table.skills",
        editor: "table",
        path: "Tables/Skills_Main.skillstable",
      },
    });
    assert.equal(document.isError, true);
    assert.equal(document.structuredContent.error.code, "document.editorUnsupported");
    assert.equal(document.structuredContent.error.details.reason, "moduleFailed");
  });
});

test("MCP disables a module whose declared hash does not match the bundle bytes", async () => {
  await withFixture("GraphSemanticProject", async ({ projectRoot, client }) => {
    await mkdir(path.join(projectRoot, "Modules"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "Modules", "graph.vbmodule.js"),
      Buffer.from("module.exports = { manifest: { id: 'visualbridge.graph' } };\n", "utf8"),
    );
    const projectFilePath = path.join(projectRoot, "VisualBridge.vbproject");
    const definition = JSON.parse(await readFile(projectFilePath, "utf8"));
    const graphModule = definition.modules.find((entry) => entry.id === "visualbridge.graph");
    assert.ok(graphModule, "fixture must declare the graph module");
    // 声明一个格式合法但与 bundle 字节不符的 hash（附录 D.1）：只能停用该模块，
    // 绝不能带着错误的字节继续提供 Graph 语义。
    graphModule.hash = `sha256:${hash(Buffer.from("not the bundle bytes"))}`;
    await writeFile(projectFilePath, `${JSON.stringify(definition, undefined, 2)}\n`, "utf8");

    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const project = await call(client, "visualbridge_project", { action: "read", projectFile });
    assert.deepEqual(project.modules.map((module) => [module.id, module.status]), [
      ["visualbridge.graph", "failed"],
      ["visualbridge.table", "loaded"],
    ]);
    const graph = project.modules.find((module) => module.id === "visualbridge.graph");
    assert.ok(graph.diagnostics.some((diagnostic) => diagnostic.code === "module.hashMismatch"));
    assert.equal(Object.hasOwn(graph, "sha256"), false);
    assert.deepEqual(project.supportedEditors, ["table"]);

    const document = await client.callTool({
      name: "visualbridge_document",
      arguments: {
        action: "read",
        projectFile,
        documentTypeId: "logicGraph",
        editor: "graph",
        path: "Graph/SemanticSample.vbgraph",
      },
    });
    assert.equal(document.isError, true);
    assert.equal(document.structuredContent.error.code, "document.editorUnsupported");
    assert.equal(document.structuredContent.error.details.reason, "moduleFailed");
  });
});

test("MCP reports module sha256 and per-editor operationSchema for loaded bundles", async () => {
  // C2：注册面来自 bundle 的 `activate`，因此这里用夹具里真实分发好的 bundle，
  // 断言"报告的 sha256 就是磁盘字节"以及"operationSchema 来自该模块的注册面"。
  await withFixture("GraphSemanticProject", async ({ projectRoot, client }) => {
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const project = await call(client, "visualbridge_project", { action: "read", projectFile });
    assert.deepEqual(project.supportedEditors, ["graph", "table"]);
    assert.deepEqual(project.modules.map((module) => [module.id, module.status]), [
      ["visualbridge.graph", "loaded"],
      ["visualbridge.table", "loaded"],
    ]);
    for (const module of project.modules) {
      assert.equal(
        module.sha256,
        hash(await readFile(path.join(
          projectRoot,
          ...project.definition.externRoot.split("/"),
          ...module.entry.split("/"),
        ))),
      );
      assert.equal(module.entry, `Modules/${module.editors[0].editor}.vbmodule.js`);
      assert.equal(module.editors.length, 1);
      const operationSchema = module.editors[0].operationSchema;
      assert.equal(operationSchema.type, "object");
      assert.equal(operationSchema.additionalProperties, true);
      assert.ok(operationSchema.properties.type.enum.every((type) => (
        type.startsWith(`${module.editors[0].editor}.`)
      )));
    }
    assert.ok(project.modules[0].editors[0].operationSchema.properties.type.enum.includes("graph.addNode"));
    assert.ok(project.modules[1].editors[0].operationSchema.properties.type.enum.includes("table.setCell"));
  });
});

test("MCP does not fall back to a static registration when a bundle lacks activate", async () => {
  // 反证：宿主里没有"editor → 领域包"的静态表。只有 manifest、没有 activate 的 bundle
  // 必须是失败态，且不能再提供 operationSchema。
  await withFixture("GraphSemanticProject", async ({ projectRoot, client }) => {
    await mkdir(path.join(projectRoot, "Modules"), { recursive: true });
    await writeFile(
      path.join(projectRoot, "Modules", "graph.vbmodule.js"),
      Buffer.from("export const manifest = { id: 'visualbridge.graph', version: '0.1.0', apiVersion: 1, editors: ['graph'] };\n", "utf8"),
    );
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const project = await call(client, "visualbridge_project", { action: "read", projectFile });
    const graph = project.modules.find((module) => module.id === "visualbridge.graph");
    assert.notEqual(graph.status, "loaded");
    assert.deepEqual(graph.editors, []);
    assert.ok(project.supportedEditors.includes("table"));
    assert.equal(project.supportedEditors.includes("graph"), false);
    const document = await client.callTool({
      name: "visualbridge_document",
      arguments: {
        action: "read",
        projectFile,
        documentTypeId: "logicGraph",
        editor: "graph",
        path: "Graph/SemanticSample.vbgraph",
      },
    });
    assert.equal(document.isError, true);
    assert.equal(document.structuredContent.error.code, "document.editorUnsupported");
    assert.equal(document.structuredContent.error.details.reason, "moduleFailed");
  });
});

// 假 Runtime 实例：实现统一 Runtime Bridge v4 控制面子集。
const RUNTIME_FRAME_HEADER_BYTES = 6;
const RUNTIME_CRC16_TABLE = buildRuntimeCrc16Table();

function encodeRuntimeFrame(message) {
  const payload = Buffer.from(JSON.stringify(message), "utf8");
  const header = Buffer.alloc(RUNTIME_FRAME_HEADER_BYTES);
  header.writeUInt32BE((1 << 29) | payload.length, 0);
  header.writeUInt16BE(runtimeCrc16(header.subarray(0, 4)), 4);
  return Buffer.concat([header, payload]);
}

function consumeRuntimeFrames(buffer, onMessage) {
  let remaining = buffer;
  while (remaining.length >= RUNTIME_FRAME_HEADER_BYTES) {
    const word = remaining.readUInt32BE(0);
    const payloadLength = word & 0x1fffffff;
    const frameLength = RUNTIME_FRAME_HEADER_BYTES + payloadLength;
    if (remaining.length < frameLength) break;
    const payload = remaining.subarray(RUNTIME_FRAME_HEADER_BYTES, frameLength);
    remaining = remaining.subarray(frameLength);
    if ((word >>> 31) === 0 && ((word >>> 29) & 0x3) === 1) onMessage(JSON.parse(payload.toString("utf8")));
  }
  return remaining;
}

function startFakeRuntime({ instanceId, token, documents, sources }) {
  const startedAt = new Date().toISOString();
  const connections = new Set();
  let leaseHolder;
  const send = (socket, message) => {
    if (!socket.destroyed) socket.write(encodeRuntimeFrame(message));
  };
  const server = net.createServer((socket) => {
    connections.add(socket);
    let buffer = Buffer.alloc(0);
    let greeted = false;
    const respond = (message) => {
      const requestId = message.requestId;
      if (message.action === "getSnapshot") {
        const filtered = message.documentTypeIds === undefined
          ? documents
          : documents.filter((document) => message.documentTypeIds.includes(document.documentTypeId));
        send(socket, { type: "response", requestId, status: "ok", documents: filtered });
        return;
      }
      if (message.action === "acquireLease") {
        if (leaseHolder !== undefined && leaseHolder !== socket && !leaseHolder.destroyed) {
          send(socket, { type: "response", requestId, status: "error", error: "runtime.leaseDenied", detail: "Held by another connection." });
          return;
        }
        leaseHolder = socket;
        send(socket, { type: "response", requestId, status: "ok" });
        return;
      }
      if (message.action === "releaseLease") {
        if (leaseHolder !== socket) {
          send(socket, { type: "response", requestId, status: "error", error: "runtime.leaseNotHeld" });
          return;
        }
        leaseHolder = undefined;
        send(socket, { type: "response", requestId, status: "ok" });
        return;
      }
      if (message.action === "getDocumentSources") {
        if (leaseHolder !== socket) {
          send(socket, { type: "response", requestId, status: "error", error: "runtime.leaseRequired" });
          return;
        }
        send(socket, { type: "response", requestId, status: "ok", sources });
        return;
      }
      send(socket, { type: "response", requestId, status: "error", error: "runtime.unknownRequest" });
    };
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      buffer = consumeRuntimeFrames(buffer, (message) => {
        if (message.type === "pong") return;
        if (!greeted) {
          const validHello = message.type === "hello"
            && message.token === token
            && message.protocolVersion === 4
            && message.role === "vscode"
            && typeof message.clientEndpointId === "string"
            && message.contractHash === ""
            && Array.isArray(message.payloads)
            && message.payloads.length === 1
            && message.payloads[0] === "json";
          if (!validHello) {
            send(socket, { type: "error", code: "runtime.invalidToken", detail: "Invalid hello." });
            socket.destroy();
          } else {
            greeted = true;
            send(socket, {
              type: "welcome",
              protocolVersion: 4,
              endpointId: instanceId,
              sessionId: `${instanceId}#boot-1`,
              resumed: false,
              connectType: "editor-player",
              generation: 1,
              bootId: "boot-1",
              contractHash: "",
              payloads: ["json"],
              debugEnabled: false,
              startedAt,
            });
          }
        } else if (message.type !== "request" || typeof message.requestId !== "string") {
          send(socket, { type: "error", code: "runtime.invalidMessage" });
          socket.destroy();
        } else {
          respond(message);
        }
      });
    });
    socket.on("close", () => {
      connections.delete(socket);
      if (leaseHolder === socket) leaseHolder = undefined;
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        port: server.address().port,
        startedAt,
        close: () => {
          for (const socket of connections) socket.destroy();
          server.close();
        },
      });
    });
  });
}

// 直连 Runtime 实例的极简客户端：统一 v4 hello 后按 requestId 配对响应。
function connectRuntimeClient(port, token) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    let buffer = Buffer.alloc(0);
    let nextId = 0;
    const pending = new Map();
    const api = {
      request(action) {
        return new Promise((resolveResponse) => {
          const requestId = `probe-${nextId++}`;
          pending.set(requestId, resolveResponse);
          socket.write(encodeRuntimeFrame({ type: "request", requestId, action }));
        });
      },
      close: () => socket.destroy(),
    };
    socket.on("error", reject);
    socket.on("connect", () => {
      socket.write(encodeRuntimeFrame({
        type: "hello",
        protocolVersion: 4,
        role: "vscode",
        clientEndpointId: `vscode-${randomUUID()}`,
        token,
        contractHash: "",
        payloads: ["json"],
      }));
    });
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      buffer = consumeRuntimeFrames(buffer, (message) => {
        if (message.type === "ping") {
          socket.write(encodeRuntimeFrame({ type: "pong" }));
        } else if (message.type === "welcome") {
          resolve(api);
        } else if (message.type === "response") {
          const resolveResponse = pending.get(message.requestId);
          if (resolveResponse !== undefined) {
            pending.delete(message.requestId);
            resolveResponse(message);
          }
        }
      });
    });
  });
}

function runtimeCrc16(bytes) {
  let crc = 0xffff;
  for (const byte of bytes) crc = RUNTIME_CRC16_TABLE[((crc >>> 8) ^ byte) & 0xff] ^ ((crc << 8) & 0xffff);
  return crc & 0xffff;
}

function buildRuntimeCrc16Table() {
  const table = new Uint16Array(256);
  for (let index = 0; index < table.length; index += 1) {
    let value = index << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 0x8000) !== 0 ? ((value << 1) ^ 0x1021) & 0xffff : (value << 1) & 0xffff;
    }
    table[index] = value;
  }
  return table;
}

// 等待前一持有者的断开释放传播到假实例（本地 TCP 关闭事件是异步的）。
async function untilLeaseAvailable(port, token) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const probe = await connectRuntimeClient(port, token);
    const response = await probe.request("acquireLease");
    if (response.status === "ok") {
      await probe.close();
      return;
    }
    await probe.close();
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail("Runtime lease was not released after disconnect.");
}

async function assertNoActiveTransactionArtifacts(projectRoot) {
  const recoveryDirectoryName = ".visualbridge-transaction-recovery";
  const entries = await readdir(projectRoot);
  assert.ok(!entries.some((name) => name !== recoveryDirectoryName && name.startsWith(".visualbridge-transaction")));
  try {
    assert.deepEqual(await readdir(path.join(projectRoot, recoveryDirectoryName)), []);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

test("MCP document search keeps Graph facet request errors public instead of internal", async () => {
  await withFixture("GraphSemanticProject", async ({ client }) => {
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const selector = { projectFile, documentTypeId: "logicGraph", editor: "graph" };
    const graphPath = "Graph/SemanticSample.vbgraph";

    // 改造前省略 `selector.kind` 等于全量搜索；B4 曾把它误判成参数错误。
    const all = await call(client, "visualbridge_document", {
      ...selector,
      action: "search",
      path: graphPath,
      query: "step_b",
    });
    const nodes = await call(client, "visualbridge_document", {
      ...selector,
      action: "search",
      path: graphPath,
      query: "step_b",
      selector: { kind: "node" },
    });
    const edges = await call(client, "visualbridge_document", {
      ...selector,
      action: "search",
      path: graphPath,
      query: "step_b",
      selector: { kind: "edge" },
    });
    assert.ok(nodes.results.length > 0 && edges.results.length > 0, "Fixture must produce both node and edge hits.");
    assert.deepEqual(
      all.results.map((entry) => `${entry.kind}:${entry.path}`).sort(),
      [...nodes.results, ...edges.results].map((entry) => `${entry.kind}:${entry.path}`).sort(),
      "An omitted selector.kind must search every kind, exactly like the pre-B4 `?? \"all\"`.",
    );

    assert.equal(
      await expectToolError(client, "visualbridge_document", {
        ...selector,
        action: "search",
        path: graphPath,
        query: "step_b",
        selector: { kind: 5 },
      }),
      "request.invalidSelector",
    );
    assert.equal(
      await expectToolError(client, "visualbridge_document", {
        ...selector,
        action: "search",
        path: graphPath,
        query: "step_b",
        selector: { kind: "bogus" },
      }),
      "document.searchKindUnsupported",
    );
  });
});

test("MCP document read/search keeps Table selector errors public instead of internal", async () => {
  await withFixture("TableSemanticProject", async ({ client }) => {
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const selector = { projectFile, documentTypeId: "game.table.skills", editor: "table" };
    const csvPath = "Tables/Skills_A.csv";
    assert.equal(
      await expectToolError(client, "visualbridge_document", {
        ...selector,
        action: "read",
        path: csvPath,
        selector: { sheetId: "skills:Missing" },
      }),
      "table.sheetNotFound",
    );
    assert.equal(
      await expectToolError(client, "visualbridge_document", {
        ...selector,
        action: "read",
        path: csvPath,
        selector: { sheetId: 7 },
      }),
      "request.invalidSelector",
    );
    assert.equal(
      await expectToolError(client, "visualbridge_document", {
        ...selector,
        action: "search",
        path: csvPath,
        query: "",
        selector: { sheetDefinitionId: "missing.sheet" },
      }),
      "table.sheetDefinitionNotFound",
    );
    assert.equal(
      await expectToolError(client, "visualbridge_document", {
        ...selector,
        action: "search",
        path: csvPath,
        query: "",
        selector: { sheetDefinitionId: 7 },
      }),
      "request.invalidSelector",
    );
    assert.equal(
      await expectToolError(client, "visualbridge_document", {
        ...selector,
        action: "search",
        path: csvPath,
        query: "",
        selector: { sheetDefinitionId: "skills", effectiveOnly: "yes" },
      }),
      "request.invalidSelector",
    );
  });
});

test("MCP lifecycle keeps module-owned create and delete validation after the contract relaxation", async () => {
  await withFixture("GraphSemanticProject", async ({ client }) => {
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const source = {
      projectId: "GraphSemanticProject",
      documentTypeId: "logicGraph",
      editor: "graph",
      path: "Graph/SemanticSample.vbgraph",
    };
    // create 的 parameters 已放宽成开放 JSON 对象：非法参数只能靠模块 create facet 拦，码是 invalidCreate。
    assert.equal(
      await expectToolError(client, "visualbridge_document_lifecycle", {
        action: "preview",
        projectFile,
        operation: {
          kind: "create",
          target: { ...source, path: "Graph/InvalidCreate.vbgraph" },
          parameters: { unexpectedParameter: true },
        },
      }),
      "lifecycle.invalidCreate",
    );
    // delete 的 target 已放宽成"带 kind 的任意对象"：模块认不出的目标必须回 invalidDeleteTarget。
    for (const target of [
      { kind: "custom.moduleTarget" },
      { kind: "graph.element", graphId: "root", elementId: "missing" },
      { kind: "graph.element", graphId: "root", elementKind: "component", elementId: "missing" },
      { kind: "table.row", sheetId: "skills:Skills_A", rowId: "key-101" },
    ]) {
      assert.equal(
        await expectToolError(client, "visualbridge_document_lifecycle", {
          action: "preview",
          projectFile,
          operation: { kind: "delete", source, target },
        }),
        "lifecycle.invalidDeleteTarget",
        `delete target ${JSON.stringify(target)} must be rejected by the module facet`,
      );
    }
    // 缺 `kind` 由 live Schema 直接拒（结构化错误不存在，说明没进到生命周期服务）。
    const missingKind = await client.callTool({
      name: "visualbridge_document_lifecycle",
      arguments: {
        action: "preview",
        projectFile,
        operation: { kind: "delete", source, target: { elementId: "missing" } },
      },
    });
    assert.equal(missingKind.isError, true);
    assert.equal(
      missingKind.structuredContent,
      undefined,
      "A delete target without `kind` must be rejected by the live Schema before dispatch.",
    );
    assert.match(textContent(missingKind), /Invalid arguments/);
  });
});

test("MCP Graph delete target diagnostics keep two distinct lifecycle codes", async () => {
  await withFixture("GraphSemanticProject", async ({ client }) => {
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const source = {
      projectId: "GraphSemanticProject",
      documentTypeId: "logicGraph",
      editor: "graph",
      path: "Graph/SemanticSample.vbgraph",
    };
    const previewDelete = async (target) => client.callTool({
      name: "visualbridge_document_lifecycle",
      arguments: { action: "preview", projectFile, operation: { kind: "delete", source, target } },
    });
    const cases = [
      {
        target: { kind: "graph.element", graphId: "root", elementKind: "graph", elementId: "root" },
        code: "lifecycle.rootGraphDeleteForbidden",
        path: "target.elementId",
      },
      {
        target: { kind: "graph.element", graphId: "root", elementKind: "graph", elementId: "missing-graph" },
        code: "lifecycle.deleteTargetNotFound",
        path: "target.elementId",
      },
      {
        target: { kind: "graph.element", graphId: "root", elementKind: "component", elementId: "missing" },
        code: "lifecycle.invalidDeleteTarget",
        path: "target.elementKind",
      },
    ];
    for (const entry of cases) {
      const result = await previewDelete(entry.target);
      assert.equal(result.isError, true, JSON.stringify(entry.target));
      // 顶层码仍是公开的 lifecycle.invalidDeleteTarget，但原因必须以可区分的诊断码留在 details。
      assert.equal(result.structuredContent.error.code, "lifecycle.invalidDeleteTarget");
      const codes = result.structuredContent.error.details.map((diagnostic) => diagnostic.code);
      assert.deepEqual(codes, [entry.code], `delete target ${JSON.stringify(entry.target)} reason drift`);
      assert.ok(
        !codes.includes("lifecycle.invalidStableIdRemap"),
        "A delete target must never be reported with the stableId remap code.",
      );
      assert.equal(result.structuredContent.error.details[0].path, entry.path);
    }
  });
});

test("MCP catalog errors name the editor, the Document Type and the catalog paths", async () => {
  await withFixture("EntitySemanticProject", async ({ projectRoot, client }) => {
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const argumentsForCatalog = {
      action: "read",
      kind: "summary",
      projectFile,
      documentTypeId: "hero-config",
      editor: "entity",
    };
    const projectPath = path.join(projectRoot, "VisualBridge.vbproject");
    const projectDefinition = JSON.parse(await readFile(projectPath, "utf8"));
    const heroConfig = projectDefinition.documentTypes.find((entry) => entry.id === "hero-config");
    const declaredCatalogs = [...heroConfig.catalogs];

    heroConfig.catalogs = [];
    await writeFile(projectPath, `${JSON.stringify(projectDefinition, undefined, 2)}\n`, "utf8");
    const notConfigured = await client.callTool({ name: "visualbridge_catalog", arguments: argumentsForCatalog });
    assert.equal(notConfigured.isError, true);
    assert.equal(notConfigured.structuredContent.error.code, "catalog.notConfigured");
    assert.equal(notConfigured.structuredContent.error.details.editor, "entity");
    assert.equal(notConfigured.structuredContent.error.details.documentTypeId, "hero-config");
    assert.deepEqual(notConfigured.structuredContent.error.details.catalogPaths, []);

    heroConfig.catalogs = declaredCatalogs;
    await writeFile(projectPath, `${JSON.stringify(projectDefinition, undefined, 2)}\n`, "utf8");
    await writeFile(path.join(projectRoot, "Catalog", "Common.vbentitycatalog"), "{ not a catalog\n", "utf8");
    const invalid = await client.callTool({ name: "visualbridge_catalog", arguments: argumentsForCatalog });
    assert.equal(invalid.isError, true);
    assert.equal(invalid.structuredContent.error.code, "catalog.invalid");
    assert.equal(invalid.structuredContent.error.details.editor, "entity");
    assert.equal(invalid.structuredContent.error.details.documentTypeId, "hero-config");
    assert.deepEqual(invalid.structuredContent.error.details.catalogPaths, declaredCatalogs);
    assert.ok(
      invalid.structuredContent.error.details.diagnostics.some((diagnostic) => diagnostic.severity === "error"),
      JSON.stringify(invalid.structuredContent.error.details.diagnostics),
    );
  });
});

test("MCP Table create names the missing tableLayout instead of an unrelated declared source", async () => {
  await withFixture("TableSemanticProject", async ({ projectRoot, client }) => {
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const projectPath = path.join(projectRoot, "VisualBridge.vbproject");
    const projectDefinition = JSON.parse(await readFile(projectPath, "utf8"));
    const tableModule = projectDefinition.modules.find((entry) => entry.id === "visualbridge.table");
    delete tableModule.options.tableLayout;
    await writeFile(projectPath, `${JSON.stringify(projectDefinition, undefined, 2)}\n`, "utf8");
    const result = await client.callTool({
      name: "visualbridge_document_lifecycle",
      arguments: {
        action: "preview",
        projectFile,
        operation: {
          kind: "create",
          target: {
            projectId: "visualbridge.table-semantics",
            documentTypeId: "game.table.skills",
            editor: "table",
            path: "Tables/Skills_New.skillstable",
          },
          parameters: {},
        },
      },
    });
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.error.code, "lifecycle.invalidSource");
    // 索引失败必须点名真正缺的配置项，而不只是"另一个已声明源无效"。
    assert.match(result.structuredContent.error.message, /table\.layoutNotConfigured/);
    assert.match(result.structuredContent.error.message, /tableLayout/);
    assert.ok(
      result.structuredContent.error.details.some((diagnostic) => diagnostic.code === "table.layoutNotConfigured"),
      JSON.stringify(result.structuredContent.error.details),
    );
  });
});

test("MCP surfaces declared reference sources that could not be indexed instead of dropping them", async () => {
  await withFixture("EntitySemanticProject", async ({ projectRoot, client }) => {
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const entity = {
      projectFile,
      documentTypeId: "hero-config",
      editor: "entity",
      path: "Config/Entities/Player.herojson",
    };
    const clean = await call(client, "visualbridge_document", { ...entity, action: "validate" });
    assert.equal(clean.valid, true, JSON.stringify(clean.diagnostics));
    assert.ok(!clean.diagnostics.some((diagnostic) => diagnostic.code === "reference.sourceNotIndexed"));

    const tablePath = path.join(projectRoot, "Tables", "Skills_Main.skillstable");
    const original = await readFile(tablePath);
    await writeFile(tablePath, "broken\n", "utf8");
    try {
      const validated = await call(client, "visualbridge_document", { ...entity, action: "validate" });
      const skipped = validated.diagnostics.find((diagnostic) => diagnostic.code === "reference.sourceNotIndexed");
      assert.ok(skipped, JSON.stringify(validated.diagnostics));
      assert.equal(skipped.severity, "warning", "A broken sibling source must not invalidate the requested document.");
      assert.equal(skipped.path, "Tables/Skills_Main.skillstable");
      assert.match(skipped.message, /Skills_Main\.skillstable/);
      const read = await call(client, "visualbridge_document", { ...entity, action: "read" });
      assert.ok(
        read.diagnostics.some((diagnostic) => diagnostic.code === "reference.sourceNotIndexed"),
        "read must carry the same visible reference-snapshot diagnostic",
      );

      // Refactor 必须 fail-closed：坏源里的引用若被静默跳过，改名会留下悬空引用。
      const refactor = await client.callTool({
        name: "visualbridge_refactor_reference",
        arguments: {
          projectFile,
          action: "preview",
          kind: "table.row",
          target: { documentTypeId: "sample.table.skills" },
          oldValue: "Fireball",
          newValue: "Fireball II",
        },
      });
      assert.equal(refactor.isError, true);
      assert.equal(refactor.structuredContent.error.code, "refactor.invalidSource");
      assert.match(refactor.structuredContent.error.message, /Skills_Main\.skillstable/);
    } finally {
      await writeFile(tablePath, original);
    }
  });
});

test("MCP refactor reports refactor.invalidSource when a declared source cannot be parsed", async () => {
  await withFixture("GraphSemanticProject", async ({ projectRoot, client }) => {
    const projectFile = (await call(client, "visualbridge_project", { action: "discover" })).projects[0].projectFile;
    const argumentsForPreview = {
      projectFile,
      action: "preview",
      kind: "graph.element",
      target: { documentTypeId: "logicGraph", elementKind: "node" },
      oldValue: "step_b",
      newValue: "step_second",
    };
    // 控制组：干净的工程能出 preview，证明下面的报错只来自新增的坏源。
    const clean = await call(client, "visualbridge_refactor_reference", argumentsForPreview);
    assert.match(clean.previewHash, /^[a-f0-9]{64}$/);
    await writeFile(path.join(projectRoot, "Graph", "Corrupt.vbgraph"), "{ not a graph\n", "utf8");
    const failure = await client.callTool({ name: "visualbridge_refactor_reference", arguments: argumentsForPreview });
    assert.equal(failure.isError, true);
    assert.equal(failure.structuredContent.error.code, "refactor.invalidSource");
    // 引用数据装载是 strict：坏源必须出现在消息里，而不是被当作"没有这个源"。
    assert.match(failure.structuredContent.error.message, /Graph\/Corrupt\.vbgraph/);
  });
});

async function withFixture(name, action, options = {}) {
  const physicalTemporaryRoot = await mkdtemp(path.join(tmpdir(), "visualbridge-mcp-v2-"));
  const physicalProjectRoot = path.join(physicalTemporaryRoot, name);
  await cp(path.join(repositoryRoot, "Tools", "TestSupport", "fixtures", name), physicalProjectRoot, { recursive: true });
  let aliasParent;
  let temporaryRoot = physicalTemporaryRoot;
  if (options.trustedRootAliasContext !== undefined) {
    aliasParent = await mkdtemp(path.join(tmpdir(), "visualbridge-mcp-root-alias-"));
    temporaryRoot = path.join(aliasParent, "workspace");
    try {
      await symlink(physicalTemporaryRoot, temporaryRoot, process.platform === "win32" ? "junction" : "dir");
    } catch (error) {
      if (![
        "EPERM",
        "EACCES",
        "ENOSYS",
        "ENOTSUP",
      ].includes(error?.code)) throw error;
      options.trustedRootAliasContext.skip(`directory aliases are unavailable on this platform (${error.code})`);
      await rm(aliasParent, { recursive: true, force: true });
      aliasParent = undefined;
      temporaryRoot = physicalTemporaryRoot;
    }
  }
  const projectRoot = path.join(temporaryRoot, name);
  const running = await startClient(temporaryRoot, options.environment ?? {});
  try {
    await action({ temporaryRoot, projectRoot, client: running.client, stderr: running.stderr });
  } catch (error) {
    assert.fail(`${error instanceof Error ? error.stack ?? error.message : String(error)}\nMCP stderr:\n${running.stderr()}`);
  } finally {
    await running.client.close().catch(() => undefined);
    if (aliasParent !== undefined) await rm(aliasParent, { recursive: true, force: true });
    await rm(physicalTemporaryRoot, { recursive: true, force: true });
  }
}

async function startClient(workspaceRoot, environmentOverrides = {}) {
  const environment = Object.fromEntries(Object.entries(process.env).filter((entry) => entry[1] !== undefined));
  environment.VISUALBRIDGE_WORKSPACE = workspaceRoot;
  // 模块平台默认开启：验收面是"启用后的四域行为"，只有显式传 "0" / "" 的用例才关闭。
  environment.VISUALBRIDGE_MODULES_ENABLED = "1";
  Object.assign(environment, environmentOverrides);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath, "mcp"],
    env: environment,
    stderr: "pipe",
  });
  let stderrText = "";
  transport.stderr?.on("data", (chunk) => {
    stderrText += chunk.toString();
  });
  const client = new Client({ name: "visualbridge-stdio-test", version: "2.0.0" });
  await client.connect(transport);
  return { client, stderr: () => stderrText };
}

async function call(client, name, args) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError, undefined, textContent(result));
  assert.equal(typeof result.structuredContent, "object", textContent(result));
  const envelope = result.structuredContent;
  assert.equal(envelope.contractVersion, 2);
  assert.notEqual(envelope.status, "error");
  assert.equal(typeof envelope.data, "object");
  if (envelope.status !== "ok") {
    assert.equal(Object.hasOwn(envelope.data, "status"), false, "Envelope status must not be duplicated in data.");
  }
  return { ...envelope.data, status: envelope.status === "ok" ? envelope.data.status : envelope.status };
}

/**
 * 断言工具返回**公开错误**且码值精确匹配。
 *
 * facet 的 `invalidRequest` / `unsupported` 被宿主吞成 `internal` 时这里必须变红：既比较具体
 * 码值，也显式拒绝 `internal`（后者是 facade 违反契约时的兜底码，不是请求错误）。
 */
async function expectToolError(client, name, args, message) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError, true, `${message ?? name}: expected an error, got ${textContent(result)}`);
  assert.equal(typeof result.structuredContent, "object", `${message ?? name}: expected a structured error`);
  const code = result.structuredContent.error.code;
  assert.notEqual(code, "internal", `${message ?? name}: a facet request error must not be downgraded to internal`);
  return code;
}

function lifecycleApply(projectFile, operation, preview) {
  return {
    action: "apply",
    projectFile,
    operation,
    previewHash: preview.previewHash,
    planPayload: preview.planPayload,
    baseHashes: preview.baseHashes,
    dependencies: preview.dependencies,
  };
}

function textContent(result) {
  return result.content
    .filter((entry) => entry.type === "text")
    .map((entry) => entry.text)
    .join("\n");
}

function hash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
