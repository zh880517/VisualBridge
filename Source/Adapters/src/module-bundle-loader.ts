import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import type { DomainModule, ModuleManifest } from "@visualbridge/domain";

/** 三产物运行时清单的公共部分。清单由 Builder 生成，Loader 只消费并校验它。 */
export interface ArtifactManifestBase {
  readonly kind: string;
  readonly protocolVersion?: string | number | null;
  readonly runtimeApiVersion?: number;
  readonly buildId?: string;
}

export interface SharedRuntimeManifest extends ArtifactManifestBase {
  readonly kind: "shared-runtime";
}

export interface ModuleBundleManifest extends ArtifactManifestBase {
  readonly kind: "module-bundle";
  readonly modules: readonly { readonly id: string; readonly editor: string; readonly apiVersion: number }[];
  readonly sharedSha256: string;
}

export interface McpBundleManifest extends ArtifactManifestBase {
  readonly kind: "mcp-bundle";
  readonly tools: readonly { readonly name: string }[];
  readonly exportTools?: readonly { readonly name: string; readonly moduleId: string }[];
  readonly sharedSha256: string;
  readonly modulesSha256: string;
}

export interface SharedBundleExports {
  readonly manifest: SharedRuntimeManifest;
}

export interface CombinedModuleBundleExports {
  readonly manifest: ModuleBundleManifest;
  readonly modules?: readonly DomainModule[];
  readonly moduleRegistry?: { readonly list: () => readonly DomainModule[] };
  readonly registry?: { readonly list: () => readonly DomainModule[] };
}

export interface McpBundleExports {
  readonly manifest: McpBundleManifest;
  readonly registry?: unknown;
  readonly createRegistry?: (...args: readonly unknown[]) => unknown;
  readonly serializers?: readonly unknown[];
}

export interface ModuleArtifacts {
  readonly shared: string;
  readonly modules: string;
  readonly mcp?: string;
}

export interface LoadedModuleArtifacts {
  readonly shared: SharedBundleExports;
  readonly modules: readonly DomainModule[];
  readonly mcp?: McpBundleExports | undefined;
  readonly sharedSha256: string;
  readonly modulesSha256: string;
}

export interface ModuleBundleExports {
  readonly manifest: ModuleManifest;
  readonly createDocumentType: DomainModule["createDocumentType"];
  readonly module?: DomainModule;
}

const asExports = <T extends object>(value: T & { readonly default?: unknown }): T => {
  if (value.default !== undefined && typeof value.default === "object" && value.default !== null) {
    return value.default as T;
  }
  return value;
};

const normalizeHash = (value: string): string => value.startsWith("sha256:") ? value.slice("sha256:".length) : value;

const hashBytes = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

const sharedBundleCache = new Map<string, Promise<SharedBundleExports & { readonly sha256: string }>>();
const moduleBundleCache = new Map<string, Promise<{ readonly manifest: ModuleBundleManifest; readonly modules: readonly DomainModule[]; readonly sha256: string }>>();
const mcpBundleCache = new Map<string, Promise<McpBundleExports & { readonly sha256: string }>>();

async function readArtifact(filePath: string, expectedHash?: string): Promise<{ readonly bytes: Uint8Array; readonly sha256: string }> {
  const bytes = await readFile(filePath);
  const sha256 = hashBytes(bytes);
  if (expectedHash !== undefined && sha256 !== normalizeHash(expectedHash)) {
    throw new Error(`artifact '${filePath}' hash mismatch`);
  }
  return { bytes, sha256 };
}

function assertManifestKind(value: unknown, kind: string, filePath: string): asserts value is ArtifactManifestBase {
  if (typeof value !== "object" || value === null || (value as { kind?: unknown }).kind !== kind) {
    throw new Error(`artifact '${filePath}' has an invalid ${kind} manifest`);
  }
}

function assertDigest(value: unknown, label: string, filePath: string): asserts value is string {
  if (typeof value !== "string" || !/^(?:sha256:)?[0-9a-f]{64}$/u.test(value)) {
    throw new Error(`artifact '${filePath}' has an invalid ${label}`);
  }
}

/** 加载并校验 shared.js。该函数不求值任何模块代码之外的入口。 */
export async function loadSharedBundle(filePath: string, expectedHash?: string): Promise<SharedBundleExports & { readonly sha256: string }> {
  const key = `${filePath}\u0000${expectedHash ?? ""}`;
  const cached = sharedBundleCache.get(key);
  if (cached !== undefined) return cached;
  const pending = (async () => {
    const { sha256 } = await readArtifact(filePath, expectedHash);
    const loaded = asExports(await import(pathToFileURL(filePath).href) as unknown as SharedBundleExports & { readonly default?: unknown });
    assertManifestKind(loaded.manifest, "shared-runtime", filePath);
    return { manifest: loaded.manifest as SharedRuntimeManifest, sha256 };
  })();
  sharedBundleCache.set(key, pending);
  return pending;
}

