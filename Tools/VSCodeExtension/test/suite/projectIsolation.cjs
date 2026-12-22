const assert = require("node:assert/strict");
const { readFile, writeFile, unlink } = require("node:fs/promises");
const path = require("node:path");
const vscode = require("vscode");

const cmd = (name, ...args) => vscode.commands.executeCommand("visualbridge.test." + name, ...args);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const project = (id) => "Isolation" + id;
const marker = (root, id) => path.join(root, project(id), "VisualBridge.project.vbjson");
const file = (root, id, editor, name = "Main") => vscode.Uri.file(path.join(root, project(id), "Docs", name + "." + editor));
const location = (id, editor) => ({
  projectId: project(id), documentTypeId: editor, path: "Docs/Main." + editor, elementKind: "line", elementId: "line1",
});

async function until(action, check, message) {
  const start = Date.now();
  let last;
  do {
    last = await action();
    if (check(last)) return last;
    await delay(75);
  } while (Date.now() - start < 15000);
  assert.fail(message + " " + JSON.stringify(last)?.slice(0, 1500));
}

async function capture(name) {
  if (!process.env.VB_CAPTURE_DIR) return;
  await vscode.commands.executeCommand("notifications.clearAll");
  await delay(750);
  await writeFile(path.join(process.env.VB_CAPTURE_DIR, name + ".ready"), String(process.pid));
  await delay(1750);
}

async function closeFixtures(root) {
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  for (const id of ["B", "A"]) await unlink(marker(root, id));
  await vscode.commands.executeCommand("visualbridge.refreshProjects");
  await cmd("refreshSemanticIndex");
}

exports.restricted = async (root) => {
  const uri = file(root, "B", "dialogue");
  await vscode.commands.executeCommand("visualbridge.openDocument", uri);
  await until(() => cmd("getReadonlyShellState", uri), (state) => state.active && state.reason === "untrusted", "只读壳");
  await capture("restricted");
  assert.deepEqual(await cmd("creationTargets"), []);
  for (const [id, module] of [["A", "probe"], ["B", "probe"], ["B", "dialogue"]]) {
    await assert.rejects(readFile(path.join(root, project(id), "Modules", module + ".evaluated")), { code: "ENOENT" });
  }
  await closeFixtures(root);
};

