import { createEntityModule } from "@visualbridge/entity-module";
import { createGraphModule } from "@visualbridge/graph-module";
import { createStructuredModule } from "@visualbridge/structured-module";
import { createTableModule } from "@visualbridge/table-module";

export const modules = [
  createEntityModule(),
  createGraphModule(),
  createStructuredModule(),
  createTableModule(),
];

export const moduleRegistry = {
  list: () => modules,
};

export const manifest = {
  kind: "module-bundle" as const,
  protocolVersion: 2,
  runtimeApiVersion: 1,
  buildId: "local",
  modules: modules.map((module) => module.manifest),
  sharedSha256: "sha256:" + "0".repeat(64),
};
