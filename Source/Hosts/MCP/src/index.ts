import type { ContentHash, ProjectId, SourcePath } from "@visualbridge/kernel-v2";
import type { OpenDocumentHandler, SaveDocumentHandler } from "@visualbridge/application-v2";

export type McpToolName = "openDocument" | "saveDocument";

export interface McpToolRequest {
  readonly name: McpToolName;
  readonly projectId: ProjectId;
  readonly path: SourcePath;
  readonly baseHash?: ContentHash;
}

export interface McpApplicationPorts {
  readonly openDocument: OpenDocumentHandler;
  readonly saveDocument: SaveDocumentHandler;
}

export const mcpToolNames: readonly McpToolName[] = ["openDocument", "saveDocument"];
