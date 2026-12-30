export type JsonPrimitive = null | boolean | number | string;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | { readonly [key: string]: JsonValue };
export type JsonObject = { readonly [key: string]: JsonValue };

export type JsonSchema = JsonObject;

export type McpToolFacet = "host" | "domain" | "export";

/** MCP 工具的可审计描述。领域模块和宿主都通过此描述注册工具。 */
export interface McpToolDescriptor {
  readonly name: string;
  readonly moduleId?: string;
  readonly facet: McpToolFacet;
  readonly version: string;
  readonly inputSchema: JsonSchema;
  readonly outputSchema: JsonSchema;
  readonly readOnly: boolean;
  readonly destructive: boolean;
  readonly idempotent: boolean;
}

export interface ModuleExportInput {
  readonly moduleId: string;
  readonly document: unknown;
  readonly catalog?: unknown;
  readonly options?: JsonObject;
}

export interface ModuleExportDiagnostic {
  readonly severity: "info" | "warning" | "error";
  readonly code: string;
  readonly message: string;
  readonly path?: string;
}

export interface ModuleExportResult {
  readonly formatId: string;
  readonly extension: string;
  readonly bytes: Uint8Array;
  readonly diagnostics: readonly ModuleExportDiagnostic[];
}

/** 目标工程必须为每个声明导出的模块注入的序列化器。 */
export interface ModuleExportSerializer {
  readonly moduleId: string;
  readonly version: string;
  readonly formatId: string;
  readonly extension: string;
  readonly serialize: (input: ModuleExportInput) => Promise<ModuleExportResult> | ModuleExportResult;
}

export interface McpArtifactWriter {
  readonly write: (relativePath: string, bytes: Uint8Array) => Promise<{ readonly path: string; readonly hash: string }>;
}

/** Project File 为当前模块声明的导出约束，outputRoot 已规范化为工程根相对路径。 */
export interface ModuleExportConfig {
  readonly formatId: string;
  readonly outputRoot: string;
  readonly extension: string;
}

/** 宿主注入的无环境领域上下文，模块工具不得直接访问文件系统或宿主 API。 */
export interface McpToolContext {
  readonly projectId: string;
  readonly project: JsonObject;
  readonly moduleId?: string;
  readonly moduleOptions?: JsonObject;
  readonly document?: unknown;
  readonly catalog?: unknown;
  readonly serializer?: ModuleExportSerializer;
  readonly moduleExport?: ModuleExportConfig;
  readonly artifacts?: McpArtifactWriter;
}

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

export interface McpToolDefinition extends McpToolDescriptor {
  readonly execute: (context: McpToolContext, input: JsonObject) => Promise<McpToolResponse>;
}

export interface McpToolProvider {
  readonly moduleId?: string;
  readonly tools: () => readonly McpToolDefinition[];
}

/** 确定性动态工具注册表，重复工具名在注册时直接失败。 */
export class McpToolRegistry {
  private readonly definitions = new Map<string, McpToolDefinition>();
  private frozen = false;

  public register(provider: McpToolProvider): void {
    if (this.frozen) throw new Error("MCP tool registry is frozen");
    const tools = [...provider.tools()].sort((left, right) => left.name.localeCompare(right.name));
    for (const tool of tools) {
      if (tool.moduleId !== provider.moduleId) throw new Error(`MCP tool '${tool.name}' has a mismatched module id`);
      if (this.definitions.has(tool.name)) throw new Error(`MCP tool '${tool.name}' is already registered`);
      if (!/^visualbridge\.[a-z0-9][a-z0-9._-]*$/u.test(tool.name)) throw new Error(`MCP tool '${tool.name}' has an invalid name`);
      this.definitions.set(tool.name, tool);
    }
  }

  public freeze(): void {
    this.frozen = true;
  }

  public get(name: string): McpToolDefinition {
    const definition = this.definitions.get(name);
    if (definition === undefined) throw new Error(`MCP tool '${name}' is not registered`);
    return definition;
  }

  public list(): readonly McpToolDefinition[] {
    return [...this.definitions.values()].sort((left, right) => left.name.localeCompare(right.name));
  }

  public async execute(name: string, context: McpToolContext, input: JsonObject): Promise<McpToolResponse> {
    return this.get(name).execute(context, input);
  }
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
