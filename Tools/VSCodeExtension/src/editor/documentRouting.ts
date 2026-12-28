import * as vscode from "vscode";
import { documentFacetFor } from "../modules/documentFacetRegistry";
import type { HostModuleRegistry } from "../modules/hostModuleRegistry";
import type { DocumentMatch, ProjectRegistry } from "../project/projectRegistry";
import { OPTIONAL_EDITOR_VIEW_TYPE, type DocumentEditorProvider } from "./documentEditorProvider";
import { SOURCES_EDITOR_VIEW_TYPE, type ModuleSourcesEditorProvider } from "../document/moduleSourcesEditorProvider";
import { assertDocumentRoute } from "./moduleEditorFacets";
import { hasElementTarget, isReferenceLocation, isTextPreview } from "./referenceLocation";

export async function openMatchedDocument(
  uri: vscode.Uri,
  match: DocumentMatch,
  modules: HostModuleRegistry,
): Promise<void> {
  await modules.ensureProject(match.project);
  return openResolvedDocument(uri, match, modules);
}

async function openResolvedDocument(
  uri: vscode.Uri,
  match: DocumentMatch,
  modules: HostModuleRegistry,
): Promise<void> {
  const editor = match.documentType.editor;
  const storage = modules.editorAvailability(match.project, editor).kind === "available"
    ? documentFacetFor(match.project, editor)?.facet.storage
    : undefined;
  // 没有已授权的模块时只能凭字节判断是否可预览；不确定则交给无文本解码的只读壳。
  const text = storage === "text" || (storage === undefined
    && await vscode.workspace.fs.readFile(uri).then(isTextPreview, () => false));
  await vscode.commands.executeCommand("vscode.openWith", uri, text ? OPTIONAL_EDITOR_VIEW_TYPE : SOURCES_EDITOR_VIEW_TYPE);
}

export async function revealReference(
  location: unknown,
  projects: ProjectRegistry,
  modules: HostModuleRegistry,
  text: DocumentEditorProvider,
  sources: ModuleSourcesEditorProvider,
): Promise<void> {
  if (!isReferenceLocation(location)) throw new Error("Invalid VisualBridge reference location.");
  const project = projects.projects.find((candidate) => candidate.definition.projectId === location.projectId);
  if (project === undefined) throw new Error(`VisualBridge Project '${location.projectId}' is not open.`);
  const uri = vscode.Uri.joinPath(project.rootUri, ...location.path.split("/"));
  const match = projects.resolveDocument(uri);
  if (match?.project.markerUri.toString() !== project.markerUri.toString()
    || match.documentType.id !== location.documentTypeId) {
    throw new Error("Reference location is outside its declared Project Document Type.");
  }
  await modules.ensureProject(project);
  assertDocumentRoute(projects, uri, match);
  if (!hasElementTarget(location) || modules.editorAvailability(project, match.documentType.editor).kind !== "available") {
    return openResolvedDocument(uri, match, modules);
  }
  const entry = documentFacetFor(project, match.documentType.editor);
  const target = entry?.registration.reveal?.readTarget(location);
  if (entry === undefined || target === undefined) {
    throw new Error(`Invalid reference location for editor '${match.documentType.editor}'.`);
  }
  const provider = entry.facet.storage === "sources" ? sources : text;
  await provider.revealTarget(uri, target, entry.generation);
}
