import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(packageRoot, "..", "..", "..");
const sourceRoot = path.join(repositoryRoot, "Source", "Contracts", "Schema");
const targetRoot = path.join(packageRoot, "dist", "schema");
const files = [
  "visualbridge-authoring-contracts.schema.json",
  "visualbridge-catalog-source.schema.json",
  "visualbridge-editor-bridge.schema.json",
  "visualbridge-entity-catalog.schema.json",
  "visualbridge-entity.schema.json",
  "visualbridge-graph-catalog.schema.json",
  "visualbridge-graph.schema.json",
  "visualbridge-mcp-tools.schema.json",
  "visualbridge-primitives.schema.json",
  "visualbridge-project-provider.schema.json",
  "visualbridge-project.schema.json",
  "visualbridge-runtime-bridge.schema.json",
  "visualbridge-structured-catalog.schema.json",
  "visualbridge-structured.schema.json",
  "visualbridge-table-catalog.schema.json",
  "visualbridge-type-metadata.schema.json",
  "visualbridge-unity-integration-profile.schema.json",
];
await mkdir(targetRoot, { recursive: true });
for (const file of files) await writeFile(path.join(targetRoot, file), await readFile(path.join(sourceRoot, file)));
