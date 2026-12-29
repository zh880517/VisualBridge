import type { DocumentSession } from "@visualbridge/domain-v2";
import { createEditorViewModel, type EditorIntent, type EditorViewModel } from "@visualbridge/ui-v2";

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
