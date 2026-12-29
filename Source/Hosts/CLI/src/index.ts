import {
  OpenDocumentHandler,
  SaveDocumentHandler,
  type DocumentRuntime,
  type OpenDocumentCommand,
  type SaveDocumentCommand,
} from "@visualbridge/application-v2";
import {
  parseDocumentId,
  parseDocumentTypeId,
  parseProjectId,
  parseSourcePath,
  type DocumentId,
  type DocumentTypeId,
  type ProjectId,
  type SourcePath,
} from "@visualbridge/kernel-v2";
import { err, ok, type Result } from "@visualbridge/kernel-v2";

export interface CliRuntime {
  readonly document: DocumentRuntime;
  readonly open: OpenDocumentHandler;
  readonly save: SaveDocumentHandler;
}

export const createCliRuntime = (document: DocumentRuntime): CliRuntime => Object.freeze({
  document,
  open: new OpenDocumentHandler(document),
  save: new SaveDocumentHandler(document),
});

export type CliCommand =
  | {
    readonly kind: "openDocument";
    readonly projectId: ProjectId;
    readonly documentId: DocumentId;
    readonly documentTypeId: DocumentTypeId;
    readonly sourcePath: SourcePath;
  }
  | {
    readonly kind: "saveDocument";
    readonly projectId: ProjectId;
    readonly session: SaveDocumentCommand["session"];
  };

export interface CliCommandError {
  readonly kind: "cliCommandRejected";
  readonly code: "invalidCommand" | "unknownCommand";
  readonly message: string;
}

export type CliCommandResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: CliCommandError | { readonly kind: string; readonly code: string; readonly message?: string; readonly issues?: readonly unknown[] } };

export const decodeCliOpenCommand = (input: {
  readonly projectId: string;
  readonly documentId: string;
  readonly documentTypeId: string;
  readonly sourcePath: string;
}): Result<CliCommand, CliCommandError> => {
  const projectId = parseProjectId(input.projectId);
  const documentId = parseDocumentId(input.documentId);
  const documentTypeId = parseDocumentTypeId(input.documentTypeId);
  const sourcePath = parseSourcePath(input.sourcePath);
  if (!projectId.ok) return err({ kind: "cliCommandRejected", code: "invalidCommand", message: projectId.error.message });
  if (!documentId.ok) return err({ kind: "cliCommandRejected", code: "invalidCommand", message: documentId.error.message });
  if (!documentTypeId.ok) return err({ kind: "cliCommandRejected", code: "invalidCommand", message: documentTypeId.error.message });
  if (!sourcePath.ok) return err({ kind: "cliCommandRejected", code: "invalidCommand", message: sourcePath.error.message });
  return ok({ kind: "openDocument", projectId: projectId.value, documentId: documentId.value, documentTypeId: documentTypeId.value, sourcePath: sourcePath.value });
};

export const createCliCommandRouter = (runtime: CliRuntime) => ({
  async execute(command: CliCommand): Promise<CliCommandResult> {
    if (command.kind === "openDocument") return runtime.open.execute(command as OpenDocumentCommand);
    return runtime.save.execute(command as SaveDocumentCommand);
  },

  async executeInput(input: unknown): Promise<CliCommandResult> {
    if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, error: { kind: "cliCommandRejected", code: "invalidCommand", message: "CLI command must be an object" } };
    const record = input as Record<string, unknown>;
    if (record.kind !== "openDocument") return { ok: false, error: { kind: "cliCommandRejected", code: "unknownCommand", message: "CLI command kind is not registered" } };
    if (typeof record.projectId !== "string" || typeof record.documentId !== "string" || typeof record.documentTypeId !== "string" || typeof record.sourcePath !== "string") return { ok: false, error: { kind: "cliCommandRejected", code: "invalidCommand", message: "openDocument requires projectId, documentId, documentTypeId and sourcePath" } };
    const decoded = decodeCliOpenCommand({ projectId: record.projectId, documentId: record.documentId, documentTypeId: record.documentTypeId, sourcePath: record.sourcePath });
    if (!decoded.ok) return decoded;
    return this.execute(decoded.value);
  },
});

export * from "./process.js";
export * from "./v2-runtime.js";
