import { createHash } from "node:crypto";
import { lstat, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { withProjectTransaction } from "./projectTransaction";

export interface ArtifactSinkOptions {
  readonly projectRoot: string;
  readonly outputRoot: string;
  readonly extension: string;
}

export interface ArtifactRecord {
  readonly path: string;
  readonly absolutePath: string;
  readonly hash: string;
  readonly bytes: Uint8Array;
}

/** 收集模块产物并在最后一步通过 ProjectTransaction 原子发布。 */
export class ArtifactSink {
  private readonly artifactsValue = new Map<string, ArtifactRecord>();
  public constructor(private readonly options: ArtifactSinkOptions) {}

  public get artifacts(): readonly ArtifactRecord[] {
    return [...this.artifactsValue.values()];
  }

  public async write(relativePath: string, data: Uint8Array | string): Promise<{ readonly path: string; readonly hash: string }> {
    const normalized = normalizeArtifactPath(relativePath, this.options.extension);
    const absolutePath = path.resolve(this.options.outputRoot, ...normalized.split("/"));
    ensureInside(this.options.outputRoot, absolutePath);
    const key = pathIdentity(absolutePath);
    if (this.artifactsValue.has(key)) throw new ArtifactSinkError("artifact.duplicateTarget", `Artifact target '${normalized}' was declared more than once.`);
    const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : Buffer.from(data);
    const hash = `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
    this.artifactsValue.set(key, { path: normalized, absolutePath, hash, bytes });
    return { path: normalized, hash };
  }

  public writeArtifact(relativePath: string, data: Uint8Array | string): Promise<{ readonly path: string; readonly hash: string }> {
    return this.write(relativePath, data);
  }

  public async commit(): Promise<readonly ArtifactRecord[]> {
    const artifacts = this.artifacts;
    await mkdir(this.options.outputRoot, { recursive: true });
    await withProjectTransaction(this.options.projectRoot, async (transaction) => {
      const mutations = [];
      for (const artifact of artifacts) {
        const before = await readExisting(artifact.absolutePath);
        mutations.push({
          path: path.relative(this.options.projectRoot, artifact.absolutePath).replaceAll("\\", "/"),
          absolutePath: artifact.absolutePath,
          ...(before === undefined ? {} : { before }),
          after: artifact.bytes,
        });
      }
      await transaction.mutate(mutations);
    });
    return artifacts;
  }
}

export class ArtifactSinkError extends Error {
  public constructor(public readonly code: string, message: string) {
    super(message);
    this.name = "ArtifactSinkError";
  }
}

function normalizeArtifactPath(value: string, extension: string): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\\") || path.isAbsolute(value)
    || value.split("/").some((segment) => segment.length === 0 || segment === "." || segment === "..")) {
    throw new ArtifactSinkError("artifact.invalidPath", "Artifact path must be a normalized relative path.");
  }
  if (!value.endsWith(extension)) throw new ArtifactSinkError("artifact.extensionMismatch", `Artifact '${value}' must use extension '${extension}'.`);
  return value;
}

function ensureInside(root: string, candidate: string): void {
  const relative = path.relative(root, candidate);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new ArtifactSinkError("artifact.pathOutsideRoot", "Artifact path leaves the declared outputRoot.");
  }
}

async function readExisting(candidate: string): Promise<Uint8Array | undefined> {
  try {
    const stat = await lstat(candidate);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new ArtifactSinkError("artifact.invalidTarget", `Artifact target '${candidate}' is not a regular file.`);
    return await readFile(candidate);
  } catch (errorValue) {
    if ((errorValue as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw errorValue;
  }
}

function pathIdentity(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}
