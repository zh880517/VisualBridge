export type JsonPrimitive = null | boolean | number | string;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

export const mcpToolNames = [
  "visualbridge_project",
  "visualbridge_catalog",
  "visualbridge_document",
  "visualbridge_apply_operations",
  "visualbridge_references",
  "visualbridge_refactor_reference",
  "visualbridge_document_lifecycle",
  "visualbridge_runtime",
] as const;

export type McpToolName = typeof mcpToolNames[number];

export interface McpToolRequest {
  readonly name: McpToolName;
  readonly input: JsonObject;
}

export interface McpToolError {
  readonly code: string;
  readonly message: string;
  readonly details?: JsonObject;
}

export type McpToolStatus = "ok" | "preview" | "applied" | "unchanged" | "invalid" | "blocked" | "conflict" | "error";

export type McpToolResponse =
  | { readonly contractVersion: 2; readonly status: Exclude<McpToolStatus, "error">; readonly data: JsonObject }
  | { readonly contractVersion: 2; readonly status: "error"; readonly error: McpToolError };

export interface McpToolHandler {
  readonly execute: (input: JsonObject) => Promise<McpToolResponse>;
}

export type McpApplicationPorts = Readonly<Record<McpToolName, McpToolHandler>>;

const isToolName = (value: string): value is McpToolName => (mcpToolNames as readonly string[]).includes(value);

export const decodeMcpToolRequest = (input: unknown): McpToolRequest => {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error("MCP request must be an object");
  const record = input as Record<string, unknown>;
  if (typeof record.name !== "string" || !isToolName(record.name)) throw new Error("MCP request name is not a registered tool");
  if (typeof record.input !== "object" || record.input === null || Array.isArray(record.input)) throw new Error("MCP request input must be an object");
  return { name: record.name, input: record.input as JsonObject };
};

export class McpToolRouter {
  public constructor(private readonly ports: McpApplicationPorts) {}

  public async execute(input: unknown): Promise<McpToolResponse> {
    try {
      const request = decodeMcpToolRequest(input);
      return await this.ports[request.name].execute(request.input);
    } catch (error) {
      return {
        contractVersion: 2,
        status: "error",
        error: {
          code: "invalidRequest",
          message: error instanceof Error ? error.message : "MCP request is invalid",
        },
      };
    }
  }
}
