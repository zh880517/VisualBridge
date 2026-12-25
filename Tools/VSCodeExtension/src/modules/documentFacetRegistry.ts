import type { ModuleRegistration } from "@visualbridge/module-sdk";
import type { ProjectModuleRegistry } from "@visualbridge/node-host";
import type { DocumentFacet, DocumentTypeDefinition } from "@visualbridge/core";
import type {
  CatalogFacet,
  CatalogRegistryLoadResult,
  CatalogWithSource,
} from "../catalog/catalogRegistryLoader";
import type { ModuleCreateFacet } from "../editor/moduleEditorFacets";
import type { ProjectContext } from "../project/projectRegistry";

/** 一个 editor 的宿主侧面：语义/引用 facet + Catalog facet + 创建 facet。 */
export interface HostDocumentFacet {
  readonly moduleId: string;
  /** 该 facet 所属 bundle 的实际 hash；用于区分"同一 editor 的旧/新版本"。 */
  readonly hash: string;
  readonly generation: number;
  readonly registration: ModuleRegistration["editors"][number];
  readonly presentation?: NonNullable<ModuleRegistration["editors"][number]["presentation"]>;
  readonly facet: DocumentFacet<unknown, unknown>;
  readonly catalog?: CatalogFacet<CatalogWithSource, unknown>;
  readonly create?: ModuleCreateFacet;
}

const definitionKeys = new WeakMap<ProjectContext["definition"], string>();

export function moduleDefinitionKey(project: ProjectContext): string {
  const cached = definitionKeys.get(project.definition);
  if (cached !== undefined) return cached;
  const { projectId, externRoot, typeMetadata, moduleRoot, modules, documentTypes } = project.definition;
  const key = JSON.stringify({ projectId, externRoot, typeMetadata, moduleRoot, modules, documentTypes });
  definitionKeys.set(project.definition, key);
  return key;
}

interface ProjectFacets {
  readonly definitionKey: string;
  readonly generation: number;
  readonly editors: ReadonlyMap<string, HostDocumentFacet>;
}

// 以工程文件 URI 为唯一作用域。解包完成后一次发布整张表，拒绝模块时也全量替换。
const projects = new Map<string, ProjectFacets>();

export function publishDocumentFacets(
  project: ProjectContext,
  registry: ProjectModuleRegistry<ModuleRegistration>,
  rejected: ReadonlySet<string>,
): void {
  const editors = new Map<string, HostDocumentFacet>();
  for (const { editor, hash, moduleId, generation, registration } of registry.listEditors()) {
    if (rejected.has(moduleId)) continue;
    editors.set(editor, {
      moduleId, hash, generation, registration,
      facet: registration.semantic,
      ...(registration.catalog && { catalog: registration.catalog as CatalogFacet<CatalogWithSource, unknown> }),
      ...(registration.create && { create: registration.create as ModuleCreateFacet }),
      ...(registration.presentation && { presentation: registration.presentation }),
    });
  }
  projects.set(project.markerUri.toString(), { definitionKey: moduleDefinitionKey(project), generation: registry.generation, editors });
}

export function unregisterDocumentFacets(marker: string): void {
  projects.delete(marker);
}

// 延后重载时旧会话仍可使用原定义，新定义不能向上一代借用 options 或语义。
function currentFacets(project: ProjectContext): ProjectFacets | undefined {
  const current = projects.get(project.markerUri.toString());
  return current?.definitionKey === moduleDefinitionKey(project) ? current : undefined;
}

export function projectModuleGeneration(project: ProjectContext): number | undefined {
  return currentFacets(project)?.generation;
}

export function documentFacetEntries(project: ProjectContext): readonly HostDocumentFacet[] {
  return [...currentFacets(project)?.editors.values() ?? []]
    .sort((left, right) => left.facet.editor.localeCompare(right.facet.editor));
}

export function documentFacetFor(project: ProjectContext, editor: string): HostDocumentFacet | undefined {
  return currentFacets(project)?.editors.get(editor);
}

export function catalogFacetFor(project: ProjectContext, editor: string): CatalogFacet<CatalogWithSource, unknown> | undefined {
  return documentFacetFor(project, editor)?.catalog;
}

export function loadDocumentTypeCatalogRegistry(
  project: ProjectContext,
  documentType: Pick<DocumentTypeDefinition, "editor" | "catalogs">,
): Promise<CatalogRegistryLoadResult<CatalogWithSource, unknown>> | undefined {
  const facet = catalogFacetFor(project, documentType.editor);
  if (facet === undefined) return undefined;
  const { loadCatalogRegistry } = require("../catalog/catalogRegistryLoader") as typeof import("../catalog/catalogRegistryLoader");
  return loadCatalogRegistry(project, documentType.catalogs, facet);
}

export function documentFacetSourcesForTest() {
  return [...projects].flatMap(([ownerKey, project]) => [...project.editors].map(([editor, entry]) => ({
    ownerKey, editor, moduleId: entry.moduleId, hash: entry.hash, generation: entry.generation,
  })));
}

/** 写事务和预览都使用实际装载的字节摘要，不能从已被替换的磁盘文件反推。 */
export function loadedModuleDependencies(project: ProjectContext) {
  const entries = documentFacetEntries(project);
  return project.definition.modules.flatMap((module) => {
    const entry = entries.find((item) => item.moduleId === module.id);
    return entry ? [{ path: module.entry, hash: entry.hash.replace(/^sha256:/u, "") }] : [];
  });
}
