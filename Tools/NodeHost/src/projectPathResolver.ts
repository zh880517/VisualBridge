import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseProjectFile } from "@visualbridge/core";

export interface ProjectPathResolutionErrorIssue {
  readonly path: string;
  readonly message: string;
}

export class ProjectPathResolutionError extends Error {
  public constructor(
    message: string,
    public readonly issues: readonly ProjectPathResolutionErrorIssue[] = [],
  ) {
    super(message);
    this.name = "ProjectPathResolutionError";
  }
}

export interface ResolvedExportRoute {
  readonly formatId: string;
  readonly outputRoot: string;
  readonly outputRootUri: string;
  readonly extension: string;
}

export interface ResolvedProjectModulePath {
  readonly id: string;
  readonly entry: string;
  readonly entryPath: string;
  readonly entryUri: string;
  readonly typeMetadata: readonly string[];
  readonly typeMetadataUris: readonly string[];
  readonly export: ResolvedExportRoute;
}

export interface ResolvedProjectPaths {
  readonly projectFilePath: string;
  readonly projectFileUri: string;
  readonly projectRoot: string;
  readonly projectRootUri: string;
  readonly configRoot: string;
  readonly configRootUri: string;
  readonly externRoot: string;
  readonly externRootUri: string;
  readonly sharedTypeMetadata: readonly string[];
  readonly sharedTypeMetadataUris: readonly string[];
  readonly modules: readonly ResolvedProjectModulePath[];
}

/** 读取并严格解析 Config/VisualBridge.vbproject，返回所有宿主侧路径的绝对上下文。 */
export async function loadProjectPaths(projectFilePath: string): Promise<ResolvedProjectPaths> {
  const absolute = path.resolve(projectFilePath);
  let text: string;
  try {
    text = await readFile(absolute, "utf8");
  } catch (errorValue) {
    throw new ProjectPathResolutionError(`Project File '${projectFilePath}' cannot be read: ${describeError(errorValue)}.`);
  }
  const parsed = parseProjectFile(text);
  if (!parsed.success) {
    throw new ProjectPathResolutionError(
      `Project File '${projectFilePath}' is invalid.`,
      parsed.issues.map((issue) => ({ path: issue.path, message: issue.message })),
    );
  }
  return resolveProjectPaths(absolute, parsed.value as unknown as Record<string, unknown>);
}

