import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { generateCorpus, verifyCorpusManifest } from "../src/corpus.mjs";

test("V2 large corpus generation is deterministic", async (context) => {
  const firstRoot = await mkdtemp(join(tmpdir(), "visualbridge-corpus-a-"));
  const secondRoot = await mkdtemp(join(tmpdir(), "visualbridge-corpus-b-"));
  context.after(async () => Promise.all([
    rm(firstRoot, { recursive: true, force: true }),
    rm(secondRoot, { recursive: true, force: true }),
  ]));
  const first = await generateCorpus(firstRoot, { profile: "correctness", seed: 314159 });
  const second = await generateCorpus(secondRoot, { profile: "correctness", seed: 314159 });
  assert.deepEqual(first, second);
  assert.equal(await readFile(join(firstRoot, "corpus.manifest.json"), "utf8"), await readFile(join(secondRoot, "corpus.manifest.json"), "utf8"));
  assert.equal(first.counts.catalogFiles, 8);
  assert.equal(first.counts.totalDocuments, 38);
  assert.equal(first.counts.tableRows, 100);
  await verifyCorpusManifest(firstRoot, first);
  await verifyCorpusManifest(secondRoot, second);
});

test("V2 corpus manifest rejects source drift", async (context) => {
  const rootPath = await mkdtemp(join(tmpdir(), "visualbridge-corpus-drift-"));
  context.after(() => rm(rootPath, { recursive: true, force: true }));
  const manifest = await generateCorpus(rootPath, { profile: "correctness", seed: 271828 });
  const target = manifest.files.find((entry) => entry.path.startsWith("Structured/"));
  assert.ok(target);
  await import("node:fs/promises").then(({ appendFile }) => appendFile(join(rootPath, ...target.path.split("/")), "\n"));
  await assert.rejects(() => verifyCorpusManifest(rootPath, manifest), /SHA-256|bytes/);
});
