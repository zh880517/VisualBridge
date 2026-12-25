import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import metadataCore from "@visualbridge/core/dist/Metadata/typeMetadata.js";
import {
  loadSharedTypeMetadataRegistry,
  TypeMetadataLoadError,
} from "../dist/index.js";

const { computeTypeMetadataSourceHash } = metadataCore;

function metadata() {
  const value = {
    formatVersion: 1,
    namespace: "game.shared",
    types: [{
      typeId: "game.Settings",
      csharpType: "Game.Settings",
      kind: "class",
      isValueType: false,
      supportsDerivedTypes: false,
      allowedDerivedTypeIds: [],
      fields: [],
    }],
  };
  return { ...value, sourceHash: computeTypeMetadataSourceHash(value) };
}

test("NodeHost loads a read-only shared TypeMetadata registry from files", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "visualbridge-type-metadata-"));
  const file = path.join(root, "game.shared.vbtypes.json");
  await writeFile(file, `${JSON.stringify(metadata())}\n`, "utf8");
  const registry = await loadSharedTypeMetadataRegistry([file]);
  assert.equal(registry.getType("game.Settings")?.csharpType, "Game.Settings");
});

test("NodeHost fails closed when a metadata sidecar is invalid", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "visualbridge-type-metadata-"));
  const file = path.join(root, "broken.json");
  await writeFile(file, "{}\n", "utf8");
  await assert.rejects(
    loadSharedTypeMetadataRegistry([file]),
    (error) => error instanceof TypeMetadataLoadError
      && error.issues.some((issue) => issue.code === "metadata.invalidSourceHash"),
  );
});
