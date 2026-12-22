/**
 * 把 Modules 作为独立交付物安装到系统临时目录。检查 TypeScript 实际读取的声明，
 * 打包器另检查 esbuild 的实际输入。两个检查都不能借用主仓库的 node_modules。
 */
import { spawnSync } from "node:child_process";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const root = await mkdtemp(path.join(os.tmpdir(), "vb-modules-"));
const excluded = new Set(["node_modules", ".test-dist", "dist", ".git"]);

function run(program, args, capture = false) {
  const result = spawnSync(program, args, {
    cwd: root,
    encoding: "utf8",
    shell: program === "npm" && process.platform === "win32",
    stdio: capture ? "pipe" : "inherit",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0) throw result.error ?? new Error(`${program} ${args.join(" ")} failed: ${result.stderr}`);
  return result.stdout;
}

function contains(directory, file) {
  const relative = path.relative(directory, file);
  return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

try {
  if (contains(repo, root)) throw new Error("请把临时目录设到主仓库之外。");
  await cp(path.join(repo, "Modules"), root, {
    recursive: true,
    filter: (file) => !excluded.has(path.basename(file)) && !/\.(?:tsbuildinfo|vbmodule\.js)$/u.test(file),
  });
  run("npm", ["ci"]);
  run("npm", ["run", "check"]);
  const { workspaces } = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  for (const workspace of workspaces) {
    const files = run(process.execPath, [
      "node_modules/typescript/bin/tsc", "-p", path.join(workspace, "tsconfig.json"), "--listFilesOnly",
    ], true).trim().split(/\r?\n/u);
    for (const file of files) {
      if (!contains(root, path.resolve(root, file))) throw new Error(`TypeScript 输入越界 ${file}`);
    }
    console.log(`[module-sdk] ${workspace} 仓外类型输入 ${files.length} 个。`);
  }
  run(process.execPath, ["scripts/build.mjs", "--no-distribute"]);
} finally {
  await rm(root, { recursive: true, force: true });
}