/** 加载 combined modules Bundle，并保证 editor、module ID 与依赖摘要都唯一且完整。 */
export async function loadCombinedModuleBundle(
  filePath: string,
  sharedSha256: string,
  expectedHash?: string,
): Promise<{ readonly manifest: ModuleBundleManifest; readonly modules: readonly DomainModule[]; readonly sha256: string }> {
  const key = `${filePath}\u0000${sharedSha256}\u0000${expectedHash ?? ""}`;
  const cached = moduleBundleCache.get(key);
  if (cached !== undefined) return cached;
  const pending = (async () => {
    const { sha256 } = await readArtifact(filePath, expectedHash);
    const loaded = asExports(await import(pathToFileURL(filePath).href) as unknown as CombinedModuleBundleExports & { readonly default?: unknown });
    assertManifestKind(loaded.manifest, "module-bundle", filePath);
    const manifest = loaded.manifest as ModuleBundleManifest;
    assertDigest(manifest.sharedSha256, "sharedSha256", filePath);
    if (normalizeHash(manifest.sharedSha256) !== normalizeHash(sharedSha256)) throw new Error(`module bundle '${filePath}' shared dependency mismatch`);
    const modules = loaded.modules ?? loaded.moduleRegistry?.list() ?? loaded.registry?.list() ?? [];
    if (!Array.isArray(modules) || modules.length === 0) throw new Error(`module bundle '${filePath}' does not export a module registry`);
    const ids = new Set<string>();
    const editors = new Set<string>();
    for (const module of modules) {
      if (module === null || typeof module !== "object" || typeof module.manifest?.id !== "string" || typeof module.manifest?.editor !== "string") {
        throw new Error(`module bundle '${filePath}' contains an invalid module`);
      }
      if (ids.has(module.manifest.id)) throw new Error(`module bundle '${filePath}' contains duplicate module '${module.manifest.id}'`);
      if (editors.has(module.manifest.editor)) throw new Error(`module bundle '${filePath}' contains duplicate editor '${module.manifest.editor}'`);
      ids.add(module.manifest.id);
      editors.add(module.manifest.editor);
    }
    if (Array.isArray(manifest.modules)) {
      const expected = manifest.modules.map((entry) => `${entry.id}\u0000${entry.editor}`).sort();
      const actual = modules.map((module) => `${module.manifest.id}\u0000${module.manifest.editor}`).sort();
      if (expected.length !== actual.length || expected.some((entry, index) => entry !== actual[index])) throw new Error(`module bundle '${filePath}' module manifest mismatch`);
    }
    return { manifest, modules, sha256 };
  })();
  moduleBundleCache.set(key, pending);
  return pending;
}

/** 延迟加载 mcp.js，并校验它对 shared/modules 的摘要引用。 */
export async function loadMcpBundle(
  filePath: string,
  dependencies: { readonly sharedSha256: string; readonly modulesSha256: string },
  expectedHash?: string,
): Promise<McpBundleExports & { readonly sha256: string }> {
  const key = `${filePath}\u0000${dependencies.sharedSha256}\u0000${dependencies.modulesSha256}\u0000${expectedHash ?? ""}`;
  const cached = mcpBundleCache.get(key);
  if (cached !== undefined) return cached;
  const pending = (async () => {
    const { sha256 } = await readArtifact(filePath, expectedHash);
    const loaded = asExports(await import(pathToFileURL(filePath).href) as unknown as McpBundleExports & { readonly default?: unknown });
    assertManifestKind(loaded.manifest, "mcp-bundle", filePath);
    const manifest = loaded.manifest as McpBundleManifest;
    assertDigest(manifest.sharedSha256, "sharedSha256", filePath);
    assertDigest(manifest.modulesSha256, "modulesSha256", filePath);
    if (normalizeHash(manifest.sharedSha256) !== normalizeHash(dependencies.sharedSha256)) throw new Error(`MCP bundle '${filePath}' shared dependency mismatch`);
    if (normalizeHash(manifest.modulesSha256) !== normalizeHash(dependencies.modulesSha256)) throw new Error(`MCP bundle '${filePath}' modules dependency mismatch`);
    return { ...loaded, manifest, sha256 };
  })();
  mcpBundleCache.set(key, pending);
  return pending;
}

/** 一次加载一个工程的三份产物。MCP 产物保持按需延迟的语义。 */
export async function loadModuleArtifacts(
  artifacts: ModuleArtifacts,
  expectedHashes: Partial<Record<keyof ModuleArtifacts, string>> = {},
): Promise<LoadedModuleArtifacts> {
  const shared = await loadSharedBundle(artifacts.shared, expectedHashes.shared);
  const modules = await loadCombinedModuleBundle(artifacts.modules, shared.sha256, expectedHashes.modules);
  const mcp = artifacts.mcp === undefined ? undefined : await loadMcpBundle(artifacts.mcp, { sharedSha256: shared.sha256, modulesSha256: modules.sha256 }, expectedHashes.mcp);
  return { shared, modules: modules.modules, mcp, sharedSha256: shared.sha256, modulesSha256: modules.sha256 };
}

/** 从发布 bundle 加载 模块。Bundle 是 CJS，使用 import 统一兼容 Node 宿主和测试运行器。 */
export async function loadModuleBundle(filePath: string, expectedHash?: string): Promise<DomainModule> {
  await readArtifact(filePath, expectedHash);
  const loaded = asExports(await import(pathToFileURL(filePath).href) as unknown as Partial<ModuleBundleExports> & { readonly default?: unknown });
  const manifest = loaded.manifest;
  const createDocumentType = loaded.createDocumentType;
  if (manifest === undefined || manifest.apiVersion !== 2 || typeof manifest.id !== "string" || typeof manifest.editor !== "string") {
    throw new Error(`module bundle '${filePath}' has an invalid manifest`);
  }
  if (typeof createDocumentType !== "function") throw new Error(`module bundle '${filePath}' does not export createDocumentType`);
  return { manifest, createDocumentType };
}
