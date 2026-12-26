const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFile, writeFile } = require("node:fs/promises");
const path = require("node:path");
const vscode = require("vscode");

const command = (name, ...args) => vscode.commands.executeCommand(name, ...args);
const test = (name, ...args) => command("visualbridge.test." + name, ...args);
const projectId = "visualbridge.table-semantics";
const documentTypeId = "game.table.skills";
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(uri, check, description) {
  const deadline = Date.now() + 20_000;
  let state;
  do {
    state = await test("getTableEditorState", uri);
    if (check(state)) return state;
    await delay(75);
  } while (Date.now() < deadline);
  assert.fail(`${description}: ${JSON.stringify(state)}`);
}

async function textReveals(workspacePath) {
  for (const [folder, location] of [
    ["GraphSemanticProject", {
      projectId: "GraphSemanticProject", documentTypeId: "logicGraph", path: "Graph/SemanticSample.vbgraph",
      elementKind: "node", graphId: "root", elementId: "step_b", nodeId: "step_b",
    }],
    ["EntitySemanticProject", {
      projectId: "visualbridge.entity-semantics", documentTypeId: "hero-config", path: "Config/Entities/Player.herojson",
      documentId: "sample.player", elementKind: "component", elementId: "health", componentId: "health",
    }],
  ]) {
    const uri = vscode.Uri.file(path.join(workspacePath, folder, location.path));
    const marker = vscode.Uri.file(path.join(workspacePath, folder, "VisualBridge.vbproject"));
    const state = async () => (await test("getTextEditorState", uri)).sessions;
    // Project routing is validated before the module target, and an unknown type is a no-op for this shell fixture.
    await command("visualbridge.revealReference", { ...location, documentTypeId: "invalid" });
    await assert.rejects(command("visualbridge.revealReference", { ...location, elementKind: "invalid" }), /Invalid/);
    assert.deepEqual(await state(), []);
    for (let count = 1; count <= 3; count++) {
      if (count === 3) {
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(marker), { preview: false });
      }
      await command("visualbridge.revealReference", location);
      const deadline = Date.now() + 20_000;
      let current;
      do {
        current = (await state()).find((session) => session.active);
        if (current?.ready && current.revealCount >= count) break;
        await delay(75);
      } while (Date.now() < deadline);
      assert.equal(current?.revealCount, count, folder);
      assert.ok(current.lastRevealResult.found);
      assert.equal(current.lastRevealResult.target.elementId, location.elementId);
    }
    await command("workbench.action.closeAllGroups");
  }
}

