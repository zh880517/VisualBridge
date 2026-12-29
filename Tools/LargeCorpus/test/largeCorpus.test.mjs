import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  createCorpusSemanticSources,
  generateCorpus,
  loadCorpusValidation,
  mutateOneStructuredDocument,
  validateCorpus,
  verifyCorpusManifest,
} from "../src/corpus.mjs";

test("Current large corpus generation is deterministic", async (context) => {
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

test("Current corpus manifest rejects source drift", async (context) => {
  const rootPath = await mkdtemp(join(tmpdir(), "visualbridge-corpus-drift-"));
  context.after(() => rm(rootPath, { recursive: true, force: true }));
  const manifest = await generateCorpus(rootPath, { profile: "correctness", seed: 271828 });
  const target = manifest.files.find((entry) => entry.path.startsWith("Structured/"));
  assert.ok(target);
  await import("node:fs/promises").then(({ appendFile }) => appendFile(join(rootPath, ...target.path.split("/")), "\n"));
  await assert.rejects(() => verifyCorpusManifest(rootPath, manifest), /SHA-256|bytes/);
});

test("correctness corpus parses all four domains through the composed runtime", async (context) => {
  const rootPath = await mkdtemp(join(tmpdir(), "visualbridge-corpus-semantic-"));
  context.after(() => rm(rootPath, { recursive: true, force: true }));
  const manifest = await generateCorpus(rootPath, { profile: "correctness", seed: 271828 });
  const validated = await validateCorpus(rootPath, manifest);
  assert.equal(validated.result.status, "applied");
  assert.equal(validated.result.snapshot.loaded, 38);
  assert.deepEqual(
    Object.fromEntries(["graph", "entity", "structured", "table"].map((kind) => [kind, validated.result.snapshot.values.filter((entry) => entry.kind === kind).length])),
    { graph: 12, entity: 12, structured: 12, table: 2 },
  );
});

test("incremental semantic rebuild loads one changed source and equals a full rebuild", async (context) => {
  const rootPath = await mkdtemp(join(tmpdir(), "visualbridge-corpus-incremental-"));
  context.after(() => rm(rootPath, { recursive: true, force: true }));
  let manifest = await generateCorpus(rootPath, { profile: "correctness", seed: 8675309 });
  const incremental = await validateCorpus(rootPath, manifest);
  const mutation = await mutateOneStructuredDocument(rootPath, manifest);
  manifest = mutation.manifest;
  const validation = await loadCorpusValidation(rootPath, manifest);
  const result = await incremental.store.rebuild(createCorpusSemanticSources(validation, incremental.loadCounts));
  assert.equal(result.snapshot.loaded, 1);
  assert.equal(result.snapshot.reused, manifest.counts.totalDocuments - 1);
  const full = await new validation.core.IncrementalSemanticSnapshotStore().rebuild(createCorpusSemanticSources(validation));
  assert.deepEqual(result.snapshot.values, full.snapshot.values);
});
