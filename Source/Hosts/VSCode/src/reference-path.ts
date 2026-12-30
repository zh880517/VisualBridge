import path from "node:path";

/** 匹配 Unity Asset 引用值与工作区内的项目相对路径。 */
export function matchesReferencePath(relativePath: string, reference: string): boolean {
  const normalizedPath = relativePath.replaceAll(path.sep, "/");
  return normalizedPath === reference || normalizedPath.endsWith(`/${reference}`) || path.posix.basename(normalizedPath) === reference;
}
