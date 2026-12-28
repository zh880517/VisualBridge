import { rename, rm } from "node:fs/promises";
await rm("dist/mcp.js", { force: true });
await rm("dist/mcp.js.map", { force: true });
await rename("dist/server.js", "dist/mcp.js");
await rename("dist/server.js.map", "dist/mcp.js.map");
