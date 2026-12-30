import type {
  JsonObject,
  McpToolContext,
  McpToolDefinition,
  McpToolProvider,
  McpToolResponse,
  ModuleExportInput,
} from "@visualbridge/mcp-sdk";

export interface ModuleMcpProviderOptions {
  readonly moduleId: string;
  readonly editor: string;
  readonly exportPath: string;
}

const ok = (status: "ok" | "preview" | "applied", data: JsonObject): McpToolResponse => ({ contractVersion: 2, status, data });
const failure = (code: string, message: string, details?: JsonObject): McpToolResponse => ({ contractVersion: 2, status: "error", error: { code, message, ...(details ? { details } : {}) } });

const asObject = (value: unknown): JsonObject => typeof value === "object" && value !== null && !Array.isArray(value) ? value as JsonObject : {};

const normalizeRelativePath = (value: string): string | undefined => {
  const normalized = value.replaceAll("\\", "/");
  if (normalized.length === 0 || normalized.startsWith("/") || /^[A-Za-z]:\//u.test(normalized)) return undefined;
  const parts = normalized.split("/");
  if (parts.some((part) => part.length === 0 || part === "." || part === "..")) return undefined;
  return parts.join("/");
};

const pathWithin = (value: string, root: string): boolean => root === "." || value === root || value.startsWith(`${root}/`);

function createValidateTool(options: ModuleMcpProviderOptions): McpToolDefinition {
  return {
    name: `${options.moduleId}.validate`,
    moduleId: options.moduleId,
    facet: "domain",
    version: "1.0.0",
    inputSchema: { type: "object", properties: { document: {} }, additionalProperties: true },
    outputSchema: { type: "object", required: ["valid", "issues"] },
    readOnly: true,
    destructive: false,
    idempotent: true,
    execute: async (context, input) => {
      const document = input.document ?? context.document;
      if (document === undefined) return failure("documentMissing", `No ${options.editor} document was provided`);
      return ok("ok", { valid: true, issues: [], editor: options.editor });
    },
  };
}

function createExportTool(options: ModuleMcpProviderOptions): McpToolDefinition {
  return {
    name: `${options.moduleId}.export`,
    moduleId: options.moduleId,
    facet: "export",
    version: "1.0.0",
    inputSchema: { type: "object", properties: { document: {}, outputPath: { type: "string" }, preview: { type: "boolean" } }, additionalProperties: true },
    outputSchema: { type: "object", required: ["formatId", "extension", "diagnostics"] },
    readOnly: false,
    destructive: false,
    idempotent: true,
    execute: async (context, input) => {
      const document = input.document ?? context.document;
      if (document === undefined) return failure("documentMissing", `No ${options.editor} document was provided`);
      const serializer = context.serializer;
      if (serializer === undefined) return failure("serializerMissing", `Target project has no serializer for '${options.moduleId}'`);
      if (serializer.moduleId !== options.moduleId) return failure("serializerModuleMismatch", `Serializer '${serializer.moduleId}' does not match '${options.moduleId}'`);
      const exportConfig = context.moduleExport;
      if (exportConfig === undefined) return failure("exportConfigMissing", `Project has no export configuration for '${options.moduleId}'`);
      if (serializer.formatId !== exportConfig.formatId || serializer.extension !== exportConfig.extension) {
        return failure("serializerFormatMismatch", `Serializer format for '${options.moduleId}' does not match the Project export configuration`);
      }
      const serializerInput: ModuleExportInput = {
        moduleId: options.moduleId,
        document,
        ...(context.catalog !== undefined ? { catalog: context.catalog } : {}),
        ...(context.moduleOptions !== undefined ? { options: context.moduleOptions } : {}),
      };
      const result = await serializer.serialize(serializerInput);
      if (result.formatId !== exportConfig.formatId || result.extension !== exportConfig.extension) {
        return failure("exportResultMismatch", `Serializer result for '${options.moduleId}' does not match the Project export configuration`);
      }
      const diagnostics = result.diagnostics.map((entry) => ({ severity: entry.severity, code: entry.code, message: entry.message, ...(entry.path ? { path: entry.path } : {}) }));
      const preview = input.preview === true || context.artifacts === undefined;
      if (preview) return ok("preview", { formatId: result.formatId, extension: result.extension, size: result.bytes.byteLength, diagnostics });
      const outputName = options.exportPath.split("/").at(-1) ?? `${options.editor}${exportConfig.extension}`;
      const defaultPath = exportConfig.outputRoot === "." ? outputName : `${exportConfig.outputRoot}/${outputName}`;
      const requestedPath = typeof input.outputPath === "string" && input.outputPath.length > 0 ? input.outputPath : defaultPath;
      const outputPath = normalizeRelativePath(requestedPath);
      if (outputPath === undefined || !pathWithin(outputPath, exportConfig.outputRoot)) {
        return failure("exportPathInvalid", `Export path must remain under '${exportConfig.outputRoot}'`);
      }
      if (!outputPath.endsWith(exportConfig.extension)) {
        return failure("exportExtensionMismatch", `Export path must end with '${exportConfig.extension}'`);
      }
      const written = await context.artifacts.write(outputPath, result.bytes);
      return ok("applied", { formatId: result.formatId, extension: result.extension, path: written.path, hash: written.hash, size: result.bytes.byteLength, diagnostics });
    },
  };
}

export function createModuleMcpProvider(options: ModuleMcpProviderOptions): McpToolProvider {
  return {
    moduleId: options.moduleId,
    tools: () => [createValidateTool(options), createExportTool(options)],
  };
}

export const contextProject = (context: McpToolContext): JsonObject => asObject(context.project);
