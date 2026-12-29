import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import type { DomainModule, ModuleManifest } from "@visualbridge/domain";

export interface ModuleBundleExports {
  readonly manifest: ModuleManifest;
  readonly createDocumentType: DomainModule["createDocumentType"];
  readonly module?: DomainModule;
}

/** 从发布 bundle 加载 模块。Bundle 是 CJS，使用 import 统一兼容 Node 宿主和测试运行器。 */
export async function loadModuleBundle(filePath: string, expectedHash?: string): Promise<DomainModule> {
  const bytes = await readFile(filePath);
  if (expectedHash !== undefined) {
    const actualHash = createHash("sha256").update(bytes).digest("hex");
    const normalized = expectedHash.startsWith("sha256:") ? expectedHash.slice("sha256:".length) : expectedHash;
    if (actualHash !== normalized) throw new Error(`module bundle '${filePath}' hash mismatch`);
  }
  const loaded = await import(pathToFileURL(filePath).href) as unknown as Partial<ModuleBundleExports>;
  const manifest = loaded.manifest;
  const createDocumentType = loaded.createDocumentType;
  if (manifest === undefined || manifest.apiVersion !== 2 || typeof manifest.id !== "string" || typeof manifest.editor !== "string") {
    throw new Error(`module bundle '${filePath}' has an invalid manifest`);
  }
  if (typeof createDocumentType !== "function") throw new Error(`module bundle '${filePath}' does not export createDocumentType`);
  return { manifest, createDocumentType };
}
