import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// 仅入口、源码和测试由 Src/Common/Ui 发布。两个独立 npm root 各自维护清单与 tsconfig。
async function uiFiles(root) {
  const files = new Map();
  async function visit(relative) {
    const file = path.join(root, relative);
    const stat = await lstat(file).catch((error) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (!stat) return;
    if (stat.isDirectory()) {
      for (const name of await readdir(file)) await visit(`${relative}/${name}`);
    } else if (stat.isFile()) {
      files.set(relative, await readFile(file));
    } else {
      throw new Error(`UI 输入必须是普通文件或目录 ${file}`);
    }
  }
  for (const relative of ["index.ts", "src", "test"]) await visit(relative);
  return files;
}

export async function syncSharedUi(sourceRoot, targetRoot, mode) {
  const source = await uiFiles(sourceRoot);
  const target = await uiFiles(targetRoot);
  if (!source.has("index.ts")) throw new Error("Src/Common/Ui 缺少 index.ts");
  for (const relative of target.keys()) {
    if (!source.has(relative)) {
      // 不自动删除：可能是用户尚未同步到发布源的本地文件。
      throw new Error(`Extensions/Modules/Shared/Ui 多出 ${relative}，请核对发布源 Src/Common/Ui。`);
    }
  }
  for (const [relative, bytes] of source) {
    if (target.get(relative)?.equals(bytes)) continue;
    if (mode !== "--update") throw new Error(`共享 UI 漂移 ${relative}，请运行 npm run build:sdk。`);
    const output = path.join(targetRoot, relative);
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, bytes);
  }
  console.log(`[module-sdk] 共享 UI 文件集合与内容一致，共 ${source.size} 个文件。`);
}
