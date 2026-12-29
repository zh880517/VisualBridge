#!/usr/bin/env node

import { createV2McpPorts, runV2ModuleExport, runCliProcess, type CliProcessPorts } from "@visualbridge/cli-host-v2";
import type { McpApplicationPorts } from "@visualbridge/mcp-host-v2";
import { serveMcpStdio } from "@visualbridge/mcp-host-v2/stdio";
import path from "node:path";

const ports: CliProcessPorts = {
  exportModule: runV2ModuleExport,
  mcp: {} as McpApplicationPorts,
};

try {
  if (process.argv[2] === "mcp") {
    const projectRoot = path.resolve(process.env.VISUALBRIDGE_WORKSPACE ?? process.cwd());
    await serveMcpStdio(await createV2McpPorts({ projectRoot }));
  }
  else await runCliProcess(process.argv.slice(2), ports);
} catch (errorValue) {
  const message = errorValue instanceof Error ? errorValue.message : String(errorValue);
  process.stderr.write(`${message}\n`);
  process.exitCode = errorValue instanceof Error && errorValue.name === "CliUsageError" ? 2 : 1;
}
