import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sourceRoot = path.join(root, "Source");
const sdkRoot = path.join(root, "SDK");
const packageRoots = new Map();

const layerFor = (file) => {
  if (path.resolve(file).startsWith(`${sdkRoot}${path.sep}`)) return "SDK";
  const relative = path.relative(sourceRoot, file).replaceAll(path.sep, "/");
  const parts = relative.split("/");
  if (parts.includes("test")) return "Tests";
  if (parts[0] === "Modules") return "Modules";
  return parts[0] ?? "";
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
  ["Hosts", new Set(["Contracts", "Kernel", "Domain", "Application", "Adapters", "UI", "Modules", "SDK", "Hosts"])],
  ["Modules", new Set(["Contracts", "Kernel", "Domain", "Application", "UI", "SDK", "Modules"])]
  , ["Tests", new Set(["Contracts", "Kernel", "Domain", "Application", "Adapters", "UI", "Modules", "Hosts", "Tools", "Tests", ".."])]
]);

const sourceFiles = async (directory) => {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.isDirectory() && ["dist", "node_modules", ".test-dist"].includes(entry.name)) continue;
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await sourceFiles(fullPath));
    else if (/\.(?:ts|tsx|js|mjs|json)$/.test(entry.name)) files.push(fullPath);
  }
  return files;
};

const files = await sourceFiles(sourceRoot);
for (const file of files.filter((candidate) => path.basename(candidate) === "package.json")) {
  const record = JSON.parse(await readFile(file, "utf8"));
  if (typeof record.name === "string") packageRoots.set(record.name, path.dirname(file));
}
for (const file of (await sourceFiles(sdkRoot)).filter((candidate) => path.basename(candidate) === "package.json")) {
  const record = JSON.parse(await readFile(file, "utf8"));
  if (typeof record.name === "string") packageRoots.set(record.name, path.dirname(file));
}
const violations = [];
for (const file of files) {
  const layer = layerFor(file);
  const policy = allowed.get(layer);
  if (!policy) continue;
  const text = await readFile(file, "utf8");
  const imports = [...text.matchAll(/from\s+["']([^"']+)["']|import\s+["']([^"']+)["']/g)].map((match) => match[1] ?? match[2]);
  for (const specifier of imports) {
    if (!specifier.startsWith("../") && !specifier.startsWith("@visualbridge/")) continue;
    const resolved = specifier.startsWith("@visualbridge/")
      ? packageRoots.get(specifier.split("/").slice(0, 2).join("/"))
      : path.resolve(path.dirname(file), specifier);
    if (resolved === undefined) {
      violations.push(`${path.relative(root, file)} imports unknown package ${specifier}`);
      continue;
    }
    const targetLayer = layerFor(resolved);
    if (targetLayer && !policy.has(targetLayer)) {
      violations.push(`${path.relative(root, file)} imports ${targetLayer} from ${layer}`);
    }
  }
}

if (violations.length > 0) {
  console.error("Current architecture dependency violations:");
  for (const violation of violations) console.error(`- ${violation}`);
  process.exitCode = 1;
} else {
  console.log(`Current architecture dependencies valid (${files.length} source files)`);
}
