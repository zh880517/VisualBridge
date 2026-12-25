#!/usr/bin/env node

import { ConfigExportCliError, runConfigExport, type ConfigExportRunResult } from "@visualbridge/node-host";

class CliUsageError extends Error {}

const args = process.argv.slice(2);

try {
  const command = args.shift();
  if (command !== "export") {
    throw new CliUsageError("Usage: visualbridge export --project <path> --module <id> --out <directory> [--file <path>] [--id <id>]");
  }
  const options = parseExportArguments(args);
  const result = await runConfigExport(options);
  process.stdout.write(`${JSON.stringify(formatResult(result), null, 2)}\n`);
} catch (errorValue) {
  const message = errorValue instanceof Error ? errorValue.message : String(errorValue);
  process.stderr.write(`${message}\n`);
  if (errorValue instanceof ConfigExportCliError) {
    if (errorValue.details.stdout !== undefined && errorValue.details.stdout.length > 0) {
      process.stderr.write(`Unity CLI stdout:\n${errorValue.details.stdout}\n`);
    }
    if (errorValue.details.stderr !== undefined && errorValue.details.stderr.length > 0) {
      process.stderr.write(`Unity CLI stderr:\n${errorValue.details.stderr}\n`);
    }
  }
  process.exitCode = errorValue instanceof CliUsageError ? 2 : 1;
}

function parseExportArguments(values: readonly string[]) {
  let projectPath: string | undefined;
  let moduleId: string | undefined;
  let outputDirectory: string | undefined;
  let unityCliPath: string | undefined;
  let outputExtension: string | undefined;
  const configPaths: string[] = [];
  const configIds: string[] = [];
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    const next = values[index + 1];
    switch (value) {
      case "--project":
        projectPath = requireOption(value, next);
        index += 1;
        break;
      case "--module":
        moduleId = requireOption(value, next);
        index += 1;
        break;
      case "--out":
        outputDirectory = requireOption(value, next);
        index += 1;
        break;
      case "--file":
        configPaths.push(requireOption(value, next));
        index += 1;
        break;
      case "--id":
        configIds.push(requireOption(value, next));
        index += 1;
        break;
      case "--unity-cli":
        unityCliPath = requireOption(value, next);
        index += 1;
        break;
      case "--extension":
        outputExtension = requireOption(value, next);
        index += 1;
        break;
      case "--help":
      case "-h":
        throw new CliUsageError("Usage: visualbridge export --project <path> --module <id> --out <directory> [--file <path>] [--id <id>]");
      default:
        throw new CliUsageError(`Unknown option '${value}'.`);
    }
  }
  if (projectPath === undefined || moduleId === undefined || outputDirectory === undefined) {
    throw new CliUsageError("--project, --module and --out are required.");
  }
  if (configPaths.length > 0 && configIds.length > 0) {
    throw new CliUsageError("--file and --id cannot be combined.");
  }
  return {
    projectPath,
    moduleId,
    outputDirectory,
    ...(outputExtension === undefined ? {} : { outputExtension }),
    ...(unityCliPath === undefined ? {} : { unityCliPath }),
    ...(configPaths.length === 0 ? {} : { configPaths }),
    ...(configIds.length === 0 ? {} : { configIds }),
  };
}

function formatResult(result: ConfigExportRunResult) {
  return {
    success: true,
    moduleId: result.request.moduleId,
    exportedCount: result.exportEnd.exportedCount,
    committedPaths: result.committedPaths,
    diagnostics: result.exportEnd.diagnostics,
  };
}

function requireOption(option: string, value: string | undefined): string {
  if (value === undefined || value.startsWith("--")) throw new CliUsageError(`${option} requires a value.`);
  return value;
}
