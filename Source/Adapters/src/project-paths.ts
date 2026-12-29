import path from "node:path";
import { lstat, readdir, realpath } from "node:fs/promises";
import { documentTypesForPath, PROJECT_FILE_NAME, type ProjectDefinition } from "@visualbridge/domain-v2";
import { parseSourcePath, type SourcePath } from "@visualbridge/kernel-v2";

export function sourcePath(value: string): SourcePath {
  const parsed = parseSourcePath(value);
  if (!parsed.ok || value === "." || value.includes(":") || value.length > 1024) throw new Error("Invalid project-relative file path: " + value);
  return parsed.value;
}

export function relativeFile(root: string, file: string): SourcePath | undefined {
  const value = path.relative(root, file).split(path.sep).join("/");
  const parsed = parseSourcePath(value);
  return parsed.ok && !value.includes(":") ? parsed.value : undefined;
}

// **/ 允许匹配零层目录。工程语法已限制通配符为 * 和 **。
export function routeTypes(project: ProjectDefinition, relative: SourcePath) {
  return documentTypesForPath(project, relative, (pattern, input) => path.posix.matchesGlob(input, pattern));
}

export function projectEntry(project: ProjectDefinition, relative: SourcePath) {
  if (relative === PROJECT_FILE_NAME || project.documentTypes.some(type => type.catalogs.includes(relative))) return "metadata";
  const types = routeTypes(project, relative);
  return types.length === 1 ? types[0] : undefined;
}

export const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

// 写入不存在的目标时也逐层检查父目录，不能借链接和大小写别名绕过路由。
export async function projectFilePath(root: string, relative: string): Promise<string> {
  const absolute = path.resolve(root, sourcePath(relative));
  let current = path.resolve(root);
  for (const segment of relative.split("/")) {
    current = path.join(current, segment);
    const stat = await lstat(current).catch(error => { if (!missing(error)) throw error; });
    if (!stat) break;
    if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1)) throw new Error("Aliased path: " + relative);
    if (process.platform === "win32" && path.basename(await realpath(current)) !== segment) throw new Error("Path case mismatch: " + relative);
  }
  return absolute;
}

async function* files(root: string, directory: string, discovery: boolean): AsyncGenerator<SourcePath> {
  const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
    if (missing(error)) return [];
    throw error;
  });
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if ([".git", "node_modules", ".visualbridge", ".utmp"].includes(entry.name) || discovery && ["Library", "Temp", "Logs"].includes(entry.name)) continue;
      yield* files(root, absolute, discovery);
    } else if (entry.isFile() && (!discovery || entry.name === PROJECT_FILE_NAME)) {
      yield sourcePath(path.relative(root, absolute).split(path.sep).join("/"));
    } else if (!discovery && entry.isSymbolicLink()) throw new Error("Aliased source: " + absolute);
  }
}

export async function discoverProjects(root: string) {
  const paths: SourcePath[] = [];
  for await (const file of files(root, root, true)) paths.push(file);
  return paths.sort();
}

export async function declaredDocuments(root: string, project: ProjectDefinition) {
  const paths = new Set<SourcePath>();
  for (const folder of project.documentRoots) {
    const directory = folder === "." ? root : await projectFilePath(root, folder);
    for await (const file of files(root, directory, false)) paths.add(file);
  }
  return [...paths].sort().flatMap(file => {
    const types = routeTypes(project, file);
    if (types.length > 1) throw new Error("Ambiguous document type: " + file);
    const type = types[0];
    return type && projectEntry(project, file) !== "metadata"
      ? [{ projectId: project.projectId, documentTypeId: type.id, editor: type.editor, path: file }] : [];
  });
}
