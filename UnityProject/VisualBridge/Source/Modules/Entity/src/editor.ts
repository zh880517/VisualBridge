import type { DocumentSnapshot } from "@visualbridge/domain";
import { createEditorViewModel, type EditorIntent, type EditorViewModel } from "@visualbridge/ui";
import type { EntityDocument, EntityOperation } from "./index.js";

export const presentEntityEditor = (input: { readonly epoch: number; readonly snapshot: DocumentSnapshot<EntityDocument>; readonly dirty: boolean }): EditorViewModel<EntityDocument> => createEditorViewModel({ epoch: input.epoch, document: input.snapshot, dirty: input.dirty, diagnostics: [] });
export const entityEditorIntent = (operation: EntityOperation): EditorIntent<EntityOperation> => ({ kind: "applyOperation", operation });
