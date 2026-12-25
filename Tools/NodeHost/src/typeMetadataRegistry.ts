import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import type { TypeMetadataIssue, TypeMetadataRegistry } from "@visualbridge/core/dist/Metadata/typeMetadata";
import { loadTypeMetadataRegistry as loadCoreTypeMetadataRegistry, parseTypeMetadata } from "@visualbridge/core/dist/Metadata/typeMetadata";

export class TypeMetadataLoadError extends Error {
  public constructor(
    message: string,
    public readonly issues: readonly TypeMetadataIssue[],
  ) {
    super(message);
    this.name = "TypeMetadataLoadError";
  }
}

/** 从 VBExtern/Meta/types 加载共享 metadata，并在任一文件无效时 fail closed。 */
export async function loadSharedTypeMetadataRegistry(
  metadataPaths: readonly string[],
): Promise<TypeMetadataRegistry> {
  const documents = [];
  for (const [index, metadataPath] of metadataPaths.entries()) {
    const absolutePath = path.resolve(metadataPath);
    let stat;
    try {
      stat = await lstat(absolutePath);
    } catch (errorValue) {
      throw new TypeMetadataLoadError(
        `Shared type metadata '${metadataPath}' is unavailable: ${describeError(errorValue)}.`,
        [{ code: "metadata.notFound", path: `metadata[${index}]`, message: `Metadata file '${metadataPath}' is unavailable.` }],
      );
    }
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new TypeMetadataLoadError(
        `Shared type metadata '${metadataPath}' must be a regular file.`,
        [{ code: "metadata.invalidPath", path: `metadata[${index}]`, message: `Metadata file '${metadataPath}' must be a regular file.` }],
      );
    }
    let text: string;
    try {
      text = await readFile(absolutePath, "utf8");
    } catch (errorValue) {
      throw new TypeMetadataLoadError(
        `Shared type metadata '${metadataPath}' cannot be read: ${describeError(errorValue)}.`,
        [{ code: "metadata.readFailed", path: `metadata[${index}]`, message: describeError(errorValue) }],
      );
    }
    const parsed = parseTypeMetadata(text);
    if (!parsed.success) {
      throw new TypeMetadataLoadError(
        `Shared type metadata '${metadataPath}' is invalid.`,
        parsed.issues.map((issue) => ({ ...issue, path: `metadata[${index}].${issue.path}` })),
      );
    }
    documents.push(parsed.value);
  }
  const loaded = loadCoreTypeMetadataRegistry(documents);
  if (!loaded.success || loaded.registry === undefined) {
    throw new TypeMetadataLoadError("Shared type metadata registry is invalid.", loaded.issues);
  }
  return loaded.registry;
}

function describeError(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}
