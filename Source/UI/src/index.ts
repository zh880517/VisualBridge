import type { DocumentSnapshot } from "@visualbridge/domain-v2";

export interface EditorDiagnosticView {
  readonly code: string;
  readonly message: string;
  readonly severity: "error" | "warning" | "info";
}

export interface EditorViewModel<TDocument> {
  readonly epoch: number;
  readonly document: DocumentSnapshot<TDocument>;
  readonly dirty: boolean;
  readonly diagnostics: readonly EditorDiagnosticView[];
  readonly conflict: "none" | "externalChange";
}

export type EditorIntent<TOperation> =
  | { readonly kind: "applyOperation"; readonly operation: TOperation }
  | { readonly kind: "save" }
  | { readonly kind: "reload" }
  | { readonly kind: "resolveConflict"; readonly choice: "overwrite" | "refresh" | "cancel" };

export const createEditorViewModel = <TDocument>(input: {
  readonly epoch: number;
  readonly document: DocumentSnapshot<TDocument>;
  readonly dirty: boolean;
  readonly diagnostics: readonly EditorDiagnosticView[];
  readonly conflict?: "none" | "externalChange";
}): EditorViewModel<TDocument> => Object.freeze({
  epoch: input.epoch,
  document: input.document,
  dirty: input.dirty,
  diagnostics: Object.freeze([...input.diagnostics]),
  conflict: input.conflict ?? "none",
});
