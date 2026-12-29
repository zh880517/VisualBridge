import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const host = path.join(root, "Source", "Hosts", "VSCode");
export const developmentExtension = path.join(root, "Products", ".staging", "VSCode", "extension");

// 开发宿主、端到端测试和发布共用一份扩展清单与运行时资源白名单。
export async function stageExtension(directory, version, { sourceMap = false } = {}) {
  const workspace = JSON.parse(await readFile(path.join(host, "package.json"), "utf8"));
  const { dependencies, devDependencies, types, exports, private: isPrivate, scripts, files, type, ...runtime } = workspace;
  const manifest = { ...runtime, name: "visualbridge", version: version ?? workspace.version,
    files: ["dist/**", "assets/**", "package.json"] };
  const schemaRoots = [
    path.join(root, "Source", "Contracts", "Schema"),
    path.join(root, "Source", "Modules", "Entity", "schema"),
    path.join(root, "Source", "Modules", "Graph", "schema"),
    path.join(root, "Source", "Modules", "Structured", "schema"),
    path.join(root, "Source", "Modules", "Table", "schema"),
  ];
  const assets = path.join(directory, "dist", "schemas");
  await mkdir(assets, { recursive: true });
  for (const schemas of schemaRoots) {
    for (const file of await readdir(schemas)) {
      if (file.endsWith(".schema.json")) await cp(path.join(schemas, file), path.join(assets, file));
    }
  }
  await cp(path.join(host, "assets"), path.join(directory, "assets"), { recursive: true });
  await cp(path.join(host, workspace.main), path.join(directory, workspace.main));
  if (sourceMap) await cp(path.join(host, workspace.main + ".map"), path.join(directory, workspace.main + ".map"));
  await writeFile(path.join(directory, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await rm(developmentExtension, { recursive: true, force: true });
  await stageExtension(developmentExtension, undefined, { sourceMap: true });
}
