import assert from "node:assert/strict";
import test from "node:test";
import { DebugRouter } from "../../src/bridge/debugRouter";
import type { DebugRecord } from "../../src/bridge/debugStore";
import type { DebugFacetSource } from "../../src/debug/debugFacetRouter";
import { DebugFacetWindowBridge } from "../../src/debug/debugFacetWindowBridge";
import { connectsOnOpen } from "../../src/debug/debugFacetSources";
import { ProjectDebugFacets } from "../../src/debug/projectDebugFacets";

function source(projectId: string, marker: string): DebugFacetSource {
  return {
    moduleId: "probe", editor: "same", moduleIndex: 0, path: "modules[0]", projectKey: projectId,
    facet: { categories: ["shared"], onRecord: (record) => ({ marker, seq: record.seq }) },
    context: {
      project: { projectId, moduleId: "probe", documentTypes: [], options: undefined },
      documentType: { editor: "same", id: "test", include: [], exclude: [], catalogs: [] },
      registry: undefined, catalogs: { get: () => undefined }, log() {},
    },
  };
}

function record(seq: number, instanceId: string, projectId?: string): DebugRecord {
  return {
    kind: "event", category: "shared", interfaceId: "test", instanceId, method: "update", args: new Map(),
    named: projectId ? new Map([["projectId", { tag: 1, type: "string", value: projectId }]]) : new Map(),
    id: seq, arrivalSeq: seq, frame: seq, wireBytes: 1, receivedAt: seq, contractState: "matched",
  };
}

test("live and replay consumers bind by project before category, including reset and late records", () => {
  const router = new DebugRouter();
  const diagnostics: string[] = [];
  const timeline: DebugRecord[] = [];
  const live = new ProjectDebugFacets({
    router, log: (message) => diagnostics.push(message), knownCategories: () => ["shared"],
    replay: (category) => {
      router.resetMain(category);
      for (const item of timeline) router.replayToMain(item);
      return undefined;
    },
  });
  const messages: string[] = [];
  const windows = new DebugFacetWindowBridge({ facets: live, broadcast: (target) => messages.push(target.projectKey!) });
  const a = source("A", "A1"), b = source("B", "B2");
  live.rebuild([b, a]);
  const append = (item: DebugRecord) => { timeline.push(item); router.dispatch(item); };
  append(record(1, "a", "A"));
  append(record(2, "b", "B"));
  append(record(3, "none"));
  append(record(4, "a"));
  live.flushForTest();
  assert.equal(diagnostics.filter((line) => line.includes("无法确认工程")).length, 1);
  assert.equal(router.observer.total, 4);
  assert.deepEqual(live.updatesFor("shared", "A").map((entry) => entry.seq), [1, 4]);
  assert.deepEqual(live.updatesFor("shared", "B").map((entry) => entry.seq), [2]);
  const target = { projectKey: "B", editor: "same" };
  const history = windows.snapshotMessages(target);
  assert.equal(history.length, 1);
  assert.deepEqual(windows.snapshotMessages({ editor: "same" }), []);
  messages.length = 0;
  const next = source("A", "A2");
  live.rebuild([next, b]);
  live.flushForTest();
  assert.ok(messages.length > 0 && messages.every((key) => key === "A"));
  assert.deepEqual(windows.snapshotMessages(target), history);
  assert.deepEqual(live.updatesFor("shared", "A")[1]?.update, { marker: "A2", seq: 4 });
  const replayRouter = new DebugRouter();
  const replay = new ProjectDebugFacets({ router: replayRouter, boundProject: () => "B" });
  replay.rebuild([next, b]);
  replayRouter.replayToMain(record(1, "other"));
  replayRouter.replayToMain(record(2, "a", "A"));
  replay.flushForTest();
  assert.equal(replay.updatesFor("shared", "B").length, 1);
  assert.equal(replay.updatesFor("shared", "A").length, 0);
  append(record(5, "a"));
  live.rebuild([b]);
  append(record(6, "a"));
  append(record(7, "no-owner"));
  live.flushForTest();
  assert.deepEqual(windows.snapshotMessages(target), history);
  assert.equal(live.updatesFor("shared", "B").length, 1);
  assert.equal(live.updatesFor("shared", "A").length, 0);
  windows.dispose();
  live.dispose();
  replay.dispose();
  assert.equal(router.ownerFor("shared"), undefined);
});

test("only opt-in modules and legacy Graph connect on open", () => {
  const legacy = source("A", "A1").facet;
  assert.equal(connectsOnOpen("visualbridge.graph", legacy), true);
  assert.equal(connectsOnOpen("visualbridge.graph", { ...legacy, connectOnOpen: false }), false);
  assert.equal(connectsOnOpen("visualbridge.graph", undefined), false);
  assert.equal(connectsOnOpen("example", legacy), false);
  assert.equal(connectsOnOpen("example", { ...legacy, connectOnOpen: true }), true);
});
