/**
 * 由 ModuleLoader 支撑的注册源（C2 取代 `inProcessModuleSource.ts`）。
 *
 * 职责：
 * - 按 Project 建一个 `ModuleLoader`（`Tools/NodeHost` 里唯一一份装载实现：entry 解析、字节读取、
 *   hash 校验、bundle 求值、注册面校验、editor/reference/debug 冲突裁决、`options` 校验）。
 * - 未受信任（或 `VB_SKIP_MODULES=1`）时**不求值任何 bundle**：loader 根本不创建，宿主只看到
 *   `authorization`，因此不需要任何静态 id→editor 表。
 * - 把 bundle 里的 webview 文本解包到 `<globalStorage>/modules/<sha256>/`，并清理无人引用的
 *   旧目录（引用集 = **所有**已装载 Project 的并集，见 `webviewAssets.ts`）。
 * - 把每个已装载模块的 `semantic`/`catalog`/`create` facet 登记到 `documentFacetRegistry`，
 *   供不按 editor 分支的宿主代码（语义索引、Catalog、创建、引用重构）使用。
 */
import type * as vscode from "vscode";
import { HOST_MODULE_SDK_VERSION, ModuleLoader, ProjectModuleRegistry, type LoadedModule } from "@visualbridge/node-host";
import type { MODULE_SDK_VERSION, ModuleRegistration } from "@visualbridge/module-sdk";
import type { ProjectContext } from "../project/projectRegistry";
import { moduleDefinitionKey, publishDocumentFacets, unregisterDocumentFacets } from "./documentFacetRegistry";
import {
  resolveModuleAuthorization,
  type HostLoadedModule,
  type HostModuleBundle,
  type HostModuleRegistration,
  type HostModuleWebviewAsset,
  type ModuleRegistrationSource,
  type ModuleSourceAuthorization,
} from "./moduleRegistration";
import { cleanModuleWebviewDirectories, unpackModuleWebviews } from "./webviewAssets";

/** `VB_SKIP_MODULES=1`：受信任时也跳过模块装载，用于隔离排查（附录 D.6）。 */
export const SKIP_MODULES_ENV = "VB_SKIP_MODULES";

export interface BundleModuleSourceOptions {
  /** `<globalStorage>/modules` 的落盘位置。 */
  readonly modulesRoot: vscode.Uri;
  readonly output: vscode.OutputChannel;
  /** Workspace Trust；每次 `prepare` 都重新读，授予信任后无需重载窗口。 */
  readonly isTrusted: () => boolean;
  /** `vscode.Uri.file` 的替身；单元测试不加载 vscode 运行时。 */
  readonly toUri?: (path: string) => vscode.Uri;
  readonly env?: NodeJS.ProcessEnv;
}

interface ProjectEntry {
  readonly project: ProjectContext;
  readonly definitionKey: string;
  /** 建立该条目时的授权态；与当前授权不同就必须重走装载/释放（撤回授权的唯一兜底）。 */
  readonly authorization: ModuleSourceAuthorization;
  readonly registry: ProjectModuleRegistry<ModuleRegistration>;
  modules: readonly HostLoadedModule[];
  readonly hashes: readonly string[];
  /** 宿主判定不可用的模块（注入失败等）；重新登记 facet 时排除。 */
  readonly rejected: Set<string>;
}

