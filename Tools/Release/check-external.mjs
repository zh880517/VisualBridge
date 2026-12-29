import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { loadV2ModuleBundle } from "@visualbridge/adapters-v2";

const root = fileURLToPath(new URL("../../", import.meta.url));

export async function checkExternalModule(archive) {
  const cwd = await mkdtemp(path.join(tmpdir(), "visualbridge-module-sdk-"));
  try {
    await writeFile(path.join(cwd, "package.json"), JSON.stringify({ private: true, type: "commonjs" }));
    const npm = process.env.npm_execpath;
    if (!npm) throw new Error("请通过 npm run check:sdk 执行独立安装检查");
    execFileSync(process.execPath, [npm, "install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", archive], { cwd });
    const source = [
      'import { MODULE_API_VERSION, parseDocumentTypeId, ok, type DomainModule } from "@visualbridge/module-sdk";',
      'export const manifest = { id: "sample.probe", apiVersion: MODULE_API_VERSION, editor: "structured" } satisfies DomainModule["manifest"];',
      'export const createDocumentType: DomainModule["createDocumentType"] = id => {',
      '  const type = parseDocumentTypeId(id);',
      '  if (!type.ok) throw new Error(type.error.message);',
      '  return { id: type.value, editor: manifest.editor,',
      '    codec: { decode: input => ok(JSON.parse(input.text)), encode: doc => JSON.stringify(doc) },',
      '    operations: { apply: ({ document, operation }) => ok({ ...document, ...operation }) },',
      '  };',
      '};',
    ].join("\n");
    await writeFile(path.join(cwd, "entry.mts"), source);
    execFileSync(process.execPath, [path.join(root, "node_modules/typescript/bin/tsc"), "--strict", "--noEmit",
      "--module", "NodeNext", "--target", "es2022", "entry.mts"], { cwd, stdio: "inherit" });
    const outfile = path.join(cwd, "probe.vbmodule.js");
    await build({ absWorkingDir: cwd, entryPoints: ["entry.mts"], platform: "node", format: "cjs", bundle: true, outfile });
    const loaded = await loadV2ModuleBundle(outfile);
    assert.equal(loaded.manifest.apiVersion, 2);
    const type = loaded.createDocumentType("sample.probe");
    const decoded = type.codec.decode({ sourcePath: "probe.cfg", text: '{"value":1}' });
    assert.equal(decoded.ok, true);
    const edited = type.operations.apply({ document: decoded.value, operation: { value: 2 } });
    assert.equal(edited.ok, true);
    assert.equal(type.codec.encode(edited.value), '{"value":2}');
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}
