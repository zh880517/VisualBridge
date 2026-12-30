import { createModuleMcpProvider } from "@visualbridge/module-runtime";

export const structuredMcpProvider = () => createModuleMcpProvider({
  moduleId: "visualbridge.structured",
  editor: "structured",
  exportPath: "Compiled/Structured/structured.bytes",
});
