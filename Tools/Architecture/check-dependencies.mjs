import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sourceRoot = path.join(root, "Source");

const layerFor = (file) => {
  const relative = path.relative(sourceRoot, file).replaceAll(path.sep, "/");
  const [layer] = relative.split("/");
  return layer ?? "";
};

const rank = new Map([
  ["Contracts", 0],
  ["Kernel", 1],
  ["Domain", 2],
  ["Application", 3],
  ["Adapters", 4],
  ["UI", 4],
  ["Hosts", 5],
]);

const allowed = new Map([
  ["Contracts", new Set(["Contracts"])],
  ["Kernel", new Set(["Contracts", "Kernel"])],
  ["Domain", new Set(["Contracts", "Kernel", "Domain"])],
  ["Application", new Set(["Contracts", "Kernel", "Domain", "Application"])],
  ["Adapters", new Set(["Contracts", "Kernel", "Domain", "Application", "Adapters"])],
  ["UI", new Set(["Contracts", "Kernel", "Application", "UI"])],
  ["Hosts", new Set(["Contracts", "Kernel", "Domain", "Application", "Adapters", "UI", "Hosts"])],
]);

const sourceFiles = async (directory) => {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(fullPath));
    else if (/\.(?:ts|tsx|js|mjs)$/.test(entry.name)) files.push(fullPath);
  }
  return files;
};

const files = await sourceFiles(sourceRoot);
const violations = [];
for (const file of files) {
  const layer = layerFor(file);
  const policy = allowed.get(layer);
  if (!policy) continue;
  const text = await readFile(file, "utf8");
  const imports = [...text.matchAll(/from\s+["']([^"']+)["']|import\s+["']([^"']+)["']/g)].map((match) => match[1] ?? match[2]);
  for (const specifier of imports) {
    if (!specifier.startsWith("../")) continue;
    const resolved = path.resolve(path.dirname(file), specifier);
    const targetLayer = layerFor(resolved);
    if (targetLayer && !policy.has(targetLayer)) {
      violations.push(`${path.relative(root, file)} imports ${targetLayer} from ${layer}`);
    }
  }
}

if (violations.length > 0) {
  console.error("V2 architecture dependency violations:");
  for (const violation of violations) console.error(`- ${violation}`);
  process.exitCode = 1;
} else {
  console.log(`V2 architecture dependencies valid (${files.length} source files)`);
}
