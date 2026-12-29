import { DocumentSession, type DocumentType } from "@visualbridge/domain-v2";
import { err, ok, type Result } from "@visualbridge/kernel-v2";
import type { DocumentBytes, DocumentRuntime, OpenDocumentCommand, SaveDocumentCommand } from "./ports.js";

export interface OpenDocumentFailure {
  readonly kind: "documentOpenFailed";
  readonly code: "sourceReadFailed" | "documentDecodeFailed";
  readonly message?: string;
  readonly issues?: readonly { readonly path: string; readonly message: string }[];
}

export interface SaveDocumentFailure {
  readonly kind: "documentSaveFailed";
  readonly code: "sourceWriteFailed" | "sourceConflict";
  readonly message?: string;
}

export class OpenDocumentHandler {
  public constructor(private readonly runtime: DocumentRuntime) {}

  public async execute(command: OpenDocumentCommand): Promise<Result<DocumentSession<unknown, unknown>, OpenDocumentFailure>> {
    const type = this.runtime.types.get(command.documentTypeId) as DocumentType<unknown, unknown>;
    let bytes: DocumentBytes;
    try {
      bytes = await this.runtime.reader.read({ projectId: command.projectId, sourcePath: command.sourcePath });
    } catch (error) {
      return err({ kind: "documentOpenFailed", code: "sourceReadFailed", message: error instanceof Error ? error.message : "Document source could not be read" });
    }
    const decoded = type.codec.decode({ sourcePath: bytes.sourcePath, text: bytes.text });
    if (!decoded.ok) return err({ kind: "documentOpenFailed", code: "documentDecodeFailed", issues: decoded.error });
    return ok(DocumentSession.open({
      type,
      documentId: command.documentId,
      sourcePath: bytes.sourcePath,
      baseHash: bytes.contentHash,
      document: decoded.value,
    }));
  }
}

export class SaveDocumentHandler {
  public constructor(private readonly runtime: DocumentRuntime) {}

  public async execute(command: SaveDocumentCommand): Promise<Result<{ readonly contentHash: import("@visualbridge/kernel-v2").ContentHash }, SaveDocumentFailure>> {
    const snapshot = command.session.snapshot;
    let written: { readonly contentHash: import("@visualbridge/kernel-v2").ContentHash };
    try {
      written = await this.runtime.writer.write({
        projectId: command.projectId,
        sourcePath: snapshot.sourcePath,
        expectedHash: snapshot.baseHash,
        text: command.session.encode(),
      });
    } catch (error) {
      const code = error instanceof Error && error.name === "SourceConflictError" ? "sourceConflict" : "sourceWriteFailed";
      return err({ kind: "documentSaveFailed", code, message: error instanceof Error ? error.message : "Document source could not be written" });
    }
    return ok(written);
  }
}