exports.run = async (workspacePath) => {
  const root = path.join(workspacePath, "TableSemanticProject");
  const bundle = path.join(root, "Modules", "table.vbmodule.js");
  const csv = vscode.Uri.file(path.join(root, "Tables", "Skills_A.csv"));
  const sibling = path.join(root, "Tables", "Skills_B.csv");
  const workbook = vscode.Uri.file(path.join(root, "Tables", "Skills.xlsx"));
  const previewPath = "Tables/Skills_Pending.csv";
  const [original, before, other] = await Promise.all([bundle, csv.fsPath, sibling].map((file) => readFile(file)));
  const updated = Buffer.concat([original, Buffer.from("\n/* test module update */\n")]);
  const newHash = "sha256:" + createHash("sha256").update(updated).digest("hex");
  const target = (uri, id) => ({
    projectId, documentTypeId, path: "Tables/" + path.basename(uri.fsPath),
    sheetId: "skills:Skills_A", rowId: "Skills_A:key-" + id,
  });
  const reveal = async (uri, id, count) => {
    const location = target(uri, id);
    await command("visualbridge.revealReference", location);
    const state = await until(uri, (s) => s.activeReadyPanelCount === 1 && s.pendingRevealCount === 0
      && s.lastRevealResult?.found && s.revealCount === count, "定位确认次数异常");
    assert.equal(state.lastRevealTarget.rowId, location.rowId);
  };
  const edit = (value) => test("applyTableOperations", csv, [{
    type: "table.setCell", sheetId: "skills:Skills_A", rowId: "Skills_A:key-101", columnId: "name", value,
  }], true);

  try {
    await command("workbench.action.closeAllGroups");
    await textReveals(workspacePath);
    await assert.rejects(command("visualbridge.revealReference", { ...target(csv, 101), rowId: "" }), /Invalid reference location/);
    assert.equal((await test("getTableEditorState", csv)).panelCount, 0);
    await reveal(workbook, 301, 1);
    await reveal(workbook, 301, 2);
    const marker = vscode.Uri.file(path.join(root, "VisualBridge.vbproject"));
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(marker), { preview: false });
    await reveal(workbook, 301, 3);
    await command("workbench.action.closeAllGroups");
    await reveal(csv, 101, 1);
    await reveal(csv, 102, 2);
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(marker), { preview: false });
    await reveal(csv, 101, 3);
    await command("workbench.action.splitEditorRight");
    const initial = await until(csv, (s) => s.panelCount === 2 && s.activeReadyPanelCount === 1, "分栏未就绪");
    const preview = await test("lifecycleCreate", {
      stage: true, projectId, documentTypeId, targetPath: previewPath, parameters: { format: "csv" },
    });
    assert.equal(preview.mutationCount, 1);
    await edit("First Draft");
    assert.ok((await test("getTableEditorState", csv)).dirty);
    await writeFile(bundle, updated);
    await test("refreshStaleModules");
    await test("reloadModules", projectId);
    const kept = await test("getTableEditorState", csv);
    assert.equal(kept.panelCount, 2);
    assert.equal(kept.generation, initial.generation);
    assert.equal(kept.hash, initial.hash);
    assert.equal(kept.dirty, true);
    await edit("Final Draft");
    assert.deepEqual(await readFile(csv.fsPath), before);
    assert.deepEqual(await readFile(sibling), other);
    assert.ok(await vscode.workspace.save(csv), "VS Code 未完成多源保存");
    await until(csv, (s) => !s.dirty, "保存后仍有未保存的编辑");
    assert.match(await readFile(csv.fsPath, "utf8"), /Final Draft/);
    assert.deepEqual(await readFile(sibling), other);

    await test("reloadModules", projectId);
    await assert.rejects(test("applyStagedPreview"), /重新预览/u);
    await assert.rejects(readFile(path.join(root, previewPath)), { code: "ENOENT" });
    const latest = await until(csv, (s) => s.panelCount === 2 && s.activeReadyPanelCount === 1
      && s.hash === newHash && s.generation !== initial.generation && !s.dirty, "两个分栏没有切换到同一份新文档");
    assert.equal(latest.revealCount, 0);
    await reveal(csv, 102, 1);
    assert.match(await readFile(csv.fsPath, "utf8"), /Final Draft/);
    assert.deepEqual(await readFile(sibling), other);

    // 强制失效绕过正常的重载提示。恢复原版本后，必须仍能经原生 Save 交付内存草稿。
    await edit("Recovered Draft");
    try {
      await test("setModuleActivationFailure", "visualbridge.table");
      assert.ok((await test("getTableEditorState", csv)).dirty);
      await assert.rejects(test("saveTable", csv), /工程模块已变化/);
      assert.match(await readFile(csv.fsPath, "utf8"), /Final Draft/);
    } finally {
      await test("setModuleActivationFailure", undefined);
    }
    assert.ok(await vscode.workspace.save(csv));
    await until(csv, (s) => s.panelCount === 2 && s.activeReadyPanelCount === 1
      && s.hash === newHash && s.generation !== latest.generation && !s.dirty, "恢复后分栏未就绪");
    assert.match(await readFile(csv.fsPath, "utf8"), /Recovered Draft/);
    assert.deepEqual(await readFile(sibling), other);
  } finally {
    if ((await test("getTableEditorState", csv)).dirty) await command("workbench.action.files.revert");
    await command("workbench.action.closeAllGroups");
    await Promise.all([writeFile(bundle, original), writeFile(csv.fsPath, before), writeFile(sibling, other)]);
    await test("reloadModules", projectId);
    await command("visualbridge.documentBrowser.refresh");
  }
};
