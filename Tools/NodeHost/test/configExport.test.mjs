import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { readConfigExportEvents } from "../dist/configExport.js";

test("reads and validates config export NDJSON events", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "visualbridge-config-events-"));
  const file = path.join(directory, "events.ndjson");
  try {
    await writeFile(file, [
      JSON.stringify({ type: "exportBegin", version: 1, moduleId: "test" }),
      JSON.stringify({
        type: "configWritten",
        version: 1,
        moduleId: "test",
        configId: "a",
        relativePath: "Config/a.json",
        payloadBase64: Buffer.from("payload").toString("base64"),
        byteLength: 7,
        sha256: "321c3cf486ed509164edec1e1981fec8c6e8ec7a3a8f7f0a6f6f9f0f1f0c2f40",
      }),
      JSON.stringify({ type: "exportEnd", version: 1, success: true, exportedCount: 1, diagnostics: [] }),
      "",
    ].join("\n"));
    await assert.rejects(readConfigExportEvents(file), /payload integrity check failed/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
