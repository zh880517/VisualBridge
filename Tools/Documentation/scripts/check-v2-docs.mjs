import { access, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const root = path.resolve(packageRoot, "../..");
const errors = [];
const fail = (message) => errors.push(message);
const readJson = async (relative) => JSON.parse(await readFile(path.join(root, relative), "utf8"));
const exists = async (relative) => {
  try { await access(path.join(root, relative)); return true; } catch { return false; }
};

const rootPackage = await readJson("package.json");
const contractManifest = await readJson("Source/Contracts/contract-manifest.json");
const hostManifest = await readJson("Source/Hosts/VSCode/package.json");
const mcpSource = await readFile(path.join(root, "Source/Hosts/MCP/src/index.ts"), "utf8");
const vscodeSource = await readFile(path.join(root, "Source/Hosts/VSCode/src/extension.ts"), "utf8");

for (const relative of [
  "README.md",
  "Doc/README.md",
  "Doc/ArchitectureV2.md",
  "Doc/ArchitectureV2Contracts.md",
  "Doc/ArchitectureV2Hosts.md",
  "Doc/ArchitectureV2Unity.md",
  "Doc/ArchitectureV2Release.md",
  "Doc/Temp/ArchitectureV2TaskPlan.md",
]) if (!await exists(relative)) fail(`Missing V2 knowledge entrypoint ${relative}`);

if (contractManifest.schemaSource !== "Source/Contracts/Schema") fail("Contract manifest must name Source/Contracts/Schema as the only schema source.");
const schemaEntries = (await readdir(path.join(root, "Source/Contracts/Schema"))).filter((name) => name.endsWith(".schema.json"));
if (schemaEntries.length !== 17) fail(`Expected 17 V2 schemas, found ${schemaEntries.length}.`);
if (contractManifest.csharpGeneration.outputs.some((entry) => entry.startsWith("Src/"))) fail("Generated contract outputs must not target the old Src root.");
if (rootPackage.workspaces.some((entry) => entry.startsWith("Src/") || entry === "Extensions/Modules")) fail("Active workspaces must not include the old runtime roots.");

const commands = hostManifest.contributes?.commands?.map((entry) => entry.command) ?? [];
const registeredCommands = [...vscodeSource.matchAll(/registerCommand\(commandId/gu)].length * commands.length / commands.length;
if (commands.length !== 8 || registeredCommands !== 1) fail(`V2 VS Code command surface must contain 8 manifest commands and one registry loop, found ${commands.length}.`);
const editors = hostManifest.contributes?.customEditors ?? [];
const views = Object.values(hostManifest.contributes?.views ?? {}).flat();
if (editors.length !== 4) fail(`V2 VS Code host must contribute 4 custom editors, found ${editors.length}.`);
if (views.length !== 4) fail(`V2 VS Code host must contribute 4 views, found ${views.length}.`);
if (!vscodeSource.includes("epoch")) fail("V2 VS Code host must carry a Webview epoch in its snapshot boundary.");
if (!mcpSource.includes("visualbridge_document_lifecycle")) fail("V2 MCP host must expose the lifecycle tool.");

const tempEntries = await readdir(path.join(root, "Doc", "Temp"));
for (const entry of tempEntries) if (![".gitkeep", "ArchitectureV2TaskPlan.md"].includes(entry)) fail(`Unapproved temporary document ${entry}.`);

if (errors.length > 0) throw new Error(`V2 documentation check failed\n${errors.map((error) => `- ${error}`).join("\n")}`);
console.log(`Checked V2 knowledge entries, ${schemaEntries.length} schemas, ${commands.length} VS Code commands, ${editors.length} custom editors, ${views.length} views and ${mcpSource.match(/visualbridge_[a-z_]+/gu)?.length ?? 0} MCP references.`);
