import { AsyncLocalStorage } from "node:async_hooks";
import path from "node:path";
import type {
  CatalogFacet,
  CreateFacet,
  DocumentFacet,
  DocumentLifecyclePhysicalSourceHash,
  JsonValue,
  McpFacet,
  ProjectModuleDefinition,
} from "@visualbridge/core";
import { HOST_MODULE_SDK_VERSION, ModuleLoader, ProjectModuleRegistry } from "@visualbridge/node-host";
import type { MODULE_SDK_VERSION, ModuleRegistration } from "@visualbridge/module-sdk";
import {
  readModulesEnabled,
  verifyModuleEntry,
  type EditorReport,
  type ModuleEntryReport,
  type ModuleStatus,
} from "./moduleAuthorization.js";
import { VisualBridgeMcpError, type ProjectContext } from "./projectWorkspace.js";

/** 工具的路由单位是一个 editor。同一模块的不同 editor 共享模块身份和 options。 */
export interface ActiveModule {
  readonly id: string;
  readonly editor: string;
  readonly hash: string;
  readonly options: JsonValue | undefined;
  readonly facet: DocumentFacet;
  readonly catalog: CatalogFacet;
  readonly mcp: McpFacet<unknown, unknown>;
  readonly create: CreateFacet | undefined;
}

export interface ProjectModuleSet {
  readonly enabled: boolean;
  readonly reports: readonly ModuleEntryReport[];
  readonly active: readonly ActiveModule[];
  readonly sources: readonly DocumentLifecyclePhysicalSourceHash[];
}

interface LoadedProject {
  readonly key: string;
  readonly set: ProjectModuleSet;
  readonly registry: ProjectModuleRegistry<ModuleRegistration> | undefined;
  readers: number;
  retired: boolean;
}

interface ProjectSlot {
  current?: LoadedProject;
  queue: Promise<void>;
}

interface RequestEntry {
  readonly definition: string;
  readonly result: Promise<LoadedProject>;
}

function retire(project: LoadedProject | undefined): void {
  if (project === undefined) return;
  project.retired = true;
  if (project.readers === 0) project.registry?.dispose();
}

export class McpModuleRegistry {
  private readonly slots = new Map<string, ProjectSlot>();
  private readonly request = new AsyncLocalStorage<Map<string, RequestEntry>>();
  private generation = 0;
  private disposed = false;

  public constructor(
    public readonly enabled: boolean,
    private readonly workspaceRoot: string,
    private readonly diagnosticsChannel: (message: string) => void = () => undefined,
  ) {}

  public static fromEnvironment(
    environment: NodeJS.ProcessEnv,
    workspaceRoot: string,
    diagnostics?: (message: string) => void,
  ): McpModuleRegistry {
    return new McpModuleRegistry(readModulesEnabled(environment), workspaceRoot, diagnostics);
  }

  /** 工具内部的文档、索引与引用递归装载只核验一次。并发请求切代时保留旧实例至读者退出。 */
  public async withRequest<T>(action: () => Promise<T>): Promise<T> {
    const entries = new Map<string, RequestEntry>();
    try {
      return await this.request.run(entries, action);
    } finally {
      for (const { result } of entries.values()) {
        const project = await result.catch(() => undefined);
        if (project && --project.readers === 0 && project.retired) project.registry?.dispose();
      }
    }
  }

  public async modulesFor(project: ProjectContext): Promise<ProjectModuleSet> {
    if (!this.enabled) {
      return {
        enabled: false,
        reports: project.definition.modules.map(({ id, entry }) => ({
          id, entry, status: "disabled", editors: [], diagnostics: [],
        })),
        active: [],
        sources: [],
      };
    }
    const key = project.absoluteProjectFile;
    const definition = project.projectHash;
    const entries = this.request.getStore();
    const existing = entries?.get(key);
    if (existing !== undefined) {
      if (existing.definition !== definition) {
        throw new VisualBridgeMcpError("project.notFound", "The selected Project version changed during this request. Retry with fresh inputs.");
      }
      return (await existing.result).set;
    }
    if (this.disposed) throw new VisualBridgeMcpError("project.notFound", "Module registry is closed.");
    const slot: ProjectSlot = this.slots.get(key) ?? { queue: Promise.resolve() };
    this.slots.set(key, slot);
    // 仅串行化同一工程的核验与发布。不同工程、持有稳定快照的工具仍可并发运行。
    const result = slot.queue.then(async () => {
      if (this.slots.get(key) !== slot) throw new VisualBridgeMcpError("project.notFound", "Project closed.");
      try {
        const loaded = await this.refresh(project, definition, slot.current);
        if (this.slots.get(key) !== slot) {
          retire(loaded);
          throw new VisualBridgeMcpError("project.notFound", "Project closed.");
        }
        if (loaded !== slot.current) retire(slot.current);
        slot.current = loaded;
        if (entries !== undefined) loaded.readers++;
        return loaded;
      } catch (error) {
        retire(slot.current);
        delete slot.current;
        throw error;
      }
    });
    slot.queue = result.then(() => undefined, () => undefined);
    entries?.set(key, { definition, result });
    return (await result).set;
  }

