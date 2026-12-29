import { cp, mkdir, readFile, readdir, rm, stat } from "node:fs/promises";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const toolRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(toolRoot, "..", "..");
const outputIndex = process.argv.indexOf("--output");
const outputDirectory = outputIndex >= 0
  ? path.resolve(repositoryRoot, process.argv[outputIndex + 1] ?? (() => { throw new Error("--output requires a directory"); })())
  : path.join(repositoryRoot, "Products", "Modules");
const checkOnly = process.argv.includes("--check");
const modules = ["graph", "entity", "structured", "table"];

await mkdir(outputDirectory, { recursive: true });
const temporaryDirectory = path.join(toolRoot, ".tmp");
await rm(temporaryDirectory, { recursive: true, force: true });
await mkdir(temporaryDirectory, { recursive: true });

try {
  const built = [];
  for (const editor of modules) {
    const outfile = path.join(temporaryDirectory, `${editor}.vbmodule.js`);
    await build({
      entryPoints: [path.join(toolRoot, "entries", `${editor}.ts`)],
      absWorkingDir: repositoryRoot,
      bundle: true,
      format: "cjs",
      platform: "node",
      target: "es2022",
      outfile,
      sourcemap: false,
      legalComments: "none",
      logLevel: "silent",
    });
    const bytes = await readFile(outfile);
    built.push({ editor, outfile, hash: crypto.createHash("sha256").update(bytes).digest("hex"), bytes });
  }

  const expected = new Set(modules.map((editor) => `${editor}.vbmodule.js`));
  const existing = new Set((await readdir(outputDirectory)).filter((file) => file.endsWith(".vbmodule.js")));
  if (checkOnly) {
    for (const file of expected) {
      if (!existing.has(file)) throw new Error(`Missing V2 module bundle '${path.relative(repositoryRoot, path.join(outputDirectory, file))}'.`);
      const actual = await readFile(path.join(outputDirectory, file));
      const expectedBytes = built.find((entry) => `${entry.editor}.vbmodule.js` === file).bytes;
      if (!actual.equals(expectedBytes)) throw new Error(`V2 module bundle drift '${file}'.`);
    }
    for (const file of existing) if (!expected.has(file)) throw new Error(`Unexpected V2 module bundle '${file}'.`);
    console.log(`[module-packaging-v2] ${built.length} bundles match`);
  } else {
    for (const entry of built) await cp(entry.outfile, path.join(outputDirectory, `${entry.editor}.vbmodule.js`));
    for (const file of existing) if (!expected.has(file)) await rm(path.join(outputDirectory, file), { force: true });
    if (outputIndex < 0 && !process.argv.includes("--no-distribute")) {
      const fixtures = path.join(repositoryRoot, "Tools", "TestSupport", "fixtures");
      const names = (await readdir(fixtures)).filter(name => name.endsWith("SemanticProject"));
      for (const project of [path.join(repositoryRoot, "UnityProject", "VisualBridgeAuthoring"), ...names.map(name => path.join(fixtures, name))]) {
        const marker = JSON.parse(await readFile(path.join(project, "VisualBridge.vbproject"), "utf8"));
        for (const entry of built) {
          const relative = "Modules/" + entry.editor + ".vbmodule.js";
          if (marker.externRoot !== "." || !marker.modules.some(item => item.id === "visualbridge." + entry.editor && item.entry === relative)) continue;
          await mkdir(path.join(project, "Modules"), {recursive:true});
          await cp(entry.outfile, path.join(project, relative));
        }
      }
    }
    console.log(`[module-packaging-v2] wrote ${built.length} bundles -> ${path.relative(repositoryRoot, outputDirectory)}`);
  }
} finally {
  await rm(temporaryDirectory, { recursive: true, force: true });
}
