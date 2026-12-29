import type { DocumentSession } from "@visualbridge/domain-v2";
import { err, ok, type Result } from "@visualbridge/kernel-v2";
import { createEditorViewModel, type EditorIntent, type EditorViewModel } from "@visualbridge/ui-v2";
import type { SaveDocumentHandler, SaveDocumentCommand } from "@visualbridge/application-v2";

export interface EditorSession<TDocument, TOperation> {
  readonly epoch: number;
  readonly session: DocumentSession<TDocument, TOperation>;
  readonly dirty: boolean;
}

export const presentEditorSession = <TDocument, TOperation>(input: EditorSession<TDocument, TOperation>): EditorViewModel<TDocument> => createEditorViewModel({
  epoch: input.epoch,
  document: input.session.snapshot,
  dirty: input.dirty,
  diagnostics: [],
});

export const mapEditorIntent = <TOperation>(intent: EditorIntent<TOperation>): EditorIntent<TOperation> => intent;

export type WorkspaceTrust = "trusted" | "restricted";

export interface EditorMessage<TOperation> {
  readonly epoch: number;
  readonly intent: EditorIntent<TOperation>;
}

export interface EditorDispatchFailure {
  readonly kind: "editorDispatchRejected";
  readonly code: "staleWebviewEpoch" | "restrictedWorkspace" | "operationRejected" | "saveFailed" | "reloadFailed";
  readonly message: string;
}

export interface EditorDispatchResult<TDocument, TOperation> {
  readonly session: EditorSession<TDocument, TOperation>;
  readonly result: "applied" | "saved" | "reloaded" | "cancelled";
}

export interface EditorSessionControllerOptions<TDocument, TOperation> {
  readonly session: EditorSession<TDocument, TOperation>;
  readonly trust: WorkspaceTrust;
  readonly save: SaveDocumentHandler;
  readonly overwrite: EditorOverwritePort;
  readonly projectId: import("@visualbridge/kernel-v2").ProjectId;
  readonly reload: () => Promise<EditorSession<TDocument, TOperation>>;
}

export interface EditorOverwritePort {
  readonly execute: (command: SaveDocumentCommand) => Promise<Result<{ readonly contentHash: import("@visualbridge/kernel-v2").ContentHash }, { readonly code: string; readonly message?: string }>>;
}

export class EditorSessionController<TDocument, TOperation> {
  private current: EditorSession<TDocument, TOperation>;
  private readonly trust: WorkspaceTrust;
  private readonly saveHandler: SaveDocumentHandler;
  private readonly overwriteHandler: EditorOverwritePort;
  private readonly projectId: import("@visualbridge/kernel-v2").ProjectId;
  private readonly reloadSession: () => Promise<EditorSession<TDocument, TOperation>>;

  public constructor(options: EditorSessionControllerOptions<TDocument, TOperation>) {
    this.current = options.session;
    this.trust = options.trust;
    this.saveHandler = options.save;
    this.overwriteHandler = options.overwrite;
    this.projectId = options.projectId;
    this.reloadSession = options.reload;
  }

  public get view(): EditorViewModel<TDocument> {
    return presentEditorSession(this.current);
  }

  public async dispatch(message: EditorMessage<TOperation>): Promise<Result<EditorDispatchResult<TDocument, TOperation>, EditorDispatchFailure>> {
    if (message.epoch !== this.current.epoch) return err({ kind: "editorDispatchRejected", code: "staleWebviewEpoch", message: "The Webview epoch does not match the active editor session" });
    if (this.trust === "restricted" && message.intent.kind !== "reload") return err({ kind: "editorDispatchRejected", code: "restrictedWorkspace", message: "Editing is disabled in a restricted workspace" });
    if (message.intent.kind === "reload") {
      try {
        this.current = await this.reloadSession();
      } catch (error) {
        return err({ kind: "editorDispatchRejected", code: "reloadFailed", message: error instanceof Error ? error.message : "Document could not be reloaded" });
      }
      return ok({ session: this.current, result: "reloaded" });
    }
    if (message.intent.kind === "save") {
      const saved = await this.saveHandler.execute({ projectId: this.projectId, session: this.current.session as unknown as SaveDocumentCommand["session"] });
      if (!saved.ok) return err({ kind: "editorDispatchRejected", code: "saveFailed", message: saved.error.message ?? saved.error.code });
      this.current = { ...this.current, dirty: false };
      return ok({ session: this.current, result: "saved" });
    }
    if (message.intent.kind === "resolveConflict") {
      if (message.intent.choice === "cancel") return ok({ session: this.current, result: "cancelled" });
      if (message.intent.choice === "refresh") {
        try {
          this.current = await this.reloadSession();
        } catch (error) {
          return err({ kind: "editorDispatchRejected", code: "reloadFailed", message: error instanceof Error ? error.message : "Document could not be reloaded" });
        }
        return ok({ session: this.current, result: "reloaded" });
      }
      const saved = await this.overwriteHandler.execute({ projectId: this.projectId, session: this.current.session as unknown as SaveDocumentCommand["session"] });
      if (!saved.ok) return err({ kind: "editorDispatchRejected", code: "saveFailed", message: saved.error.message ?? saved.error.code });
      this.current = { ...this.current, dirty: false };
      return ok({ session: this.current, result: "saved" });
    }
    const applied = this.current.session.apply(message.intent.operation);
    if (!applied.ok) return err({ kind: "editorDispatchRejected", code: "operationRejected", message: applied.error.message });
    this.current = { epoch: this.current.epoch, session: applied.value, dirty: true };
    return ok({ session: this.current, result: "applied" });
  }
}

export * from "./editor-routing.js";
export * from "./webview-epoch.js";
