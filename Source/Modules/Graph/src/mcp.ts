import { createModuleMcpProvider } from "@visualbridge/module-runtime";

export const graphMcpProvider = () => createModuleMcpProvider({
  moduleId: "visualbridge.graph",
  editor: "graph",
  exportPath: "Compiled/Graph/graph.bytes",
});
