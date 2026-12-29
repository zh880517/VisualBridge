import type { DocumentSnapshot } from "@visualbridge/domain-v2";
import { createEditorViewModel, type EditorIntent, type EditorViewModel } from "@visualbridge/ui-v2";
import type { EntityDocument, EntityOperation } from "./index.js";

export const presentEntityEditor = (input: { readonly epoch: number; readonly snapshot: DocumentSnapshot<EntityDocument>; readonly dirty: boolean }): EditorViewModel<EntityDocument> => createEditorViewModel({ epoch: input.epoch, document: input.snapshot, dirty: input.dirty, diagnostics: [] });
export const entityEditorIntent = (operation: EntityOperation): EditorIntent<EntityOperation> => ({ kind: "applyOperation", operation });
