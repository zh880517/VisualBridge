#!/usr/bin/env node

import * as nodeHost from "@visualbridge/node-host";
import type { ExportRunResult } from "@visualbridge/node-host";

const { runModuleExport } = nodeHost;

class CliUsageError extends Error {}

const args = process.argv.slice(2);

try {
  const command = args.shift();
  if (command === "mcp") {
    await import("./mcp.js");
  } else if (command !== "export") {
    throw new CliUsageError("Usage: visualbridge export --project <Config/VisualBridge.vbproject> --module <id> [--format <formatId>] [--file <path>] [--id <id>]\nUsage: visualbridge mcp");
  } else {
    const options = parseExportArguments(args);
    const result = await runModuleExport(options);
    process.stdout.write(`${JSON.stringify(formatResult(result), null, 2)}\n`);
  }
} catch (errorValue) {
  const message = errorValue instanceof Error ? errorValue.message : String(errorValue);
  process.stderr.write(`${message}\n`);
  process.exitCode = errorValue instanceof CliUsageError ? 2 : 1;
}

function parseExportArguments(values: readonly string[]) {
  let projectFilePath: string | undefined;
  let moduleId: string | undefined;
  let formatId: string | undefined;
  const files: string[] = [];
  const ids: string[] = [];
  let options: Record<string, unknown> | undefined;
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    const next = values[index + 1];
    switch (value) {
      case "--project": projectFilePath = requireOption(value, next); index += 1; break;
      case "--module": moduleId = requireOption(value, next); index += 1; break;
      case "--format": formatId = requireOption(value, next); index += 1; break;
      case "--file": files.push(requireOption(value, next)); index += 1; break;
      case "--id": ids.push(requireOption(value, next)); index += 1; break;
      case "--options": {
        const text = requireOption(value, next);
        index += 1;
        let parsed: unknown;
        try { parsed = JSON.parse(text); } catch { throw new CliUsageError("--options must be valid JSON."); }
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) throw new CliUsageError("--options must be a JSON object.");
        options = parsed as Record<string, unknown>;
        break;
      }
      case "--help":
      case "-h": throw new CliUsageError("Usage: visualbridge export --project <Config/VisualBridge.vbproject> --module <id> [--format <formatId>] [--file <path>] [--id <id>]");
      default: throw new CliUsageError(`Unknown option '${value}'.`);
    }
  }
  if (projectFilePath === undefined || moduleId === undefined) throw new CliUsageError("--project and --module are required.");
  if (files.length > 0 && ids.length > 0) throw new CliUsageError("--file and --id cannot be combined.");
  return { projectFilePath, moduleId, ...(formatId === undefined ? {} : { formatId }), ...(files.length === 0 ? {} : { files }), ...(ids.length === 0 ? {} : { ids }), ...(options === undefined ? {} : { options }) };
}

function formatResult(result: ExportRunResult) {
  return { success: true, moduleId: result.moduleId, formatId: result.formatId, artifacts: result.artifacts.map((artifact) => ({ path: artifact.path, hash: artifact.hash })), diagnostics: result.diagnostics };
}

function requireOption(option: string, value: string | undefined): string {
  if (value === undefined || value.startsWith("--")) throw new CliUsageError(`${option} requires a value.`);
  return value;
}