/** 将已解析的 Project File 定义绑定到文件系统，并拒绝越界、符号链接和重复输出目标。 */
export async function resolveProjectPaths(
  projectFilePath: string,
  definition: Record<string, unknown>,
): Promise<ResolvedProjectPaths> {
  const projectFile = path.resolve(projectFilePath);
  const configRoot = path.dirname(projectFile);
  await assertRegularFile(projectFile, "projectFile");
  await assertNoSymlinkPath(projectFile, undefined, "projectFile");
  const projectRoot = path.dirname(configRoot);
  await assertDirectory(configRoot, "configRoot");
  await assertNoSymlinkPath(configRoot, undefined, "configRoot");
  const externRootValue = requiredString(definition.externRoot, "externRoot");
  const externRoot = lexicalPath(configRoot, externRootValue, "externRoot");
  ensureInside(projectRoot, externRoot, "externRoot");
  await assertNoSymlinkPath(externRoot, configRoot, "externRoot");
  await assertDirectory(externRoot, "externRoot");
  const sharedTypeMetadata = resolveMetadataList(
    definition.typeMetadata,
    "typeMetadata",
    externRoot,
    projectRoot,
  );
  const modulesValue = definition.modules;
  if (!Array.isArray(modulesValue)) throw new ProjectPathResolutionError("modules must be an array.");
  const modules: ResolvedProjectModulePath[] = [];
  const formatIds = new Set<string>();
  const routeKeys = new Set<string>();
  const moduleIds = new Set<string>();
  for (let index = 0; index < modulesValue.length; index += 1) {
    const entry = modulesValue[index];
    if (!isRecord(entry)) throw issue(`modules[${index}]`, "Expected an object.");
    const id = requiredString(entry.id, `modules[${index}].id`);
    if (moduleIds.has(id)) throw issue(`modules[${index}].id`, `Duplicate module id '${id}'.`);
    moduleIds.add(id);
    const moduleEntry = requiredString(entry.entry, `modules[${index}].entry`);
    const entryPath = await resolveInside(externRoot, moduleEntry, `modules[${index}].entry`, true, ".vbmodule.js");
    const typeMetadata = resolveMetadataList(entry.typeMetadata, `modules[${index}].typeMetadata`, externRoot, projectRoot);
    const exportValue = entry.export;
    if (!isRecord(exportValue)) throw issue(`modules[${index}].export`, "Expected an object.");
    const formatId = requiredString(exportValue.formatId, `modules[${index}].export.formatId`);
    if (formatIds.has(formatId)) throw issue(`modules[${index}].export.formatId`, `Duplicate formatId '${formatId}'.`);
    formatIds.add(formatId);
    const outputRootValue = requiredString(exportValue.outputRoot, `modules[${index}].export.outputRoot`);
    const outputRoot = await resolveInside(configRoot, outputRootValue, `modules[${index}].export.outputRoot`, true);
    const extension = requiredExtension(exportValue.extension, `modules[${index}].export.extension`);
    const routeKey = `${pathIdentity(outputRoot)}\0${extension}`;
    if (routeKeys.has(routeKey)) throw issue(`modules[${index}].export`, "Duplicate outputRoot and extension combination.");
    routeKeys.add(routeKey);
    modules.push({
      id,
      entry: moduleEntry,
      entryPath,
      entryUri: pathToFileURL(entryPath).href,
      typeMetadata,
      typeMetadataUris: typeMetadata.map((value) => pathToFileURL(value).href),
      export: {
        formatId,
        outputRoot,
        outputRootUri: pathToFileURL(outputRoot).href,
        extension,
      },
    });
  }
  return {
    projectFilePath: projectFile,
    projectFileUri: pathToFileURL(projectFile).href,
    projectRoot,
    projectRootUri: pathToFileURL(projectRoot).href,
    configRoot,
    configRootUri: pathToFileURL(configRoot).href,
    externRoot,
    externRootUri: pathToFileURL(externRoot).href,
    sharedTypeMetadata,
    sharedTypeMetadataUris: sharedTypeMetadata.map((value) => pathToFileURL(value).href),
    modules,
  };
}

function resolveMetadataList(
  value: unknown,
  fieldPath: string,
  externRoot: string,
  projectRoot: string,
): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw issue(fieldPath, "Expected an array.");
  const result: string[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    const entry = value[index];
    const relative = typeof entry === "string"
      ? entry
      : isRecord(entry) && typeof entry.path === "string" ? entry.path : undefined;
    if (relative === undefined) throw issue(`${fieldPath}[${index}]`, "Expected a metadata path or object with path.");
    const resolved = lexicalInside(externRoot, relative, `${fieldPath}[${index}]`);
    ensureInside(projectRoot, resolved, `${fieldPath}[${index}]`);
    const key = pathIdentity(resolved);
    if (seen.has(key)) throw issue(`${fieldPath}[${index}]`, "Duplicate metadata target.");
    seen.add(key);
    result.push(resolved);
  }
  return result;
}

async function resolveInside(
  root: string,
  relative: string,
  fieldPath: string,
  allowMissing: boolean,
  suffix?: string,
): Promise<string> {
  const resolved = lexicalInside(root, relative, fieldPath);
  if (suffix !== undefined && !resolved.endsWith(suffix)) throw issue(fieldPath, `Expected path ending with '${suffix}'.`);
  await assertNoSymlinkPath(resolved, root, fieldPath);
  if (!allowMissing) await assertRegularFile(resolved, fieldPath);
  return resolved;
}

