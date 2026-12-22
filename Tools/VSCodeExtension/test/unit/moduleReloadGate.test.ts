import assert from "node:assert/strict";
import test from "node:test";
import { ModuleReloadGate, withSessionWrite } from "../../src/editor/moduleReloadGate";
import type { ProjectContext } from "../../src/project/projectRegistry";

function project(id: string): ProjectContext {
  return { markerUri: "file:///" + id + "/VisualBridge.project.vbjson", definition: { projectId: id } } as unknown as ProjectContext;
}

function setup(choice?: string) {
  const a = project("a");
  const b = project("b");
  const saved: string[] = [];
  const notices: string[] = [];
  const source = { match: { project: a }, uri: "a.records", isDirty: true };
  const text = { uri: "a.story", isDirty: true, getText: () => "", save: async () => {
    saved.push(text.uri);
    text.isDirty = false;
    return true;
  } };
  const sources = { listDirtyDocuments: () => source.isDirty ? [source] : [] };
  const projects = { resolveDocument: (uri: string) => ({ project: uri === text.uri ? a : b }) };
  const api = {
    workspace: {
      textDocuments: [text],
      asRelativePath: (uri: string) => uri,
      save: async (uri: string) => {
        saved.push(uri);
        source.isDirty = false;
        return uri;
      },
    },
    window: {
      showWarningMessage: async (message: string) => {
        notices.push(message);
        return choice;
      },
    },
  };
  const args = [projects, sources, api] as unknown as ConstructorParameters<typeof ModuleReloadGate>;
  return { a, b, gate: new ModuleReloadGate(...args), api, notices, saved, text, source };
}

test("defer or dismiss leaves both drafts untouched and does not block another project", async () => {
  for (const choice of ["稍后重载", undefined]) {
    const { a, b, gate, saved, notices } = setup(choice);
    assert.equal(await gate.prepare(b), true);
    assert.deepEqual(notices, []);
    assert.equal(await gate.prepare(a), false);
    assert.equal(gate.isDirty(a), true);
    assert.deepEqual(saved, []);
  }
});

test("save and reload only proceeds after both native document models became clean", async () => {
  const { a, gate, saved } = setup("保存后重载");
  assert.equal(await gate.prepare(a), true);
  assert.deepEqual(saved, ["a.story", "a.records"]);
  assert.equal(gate.isDirty(a), false);
});

test("a failed source transaction keeps the draft and a later retry only saves that source", async () => {
  const { a, gate, api, source, text, saved, notices } = setup("保存后重载");
  const save = api.workspace.save;
  api.workspace.save = async () => { throw new Error("conflict"); };
  assert.equal(await gate.prepare(a), false);
  assert.match(notices.at(-1)!, /conflict/);
  assert.equal(text.isDirty, false);
  assert.equal(source.isDirty, true);
  api.workspace.save = save;
  assert.equal(await gate.prepare(a), true);
  assert.deepEqual(saved, ["a.story", "a.records"]);
});

test("late changes and pending writes prevent publication only for the affected project", async () => {
  const { a, b, gate, api, text } = setup("保存后重载");
  const save = api.workspace.save;
  api.workspace.save = async (uri) => {
    text.isDirty = true;
    return save(uri);
  };
  assert.equal(await gate.prepare(a), false);
  text.isDirty = false;
  await assert.rejects(withSessionWrite(a, async () => {
    assert.equal(gate.isDirty(a), true);
    assert.equal(gate.isDirty(b), false);
    await withSessionWrite(a, async () => undefined);
    assert.equal(gate.isDirty(a), true);
    throw new Error("save failed");
  }), /save failed/);
  assert.equal(gate.isDirty(a), false);
});
