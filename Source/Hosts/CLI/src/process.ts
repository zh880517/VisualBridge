import type { McpApplicationPorts } from "@visualbridge/mcp-host-v2";
import { serveMcpStdio } from "@visualbridge/mcp-host-v2/stdio";

export interface CliExportRequest {
  readonly projectFilePath: string;
  readonly moduleId: string;
  readonly formatId?: string;
  readonly files?: readonly string[];
  readonly ids?: readonly string[];
  readonly options?: Readonly<Record<string, unknown>>;
}

export interface CliExportResult {
  readonly success: true;
  readonly moduleId: string;
  readonly formatId: string;
  readonly artifacts: readonly { readonly path: string; readonly hash: string }[];
  readonly diagnostics: readonly unknown[];
}

export interface CliProcessPorts {
  readonly exportModule: (request: CliExportRequest) => Promise<CliExportResult>;
  readonly mcp: McpApplicationPorts;
}

export class CliUsageError extends Error {
  public override readonly name = "CliUsageError";
}

export async function runCliProcess(argv: readonly string[], ports: CliProcessPorts): Promise<void> {
  const [command, ...arguments_] = argv;
  if (command === "mcp") {
    await serveMcpStdio(ports.mcp);
    return;
  }
  if (command !== "export") throw new CliUsageError("Usage: visualbridge export --project <path> --module <id> [--format <formatId>] [--file <path>] [--id <id>]\nUsage: visualbridge mcp");
  const request = parseExportArguments(arguments_);
  const result = await ports.exportModule(request);
  process.stdout.write(`${JSON.stringify(result, undefined, 2)}\n`);
}

export function parseExportArguments(values: readonly string[]): CliExportRequest {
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
      case "-h": throw new CliUsageError("Usage: visualbridge export --project <path> --module <id> [--format <formatId>] [--file <path>] [--id <id>]");
      default: throw new CliUsageError(`Unknown option '${value}'.`);
    }
  }
  if (projectFilePath === undefined || moduleId === undefined) throw new CliUsageError("--project and --module are required.");
  if (files.length > 0 && ids.length > 0) throw new CliUsageError("--file and --id cannot be combined.");
  return {
    projectFilePath,
    moduleId,
    ...(formatId === undefined ? {} : { formatId }),
    ...(files.length === 0 ? {} : { files }),
    ...(ids.length === 0 ? {} : { ids }),
    ...(options === undefined ? {} : { options }),
  };
}

function requireOption(option: string, value: string | undefined): string {
  if (value === undefined || value.startsWith("--")) throw new CliUsageError(`${option} requires a value.`);
  return value;
}
