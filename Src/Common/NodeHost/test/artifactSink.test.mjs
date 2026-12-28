import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { ArtifactSink, ArtifactSinkError } from "../dist/artifactSink.js";

test("ArtifactSink validates routes, hashes bytes and commits atomically", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "visualbridge-artifact-sink-"));
  const output = path.join(root, "Config", "Compiled", "Table");
  const sink = new ArtifactSink({ projectRoot: root, outputRoot: output, extension: ".bytes" });
  const record = await sink.write("table.bytes", new Uint8Array([1, 2, 3]));
  assert.match(record.hash, /^sha256:/u);
  await sink.commit();
  assert.deepEqual([...await readFile(path.join(output, "table.bytes"))], [1, 2, 3]);
});

test("ArtifactSink rejects traversal, extension mismatch and duplicate targets", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "visualbridge-artifact-sink-"));
  const sink = new ArtifactSink({ projectRoot: root, outputRoot: path.join(root, "Compiled"), extension: ".bytes" });
  await assert.rejects(() => sink.write("../outside.bytes", "x"), (error) => error instanceof ArtifactSinkError && error.code === "artifact.invalidPath");
  await assert.rejects(() => sink.write("table.json", "x"), (error) => error instanceof ArtifactSinkError && error.code === "artifact.extensionMismatch");
  await sink.write("table.bytes", "x");
  await assert.rejects(() => sink.write("table.bytes", "y"), (error) => error instanceof ArtifactSinkError && error.code === "artifact.duplicateTarget");
});
