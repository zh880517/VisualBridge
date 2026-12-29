import type { ProjectDefinition, DocumentSession, DocumentTypeRegistry } from "@visualbridge/domain-v2";
import type { ContentHash, DocumentId, DocumentTypeId, ProjectId, SourcePath } from "@visualbridge/kernel-v2";

export interface ProjectCatalog {
  readonly get: (projectId: ProjectId) => ProjectDefinition;
}

export interface DocumentBytes {
  readonly sourcePath: SourcePath;
  readonly contentHash: ContentHash;
  readonly text: string;
}

export interface DocumentSourceReader {
  readonly read: (input: { readonly projectId: ProjectId; readonly sourcePath: SourcePath }) => Promise<DocumentBytes>;
}

export interface DocumentSourceWriter {
  readonly write: (input: {
    readonly projectId: ProjectId;
    readonly sourcePath: SourcePath;
    readonly expectedHash: ContentHash;
    readonly text: string;
  }) => Promise<{ readonly contentHash: ContentHash }>;
}

export interface DocumentRuntime {
  readonly projects: ProjectCatalog;
  readonly types: DocumentTypeRegistry;
  readonly reader: DocumentSourceReader;
  readonly writer: DocumentSourceWriter;
}

export interface OpenDocumentCommand {
  readonly projectId: ProjectId;
  readonly documentId: DocumentId;
  readonly documentTypeId: DocumentTypeId;
  readonly sourcePath: SourcePath;
}

export interface SaveDocumentCommand {
  readonly projectId: ProjectId;
  readonly session: DocumentSession<unknown, unknown>;
}