function lexicalInside(root: string, relative: string, fieldPath: string): string {
  const resolved = lexicalPath(root, relative, fieldPath);
  ensureInside(root, resolved, fieldPath);
  return resolved;
}

function lexicalPath(root: string, relative: string, fieldPath: string): string {
  validateRelativePath(relative, fieldPath);
  return path.resolve(root, ...relative.split("/"));
}

function validateRelativePath(value: string, fieldPath: string): void {
  if (value.length === 0 || value.includes("\\") || path.isAbsolute(value) || /^[A-Za-z]:/u.test(value)
    || /[\u0000-\u001f\u007f-\u009f]/u.test(value)) throw issue(fieldPath, "Expected a normalized relative path using '/' separators.");
  if (value.split("/").some((segment) => segment.length === 0 || segment === ".")) {
    if (value !== ".") throw issue(fieldPath, "Expected a normalized relative path using '/' separators.");
  }
}

function ensureInside(root: string, candidate: string, fieldPath: string): void {
  const relative = path.relative(root, candidate);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) throw issue(fieldPath, "Path escapes the project root.");
}

async function assertNoSymlinkPath(candidate: string, root: string | undefined, fieldPath: string): Promise<void> {
  const absolute = path.resolve(candidate);
  const stop = root === undefined ? path.parse(absolute).root : path.resolve(root);
  let current = absolute;
  const parts: string[] = [];
  while (pathIdentity(current) !== pathIdentity(stop) && current !== path.dirname(current)) {
    parts.push(current);
    current = path.dirname(current);
  }
  if (pathIdentity(current) === pathIdentity(stop)) parts.push(current);
  for (const entry of parts.reverse()) {
    try {
      const stat = await lstat(entry);
      if (stat.isSymbolicLink()) throw issue(fieldPath, "Path must not traverse a symbolic link.");
    } catch (errorValue) {
      if (errorValue instanceof ProjectPathResolutionError) throw errorValue;
      if ((errorValue as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw new ProjectPathResolutionError(`Cannot inspect '${entry}': ${describeError(errorValue)}.`);
    }
  }
}

async function assertRegularFile(value: string, fieldPath: string): Promise<void> {
  try {
    const stat = await lstat(value);
    if (!stat.isFile() || stat.isSymbolicLink()) throw issue(fieldPath, "Expected a regular file.");
  } catch (errorValue) {
    if (errorValue instanceof ProjectPathResolutionError) throw errorValue;
    throw new ProjectPathResolutionError(`Path '${value}' is unavailable: ${describeError(errorValue)}.`);
  }
}

async function assertDirectory(value: string, fieldPath: string): Promise<void> {
  try {
    const stat = await lstat(value);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw issue(fieldPath, "Expected a regular directory.");
  } catch (errorValue) {
    if (errorValue instanceof ProjectPathResolutionError) throw errorValue;
    throw new ProjectPathResolutionError(`Path '${value}' is unavailable: ${describeError(errorValue)}.`);
  }
}

function requiredString(value: unknown, fieldPath: string): string {
  if (typeof value !== "string" || value.length === 0) throw issue(fieldPath, "Expected a non-empty string.");
  return value;
}

function requiredExtension(value: unknown, fieldPath: string): string {
  const result = requiredString(value, fieldPath);
  if (!/^\.[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(result)) throw issue(fieldPath, "Extension must start with '.' and contain no path separators.");
  return result;
}

function issue(fieldPath: string, message: string): ProjectPathResolutionError {
  return new ProjectPathResolutionError(message, [{ path: fieldPath, message }]);
}

function pathIdentity(value: string): string {
  const result = path.resolve(value);
  return process.platform === "win32" ? result.toLowerCase() : result;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function describeError(errorValue: unknown): string {
  return errorValue instanceof Error ? `${errorValue.name}: ${errorValue.message}` : String(errorValue);
}