  public async requireModule(project: ProjectContext, editor: string): Promise<ActiveModule> {
    const modules = await this.modulesFor(project);
    const active = modules.active.find((entry) => entry.editor === editor);
    if (active !== undefined) return active;
    const owners = modules.reports.filter((report) => report.editors.some((entry) => entry.editor === editor));
    const owner = owners.find((report) => report.status === "loaded") ?? owners[0];
    const unavailable = owner ? [owner] : modules.reports.filter((entry) => entry.status !== "loaded");
    const reason = !modules.enabled ? "modulesDisabled"
      : owner?.status === "loaded" ? "missingCapabilities"
      : unavailable.some((entry) => entry.status === "untrusted") ? "moduleUntrusted"
      : unavailable.some((entry) => entry.status === "failed" || entry.status === "stale") ? "moduleFailed"
      : unavailable.length > 0 ? "moduleDisabled" : "moduleNotDeclared";
    throw new VisualBridgeMcpError(
      "document.editorUnsupported",
      reason === "modulesDisabled"
        ? `Module platform is disabled; set VISUALBRIDGE_MODULES_ENABLED=1 to use editor '${editor}'.`
        : `Editor '${editor}' is not available in this Project (${reason}).`,
      {
        editor,
        reason,
        missingCapabilities: owner?.editors.find((entry) => entry.editor === editor)?.missingCapabilities,
        supportedEditors: modules.active.map((entry) => entry.editor),
        modules: modules.reports.map((entry) => ({ id: entry.id, status: entry.status })),
      },
    );
  }

  public retainProjects(projects: readonly ProjectContext[]): void {
    const keys = new Set(projects.map((project) => project.absoluteProjectFile));
    for (const [key, slot] of this.slots) {
      if (keys.has(key)) continue;
      this.slots.delete(key);
      retire(slot.current);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.retainProjects([]);
  }

  private async refresh(
    project: ProjectContext,
    definition: string,
    previous: LoadedProject | undefined,
  ): Promise<LoadedProject> {
    const declarations = project.definition.modules;
    const verified = await Promise.all(declarations.map((entry) => verifyModuleEntry(project, entry, this.workspaceRoot)));
    const key = JSON.stringify([definition, verified]);
    if (previous?.key === key) return previous;

    const reports = new Map<string, ModuleEntryReport>();
    const evaluable: ProjectModuleDefinition[] = [];
    declarations.forEach((declared, index) => {
      const verification = verified[index]!;
      if (verification.status !== "loaded") {
        reports.set(declared.id, {
          id: declared.id, entry: declared.entry, status: verification.status,
          editors: [], diagnostics: verification.diagnostics,
        });
        return;
      }
      // 将本轮授权绑定到读到的字节。核验与 loader 二次读取之间发生替换时禁止求值。
      evaluable.push({ ...declared, hash: "sha256:" + verification.sha256 });
    });
    const active: ActiveModule[] = [];
    const sources: DocumentLifecyclePhysicalSourceHash[] = [];
    let registry: ProjectModuleRegistry<ModuleRegistration> | undefined;
    if (evaluable.length > 0) {
      const moduleRoot = project.definition.moduleRoot ?? ".";
      const loader = await ModuleLoader.create<ModuleRegistration>({
        projectRoot: project.projectRoot,
        moduleRoot,
        projectId: project.definition.projectId,
        documentTypes: project.definition.documentTypes,
        modules: evaluable,
        trusted: true,
        sdkVersion: HOST_MODULE_SDK_VERSION satisfies typeof MODULE_SDK_VERSION,
        log: (entry) => this.diagnosticsChannel(
          `[modules] ${entry.timestamp} ${entry.event}`
          + `${entry.moduleId === undefined ? "" : ` ${entry.moduleId}`}`
          + `${entry.message === undefined ? "" : `: ${entry.message}`}`,
        ),
      });
      try {
        registry = new ProjectModuleRegistry(loader, ++this.generation);
        for (const module of registry.result.modules) {
          const { id, entry, status, manifest, diagnostics } = module;
          const sha256 = module.hash?.replace(/^sha256:/u, "");
          if (status === "loaded" && sha256 !== undefined) {
            sources.push({
              // 外置 bundle 没有 Project-relative 物理路径，使用绝对路径让 CLI 读取与校验同一文件。
              path: moduleRoot === "."
                ? entry
                : path.resolve(project.projectRoot, ...moduleRoot.split("/"), ...entry.split("/")),
              hash: sha256,
            });
          }
          const editors: EditorReport[] = [];
          for (const editor of manifest?.editors ?? []) {
            const resolved = registry.resolveEditor(editor);
            if (resolved?.moduleId !== id) {
              editors.push({ editor, moduleStatus: status, adapterAvailable: false });
              continue;
            }
            const { semantic, catalog, mcp, create, operationSchema } = resolved.registration;
            const report = {
              editor, moduleStatus: status,
              ...(operationSchema === undefined ? {} : { operationSchema }),
            };
            if (catalog === undefined || mcp === undefined) {
              editors.push({
                ...report, adapterAvailable: false,
                missingCapabilities: [
                  ...(catalog === undefined ? ["catalog"] : []),
                  ...(mcp === undefined ? ["mcp"] : []),
                ],
              });
              continue;
            }
            editors.push({ ...report, adapterAvailable: true });
            active.push({
              id, editor, hash: resolved.hash, options: resolved.options,
              facet: semantic, catalog, mcp, create,
            });
          }
          reports.set(id, {
            id, entry, status, diagnostics, editors,
            ...(manifest === undefined ? {} : { version: manifest.version }),
            ...(manifest?.sdkVersion === undefined ? {} : { sdkVersion: manifest.sdkVersion }),
            ...(sha256 === undefined ? {} : { sha256 }),
          });
        }
      } catch (error) {
        loader.dispose();
        throw error;
      }
    }
    return {
      key, registry, readers: 0, retired: false,
      set: { enabled: true, reports: declarations.map(({ id }) => reports.get(id)!), active, sources },
    };
  }
}

export type { ModuleEntryReport, ModuleStatus };
