/**
 * 三产物构建使用的唯一公共运行时 facade。
 *
 * 模块和 MCP 入口只从这里引用共享契约。Builder 将该包 externalize 到同目录的
 * shared.js，避免每个领域产物重复内联 Contracts、Kernel、Domain、Form 或 MCP 类型。
 */
export * from "@visualbridge/contracts";
export * from "@visualbridge/kernel";
export * from "@visualbridge/domain";
export * from "@visualbridge/form-module";
export {
  McpToolRegistry,
  type JsonSchema,
  type McpToolDescriptor,
  type McpToolFacet,
  type McpToolContext,
  type McpToolDefinition,
  type McpToolProvider,
  type McpArtifactWriter,
  type ModuleExportInput,
  type ModuleExportDiagnostic,
  type ModuleExportResult,
  type ModuleExportSerializer,
  type ModuleExportConfig,
  type McpToolResponse,
  type McpToolError,
  type McpToolStatus,
} from "@visualbridge/mcp-sdk";

export const MODULE_RUNTIME_API_VERSION = 1 as const;
export const MODULE_RUNTIME_PACKAGE = "@visualbridge/module-runtime" as const;

export * from "./mcp.js";
