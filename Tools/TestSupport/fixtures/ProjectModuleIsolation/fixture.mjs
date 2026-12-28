import { execFileSync } from "node:child_process";
import { copyFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

let built;

export function buildIsolationBundles() {
  return built ??= buildOutsideRepository();
}

async function buildOutsideRepository() {
  const temp = await mkdtemp(path.join(tmpdir(), "vb-dialogue-"));
  try {
    await cp(fileURLToPath(new URL("Dialogue/", import.meta.url)), temp, { recursive: true });
    const lock = JSON.parse(await readFile(path.join(temp, "package-lock.json"), "utf8"));
    const version = lock.packages["node_modules/@visualbridge/module-sdk"].version;
    const sdk = new URL("../../../../Products/Extensions/Sdk/visualbridge-module-sdk-" + version + ".tgz", import.meta.url);
    await copyFile(sdk, path.join(temp, "sdk.tgz"));
    const npm = process.env.npm_execpath ?? path.join(path.dirname(process.execPath), "node_modules/npm/bin/npm-cli.js");
    const options = { cwd: temp, env: { ...process.env, NODE_PATH: "" }, stdio: "inherit", windowsHide: true };
    execFileSync(process.execPath, [npm, "ci", "--prefer-offline", "--no-audit", "--no-fund"], options);
    execFileSync(process.execPath, [npm, "run", "build"], options);
    const bundles = {};
    for (const marker of ["A1", "A2", "B2", "Dialogue"]) {
      bundles[marker] = await readFile(path.join(temp, marker + ".vbmodule.js"), "utf8");
    }
    return bundles;
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

// 只在测试用副本中记录顶层求值。生成器与 buildModule 的构建期自检都不应增加计数。
function instrument(root, name, code) {
  const file = JSON.stringify(path.join(root, "Modules", name + ".evaluated"));
  return code + "\nrequire('node:fs').appendFileSync(" + file + ", '1');\n";
}

export async function createIsolationProjects(workspaceRoot, options = {}) {
  const bundles = options.bundles ?? await buildIsolationBundles();
  async function project(projectId, version, dialogue) {
    const root = path.join(workspaceRoot, projectId);
    await mkdir(root);
    for (const dir of ["Modules", "Docs", "Catalog"]) await mkdir(path.join(root, dir));
    const modules = [];
    const documentTypes = [];
    async function deploy(name, code) {
      const entry = "Modules/" + name + ".vbmodule.js";
      modules.push({
        id: "isolation." + name,
        entry,
        typeMetadata: [],
        export: { formatId: `isolation.${name}.runtime.bytes`, outputRoot: `Compiled/${name}`, extension: ".bytes" },
      });
      await writeFile(path.join(root, entry), instrument(root, name, code));
    }
    await deploy("probe", bundles[version]);
    if (dialogue) await deploy("dialogue", bundles.Dialogue);
    for (const editor of ["probe", "second", ...(dialogue ? ["dialogue"] : [])]) {
      const catalog = "Catalog/Main.vb" + editor + "catalog";
      documentTypes.push({ id: editor, editor, include: ["Docs/**/*." + editor], exclude: [], catalogs: [catalog] });
      const documentId = editor + "-main";
      const line = { documentId, entryId: "line1", text: "Hello", target: documentId };
      await writeFile(path.join(root, "Docs/Main." + editor), JSON.stringify(line, null, 2) + "\n");
      await writeFile(path.join(root, catalog), editor + "\n");
    }
    const definition = { formatVersion: 2, projectId, externRoot: ".", typeMetadata: [], documentRoots: ["Docs"], modules, documentTypes };
    await writeFile(path.join(root, "VisualBridge.vbproject"), JSON.stringify(definition, null, 2) + "\n");
    return root;
  }
  const a = await project("IsolationA", "A1", false);
  const b = await project("IsolationB", "B2", options.dialogue !== false);
  return { a, b, a2: instrument(a, "probe", bundles.A2) };
}
