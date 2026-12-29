import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { runHost } from "../../Tests/Host/VSCode/runHost.mjs";

const root = new URL("../../", import.meta.url);
const version = process.env.RELEASE_VERSION ?? JSON.parse(await readFile(new URL("package.json", root))).version;
const path = fileURLToPath(new URL("Products/VSCode/visualbridge-" + version + ".vsix", root));
const archive = await JSZip.loadAsync(await readFile(path), { checkCRC32: true });
const manifest = JSON.parse(await archive.file("extension/package.json").async("string"));
assert.equal(manifest.version, version);
assert.equal(manifest.main, "./dist/extension.cjs");
assert.ok(archive.file("extension/dist/extension.cjs"));
assert.ok(archive.file("extension/assets/visualbridge-view.svg"));
assert.deepEqual(Object.keys(archive.files).filter((name) => /\/(test[s]?|src|node_modules)\/|\.map$|\.ts$/i.test(name)), []);
await runHost("installed", { path, version });
