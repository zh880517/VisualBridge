import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const rootManifest = await readJson("package.json");
const lock = await readJson("package-lock.json");
const versions = rootManifest.config?.visualbridgeVersions;
const errors = [];

assertEqual("root engines.node", rootManifest.engines?.node, versions?.node);
assertEqual("root packageManager", rootManifest.packageManager, `npm@${versions?.npm}`);
assertEqual(".nvmrc", (await readFile(path.join(repositoryRoot, ".nvmrc"), "utf8")).trim(), versions?.node);
assertEqual("package-lock lockfileVersion", lock.lockfileVersion, 3);

const workspacePaths = [".", ...(rootManifest.workspaces ?? [])];
for (const workspacePath of workspacePaths) {
  const manifestPath = workspacePath === "." ? "package.json" : `${workspacePath}/package.json`;
  const manifest = await readJson(manifestPath);
  assertEqual(`${manifestPath} private`, manifest.private, true);
  assertEqual(`${manifestPath} license`, manifest.license, "UNLICENSED");
  if (manifest.engines?.node !== undefined) assertEqual(`${manifestPath} engines.node`, manifest.engines.node, versions?.node);
  const lockPath = workspacePath === "." ? "" : workspacePath.replaceAll("\\", "/");
  if (lock.packages?.[lockPath] === undefined) errors.push(`package-lock.json is missing workspace entry '${lockPath}'.`);
  for (const section of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
    for (const [name, version] of Object.entries(manifest[section] ?? {})) {
      if (name.startsWith("@visualbridge/")) assertEqual(`${manifestPath} ${section}.${name}`, version, "*");
      else if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.test(version)) {
        errors.push(`${manifestPath} ${section}.${name} must use an exact npm version, found '${version}'.`);
      }
    }
  }
}

for (const legacyPath of ["Src", "Extensions"]) {
  try {
    await readFile(path.join(repositoryRoot, legacyPath, "package.json"), "utf8");
    errors.push(`legacy implementation root '${legacyPath}' still contains a package manifest.`);
  } catch (errorValue) {
    if (errorValue?.code !== "ENOENT") throw errorValue;
  }
}

if (errors.length > 0) throw new Error(`Dependency policy failed:\n${errors.map((error) => `- ${error}`).join("\n")}`);
console.log(`[dependency-policy] Current workspace graph is valid (${workspacePaths.length} private packages).`);

function assertEqual(label, actual, expected) {
  if (actual !== expected) errors.push(`${label} expected '${String(expected)}', found '${String(actual)}'.`);
}

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(repositoryRoot, relativePath), "utf8"));
}
