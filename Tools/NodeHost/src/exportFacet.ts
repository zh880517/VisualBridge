import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import {
  parseProjectFile,
  type VisualBridgeProjectDefinition,
} from "@visualbridge/core";
import { ArtifactSink, type ArtifactRecord } from "./artifactSink";
import { ModuleLoader } from "./moduleLoader";
import { loadProjectPaths } from "./projectPathResolver";
import { loadSharedTypeMetadataRegistry } from "./typeMetadataRegistry";
import { loadModuleMetadata } from "./moduleMetadata";

interface ExportPlanRequest {
  readonly formatId?: string;
  readonly files?: readonly string[];
  readonly ids?: readonly string[];
  readonly options?: Readonly<Record<string, unknown>>;
}

interface ModuleExportFacet {
  readonly formats: readonly { readonly formatId: string; readonly extension: string }[];
  plan(request: ExportPlanRequest): Promise<{ readonly formatId: string; readonly files: readonly string[] }>;
  export(plan: { readonly formatId: string; readonly files: readonly string[] }, context: ExportContext, sink: ArtifactSink): Promise<{ readonly diagnostics?: readonly unknown[] }>;
}

interface ExportContext {
  readonly project: VisualBridgeProjectDefinition;
  readonly sharedTypeRegistry: unknown;
  readonly moduleTypeRegistry: unknown;
  readonly sources: readonly { readonly path: string; readonly bytes: Uint8Array; readonly hash: string }[];
  readonly options: Readonly<Record<string, unknown>> | undefined;
  readonly selection: Readonly<Record<string, unknown>> | undefined;
}

export interface ExportRunRequest extends ExportPlanRequest {
  readonly projectFilePath: string;
  readonly moduleId: string;
}

export interface ExportRunResult {
  readonly moduleId: string;
  readonly formatId: string;
  readonly artifacts: readonly ArtifactRecord[];
  readonly diagnostics: readonly unknown[];
}

/** 直接从 Config/VisualBridge.vbproject 执行一次模块 Export Facet。 */
export async function runModuleExport(request: ExportRunRequest): Promise<ExportRunResult> {
  const projectText = await readFile(request.projectFilePath, "utf8");
  const parsed = parseProjectFile(projectText);
  if (!parsed.success) throw new Error(`Project File is invalid: ${parsed.issues.map((issue) => `${issue.path}: ${issue.message}`).join(" ")}`);
  const project = parsed.value;
  const resolved = await loadProjectPaths(request.projectFilePath);
  const definition = project.modules.find((module) => module.id === request.moduleId);
  if (definition === undefined) throw new Error(`Module '${request.moduleId}' is not declared by the Project File.`);
  const route = resolved.modules.find((module) => module.id === request.moduleId);
  if (route === undefined) throw new Error(`Module '${request.moduleId}' export route is unavailable.`);

  const loader = await ModuleLoader.create({
    projectRoot: resolved.configRoot,
    externRoot: project.externRoot,
    projectId: project.projectId,
    modules: project.modules,
    sharedTypeMetadata: project.typeMetadata,
    trusted: true,
  });
  try {
    const loaded = loader.result.modules.find((module) => module.id === definition.id);
    if (loaded?.status !== "loaded" || loaded.registration === undefined) {
      throw new Error(`Module '${definition.id}' failed to load: ${loaded?.diagnostics.map((diagnostic) => diagnostic.message).join(" ") ?? "unknown error"}`);
    }
    const facet = findExportFacet(loaded.registration);
    if (facet === undefined) throw new Error(`Module '${definition.id}' does not provide an Export Facet.`);
    const formatId = request.formatId ?? route.export.formatId;
    const format = facet.formats.find((candidate) => candidate.formatId === formatId);
    if (format === undefined) throw new Error(`Module '${definition.id}' does not provide export format '${formatId}'.`);
    if (format.extension !== route.export.extension) throw new Error(`Module export format '${formatId}' extension '${format.extension}' does not match Project declaration '${route.export.extension}'.`);
    const plan = await facet.plan({ ...request, formatId });
    if (plan.formatId !== formatId) throw new Error(`Export plan format '${plan.formatId}' does not match '${formatId}'.`);
    const files = await readSnapshots(resolved.configRoot, plan.files);
    const sharedRegistry = loaded.sharedTypeRegistry ?? await loadSharedTypeMetadataRegistry(resolved.sharedTypeMetadata);
    const moduleRegistry = loaded.moduleTypeRegistry ?? sharedRegistry;
    const catalogs = await readProjectCatalogs(resolved.configRoot, project, loaded.manifest?.editors ?? []);
    const selection = {
      ...(request.options ?? {}),
      ...(Object.hasOwn(request.options ?? {}, "catalogs") || catalogs.length === 0 ? {} : { catalogs }),
    };
    const context: ExportContext = {
      project,
      sharedTypeRegistry: sharedRegistry,
      moduleTypeRegistry: moduleRegistry,
      sources: files,
      options: definition.options,
      selection,
    };
    const sink = new ArtifactSink({ projectRoot: resolved.projectRoot, outputRoot: route.export.outputRoot, extension: route.export.extension });
    const result = await facet.export(plan, context, sink);
    const artifacts = await sink.commit();
    return { moduleId: definition.id, formatId, artifacts, diagnostics: result.diagnostics ?? [] };
  } finally {
    loader.dispose();
  }
}

function findExportFacet(value: unknown): ModuleExportFacet | undefined {
  if (!isRecord(value)) return undefined;
  const candidate = value.exportFacet ?? value.export;
  if (!isRecord(candidate) || !Array.isArray(candidate.formats)
    || typeof candidate.plan !== "function" || typeof candidate.export !== "function") return undefined;
  return candidate as unknown as ModuleExportFacet;
}

async function readSnapshots(root: string, paths: readonly string[]): Promise<readonly { readonly path: string; readonly bytes: Uint8Array; readonly hash: string }[]> {
  const result = [];
  for (const relative of paths) {
    const absolute = path.resolve(root, ...relative.split("/"));
    const rootReal = await realpath(root);
    const resolved = await realpath(absolute);
    const outside = path.relative(rootReal, resolved);
    if (outside === ".." || outside.startsWith(`..${path.sep}`) || path.isAbsolute(outside)) throw new Error(`Source snapshot '${relative}' leaves Config.`);
    const stat = await lstat(absolute);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`Source snapshot '${relative}' must be a regular file.`);
    const bytes = await readFile(resolved);
    result.push({ path: relative, bytes, hash: `sha256:${createHash("sha256").update(bytes).digest("hex")}` });
  }
  return result;
}

async function readProjectCatalogs(
  configRoot: string,
  project: VisualBridgeProjectDefinition,
  editors: readonly string[],
): Promise<readonly { readonly path: string; readonly value: unknown }[]> {
  const paths = [...new Set(
    project.documentTypes
      .filter((documentType) => editors.includes(documentType.editor))
      .flatMap((documentType) => documentType.catalogs),
  )].sort();
  if (paths.length === 0) return [];
  const snapshots = await readSnapshots(configRoot, paths);
  return snapshots.map((snapshot) => {
    let value: unknown;
    try {
      value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(snapshot.bytes));
    } catch (errorValue) {
      throw new Error(`Catalog '${snapshot.path}' is invalid JSON: ${errorValue instanceof Error ? errorValue.message : String(errorValue)}`);
    }
    return { path: snapshot.path, value };
  });
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
