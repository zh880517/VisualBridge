import type { JsonObject, LoadedModule, ModuleLoader, ModuleLoadResult } from "./moduleLoader";

// 结构约束仅用于导航。完整注册类型由各宿主注入，NodeHost 不依赖 SDK 包装层。
interface RegistryRegistration {
  readonly editors: readonly {
    readonly editor: string;
    readonly semantic: { readonly references: readonly { readonly kind: string }[] };
  }[];
}

export interface ResolvedProjectEditor<TRegistration extends RegistryRegistration> {
  readonly moduleId: string;
  readonly editor: string;
  readonly hash: string;
  readonly options: JsonObject | undefined;
  readonly generation: number;
  readonly registration: TRegistration["editors"][number];
  readonly module: LoadedModule<TRegistration>;
}

/**
 * 工程的一次装载结果。宿主以工程文件为键整体替换本对象，重载请新建 loader。
 * 同名 editor 与 kind 不跨工程查找，只有完成全部校验的模块才会占用名称。
 */
export class ProjectModuleRegistry<TRegistration extends RegistryRegistration> {
  public readonly result: ModuleLoadResult<TRegistration>;
  private readonly editors = new Map<string, ResolvedProjectEditor<TRegistration>>();
  private readonly kinds = new Map<string, ResolvedProjectEditor<TRegistration>>();
  private disposed = false;

  public constructor(
    public readonly loader: ModuleLoader<TRegistration>,
    public readonly generation: number,
  ) {
    this.result = loader.result;
    for (const module of this.result.modules) {
      if (module.status !== "loaded" || !module.registration || !module.hash) continue;
      for (const registration of module.registration.editors) {
        const editor = registration.editor;
        const entry: ResolvedProjectEditor<TRegistration> = Object.freeze({
          moduleId: module.id,
          editor,
          hash: module.hash,
          options: module.options,
          generation,
          registration,
          module,
        });
        this.editors.set(editor, entry);
        for (const reference of registration.semantic.references) this.kinds.set(reference.kind, entry);
      }
    }
  }

  public resolveEditor(editor: string): ResolvedProjectEditor<TRegistration> | undefined {
    return this.editors.get(editor);
  }

  public listEditors(): readonly ResolvedProjectEditor<TRegistration>[] {
    return [...this.editors.values()];
  }

  public resolveReferenceKind(kind: string): ResolvedProjectEditor<TRegistration> | undefined {
    return this.kinds.get(kind);
  }

  /** 未提供该 editor 时优先报告声明它的失败模块，否则返回本工程的装载诊断。 */
  public unavailableReason(editor: string): string | undefined {
    if (this.disposed) return "Project modules have been disposed.";
    if (this.editors.has(editor)) return undefined;
    const owner = this.result.modules.find((module) => module.manifest?.editors.includes(editor));
    return (owner?.diagnostics ?? this.result.diagnostics).find((d) => d.severity === "error")?.message
      ?? `Editor '${editor}' is not registered in this Project.`;
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.editors.clear();
    this.kinds.clear();
    this.loader.dispose();
  }
}