exports.run = async (root) => {
  const session = async (uri) => (await cmd("getTextEditorState", uri)).sessions.find((item) => item.active);
  const open = async (id, editor, expected, name) => {
    const uri = file(root, id, editor, name);
    await vscode.commands.executeCommand("visualbridge.openDocument", uri);
    const state = await until(() => session(uri), (s) => s?.ready && s.lastState, "会话未就绪 " + uri);
    assert.equal(state.lastState.marker, expected);
    assert.equal(state.lastState.catalogMarker, expected);
    assert.equal(state.editor, editor);
    return uri;
  };
  const refresh = async () => {
    const index = await cmd("refreshSemanticIndex");
    assert.equal(index.result.status, "applied", index.result.message);
    return index;
  };
  const verify = async (index, id, editor, expected) => {
    const doc = index.documents.find((entry) => entry.projectId === project(id) && entry.path === "Docs/Main." + editor);
    assert.equal(doc?.title, expected);
    assert.deepEqual(doc.diagnostics.filter((item) => item.severity === "error"), []);
    assert.equal(doc.references[0].resolution.candidates[0].location.projectId, project(id));
    const ref = await cmd("resolveModuleReference", project(id), editor + ".line", "line1");
    assert.deepEqual(ref.candidates.map((item) => [item.title, item.location.documentTypeId]), [[expected, editor]]);
    assert.deepEqual(ref.candidates[0].location, { ...location(id, editor), documentId: editor + "-main" });
    return doc;
  };
  const create = async (id, editor, expected) => {
    await cmd("lifecycleCreate", {
      projectId: project(id), documentTypeId: editor, targetPath: "Docs/New." + editor, parameters: { documentId: editor + "-new" },
    });
    assert.equal(JSON.parse(await readFile(file(root, id, editor, "New").fsPath)).text, expected);
  };
  const reload = (id) => cmd("reloadModules", project(id));
  const probe = (id) => path.join(root, project(id), "Modules", "probe.vbmodule.js");
  const debug = (instance, seq, id) => cmd("dispatchModuleDebug", "probe", instance, seq, id && project(id));
  const debugState = (windows, id) => windows.find((item) => item.projectKey === vscode.Uri.file(marker(root, id)).toString());
  const base = await refresh();
  const targets = (await cmd("creationTargets")).filter((item) => item.description.includes("Isolation"));
  assert.equal(targets.length, 5);
  assert.deepEqual(targets.filter((item) => item.label === "dialogue").map((item) => item.description), ["Dialogue · IsolationB"]);
  assert.ok(targets.every((item) => item.icon === "comment-discussion"));
  for (const [id, version] of [["A", "A1"], ["B", "B2"]]) {
    for (const [editor, expected] of [["probe", version], ["second", version + "-second"]]) {
      await verify(base, id, editor, expected);
      await open(id, editor, expected);
      await create(id, editor, expected);
    }
  }
  await debug("a", 1, "A");
  await debug("b", 2, "B");
  const before = await debug("unassigned", 3);
  assert.equal(debugState(before, "A").content.marker, "A1");
  assert.equal(debugState(before, "B").content.marker, "B2");
  assert.equal(debugState(before, "A").records + debugState(before, "B").records, 2);

  const originalB = await readFile(probe("B"));
  await refresh();
  await writeFile(probe("B"), originalB + "\n/* probe only */\n");
  const changedB = await cmd("reloadAndCollectProgress", project("B"));
  assert.equal(changedB.loaded, 4);
  assert.equal(changedB.reused, changedB.planned - 4);
  console.log("[isolation] B2 probe changed, Dialogue reused", changedB);
  await verify(await refresh(), "B", "dialogue", "Dialogue");
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await unlink(probe("B"));
  await reload("B");
  const missing = await refresh();
  assert.ok(!missing.documents.some((doc) => doc.projectId === project("B") && doc.editor === "probe"));
  await verify(missing, "A", "probe", "A1");
  for (const [bundle, status] of [
    ["throw Error('test failure')", "failed"],
    [originalB + "\nmodule.exports={...module.exports,manifest:{...module.exports.manifest,apiVersion:42}};", "disabled"],
  ]) {
    await writeFile(probe("B"), bundle);
    await reload("B");
    const failed = await refresh();
    await verify(failed, "A", "probe", "A1");
    assert.ok(!failed.documents.some((doc) => doc.projectId === project("B") && doc.editor === "probe"));
    const b = (await cmd("getModuleRegistryState")).projects.find((item) => item.projectId === project("B"));
    assert.equal(b.modules[0].status, status);
    assert.equal(b.modules[1].status, "loaded");
  }
  await writeFile(probe("B"), originalB + `
    const register = module.exports.activate;
    module.exports = { ...module.exports, activate(host) {
      const registration = register(host);
      registration.editors[0].semantic.parseText = () => { throw new Error("fixture parse failure"); };
      return registration;
    } };
  `);
  await reload("B");
  const partial = await refresh();
  const failedDoc = partial.documents.find((doc) => doc.projectId === project("B") && doc.editor === "probe");
  assert.equal(failedDoc.diagnostics[0].code, "module.callFailed");
  await verify(partial, "A", "probe", "A1");
  await verify(partial, "B", "second", "B2-second");
  await writeFile(probe("B"), originalB);
  await reload("B");
  await reload("A");
  await open("B", "probe", "B2");
  const uri = await open("A", "probe", "A1");
  const doc = await vscode.workspace.openTextDocument(uri);
  await cmd("lifecycleCreate", {
    stage: true, projectId: project("A"), documentTypeId: "probe", targetPath: "Docs/Pending.probe", parameters: { documentId: "pending" },
  });
  const original = await session(uri);
  await cmd("applyDocumentOperations", uri, "probe", [{ type: "probe.setText", text: "Draft" }]);
  assert.ok(doc.isDirty);
  await writeFile(probe("A"), await readFile(path.join(root, "..", "a2.bundle")));
  await reload("A");
  assert.equal((await session(uri)).hash, original.hash);
  assert.equal(JSON.parse(doc.getText()).text, "Draft");
  assert.equal(JSON.parse(await readFile(uri.fsPath)).text, "Hello");
  await cmd("applyDocumentOperations", uri, "probe", [{ type: "probe.setText", text: "Updated" }]);
  assert.ok(await doc.save());
  await refresh();
  await debug("b", 4, "B");
  const progress = await cmd("reloadAndCollectProgress", project("A"));
  assert.equal(progress.loaded, 4, JSON.stringify(progress));
  assert.equal(progress.reused, progress.planned - 4);
  console.log("[isolation] A1 → A2", progress);
  await until(() => session(uri), (s) => s?.lastState?.marker === "A2" && s.ready && s.hash !== original.hash, "重载后会话");
  await assert.rejects(cmd("applyStagedPreview"), /重新预览/u);
  await assert.rejects(readFile(file(root, "A", "probe", "Pending").fsPath), { code: "ENOENT" });
  const changed = await refresh();
  await verify(changed, "A", "probe", "A2");
  await verify(changed, "B", "probe", "B2");
  const after = await debug("a", 5, "A");
  assert.equal(debugState(after, "A").content.marker, "A2");
  assert.equal(debugState(after, "B").content.seq, 4);
  const repeated = await refresh();
  assert.equal(repeated.stats.loaded, 0);
  console.log("[isolation] repeat", repeated.stats);
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await create("B", "dialogue", "Dialogue");
  const dialogue = await open("B", "dialogue", "Dialogue", "New");
  const line = await vscode.workspace.openTextDocument(dialogue);
  const content = () => JSON.parse(line.getText()).text;
  const edit = (text) => cmd("applyDocumentOperations", dialogue, "dialogue", [{ type: "dialogue.setText", text }]);
  await edit("Updated");
  assert.equal(content(), "Updated");
  await vscode.commands.executeCommand("undo");
  await until(content, (text) => text === "Dialogue", "撤销");
  await vscode.commands.executeCommand("redo");
  await until(content, (text) => text === "Updated", "重做");
  assert.ok(await line.save());
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  await open("B", "dialogue", "Dialogue", "New");
  assert.equal((await session(dialogue)).lastState.document.text, "Updated");
  const expectedNew = { documentId: "dialogue-new", entryId: "dialogue-new-line", text: "Updated", target: "dialogue-main" };
  assert.deepEqual(JSON.parse(await readFile(dialogue.fsPath)), expectedNew);
  assert.deepEqual((await session(dialogue)).lastState.diagnostics, []);
  await edit("");
  assert.equal((await vscode.workspace.openTextDocument(dialogue)).isDirty, false);
  assert.equal(JSON.parse(await readFile(dialogue.fsPath)).text, "Updated");
  const main = file(root, "B", "dialogue");
  for (let i = 1; i <= 3; i++) {
    if (i === 3) await open("A", "probe", "A2");
    await vscode.commands.executeCommand("visualbridge.revealReference", location("B", "dialogue"));
    await until(() => session(main), (s) => s?.lastRevealResult?.found && s.revealCount === i, "台词定位");
  }
  await capture("dialogue");
  if (process.env.VB_CAPTURE_DIR) {
    const pick = vscode.commands.executeCommand("visualbridge.createDocument");
    await delay(350);
    await vscode.commands.executeCommand("workbench.action.quickOpenSelectPrevious");
    await capture("creation");
    await vscode.commands.executeCommand("workbench.action.closeQuickOpen");
    await pick;
  }
  await assert.rejects(vscode.commands.executeCommand("visualbridge.revealReference",
    { ...location("B", "dialogue"), path: "../other" }), /Invalid/u);
  await assert.rejects(vscode.commands.executeCommand("visualbridge.revealReference",
    { ...location("B", "dialogue"), elementKind: "missing" }), /Invalid/u);
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  for (const [id, editor, expected] of [["A", "probe", "A2"], ["B", "dialogue", "Dialogue"]]) {
    const target = await verify(await refresh(), id, editor, expected);
    const ref = target.references[0];
    const renamed = await cmd("renameReferenceTarget", {
      projectId: project(id), definition: ref.occurrence.definition, oldValue: ref.occurrence.value,
      location: ref.resolution.candidates[0].location, newValue: "renamed-" + editor, confirm: false,
    });
    assert.equal(renamed.success, true, JSON.stringify(renamed));
    assert.equal(JSON.parse(await readFile(file(root, id, editor, "New").fsPath)).target, "renamed-" + editor);
  }
  assert.deepEqual(JSON.parse(await readFile(dialogue.fsPath)), { ...expectedNew, target: "renamed-dialogue" });
  assert.deepEqual(JSON.parse(await readFile(main.fsPath)), {
    documentId: "renamed-dialogue", entryId: "line1", text: "Hello", target: "renamed-dialogue",
  });
  assert.equal(JSON.parse(await readFile(file(root, "B", "probe").fsPath)).target, "probe-main");
  await unlink(marker(root, "B"));
  await vscode.commands.executeCommand("visualbridge.refreshProjects");
  assert.ok(!(await refresh()).documents.some((item) => item.projectId === project("B")));
  await open("A", "probe", "A2");
  await cmd("applyDocumentOperations", uri, "probe", [{ type: "probe.setText", text: "After closing B" }]);
  assert.ok(await (await vscode.workspace.openTextDocument(uri)).save());
  assert.equal(JSON.parse(await readFile(uri.fsPath)).text, "After closing B");
  await vscode.commands.executeCommand("workbench.action.closeAllEditors");
  if (process.env.VB_CAPTURE_DIR) {
    const entity = vscode.Uri.file(path.join(root, "EntitySemanticProject", "Config", "Entities", "Player.herojson"));
    await vscode.commands.executeCommand("visualbridge.openDocument", entity);
    await until(() => session(entity), (s) => s?.ready, "Entity 未就绪");
    const config = vscode.workspace.getConfiguration("workbench");
    const previous = config.inspect("colorTheme").globalValue;
    try {
      for (const [name, theme] of [["dark", "Default Dark Modern"], ["light", "Default Light Modern"], ["contrast", "Default High Contrast"]]) {
        await config.update("colorTheme", theme, vscode.ConfigurationTarget.Global);
        await capture(name);
      }
    } finally {
      await config.update("colorTheme", previous, vscode.ConfigurationTarget.Global);
      await vscode.commands.executeCommand("workbench.action.closeAllEditors");
    }
  }
  await unlink(marker(root, "A"));
  await vscode.commands.executeCommand("visualbridge.refreshProjects");
  await refresh();
};
