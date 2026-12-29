const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const vscode = require("vscode");

const mode = process.env.VISUALBRIDGE_HOST_MODE;
const workspace = process.env.VISUALBRIDGE_HOST_WORKSPACE;
const uri = (file) => vscode.Uri.file(path.join(workspace, file));
const structured = uri("StructuredSemanticProject/Config/Game.gamesettings");
const run = (command, ...args) => vscode.commands.executeCommand("visualbridge." + command, ...args);

async function eventually(condition, label) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail("等待超时 " + label);
}

async function edit(uri, addition) {
  const document = await vscode.workspace.openTextDocument(uri);
  const edit = new vscode.WorkspaceEdit();
  edit.insert(uri, document.positionAt(document.getText().length), addition);
  assert.equal(await vscode.workspace.applyEdit(edit), true);
  assert.equal(document.isDirty, true);
  return document;
}

async function trusted() {
  const other = await edit(uri("other.ts"), "// unrelated\n");
  const managed = await edit(structured, "\n");
  await run("unsavedDocuments.saveAll");
  assert.equal(managed.isDirty, false);
  assert.equal(other.isDirty, true, "批量保存不得保存工程外文件");
  assert.equal(await fs.readFile(other.uri.fsPath, "utf8"), "const original = true;\n");
  await run("unsavedDocuments.discardAll");
  assert.equal(other.isDirty, true, "批量放弃不得还原工程外文件");
  assert.match(other.getText(), /unrelated/);
  await vscode.window.showTextDocument(other);
  await vscode.commands.executeCommand("workbench.action.files.revert");
  for (const [file, views] of [
    ["StructuredSemanticProject/Config/Game.gamesettings", ["visualbridge.documentEditor.option", "visualbridge.documentEditor"]],
    ["EntitySemanticProject/Config/Entities/Player.herojson", ["visualbridge.documentEditor.option", "visualbridge.documentEditor"]],
    ["EntitySemanticProject/Tables/Skills_Main.skillstable", ["visualbridge.tableEditor"]],
    ["StructuredSemanticProject/VisualBridge.vbproject", ["visualbridge.projectSettingsEditor"]],
  ]) {
    const target = uri(file);
    await run("openDocument", target);
    await eventually(() => {
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      return tab instanceof vscode.TabInputCustom && views.includes(tab.viewType) && tab.uri.toString() === target.toString();
    }, file + " 应打开自定义编辑器");
    await eventually(() => run("test.isEditorReady", target), file + " 应完成编辑器握手");
    await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
  }
}

async function restricted() {
  const before = await fs.readFile(structured.fsPath);
  const element = { projectId: "visualbridge.entity-semantics", documentTypeId: "hero-config",
    path: "Config/Entities/Player.herojson", target: { kind: "entity.component", componentId: "move" } };
  for (const [name, ...args] of [
    ["createGraphDocument"], ["createStructuredDocument"], ["createEntityDocument"], ["createTableDocument"],
    ["createDocument"], ["documentBrowser.create"], ["reloadModules"],
    ["documentBrowser.safeDelete", structured], ["safeDeleteElement", element],
    ["documentBrowser.copy", structured], ["documentBrowser.renamePath", structured],
    ["documentBrowser.move", structured], ["unsavedDocuments.saveAll"], ["unsavedDocuments.discardAll"],
  ]) {
    await assert.rejects(async () => run(name, ...args), /workspace\.untrusted/, name);
  }
  assert.deepEqual(await fs.readFile(structured.fsPath), before);
}

exports.run = async function runChecks() {
  assert.equal(vscode.workspace.isTrusted, mode !== "restricted", "未进入所要求的真实工作区信任模式");
  const extension = vscode.extensions.getExtension("kyl.visualbridge");
  assert.ok(extension);
  await eventually(() => extension.isActive, "工程文件应自动激活扩展");
  const manifest = extension.packageJSON;
  assert.equal(manifest.main, "./dist/extension.cjs");
  assert.deepEqual(manifest.activationEvents, ["workspaceContains:**/VisualBridge.vbproject"]);
  assert.equal(manifest.contributes.jsonValidation.length, 8);
  assert.equal(manifest.contributes.commands.length, 32);
  const commands = await vscode.commands.getCommands(true);
  for (const item of manifest.contributes.commands) assert.ok(commands.includes(item.command), item.command);
  const projects = await run("refreshProjects");
  assert.equal(projects.length, 2, "两个独立工程应被同时发现");
  assert.equal(new Set(projects).size, 2);
  if (mode === "installed") {
    const relative = path.relative(process.env.VISUALBRIDGE_HOST_EXTENSIONS, extension.extensionPath);
    assert.ok(relative.length && !relative.startsWith("..") && !path.isAbsolute(relative));
    assert.deepEqual(commands.filter((value) => value.startsWith("visualbridge.test.")), []);
    for (const entry of manifest.contributes.jsonValidation) {
      const schema = JSON.parse(await fs.readFile(path.resolve(extension.extensionPath, entry.url), "utf8"));
      assert.match(schema.$id, /^https:\/\/visualbridge\.dev\/schema\//);
    }
  } else if (mode === "trusted") await trusted();
  else if (mode === "restricted") await restricted();
  else assert.fail("未知的 Extension Host 模式");
  await fs.writeFile(path.join(workspace, "host-result"), mode);
  console.log("[host] PASS " + mode);
};
