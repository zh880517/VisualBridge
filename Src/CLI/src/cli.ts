#!/usr/bin/env node

import * as nodeHost from "@visualbridge/node-host";
import type { ExportRunResult } from "@visualbridge/node-host";
import { runCliProcess, type CliProcessPorts } from "@visualbridge/cli-host-v2";
import type { McpApplicationPorts } from "@visualbridge/mcp-host-v2";

const { runModuleExport } = nodeHost;

const ports: CliProcessPorts = {
  exportModule: async (request) => formatResult(await runModuleExport(request)),
  mcp: {} as McpApplicationPorts,
};

try {
  if (process.argv[2] === "mcp") await import("./mcp.js");
  else await runCliProcess(process.argv.slice(2), ports);
} catch (errorValue) {
  const message = errorValue instanceof Error ? errorValue.message : String(errorValue);
  process.stderr.write(`${message}\n`);
  process.exitCode = errorValue instanceof Error && errorValue.name === "CliUsageError" ? 2 : 1;
}

function formatResult(result: ExportRunResult) {
  return {
    success: true as const,
    moduleId: result.moduleId,
    formatId: result.formatId,
    artifacts: result.artifacts.map((artifact) => ({ path: artifact.path, hash: artifact.hash })),
    diagnostics: result.diagnostics,
  };
}
