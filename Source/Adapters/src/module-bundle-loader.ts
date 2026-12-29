import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import type { DomainModule, ModuleManifest } from "@visualbridge/domain-v2";

export interface V2ModuleBundleExports {
  readonly manifest: ModuleManifest;
  readonly createDocumentType: DomainModule["createDocumentType"];
  readonly module?: DomainModule;
}

/** 从发布 bundle 加载 V2 模块。Bundle 是 CJS，使用 import 统一兼容 Node 宿主和测试运行器。 */
export async function loadV2ModuleBundle(filePath: string, expectedHash?: string): Promise<DomainModule> {
  const bytes = await readFile(filePath);
  if (expectedHash !== undefined) {
    const actualHash = createHash("sha256").update(bytes).digest("hex");
    const normalized = expectedHash.startsWith("sha256:") ? expectedHash.slice("sha256:".length) : expectedHash;
    if (actualHash !== normalized) throw new Error(`V2 module bundle '${filePath}' hash mismatch`);
  }
  const loaded = await import(pathToFileURL(filePath).href) as unknown as Partial<V2ModuleBundleExports>;
  const manifest = loaded.manifest;
  const createDocumentType = loaded.createDocumentType;
  if (manifest === undefined || manifest.apiVersion !== 2 || typeof manifest.id !== "string" || typeof manifest.editor !== "string") {
    throw new Error(`V2 module bundle '${filePath}' has an invalid manifest`);
  }
  if (typeof createDocumentType !== "function") throw new Error(`V2 module bundle '${filePath}' does not export createDocumentType`);
  return { manifest, createDocumentType };
}
