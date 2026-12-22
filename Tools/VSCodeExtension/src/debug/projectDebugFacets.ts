import { DebugRouter } from "../bridge/debugRouter";
import type { DebugRecord } from "../bridge/debugStore";
import {
  DebugFacetHost,
  type DebugFacetHostOptions,
  type DebugFacetRenderEvent,
  type DebugFacetResetEvent,
  type DebugFacetSnapshot,
  type DebugFacetSource,
} from "./debugFacetRouter";

interface ProjectConsumer {
  readonly host: DebugFacetHost;
  readonly router: DebugRouter;
  readonly projectId: string;
  readonly sources: readonly DebugFacetSource[];
}

interface ProjectDebugOptions extends DebugFacetHostOptions {
  readonly documentOwner?: (documentId: string, category: string) => string | undefined;
  readonly boundProject?: () => string | undefined;
}

// 每条时间轴各持一份。外层按分类接收 Bridge 数据，内层按工程隔离模块、批次和失败状态。
export class ProjectDebugFacets {
  private readonly projects = new Map<string, ProjectConsumer>();
  private readonly routes = new Map<string, () => void>();
  private readonly owners = new Map<string, string>();
  private readonly ambiguous = new Set<string>();
  private readonly recordOwners = new WeakMap<DebugRecord, string | null>();
  private readonly renders = new Set<(event: DebugFacetRenderEvent) => void>();
  private readonly resets = new Set<(event: DebugFacetResetEvent) => void>();
  private readonly generic: DebugFacetHost;
  private replaying: ReadonlySet<string> | undefined;
  private sources: readonly DebugFacetSource[] = [];
  private fault: string | undefined;

  public constructor(private readonly options: ProjectDebugOptions) {
    this.generic = new DebugFacetHost(options);
  }

  public onDidRender(listener: (event: DebugFacetRenderEvent) => void) {
    this.renders.add(listener);
    return () => this.renders.delete(listener);
  }

  public onDidReset(listener: (event: DebugFacetResetEvent) => void) {
    this.resets.add(listener);
    return () => this.resets.delete(listener);
  }

  public rebuild(sources: readonly DebugFacetSource[], force = false): void {
    this.sources = sources;
    const groups = new Map<string, DebugFacetSource[]>();
    for (const source of sources) {
      const key = source.projectKey ?? source.context.project.projectId;
      const group = groups.get(key) ?? [];
      group.push(source);
      groups.set(key, group);
    }
    const changed = new Set<string>();
    const categories = new Set<string>();
    for (const [key, project] of this.projects) {
      const next = groups.get(key);
      if (!force && next?.length === project.sources.length && next.every((item, index) =>
        item.facet === project.sources[index]?.facet && item.context.project.projectId === project.projectId)) continue;
      for (const source of project.sources) {
        for (const category of source.facet.categories) {
          categories.add(category);
          for (const listener of this.resets) {
            listener({ projectKey: key, category, moduleId: source.moduleId, editor: source.editor, reason: "reload" });
          }
        }
      }
      project.host.dispose();
      this.projects.delete(key);
    }
    for (const [key, group] of groups) {
      if (this.projects.has(key)) continue;
      const router = new DebugRouter();
      const host = new DebugFacetHost({
        ...this.options,
        router,
        // 先登记所有工程，再由外层路由统一回放本次切换的工程。
        knownCategories: () => [],
        onRender: (event) => {
          for (const listener of this.renders) listener({ ...event, projectKey: key });
        },
        onReset: (event) => {
          for (const listener of this.resets) listener({ ...event, projectKey: key });
        },
      });
      host.setFaultInjectionForTest(this.fault);
      host.rebuild(group);
      this.projects.set(key, { router, host, sources: group, projectId: group[0]!.context.project.projectId });
      changed.add(key);
      for (const source of group) {
        for (const category of source.facet.categories) categories.add(category);
      }
    }
    for (const category of categories) this.register(category);
    this.replaying = changed;
    try {
      for (const category of this.options.knownCategories?.() ?? []) {
        if (this.candidates(category).some(([key]) => changed.has(key))) this.options.replay?.(category);
      }
    } finally {
      this.replaying = undefined;
    }
  }

