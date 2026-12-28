import { copyFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(scriptDirectory, "../../..");
const schemaFiles = [
  ["Src/Protocol/Schema/visualbridge-catalog-source.schema.json", "visualbridge-catalog-source.schema.json"],
  ["Src/Protocol/Schema/visualbridge-project.schema.json", "visualbridge-project.schema.json"],
  ["Src/Protocol/Schema/visualbridge-project-provider.schema.json", "visualbridge-project-provider.schema.json"],
  ["Extensions/Modules/Graph/schema/visualbridge-graph.schema.json", "visualbridge-graph.schema.json"],
  ["Extensions/Modules/Graph/schema/visualbridge-graph-catalog.schema.json", "visualbridge-graph-catalog.schema.json"],
  ["Extensions/Modules/Entity/schema/visualbridge-entity.schema.json", "visualbridge-entity.schema.json"],
  ["Extensions/Modules/Entity/schema/visualbridge-entity-catalog.schema.json", "visualbridge-entity-catalog.schema.json"],
  ["Extensions/Modules/Table/schema/visualbridge-table-catalog.schema.json", "visualbridge-table-catalog.schema.json"],
  ["Extensions/Modules/Structured/schema/visualbridge-structured.schema.json", "visualbridge-structured.schema.json"],
  ["Extensions/Modules/Structured/schema/visualbridge-structured-catalog.schema.json", "visualbridge-structured-catalog.schema.json"],
];
const destinationDirectory = path.join(scriptDirectory, "..", "dist", "schemas");

await mkdir(destinationDirectory, { recursive: true });
await Promise.all(schemaFiles.map(([source, schemaName]) => copyFile(
  path.join(repositoryRoot, source),
  path.join(destinationDirectory, schemaName),
)));
