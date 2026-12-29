import { readdir } from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const testsRoot = path.join(root, "Tests");
const files = [];
await collect(testsRoot);
files.sort((left, right) => left.localeCompare(right));
if (files.length === 0) throw new Error("No TypeScript tests were discovered under Tests/.");
await run(process.execPath, ["--test", ...files], root);

async function collect(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) await collect(absolute);
    else if (/\.test\.(?:ts|mts|cts|js|mjs)$/u.test(entry.name)) files.push(absolute);
  }
}

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: "inherit", windowsHide: true });
    child.once("error", reject);
    child.once("exit", (code, signal) => code === 0 ? resolve() : reject(new Error(`${command} exited with ${signal ?? code}`)));
  });
}
