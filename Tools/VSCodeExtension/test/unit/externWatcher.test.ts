import assert from "node:assert/strict";
import test from "node:test";
import { ExternWatcher, shouldIgnoreExternPath, type ExternWatcherTimer } from "../../src/project/externWatcher";

class FakeTimer implements ExternWatcherTimer {
  public callback: (() => void) | undefined;
  public delay = 0;
  public set(callback: () => void, delayMs: number): number { this.callback = callback; this.delay = delayMs; return 1; }
  public clear(): void { this.callback = undefined; }
  public fire(): void { const callback = this.callback; this.callback = undefined; callback?.(); }
}

test("Extern watcher uses a configurable 10/30 second quiet window and ignores temporary files", async () => {
  assert.equal(shouldIgnoreExternPath("Meta/types.a.tmp"), true);
  assert.equal(shouldIgnoreExternPath("Meta/types.json"), false);
  const timer = new FakeTimer();
  let reads = 0;
  let reloads = 0;
  const watcher = new ExternWatcher({
    quietWindowMs: 30_000,
    timer,
    readSnapshot: async () => ({ files: [], sequence: ++reads } as never),
    reload: async () => { reloads += 1; },
  });
  watcher.notify("Meta/types.json");
  assert.equal(timer.delay, 30_000);
  watcher.notify("Meta/types.tmp");
  timer.fire();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reloads, 0);
  watcher.stop();
});

test("Extern watcher postpones while snapshots are unstable and reports reload failures", async () => {
  const timer = new FakeTimer();
  let readCount = 0;
  let reloads = 0;
  let invalid = 0;
  const watcher = new ExternWatcher({
    timer,
    readSnapshot: async () => ({ files: [], value: ++readCount } as never),
    reload: async () => { reloads += 1; throw new Error("invalid metadata"); },
    invalid: () => { invalid += 1; },
  });
  watcher.notify("bundle.vbmodule.js");
  assert.equal(timer.delay, 10_000);
  timer.fire();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(reloads, 0);
  assert.equal(timer.delay, 10_000);
  watcher.stop();
});
