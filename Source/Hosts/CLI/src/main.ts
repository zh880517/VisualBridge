#!/usr/bin/env node

import path from "node:path";
import { createV2McpPorts } from "./v2-runtime.js";
import { runCliProcess, type CliProcessPorts } from "./process.js";

const projectRoot = path.resolve(process.env.VISUALBRIDGE_WORKSPACE ?? process.cwd());
const mcp = await createV2McpPorts({
  projectRoot,
  ...(process.env.VISUALBRIDGE_PROJECT_FILE === undefined ? {} : { projectFileName: process.env.VISUALBRIDGE_PROJECT_FILE }),
});

const ports: CliProcessPorts = {
  mcp,
  exportModule: async () => {
    throw new Error("V2 module export ports are not registered for this CLI entry.");
  },
};

try {
  await runCliProcess(process.argv.slice(2), ports);
} catch (errorValue) {
  const message = errorValue instanceof Error ? errorValue.message : String(errorValue);
  process.stderr.write(`${message}\n`);
  process.exitCode = errorValue instanceof Error && errorValue.name === "CliUsageError" ? 2 : 1;
}
