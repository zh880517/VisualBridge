import { createModuleMcpProvider } from "@visualbridge/module-runtime";

export const entityMcpProvider = () => createModuleMcpProvider({
  moduleId: "visualbridge.entity",
  editor: "entity",
  exportPath: "Compiled/Entity/entity.bytes",
});
