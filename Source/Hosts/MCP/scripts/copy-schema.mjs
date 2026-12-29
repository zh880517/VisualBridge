import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(packageRoot, "..", "..", "..");
const targetRoot = path.join(packageRoot, "dist", "schema");
const sourceRoots = [
  path.join(repositoryRoot, "Source", "Contracts", "Schema"),
  path.join(repositoryRoot, "Source", "Modules", "Entity", "schema"),
  path.join(repositoryRoot, "Source", "Modules", "Graph", "schema"),
  path.join(repositoryRoot, "Source", "Modules", "Structured", "schema"),
  path.join(repositoryRoot, "Source", "Modules", "Table", "schema"),
];
await mkdir(targetRoot, { recursive: true });
for (const sourceRoot of sourceRoots) {
  for (const file of await readdir(sourceRoot)) {
    if (file.endsWith(".schema.json")) await writeFile(path.join(targetRoot, file), await readFile(path.join(sourceRoot, file)));
  }
}
