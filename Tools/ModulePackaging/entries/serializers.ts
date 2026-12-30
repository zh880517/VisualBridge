import type { ModuleExportSerializer } from "@visualbridge/module-runtime";

const createSerializer = (moduleId: string, formatId: string, extension: string): ModuleExportSerializer => ({
  moduleId,
  version: "1.0.0",
  formatId,
  extension,
  serialize: ({ document }) => ({
    formatId,
    extension,
    bytes: Buffer.from(`${JSON.stringify(document, undefined, 2)}\n`, "utf8"),
    diagnostics: [],
  }),
});

export const serializers: readonly ModuleExportSerializer[] = [
  createSerializer("visualbridge.graph", "visualbridge.graph.runtime.bytes", ".bytes"),
  createSerializer("visualbridge.entity", "visualbridge.entity.runtime.bytes", ".bytes"),
  createSerializer("visualbridge.structured", "visualbridge.structured.runtime.bytes", ".bytes"),
  createSerializer("visualbridge.table", "visualbridge.table.runtime.bytes", ".bytes"),
];
