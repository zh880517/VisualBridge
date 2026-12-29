export interface EditorRoute {
  readonly projectKey: string;
  readonly documentTypeId: string;
  readonly editor: string;
  readonly definitionFingerprint: string;
}

export interface EditorRouteInput {
  readonly projectKey: string;
  readonly documentTypeId: string;
  readonly editor: string;
  readonly definition: unknown;
}

export const editorRoute = (input: EditorRouteInput): EditorRoute => Object.freeze({
  projectKey: input.projectKey,
  documentTypeId: input.documentTypeId,
  editor: input.editor,
  definitionFingerprint: stableFingerprint(input.definition),
});

export const isCurrentEditorRoute = (expected: EditorRoute, current: EditorRoute): boolean => (
  expected.projectKey === current.projectKey
  && expected.documentTypeId === current.documentTypeId
  && expected.editor === current.editor
  && expected.definitionFingerprint === current.definitionFingerprint
);

export const assertCurrentEditorRoute = (expected: EditorRoute, current: EditorRoute): void => {
  if (!isCurrentEditorRoute(expected, current)) throw new Error("工程或文档归属已经变化，请重新打开文档。");
};

const stableFingerprint = (value: unknown): string => {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableFingerprint).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableFingerprint(entry)}`);
  return `{${entries.join(",")}}`;
};
