import { lstat, realpath } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import {
  PROJECT_FILE_NAME,
  type ProjectModuleDefinition,
  type VisualBridgeProjectDefinition,
} from "./projectFile";

export interface ResolvedProjectModulePaths {
  readonly id: string;
  readonly entryPath: string;
  readonly typeMetadataPaths: readonly string[];
  readonly outputRootPath: string;
  readonly formatId: string;
  readonly extension: string;
}

export interface ResolvedProjectFilePaths {
  readonly projectFilePath: string;
  readonly projectRootPath: string;
  readonly configRootPath: string;
  readonly externRootPath: string;
  readonly projectRootUri: string;
  readonly configRootUri: string;
  readonly externRootUri: string;
  readonly documentRootPaths: readonly string[];
  readonly typeMetadataPaths: readonly string[];
  readonly modules: readonly ResolvedProjectModulePaths[];
}

export interface ProjectPathResolutionIssue {
  readonly path: string;
  readonly message: string;
}

export type ProjectPathResolutionResult =
  | { readonly success: true; readonly value: ResolvedProjectFilePaths }
  | { readonly success: false; readonly issues: readonly ProjectPathResolutionIssue[] };

/** 解析 Config 工程布局并执行宿主边界检查。 */
export async function resolveProjectFilePaths(
  projectFilePath: string | URL,
  project: VisualBridgeProjectDefinition,
): Promise<ProjectPathResolutionResult> {
  const issues: ProjectPathResolutionIssue[] = [];
  let projectPath: string;
  try {
    projectPath = fileURLToPath(projectFilePath instanceof URL ? projectFilePath : pathToFileURL(projectFilePath));
  } catch (errorValue) {
    return { success: false, issues: [{ path: "$", message: `Invalid project file path: ${describePathError(errorValue)}.` }] };
  }
  projectPath = path.resolve(projectPath);
  if (path.basename(projectPath) !== PROJECT_FILE_NAME || path.basename(path.dirname(projectPath)) !== "Config") {
    issues.push({ path: "$", message: `Project file must be named Config/${PROJECT_FILE_NAME}.` });
  }
  const configRootPath = path.dirname(projectPath);
  const projectRootPath = path.dirname(configRootPath);
  const projectRootBoundary = await existingRealPath(projectRootPath, "$", issues);
  const externRootPath = path.resolve(configRootPath, ...project.externRoot.split("/"));
  if (projectRootBoundary !== undefined && !isInside(projectRootBoundary, externRootPath)) {
    issues.push({ path: "externRoot", message: "externRoot must stay inside the project root." });
  }
  const externResolved = await existingRealPath(externRootPath, "externRoot", issues);
  const documentRootPaths = project.documentRoots.map((root, index) => {
    const candidate = path.resolve(configRootPath, ...root.split("/"));
    if (!isInside(configRootPath, candidate)) issues.push({ path: `documentRoots[${index}]`, message: "Document root must stay inside Config." });
    return candidate;
  });
  const metadataPaths: string[] = [];
  for (const [index, metadata] of project.typeMetadata.entries()) {
    metadataPaths.push(externResolved === undefined
      ? path.resolve(externRootPath, ...metadata.path.split("/"))
      : await checkedChildPath(externResolved, metadata.path, `typeMetadata[${index}].path`, issues));
  }
  const modules: ResolvedProjectModulePaths[] = [];
  if (externResolved !== undefined) {
    for (const [index, module] of project.modules.entries()) {
      modules.push(await resolveModulePaths(externResolved, configRootPath, module, index, issues));
    }
  }
  for (const [index, outputRootPath] of documentRootPaths.entries()) await rejectSymlinkSegments(configRootPath, outputRootPath, `documentRoots[${index}]`, issues);
  for (const [index, module] of modules.entries()) await rejectSymlinkSegments(configRootPath, module.outputRootPath, `modules[${index}].export.outputRoot`, issues);
  if (issues.length > 0 || projectRootBoundary === undefined || externResolved === undefined) return { success: false, issues };
  return {
    success: true,
    value: {
      projectFilePath: projectPath,
      projectRootPath: projectRootBoundary,
      configRootPath,
      externRootPath: externResolved,
      projectRootUri: pathToFileURL(projectRootBoundary).href,
      configRootUri: pathToFileURL(configRootPath).href,
      externRootUri: pathToFileURL(externResolved).href,
      documentRootPaths,
      typeMetadataPaths: metadataPaths,
      modules,
    },
  };
}

async function resolveModulePaths(
  externRoot: string,
  configRoot: string,
  module: ProjectModuleDefinition,
  index: number,
  issues: ProjectPathResolutionIssue[],
): Promise<ResolvedProjectModulePaths> {
  const entryPath = await checkedChildPath(externRoot, module.entry, `modules[${index}].entry`, issues);
  const typeMetadataPaths: string[] = [];
  for (const [metadataIndex, metadata] of module.typeMetadata.entries()) {
    typeMetadataPaths.push(await checkedChildPath(externRoot, metadata.path, `modules[${index}].typeMetadata[${metadataIndex}].path`, issues));
  }
  const outputRootPath = path.resolve(configRoot, ...module.export.outputRoot.split("/"));
  if (!isInside(configRoot, outputRootPath)) issues.push({ path: `modules[${index}].export.outputRoot`, message: "outputRoot must stay inside Config." });
  return { id: module.id, entryPath, typeMetadataPaths, outputRootPath, formatId: module.export.formatId, extension: module.export.extension };
}

async function existingRealPath(candidate: string, issuePath: string, issues: ProjectPathResolutionIssue[]): Promise<string | undefined> {
  try {
    await rejectSymlinkSegments(path.dirname(candidate), candidate, issuePath, issues);
    return await realpath(candidate);
  } catch (errorValue) {
    issues.push({ path: issuePath, message: `Path '${candidate}' is unavailable: ${describePathError(errorValue)}.` });
    return undefined;
  }
}

async function checkedChildPath(root: string, relative: string, issuePath: string, issues: ProjectPathResolutionIssue[]): Promise<string> {
  const candidate = path.resolve(root, ...relative.split("/"));
  if (!isInside(root, candidate)) issues.push({ path: issuePath, message: "Path must stay inside externRoot." });
  await rejectSymlinkSegments(root, candidate, issuePath, issues);
  return candidate;
}

async function rejectSymlinkSegments(root: string, candidate: string, issuePath: string, issues: ProjectPathResolutionIssue[]): Promise<void> {
  if (!isInside(root, candidate)) return;
  const relative = path.relative(root, candidate);
  let current = root;
  for (const segment of relative === "" ? [] : relative.split(path.sep)) {
    current = path.join(current, segment);
    try {
      const stat = await lstat(current);
      if (stat.isSymbolicLink()) {
        issues.push({ path: issuePath, message: `Path '${current}' uses a symbolic link.` });
        return;
      }
    } catch (errorValue) {
      if ((errorValue as NodeJS.ErrnoException).code === "ENOENT") return;
      issues.push({ path: issuePath, message: `Unable to inspect '${current}': ${describePathError(errorValue)}.` });
      return;
    }
  }
}

function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function describePathError(errorValue: unknown): string {
  return errorValue instanceof Error ? errorValue.message : String(errorValue);
}