  private register(category: string): void {
    this.routes.get(category)?.();
    this.routes.delete(category);
    const entries = this.candidates(category);
    if (!entries.length) return;
    if (entries.length > 1) this.ambiguous.add(category);
    const single = entries.length === 1 ? entries[0]![1].router : undefined;
    this.routes.set(category, this.options.router.register({
      categories: [category],
      accepts: () => true,
      consume: (record) => this.consume(record),
      reset: (reason) => {
        if (reason === "session") this.owners.clear();
        for (const [key, project] of entries) {
          if (!this.replaying || this.replaying.has(key)) project.router.ownerFor(category)?.reset?.(reason);
        }
      },
      // 跨工程分类不复用单工程关键帧。工程变动后外层 owner token 也随之更新。
      captureState: () => single?.captureMainState(category),
      restoreState: (state) => single?.restoreMainState(category, state) ?? false,
    }, "module:" + category));
  }

  private candidates(category: string) {
    return [...this.projects].filter(([, project]) => project.router.ownerFor(category) !== undefined);
  }

  private find(category: string, key?: string) {
    if (key) return this.projects.get(key)?.host;
    const list = this.candidates(category);
    return list.length === 1 ? list[0]![1].host : undefined;
  }

  private consume(record: DebugRecord): void {
    const { category, instanceId } = record;
    const instance = `${category}\u0000${instanceId}`;
    let key = this.recordOwners.get(record);
    if (key === undefined) {
      const candidates = this.candidates(category);
      const projectId = record.named.get("projectId")?.value;
      const documentId = record.named.get("documentId")?.value;
      const binding = this.options.boundProject?.();
      const matching = candidates.filter(([, item]) => item.projectId === projectId);
      const explicit = matching.length === 1 ? matching[0]![0] : undefined;
      const fromDocument = typeof documentId === "string" ? this.options.documentOwner?.(documentId, category) : undefined;
      const previous = this.owners.get(instance);
      const selected = binding ?? explicit ?? previous ?? fromDocument
        ?? (!this.ambiguous.has(category) && candidates.length === 1 ? candidates[0]![0] : undefined);
      key = selected && (projectId === undefined || explicit === selected)
        && (!previous || previous === selected) && (!fromDocument || fromDocument === selected) ? selected : null;
      this.recordOwners.set(record, key);
      if (key) {
        this.owners.set(instance, key);
        if (this.owners.size > 20000) this.owners.delete(this.owners.keys().next().value!);
      }
    }
    const project = key ? this.projects.get(key) : undefined;
    if (!key || !project?.router.ownerFor(category)) {
      this.options.log?.(`[debug] ${category}/${instanceId} 无法确认工程归属，仅显示通用记录。`);
      return;
    }
    if (!this.replaying || this.replaying.has(key)) project.router.replayToMain(record);
  }

  public windowSource(category: string, key?: string) { return this.find(category, key)?.windowSource(category); }
  public updatesFor(category: string, key?: string) { return this.find(category, key)?.updatesFor(category) ?? []; }
  public isHistoryTruncated(category: string) { return this.find(category)?.isHistoryTruncated(category) ?? false; }
  public replayCategory(category: string) { return this.generic.replayCategory(category); }
  public reloadForTest() { this.rebuild(this.sources, true); }
  public routeSummaryForTest() { return [...this.projects.values()].flatMap(({ host }) => host.routeSummaryForTest()); }
  public flushForTest() { for (const { host } of this.projects.values()) host.flushForTest(); }
  public setFaultInjectionForTest(category: string | undefined) {
    this.fault = category;
    for (const { host } of this.projects.values()) host.setFaultInjectionForTest(category);
  }

  public snapshot(): DebugFacetSnapshot {
    const base = this.generic.snapshot();
    const windows = base.windows.filter((item) => !this.routes.has(item.category));
    let pending = 0, batches = 0, failures = 0, lateRecords = 0;
    for (const [projectKey, { host, projectId }] of this.projects) {
      const snapshot = host.snapshot();
      pending += snapshot.pending;
      batches += snapshot.batches;
      failures += snapshot.failures;
      lateRecords += snapshot.lateRecords;
      for (const window of snapshot.windows) {
        const title = this.ambiguous.has(window.category) ? `${projectId} · ${window.title}` : window.title;
        windows.push({ ...window, title, projectKey,
          replay: base.windows.find((item) => item.category === window.category)?.replay });
      }
    }
    return { ...base, windows, pending, batches, failures, lateRecords };
  }

  public dispose(): void {
    for (const unregister of this.routes.values()) unregister();
    this.routes.clear();
    for (const { host } of this.projects.values()) host.dispose();
    this.projects.clear();
    this.generic.dispose();
    this.renders.clear();
    this.resets.clear();
  }
}
