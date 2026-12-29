import { pathToFileURL } from "node:url";
import type { DomainModule, ModuleManifest } from "@visualbridge/domain-v2";

export interface V2ModuleBundleExports {
  readonly manifest: ModuleManifest;
  readonly createDocumentType: DomainModule["createDocumentType"];
  readonly module?: DomainModule;
}

/** 从发布 bundle 加载 V2 模块。Bundle 是 CJS，使用 import 统一兼容 Node 宿主和测试运行器。 */
export async function loadV2ModuleBundle(filePath: string): Promise<DomainModule> {
  const loaded = await import(pathToFileURL(filePath).href) as unknown as Partial<V2ModuleBundleExports>;
  const manifest = loaded.manifest;
  const createDocumentType = loaded.createDocumentType;
  if (manifest === undefined || manifest.apiVersion !== 2 || typeof manifest.id !== "string" || typeof manifest.editor !== "string") {
    throw new Error(`V2 module bundle '${filePath}' has an invalid manifest`);
  }
  if (typeof createDocumentType !== "function") throw new Error(`V2 module bundle '${filePath}' does not export createDocumentType`);
  return { manifest, createDocumentType };
}
