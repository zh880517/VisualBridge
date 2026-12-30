import type { DocumentType } from "./document.js";

export type ModuleEditor = "graph" | "entity" | "structured" | "table";
export const MODULE_API_VERSION = 2 as const;

export type BundleKind = "shared-runtime" | "module-bundle" | "mcp-bundle";

export interface SharedBundleManifest {
  readonly kind: "shared-runtime";
  readonly protocolVersion: number;
  readonly runtimeApiVersion: number;
  readonly buildId: string;
}

export interface ModuleBundleManifest {
  readonly kind: "module-bundle";
  readonly protocolVersion: number;
  readonly runtimeApiVersion: number;
  readonly buildId: string;
  readonly modules: readonly ModuleManifest[];
  readonly sharedSha256: string;
}

export interface McpBundleToolManifest {
  readonly name: string;
  readonly moduleId?: string;
  readonly facet: "host" | "domain" | "export";
  readonly version: string;
}

export interface McpBundleManifest {
  readonly kind: "mcp-bundle";
  readonly protocolVersion: number;
  readonly runtimeApiVersion: number;
  readonly buildId: string;
  readonly tools: readonly McpBundleToolManifest[];
  readonly sharedSha256: string;
  readonly modulesSha256: string;
}

export interface CombinedModuleBundle {
  readonly manifest: ModuleBundleManifest;
  readonly modules: readonly DomainModule[];
}

/**
 * Current 领域模块的稳定导出契约。
 *
 * 模块只暴露 manifest 和 DocumentType 工厂。宿主不依赖模块内部的 codec、Operation 或 UI 实现，
 * 也不通过动态 require 发现模块。发布包可以把同一份模块导出编译成 bundle，而组合根仍然只消费此接口。
 */
export interface ModuleManifest {
  readonly id: string;
  readonly editor: ModuleEditor;
  readonly apiVersion: typeof MODULE_API_VERSION;
}

export interface DomainModule {
  readonly manifest: ModuleManifest;
  readonly createDocumentType: (documentTypeId: string, catalogs?: readonly unknown[]) => DocumentType<any, any>;
}

/**
 * 目标项目在构建期应用的模块扩展。
 *
 * 扩展只针对一个稳定 editor，并通过返回新的模块包装公开模块契约。
 * 运行时仍只装载组合后的单一模块 owner，不能通过第二个 bundle 做 overlay。
 */
export interface DomainModuleExtension {
  readonly id: string;
  readonly editor: ModuleEditor;
  readonly apply: (module: DomainModule) => DomainModule;
}

function compareExtensionId(left: DomainModuleExtension, right: DomainModuleExtension): number {
  return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
}

function validateComposedModule(base: DomainModule, extension: DomainModuleExtension, module: DomainModule): void {
  if (module === null || typeof module !== "object" || typeof module.createDocumentType !== "function") {
    throw new Error(`Module extension '${extension.id}' returned an invalid module`);
  }
  if (module.manifest.id !== base.manifest.id || module.manifest.editor !== base.manifest.editor || module.manifest.apiVersion !== base.manifest.apiVersion) {
    throw new Error(`Module extension '${extension.id}' changed the module manifest`);
  }
}

/**
 * 在构建期按稳定 ID 合成模块扩展。
 *
 * 排序和重复检查在这里完成，保证相同源码输入不会依赖文件系统枚举顺序。
 */
export function composeDomainModule(base: DomainModule, extensions: readonly DomainModuleExtension[] = []): DomainModule {
  const seen = new Set<string>();
  const ordered = [...extensions].sort(compareExtensionId);
  let composed = base;
  for (const extension of ordered) {
    if (extension.id.length === 0 || seen.has(extension.id)) throw new Error(`Module extension id '${extension.id}' is duplicated or empty`);
    if (extension.editor !== base.manifest.editor) throw new Error(`Module extension '${extension.id}' targets '${extension.editor}', expected '${base.manifest.editor}'`);
    seen.add(extension.id);
    const next = extension.apply(composed);
    validateComposedModule(base, extension, next);
    composed = next;
  }
  return composed;
}

export class ModuleRegistry {
  private readonly modules = new Map<ModuleEditor, DomainModule>();
  private frozen = false;

  public register(module: DomainModule): void {
    if (this.frozen) throw new Error("Module registry is frozen");
    if (this.modules.has(module.manifest.editor)) throw new Error(`Module editor '${module.manifest.editor}' is already registered`);
    this.modules.set(module.manifest.editor, module);
  }

  public freeze(): void {
    this.frozen = true;
  }

  public get(editor: string): DomainModule {
    if (editor !== "graph" && editor !== "entity" && editor !== "structured" && editor !== "table") {
      throw new Error(`Unsupported module editor '${editor}'`);
    }
    const module = this.modules.get(editor);
    if (module === undefined) throw new Error(`Module editor '${editor}' is not registered`);
    return module;
  }

  public list(): readonly DomainModule[] {
    return [...this.modules.values()];
  }
}
