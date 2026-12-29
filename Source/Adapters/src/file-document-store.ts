import { createHash } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DocumentBytes, DocumentSourceReader, DocumentSourceWriter } from "@visualbridge/application-v2";
import { parseContentHash, type ContentHash, type ProjectId, type SourcePath } from "@visualbridge/kernel-v2";

export class SourceConflictError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "SourceConflictError";
  }
}

export class FileDocumentStore implements DocumentSourceReader, DocumentSourceWriter {
  public constructor(private readonly projectRoots: ReadonlyMap<ProjectId, string>) {}

  public async read(input: { readonly projectId: ProjectId; readonly sourcePath: SourcePath }): Promise<DocumentBytes> {
    const filePath = this.resolve(input.projectId, input.sourcePath);
    const bytes = await readFile(filePath);
    return {
      sourcePath: input.sourcePath,
      contentHash: this.hash(bytes),
      text: bytes.toString("utf8"),
    };
  }

  public async write(input: {
    readonly projectId: ProjectId;
    readonly sourcePath: SourcePath;
    readonly expectedHash: ContentHash;
    readonly text: string;
  }): Promise<{ readonly contentHash: ContentHash }> {
    const filePath = this.resolve(input.projectId, input.sourcePath);
    const current = await readFile(filePath);
    const currentHash = this.hash(current);
    if (currentHash !== input.expectedHash) throw new SourceConflictError("Document source changed since it was opened");
    const next = Buffer.from(input.text, "utf8");
    const temporaryPath = `${filePath}.${process.pid}.tmp`;
    await writeFile(temporaryPath, next);
    await rename(temporaryPath, filePath);
    return { contentHash: this.hash(next) };
  }

  private resolve(projectId: ProjectId, sourcePath: SourcePath): string {
    const root = this.projectRoots.get(projectId);
    if (root === undefined) throw new Error(`Project '${projectId}' is not registered`);
    const absoluteRoot = path.resolve(root);
    const absolutePath = path.resolve(absoluteRoot, sourcePath);
    if (absolutePath !== absoluteRoot && !absolutePath.startsWith(`${absoluteRoot}${path.sep}`)) throw new Error("Source path escapes project root");
    return absolutePath;
  }

  private hash(bytes: Uint8Array): ContentHash {
    const parsed = parseContentHash(createHash("sha256").update(bytes).digest("hex"));
    if (!parsed.ok) throw new Error(parsed.error.message);
    return parsed.value;
  }
}
