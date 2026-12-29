import type { DocumentSnapshot } from "@visualbridge/domain-v2";
import { createEditorViewModel, type EditorIntent, type EditorViewModel } from "@visualbridge/ui-v2";
import type { TableDocument, TableOperation } from "./index.js";

export const presentTableEditor = (input: { readonly epoch: number; readonly snapshot: DocumentSnapshot<TableDocument>; readonly dirty: boolean }): EditorViewModel<TableDocument> => createEditorViewModel({ epoch: input.epoch, document: input.snapshot, dirty: input.dirty, diagnostics: [] });
export const tableEditorIntent = (operation: TableOperation): EditorIntent<TableOperation> => ({ kind: "applyOperation", operation });
