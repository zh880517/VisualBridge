var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// Tools/ModulePackaging/entries/mcp.ts
var mcp_exports = {};
__export(mcp_exports, {
  manifest: () => manifest,
  registry: () => registry,
  serializers: () => serializers,
  tools: () => tools
});
module.exports = __toCommonJS(mcp_exports);
var import_module_runtime5 = require("./shared.js");

// Source/Modules/Entity/src/mcp.ts
var import_module_runtime = require("./shared.js");
var entityMcpProvider = () => (0, import_module_runtime.createModuleMcpProvider)({
  moduleId: "visualbridge.entity",
  editor: "entity",
  exportPath: "Compiled/Entity/entity.bytes"
});

// Source/Modules/Graph/src/mcp.ts
var import_module_runtime2 = require("./shared.js");
var graphMcpProvider = () => (0, import_module_runtime2.createModuleMcpProvider)({
  moduleId: "visualbridge.graph",
  editor: "graph",
  exportPath: "Compiled/Graph/graph.bytes"
});

// Source/Modules/Structured/src/mcp.ts
var import_module_runtime3 = require("./shared.js");
var structuredMcpProvider = () => (0, import_module_runtime3.createModuleMcpProvider)({
  moduleId: "visualbridge.structured",
  editor: "structured",
  exportPath: "Compiled/Structured/structured.bytes"
});

// Source/Modules/Table/src/mcp.ts
var import_module_runtime4 = require("./shared.js");
var tableMcpProvider = () => (0, import_module_runtime4.createModuleMcpProvider)({
  moduleId: "visualbridge.table",
  editor: "table",
  exportPath: "Compiled/Table/table.bytes"
});

// Tools/ModulePackaging/entries/serializers.ts
var createSerializer = (moduleId, formatId, extension) => ({
  moduleId,
  version: "1.0.0",
  formatId,
  extension,
  serialize: ({ document }) => ({
    formatId,
    extension,
    bytes: Buffer.from(`${JSON.stringify(document, void 0, 2)}
`, "utf8"),
    diagnostics: []
  })
});
var serializers = [
  createSerializer("visualbridge.graph", "visualbridge.graph.runtime.bytes", ".bytes"),
  createSerializer("visualbridge.entity", "visualbridge.entity.runtime.bytes", ".bytes"),
  createSerializer("visualbridge.structured", "visualbridge.structured.runtime.bytes", ".bytes"),
  createSerializer("visualbridge.table", "visualbridge.table.runtime.bytes", ".bytes")
];

// Tools/ModulePackaging/entries/mcp.ts
var registry = new import_module_runtime5.McpToolRegistry();
registry.register(graphMcpProvider());
registry.register(entityMcpProvider());
registry.register(structuredMcpProvider());
registry.register(tableMcpProvider());
registry.freeze();
var tools = registry.list();
var manifest = {
  kind: "mcp-bundle",
  protocolVersion: 2,
  runtimeApiVersion: 1,
  buildId: "local",
  tools: tools.map(({ name, moduleId, facet, version }) => ({ name, moduleId, facet, version })),
  exportTools: tools.filter((tool) => tool.facet === "export").map(({ name, moduleId }) => ({ name, moduleId })),
  serializers: serializers.map(({ moduleId, version, formatId }) => ({ moduleId, version, formatId })),
  sharedSha256: "sha256:" + "0".repeat(64),
  modulesSha256: "sha256:" + "0".repeat(64)
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  manifest,
  registry,
  serializers,
  tools
});

if (module.exports && module.exports.manifest && typeof module.exports.manifest === "object") Object.assign(module.exports.manifest, {"kind":"mcp-bundle","protocolVersion":2,"runtimeApiVersion":1,"buildId":"local","tools":[{"name":"visualbridge.entity.export","moduleId":"visualbridge.entity","facet":"export","version":"1.0.0"},{"name":"visualbridge.entity.validate","moduleId":"visualbridge.entity","facet":"domain","version":"1.0.0"},{"name":"visualbridge.graph.export","moduleId":"visualbridge.graph","facet":"export","version":"1.0.0"},{"name":"visualbridge.graph.validate","moduleId":"visualbridge.graph","facet":"domain","version":"1.0.0"},{"name":"visualbridge.structured.export","moduleId":"visualbridge.structured","facet":"export","version":"1.0.0"},{"name":"visualbridge.structured.validate","moduleId":"visualbridge.structured","facet":"domain","version":"1.0.0"},{"name":"visualbridge.table.export","moduleId":"visualbridge.table","facet":"export","version":"1.0.0"},{"name":"visualbridge.table.validate","moduleId":"visualbridge.table","facet":"domain","version":"1.0.0"}],"exportTools":[{"name":"visualbridge.entity.export","moduleId":"visualbridge.entity"},{"name":"visualbridge.graph.export","moduleId":"visualbridge.graph"},{"name":"visualbridge.structured.export","moduleId":"visualbridge.structured"},{"name":"visualbridge.table.export","moduleId":"visualbridge.table"}],"serializers":[{"moduleId":"visualbridge.graph","version":"1.0.0","formatId":"visualbridge.graph.runtime.bytes"},{"moduleId":"visualbridge.entity","version":"1.0.0","formatId":"visualbridge.entity.runtime.bytes"},{"moduleId":"visualbridge.structured","version":"1.0.0","formatId":"visualbridge.structured.runtime.bytes"},{"moduleId":"visualbridge.table","version":"1.0.0","formatId":"visualbridge.table.runtime.bytes"}],"sharedSha256":"sha256:25d46d43e4f5d26fbf605aa775a0d31befc119eeea6a583a4238369c274a6708","modulesSha256":"sha256:0bfefa5444aa16e41949c83995662ebc925d15cefc8e3552f1a115bfd73c6630"});
