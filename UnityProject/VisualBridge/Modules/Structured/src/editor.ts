import type { DocumentSnapshot } from "@visualbridge/domain";
import { createEditorViewModel, type EditorIntent, type EditorViewModel } from "@visualbridge/ui";
import type { StructuredDocument, StructuredOperation } from "./index.js";

export const presentStructuredEditor = (input: { readonly epoch: number; readonly snapshot: DocumentSnapshot<StructuredDocument>; readonly dirty: boolean }): EditorViewModel<StructuredDocument> => createEditorViewModel({ epoch: input.epoch, document: input.snapshot, dirty: input.dirty, diagnostics: [] });
export const structuredEditorIntent = (operation: StructuredOperation): EditorIntent<StructuredOperation> => ({ kind: "applyOperation", operation });