export function createBundleModuleSource(options: BundleModuleSourceOptions): ModuleRegistrationSource {
  const requests = new Map<string, number>();
  let disposed = false;
  let generation = 0;
  const entries = new Map<string, ProjectEntry>();
  /** 仅测试用：`disposeEntry` 次数。 */
  let disposedEntriesValue = 0;
  const disposedProjectKeysValue: string[] = [];
  const env = options.env ?? process.env;
  const skipModules = env[SKIP_MODULES_ENV] === "1";
  const toUri = options.toUri ?? defaultToUri;
  /** 与宿主共用的 D.6 判据（Trusted 且本地 file scheme）。 */
  const authorizationFor = (project: ProjectContext): ModuleSourceAuthorization => resolveModuleAuthorization({
    trusted: options.isTrusted(),
    rootScheme: project.rootUri.scheme,
    skipModules,
  });
  // 串行解包，避免不同工程同时写同一 hash 的资产。
  let assetQueue: Promise<unknown> = Promise.resolve();

  const source: ModuleRegistrationSource = {
    get authorization(): ModuleSourceAuthorization {
      // **只用于进程级提示**（例如设置面板的开关状态），不能拿来做 Project 级判断：
      // 真实 scheme 依赖具体 Project，Project 级分支必须调 `authorizationFor(project)`。
      return resolveModuleAuthorization({ trusted: options.isTrusted(), rootScheme: "file", skipModules });
    },
    authorizationFor,
    cleanStaleWebviews: cleanStaleAssets,
    async prepare(project, force = false, canPublish = () => true) {
      if (disposed) return;
      const key = project.markerUri.toString();
      const request = ++generation;
      requests.set(key, request);
      const current = () => !disposed && requests.get(key) === request && canPublish();
      // 同一轮刷新只启动最后一个请求，慢 activate 不阻塞其他工程或后来的重载。
      await Promise.resolve();
      await prepareOnce(project, force, request, current);
    },
    modules(project) {
      return entries.get(project.markerUri.toString())?.modules ?? [];
    },
    refreshStale: async (project) => {
      const entry = entries.get(project.markerUri.toString());
      if (entry === undefined) return [];
      const result = await entry.registry.loader.refreshStale();
      if (entry !== entries.get(project.markerUri.toString())) return [];
      const stale: string[] = [];
      for (const module of result.modules) {
        if (module.status !== "stale") continue;
        stale.push(module.id);
      }
      if (stale.length === 0) return [];
      // 只更新状态与诊断：bundle 仍留在原解包目录，直到用户确认重载。
      entry.modules = entry.modules.map((module) => {
        const refreshed = result.modules.find((candidate) => candidate.id === module.id);
        return refreshed === undefined || refreshed.status !== "stale"
          ? module
          : { ...module, status: "stale", diagnostics: [...refreshed.diagnostics] };
      });
      return stale;
    },
    rejectModule(projectKey, moduleId) {
      const entry = entries.get(projectKey);
      if (entry === undefined) return;
      entry.rejected.add(moduleId);
      publishDocumentFacets(entry.project, entry.registry, entry.rejected);
    },
    disposeProject(projectKey) {
      requests.delete(projectKey);
      unregisterDocumentFacets(projectKey);
      const entry = entries.get(projectKey);
      if (entry === undefined) return;
      entries.delete(projectKey);
      disposeEntry(projectKey, entry.registry);
    },
    dispose() {
      disposed = true;
      requests.clear();
      for (const [key, entry] of [...entries]) {
        entries.delete(key);
        unregisterDocumentFacets(key);
        disposeEntry(key, entry.registry);
      }
    },
    get evaluatedModuleIds(): readonly string[] {
      const ids = new Set<string>();
      for (const entry of entries.values()) {
        for (const module of entry.modules) {
          if (module.status === "loaded") ids.add(module.id);
        }
      }
      return [...ids].sort();
    },
    /** 仅测试用：`disposeEntry` 的调用次数与命中的 Project（证明 loader 与模块注册真的被释放）。 */
    testCounters: () => ({
      disposedEntries: disposedEntriesValue,
      disposedProjectKeys: [...disposedProjectKeysValue],
    }),
  };
  return source;

  function defaultToUri(path: string): vscode.Uri {
    // 延迟 require vscode：单元测试直接 import 本模块时不需要 vscode 运行时。
    const runtime = require("vscode") as typeof import("vscode");
    return runtime.Uri.file(path);
  }

  async function prepareOnce(project: ProjectContext, force: boolean, request: number, current: () => boolean): Promise<void> {
    if (!current()) return;
    const key = project.markerUri.toString();
    const definitionKey = moduleDefinitionKey(project);
    // 授权判据必须**先于**幂等短路：生产路径 `ensureProject` 用 `force=false`，
    // 若先按 definitionKey 短路，会话中撤回信任（或 Project Root 变成远端 scheme）时
    // 既不释放旧 loader 也不注销 facet，注册源会一直报 loaded。
    const authorization = authorizationFor(project);
    const previous = entries.get(key);
    if (!force
      && previous !== undefined
      && previous.definitionKey === definitionKey
      && previous.authorization === authorization) {
      return;
    }
    if (authorization !== "trusted") {
      source.disposeProject(key);
      return;
    }
    const loader = await ModuleLoader.create<ModuleRegistration>({
      projectRoot: project.rootUri.fsPath,
      externRoot: project.definition.externRoot,
      moduleRoot: project.definition.moduleRoot ?? ".",
      projectId: project.definition.projectId,
      documentTypes: project.definition.documentTypes,
      modules: project.definition.modules,
      sharedTypeMetadata: project.definition.typeMetadata,
      trusted: true,
      sdkVersion: HOST_MODULE_SDK_VERSION satisfies typeof MODULE_SDK_VERSION,
      log: (entry) => {
        const suffix = entry.details === undefined ? "" : ` ${JSON.stringify(entry.details)}`;
        options.output.appendLine(
          `[modules] ${entry.timestamp} ${entry.event}${entry.moduleId === undefined ? "" : ` ${entry.moduleId}`}`
          + `${entry.message === undefined ? "" : `: ${entry.message}`}${suffix}`,
        );
      },
    });
    const registry = new ProjectModuleRegistry(loader, request);
    let published = false;
    try {
      if (!current()) return;
      const preparing = assetQueue.then(() => current() ? buildEntry(project, registry) : undefined);
      assetQueue = preparing.then(() => undefined, () => undefined);
      const next = await preparing;
      if (!next) return;
      if (!current() || authorizationFor(project) !== "trusted") return;
      publishDocumentFacets(project, registry, next.rejected);
      entries.set(key, next);
      published = true;
      if (previous !== undefined) disposeEntry(key, previous.registry);
    } finally {
      if (!published) disposeEntry(key, registry);
    }
  }

  function disposeEntry(key: string, registry: ProjectModuleRegistry<ModuleRegistration>): void {
    disposedEntriesValue += 1;
    disposedProjectKeysValue.push(key);
    try {
      registry.dispose();
    } catch (errorValue) {
      options.output.appendLine(`[modules] dispose failed: ${String(errorValue)}`);
    }
  }

  async function buildEntry(project: ProjectContext, registry: ProjectModuleRegistry<ModuleRegistration>): Promise<ProjectEntry> {
    const loaded = registry.result.modules;
    const modulesRoot = options.modulesRoot.fsPath;
    const unpacked = await unpackModuleWebviews(
      modulesRoot,
      loaded
        .filter((module) => module.status === "loaded" && module.hash !== undefined)
        .map((module) => ({ moduleId: module.id, hash: module.hash!, webviews: module.webviews })),
    );
    const bundles = new Map<string, HostModuleBundle>();
    for (const item of unpacked) {
      const module = loaded.find((candidate) => candidate.id === item.moduleId);
      if (module?.registration === undefined) continue;
      const directory = toUri(item.directory);
      const webviews: Record<string, HostModuleWebviewAsset> = {};
      for (const [key, asset] of Object.entries(item.webviews)) {
        webviews[key] = {
          script: toUri(asset.script),
          style: toUri(asset.style),
          resourceRoot: directory,
        };
      }
      bundles.set(item.moduleId, {
        moduleId: item.moduleId,
        hash: module.hash!,
        registration: module.registration,
        webviews,
      });
    }

    const modules: HostLoadedModule[] = loaded.map((module) => ({
      id: module.id,
      entry: module.entry,
      status: module.status,
      diagnostics: module.diagnostics,
      manifest: module.manifest === undefined ? undefined : {
        id: module.manifest.id,
        version: module.manifest.version,
        apiVersion: module.manifest.apiVersion,
        ...(module.manifest.sdkVersion === undefined ? {} : { sdkVersion: module.manifest.sdkVersion }),
        ...(module.manifest.metadata === undefined ? {} : { metadata: module.manifest.metadata }),
        editors: module.manifest.editors,
      },
      registration: registrationView(module),
      bundle: bundles.get(module.id),
      hash: module.hash,
      declaredHash: module.declaredHash,
      ...(module.metadataHash === undefined ? {} : { metadataHash: module.metadataHash }),
    }));

    return {
      project,
      definitionKey: moduleDefinitionKey(project),
      // 走到这里必然已通过授权判据，与 `prepareOnce` 算出的那一次一致。
      authorization: "trusted",
      registry,
      modules,
      hashes: unpacked.map((item) => item.hash),
      rejected: new Set<string>(),
    };
  }

  async function cleanStaleAssets(): Promise<void> {
    const cleaning = assetQueue.then(cleanUnreferenced);
    assetQueue = cleaning.catch(() => undefined);
    return cleaning;
  }

  async function cleanUnreferenced(): Promise<void> {
    const referenced = new Set<string>();
    for (const entry of entries.values()) {
      for (const hash of entry.hashes) referenced.add(hash);
    }
    try {
      await cleanModuleWebviewDirectories(options.modulesRoot.fsPath, referenced);
    } catch (errorValue) {
      options.output.appendLine(`[modules] webview asset cleanup failed: ${String(errorValue)}`);
    }
  }
}

/** 注册表只需要 editor 归属与 `dispose`；`bundle` 里的完整注册面给 `moduleEditorFacets` 用。 */
function registrationView(module: LoadedModule<ModuleRegistration>): HostModuleRegistration | undefined {
  if (module.registration === undefined) return undefined;
  const registration = module.registration;
  return {
    editors: registration.editors.map((editor) => ({
      editor: editor.editor,
      webview: editor.webview,
      webviewTitle: editor.webviewTitle,
    })),
    dispose: () => registration.dispose?.(),
  };
}
