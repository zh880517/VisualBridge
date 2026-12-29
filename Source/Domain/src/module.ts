import type { DocumentType } from "./document.js";

export type ModuleEditor = "graph" | "entity" | "structured" | "table";

/**
 * V2 领域模块的稳定导出契约。
 *
 * 模块只暴露 manifest 和 DocumentType 工厂。宿主不依赖模块内部的 codec、Operation 或 UI 实现，
 * 也不通过动态 require 发现模块。发布包可以把同一份模块导出编译成 bundle，而组合根仍然只消费此接口。
 */
export interface ModuleManifest {
  readonly id: string;
  readonly editor: ModuleEditor;
  readonly apiVersion: 2;
}

export interface DomainModule {
  readonly manifest: ModuleManifest;
  readonly createDocumentType: (documentTypeId: string) => DocumentType<any, any>;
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
