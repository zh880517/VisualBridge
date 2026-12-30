import type { DocumentSnapshot } from "@visualbridge/domain";
import { createEditorViewModel, type EditorIntent, type EditorViewModel } from "@visualbridge/ui";
import type { GraphDocument } from "./model.js";
import type { GraphOperation } from "./operations.js";

export const presentGraphEditor = (input: { readonly epoch: number; readonly snapshot: DocumentSnapshot<GraphDocument>; readonly dirty: boolean }): EditorViewModel<GraphDocument> => createEditorViewModel({ epoch: input.epoch, document: input.snapshot, dirty: input.dirty, diagnostics: [] });
export const graphEditorIntent = (operation: GraphOperation): EditorIntent<GraphOperation> => ({ kind: "applyOperation", operation });
