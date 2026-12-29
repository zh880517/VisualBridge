import type { EditorIntent, EditorViewModel } from "./index.js";

export interface EditorShellViewModel<TDocument> {
  readonly title: string;
  readonly editor: string;
  readonly view: EditorViewModel<TDocument>;
  readonly actions: readonly ("save" | "reload" | "resolveConflict")[];
}

export const createEditorShell = <TDocument>(input: {
  readonly title: string;
  readonly editor: string;
  readonly view: EditorViewModel<TDocument>;
}): EditorShellViewModel<TDocument> => Object.freeze({
  title: input.title,
  editor: input.editor,
  view: input.view,
  actions: Object.freeze(input.view.conflict === "externalChange" ? ["save", "reload", "resolveConflict"] as const : ["save", "reload"] as const),
});

export const shellIntent = <TOperation>(intent: EditorIntent<TOperation>): EditorIntent<TOperation> => intent;
