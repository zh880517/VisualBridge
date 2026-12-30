import { McpToolRegistry } from "@visualbridge/module-runtime";
import { entityMcpProvider } from "@visualbridge/entity-module/mcp";
import { graphMcpProvider } from "@visualbridge/graph-module/mcp";
import { structuredMcpProvider } from "@visualbridge/structured-module/mcp";
import { tableMcpProvider } from "@visualbridge/table-module/mcp";
import { serializers } from "./serializers.js";

export const registry = new McpToolRegistry();
registry.register(graphMcpProvider());
registry.register(entityMcpProvider());
registry.register(structuredMcpProvider());
registry.register(tableMcpProvider());
registry.freeze();

export const tools = registry.list();
export { serializers };
export const manifest = {
  kind: "mcp-bundle" as const,
  protocolVersion: 2,
  runtimeApiVersion: 1,
  buildId: "local",
  tools: tools.map(({ name, moduleId, facet, version }) => ({ name, moduleId, facet, version })),
  exportTools: tools.filter((tool) => tool.facet === "export").map(({ name, moduleId }) => ({ name, moduleId })),
  serializers: serializers.map(({ moduleId, version, formatId }) => ({ moduleId, version, formatId })),
  sharedSha256: "sha256:" + "0".repeat(64),
  modulesSha256: "sha256:" + "0".repeat(64),
};
