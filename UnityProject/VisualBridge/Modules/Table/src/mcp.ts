import { createModuleMcpProvider } from "@visualbridge/module-runtime";

export const tableMcpProvider = () => createModuleMcpProvider({
  moduleId: "visualbridge.table",
  editor: "table",
  exportPath: "Compiled/Table/table.bytes",
});
