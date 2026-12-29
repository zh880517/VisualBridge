import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { LifecycleFilePort } from "@visualbridge/application-v2";
import type { LifecycleMutation } from "@visualbridge/domain-v2";
import { parseContentHash, type ContentHash, type ProjectId, type SourcePath } from "@visualbridge/kernel-v2";

export class FileLifecycleStore implements LifecycleFilePort {
  public constructor(private readonly projectRoots: ReadonlyMap<ProjectId, string>) {}

  public async inspect(input: { readonly projectId: ProjectId }): Promise<{ readonly existingPaths: ReadonlySet<SourcePath>; readonly snapshotToken: string }> {
    const root = this.root(input.projectId);
    const files = await this.walk(root);
    const token = createHash("sha256");
    for (const relative of files) {
      token.update(relative);
      token.update("\0");
      token.update(await readFile(path.join(root, relative)));
      token.update("\0");
    }
    return { existingPaths: new Set(files), snapshotToken: token.digest("hex") };
  }

  public async apply(input: { readonly projectId: ProjectId; readonly mutations: readonly LifecycleMutation[] }): Promise<{ readonly contentHash: ContentHash }> {
    const root = this.root(input.projectId);
    const rollback: Array<() => Promise<void>> = [];
    try {
      for (const mutation of input.mutations) {
        const target = this.resolve(root, mutation.target);
        if (mutation.kind === "create") {
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, mutation.text ?? "", "utf8");
          rollback.unshift(async () => rm(target, { force: true }));
          continue;
        }
        if (mutation.kind === "copy") {
          const source = this.resolve(root, mutation.source!);
          await mkdir(path.dirname(target), { recursive: true });
          await writeFile(target, await readFile(source));
          rollback.unshift(async () => rm(target, { force: true }));
          continue;
        }
        if (mutation.kind === "move") {
          const source = this.resolve(root, mutation.source!);
          await mkdir(path.dirname(target), { recursive: true });
          await rename(source, target);
          rollback.unshift(async () => rename(target, source));
          continue;
        }
        const original = await readFile(target);
        await rm(target);
        rollback.unshift(async () => writeFile(target, original));
      }
    } catch (error) {
      for (const undo of rollback) await undo();
      throw error;
    }
    const after = await this.inspect({ projectId: input.projectId });
    const parsed = parseContentHash(`sha256:${after.snapshotToken}`);
    if (!parsed.ok) throw new Error(parsed.error.message);
    return { contentHash: parsed.value };
  }

  private root(projectId: ProjectId): string {
    const root = this.projectRoots.get(projectId);
    if (root === undefined) throw new Error(`Project '${projectId}' is not registered`);
    return path.resolve(root);
  }

  private resolve(root: string, sourcePath: SourcePath): string {
    const resolved = path.resolve(root, sourcePath);
    if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) throw new Error("Source path escapes project root");
    return resolved;
  }

  private async walk(root: string, current = root): Promise<SourcePath[]> {
    const entries = (await readdir(current, { withFileTypes: true })).sort((left, right) => left.name.localeCompare(right.name));
    const result: SourcePath[] = [];
    for (const entry of entries) {
      const absolute = path.join(current, entry.name);
      if (entry.isDirectory()) result.push(...await this.walk(root, absolute));
      else result.push(path.relative(root, absolute).replaceAll(path.sep, "/") as SourcePath);
    }
    return result;
  }
}
