import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sourceRoot = path.join(root, "Source");
const requiredDirectories = [
  "Source/Contracts/Schema",
  "Source/Modules/Entity/schema",
  "Source/Modules/Graph/schema",
  "Source/Modules/Structured/schema",
  "Source/Modules/Table/schema",
  "SDK/Module",
  "SDK/MCP",
  "Products/Generated/Protocol",
  "Products/SDK/Module",
  "Products/SDK/MCP",
  "Products/Modules",
  "Products/.staging",
  "Tests",
];
const forbiddenDirectories = [
  "Source/Contracts/Messages",
  "Source/Contracts/Runtime",
  "Source/Contracts/Generated",
  "Source/Hosts/VSCode/artifacts",
  "Products/Extensions",
];
const errors = [];

for (const relative of requiredDirectories) {
  if (!(await exists(path.join(root, relative)))) errors.push(`required directory is missing: ${relative}`);
}
for (const relative of forbiddenDirectories) {
  if (await exists(path.join(root, relative))) errors.push(`forbidden legacy directory exists: ${relative}`);
}

await walk(sourceRoot, (file) => {
  const relative = path.relative(root, file).replaceAll(path.sep, "/");
  if (relative.split("/").includes("test")) errors.push(`test source remains under Source: ${relative}`);
  if (/(?:\.tgz|\.vsix|\.vbmodule\.js)$/u.test(relative)) errors.push(`release artifact remains under Source: ${relative}`);
});

if (errors.length > 0) {
  console.error("Current directory layout violations:");
  for (const error of errors) console.error(`- ${error}`);
  process.exitCode = 1;
} else {
  console.log("Current directory layout is valid");
}

async function walk(directory, visit) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (["dist", "node_modules", ".tmp", "artifacts"].includes(entry.name)) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(fullPath, visit);
    else if (entry.isFile()) visit(fullPath);
  }
}

async function exists(filePath) {
  try { await stat(filePath); return true; } catch { return false; }
}
