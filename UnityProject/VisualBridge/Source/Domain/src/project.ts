import type { DocumentTypeId, ProjectId, SourcePath } from "@visualbridge/kernel";

export const PROJECT_FILE_NAME = "VisualBridge.vbproject";

/** Project artifact hash in the on-disk contract, for example sha256:<64 lowercase hex>. */
export type ArtifactHash = `sha256:${string}` & { readonly __artifactHash: unique symbol };

export interface ProjectArtifact {
  readonly entry: SourcePath;
  readonly hash: ArtifactHash;
}

export interface ProjectArtifacts {
  readonly shared: ProjectArtifact;
  readonly modules: ProjectArtifact;
  readonly mcp: ProjectArtifact;
}

export interface TypeMetadataReference {
  readonly namespace: string;
  readonly path: SourcePath;
}

export interface ModuleExport {
  readonly formatId: string;
  readonly outputRoot: SourcePath;
  readonly extension: string;
}

export interface ModuleDefinition {
  readonly id: string;
  readonly typeMetadata: readonly TypeMetadataReference[];
  readonly export: ModuleExport;
  readonly options?: Readonly<Record<string, unknown>>;
}

export interface DocumentTypeDefinition {
  readonly id: DocumentTypeId;
  readonly editor: string;
  readonly include: readonly string[];
  readonly exclude: readonly string[];
  readonly catalogs: readonly SourcePath[];
}

export interface ProviderCapabilities {
  readonly reference?: { readonly kinds: readonly string[] };
  readonly validator?: { readonly documentTypes: readonly DocumentTypeId[] };
}

export interface ProviderDefinition {
  readonly id: string;
  readonly entry: SourcePath;
  readonly args: readonly string[];
  readonly capabilities: ProviderCapabilities;
}

export interface ProjectDefinition {
  readonly projectId: ProjectId;
  readonly externRoot: SourcePath;
  readonly artifacts: ProjectArtifacts;
  readonly typeMetadata: readonly TypeMetadataReference[];
  readonly documentRoots: readonly SourcePath[];
  readonly modules: readonly ModuleDefinition[];
  readonly documentTypes: readonly DocumentTypeDefinition[];
  readonly providers: readonly ProviderDefinition[];
}

export interface ProjectFileIssue {
  readonly code?: string;
  readonly path: string;
  readonly message: string;
}

export type ProjectFileParseResult =
  | { readonly success: true; readonly value: ProjectDefinition }
  | { readonly success: false; readonly issues: readonly ProjectFileIssue[] };

export function isWithinDocumentRoots(project: ProjectDefinition, relativePath: SourcePath): boolean {
  return project.documentRoots.some((root) => root === "." || relativePath === root || relativePath.startsWith(`${root}/`));
}

export function documentTypesForPath(
  project: ProjectDefinition,
  relativePath: SourcePath,
  matchesGlob: (pattern: string, value: string) => boolean,
): readonly DocumentTypeDefinition[] {
  if (!isWithinDocumentRoots(project, relativePath)) return [];
  return project.documentTypes.filter((definition) =>
    definition.include.some((pattern) => matchesGlob(pattern, relativePath))
    && !definition.exclude.some((pattern) => matchesGlob(pattern, relativePath)),
  );
}
