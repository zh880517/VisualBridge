import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(packageRoot, "..", "..");
const distRoot = path.join(packageRoot, "dist");
const schemaSource = path.join(repositoryRoot, "Source", "Contracts", "Schema");
const schemaTarget = path.join(distRoot, "schema");
await mkdir(schemaTarget, { recursive: true });
for (const name of await readdir(schemaSource)) {
  if (name.endsWith(".schema.json")) await writeFile(path.join(schemaTarget, name), await readFile(path.join(schemaSource, name)));
}
await rm(path.join(distRoot, "mcp.js"), { force: true });
await rm(path.join(distRoot, "mcp.js.map"), { force: true });
await rename(path.join(distRoot, "server.js"), path.join(distRoot, "mcp.js"));
await rename(path.join(distRoot, "server.js.map"), path.join(distRoot, "mcp.js.map"));
