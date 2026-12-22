/**
 * 通用文档编辑器入口（B2）。
 *
 * 按 `HostModuleRegistry` 的 editor 可用性分派到两类会话：
 * - `storage: "text"` → `ModuleTextEditorSession`（Entity / Graph / Structured 共用一份实现）；
 * - `storage: "sources"` → 交给多源编辑器视图（`ModuleSourcesEditorProvider`）。
 *
 * 宿主内不再有按 `editor` 字面量分支的会话代码：领域差异全部来自模块的 `session` / `storage`
 * facet（进程内适配见 `moduleEditorFacets.ts`，C2 换成 ModuleLoader）。模块不可用时仍回退 B1 的
 * 只读 Shell，保持 Restricted Mode 门禁。
 */
import * as nodePath from "node:path";
import * as vscode from "vscode";
import { isTextPreview } from "./referenceLocation";
import type { DocumentMatch, ProjectRegistry } from "../project/projectRegistry";
import type { HostModuleRegistry } from "../modules/hostModuleRegistry";
import type { ModuleEditorAvailability, ModuleEditorFallbackReason } from "../modules/moduleRegistration";
import type { WorkspaceReferenceService } from "../reference/workspaceReferenceService";
import { SOURCES_EDITOR_VIEW_TYPE } from "../document/moduleSourcesEditorProvider";
import { assertDocumentRoute, loadModuleEditorFacets, type ModuleEditorFacets } from "./moduleEditorFacets";
import { ModuleTextEditorSession } from "./moduleTextEditorSession";
import { createReadonlyShellHtml, readonlyShellTitle } from "./readonlyShell";
import {
  DEBUG_FACET_RESET_MESSAGE,
  matchesDebugFacetDocument,
  type DebugFacetWindowBridge,
  type DebugFacetWindowMessage,
  type DebugFacetWindowTarget,
} from "../debug/debugFacetWindowBridge";

export const DEFAULT_EDITOR_VIEW_TYPE = "visualbridge.documentEditor";
export const OPTIONAL_EDITOR_VIEW_TYPE = "visualbridge.documentEditor.option";

interface ReadonlyShellState {
  readonly reason: ModuleEditorFallbackReason;
  readonly message: string;
  readonly moduleId?: string;
}

interface ReadonlyShell {
  readonly documentUri: vscode.Uri;
  readonly panel: vscode.WebviewPanel;
  readonly match: DocumentMatch;
  state: ReadonlyShellState;
  text: string | undefined;
}

export class DocumentEditorProvider implements vscode.CustomTextEditorProvider {
  private readonly textSessions = new Map<string, Set<ModuleTextEditorSession>>();
  /** 调试 facet 增量的 Webview 转发桥（G1a）；在扩展激活装配完后由 `attachDebugFacetWindowBridge` 注入。 */
  private debugFacetWindow: DebugFacetWindowBridge | undefined;
  /**
   * 回看会话的独立 facet 桥（G1d）：与回看会话同生命周期，挂上期间**在线桥只保留历史、不投递**，
   * 因此两条时间轴不会互相污染；退出回看时解绑并清空 Webview（见 `detachReplayDebugFacetWindowBridge`）。
   */
  private replayDebugFacetWindow: DebugFacetWindowBridge | undefined;
  private readonly pendingReveals = new Map<string, { readonly target: unknown; readonly generation: number }>();
  private readonly initializedPanels = new Map<string, Set<vscode.WebviewPanel>>();
  /** 同一文档可以开多个只读 Shell（split），每个面板各自维护原因文案。 */
  private readonly readonlyShells = new Map<string, Set<ReadonlyShell>>();
  private readonly pendingReopens = new Set<string>();
  /** 会话代次变化时在原面板重建，保留分栏和 TextDocument 编辑历史。 */
  private readonly sessionPanels = new Map<
    vscode.WebviewPanel,
    {
      readonly document: vscode.TextDocument;
      readonly facets: ModuleEditorFacets;
      readonly dispose: () => void;
    }
  >();
  private readonly sessionDiagnostics = new Map<
    string,
    Map<symbol, readonly vscode.Diagnostic[]>
  >();
  private refreshingShells = false;
  private readonly documentOpenedEmitter = new vscode.EventEmitter<DocumentMatch>();

  public constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly projects: ProjectRegistry,
    private readonly references: WorkspaceReferenceService,
    private readonly diagnostics: vscode.DiagnosticCollection,
    private readonly output: vscode.OutputChannel,
    private readonly modules: HostModuleRegistry,
    private readonly captureTestState = false,
  ) {}

  /**
   * 文本编辑器会话打开完成（E10：宿主据此在"图页面打开"时按需连接 Runtime 桥）。
   * 只发成功打开的事件；模块回退/多源编辑器不算。
   */
  public readonly onDidOpenDocument = this.documentOpenedEmitter.event;

  public async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
  ): Promise<void> {
    const match = this.projects.resolveDocument(document.uri);
    if (match === undefined) {
      webviewPanel.dispose();
      await vscode.commands.executeCommand("vscode.openWith", document.uri, "default");
      return;
    }

    // 模块未装载（未信任 / 加载失败 / 已停用 / 未声明）时回退只读 Shell：不进入领域会话，
    // 也不把文档交给多源编辑器，从而保证 Restricted Mode 下不执行任何模块代码。
    await this.modules.ensureProject(match.project);
    assertDocumentRoute(this.projects, document.uri, match);
    await this.mountSession(document, webviewPanel, match);
  }

  private async mountSession(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    match: DocumentMatch,
  ): Promise<void> {
    const availability = this.modules.editorAvailability(match.project, match.documentType.editor);
    if (availability.kind === "unavailable") {
      this.showReadonlyShell(document, webviewPanel, match, availability);
      return;
    }

    const facets = this.loadFacets(match, availability.moduleId);
    if (facets === undefined) {
      this.showReadonlyShell(document, webviewPanel, match, {
        kind: "unavailable", reason: "failed", message: "无法加载编辑器资源，请重新加载模块。",
      });
      return;
    }
    if (facets.storage === "sources") {
      webviewPanel.dispose();
      await vscode.commands.executeCommand("vscode.openWith", document.uri, SOURCES_EDITOR_VIEW_TYPE);
      return;
    }

    webviewPanel.title = `${facets.displayName}: ${nodePath.basename(document.uri.fsPath)}`;
    const diagnosticsOwner = this.createDiagnosticsOwner(document.uri);
    let session: ModuleTextEditorSession;
    try {
      session = new ModuleTextEditorSession({
        captureTestState: this.captureTestState,
        extensionUri: this.extensionUri,
        document,
        panel: webviewPanel,
        match,
        projects: this.projects,
        references: this.references,
        publishDiagnostics: diagnosticsOwner.publish,
        output: this.output,
        facets,
        options: moduleOptions(match, availability.moduleId),
        onWebviewReady: () => this.hydrateDebugFacetSession(session),
        // G1d：resync 的回复只能投回**发起消息的那个 Webview**，且快照按该会话的文档过滤。
        onDebugFacetResync: (message) => {
          const bridge = this.activeDebugFacetWindow();
          if (bridge === undefined) return [];
          const target: DebugFacetWindowTarget = {
            projectKey: session.projectKey,
            editor: facets.editor,
            ...(session.documentId === undefined ? {} : { documentId: session.documentId }),
          };
          return bridge.handleWebviewMessage(target, message).replies;
        },
      });
    } catch (error) {
      diagnosticsOwner.dispose();
      this.showReadonlyShell(document, webviewPanel, match, {
        kind: "unavailable", reason: "failed", message: `无法创建编辑器会话。${String(error)}`,
      });
      return;
    }
    const uriKey = document.uri.toString();
    let sessions = this.textSessions.get(uriKey);
    if (sessions === undefined) {
      sessions = new Set();
      this.textSessions.set(uriKey, sessions);
    }
    sessions.add(session);
    const dispose = (): void => {
      panelSubscription.dispose();
      this.sessionPanels.delete(webviewPanel);
      diagnosticsOwner.dispose();
      this.removeSession(uriKey, session);
      session.dispose();
    };
    const panelSubscription = webviewPanel.onDidDispose(dispose);
    const owner = { document, facets, dispose };
    this.sessionPanels.set(webviewPanel, owner);
    try {
      await session.open();
      if (this.sessionPanels.get(webviewPanel) !== owner || !facets.isCurrent()) return;
      const pendingReveal = this.pendingReveals.get(uriKey);
      if (pendingReveal !== undefined) {
        this.pendingReveals.delete(uriKey);
        if (pendingReveal.generation === facets.generation) await session.reveal(pendingReveal.target);
      }
      this.documentOpenedEmitter.fire(match);
    } catch (error) {
      if (this.sessionPanels.get(webviewPanel) === owner) dispose();
      throw error;
    }
  }

  public getTextEditorTestState(uri: vscode.Uri) {
    return { sessions: [...this.textSessions.get(uri.toString()) ?? []].map((session) => session.moduleTestState) };
  }

  public isEditorReady(uri: vscode.Uri): boolean {
    const uriKey = uri.toString();
    return [...this.textSessions.get(uriKey) ?? []].some((session) => session.isReady)
      || (this.initializedPanels.get(uriKey)?.size ?? 0) > 0;
  }

  /** 只读 Shell 的当前状态（宿主测试断言用）。 */
  public getReadonlyShellState(uri: vscode.Uri): {
    readonly active: boolean;
    readonly reason?: ModuleEditorFallbackReason;
    readonly message?: string;
    readonly moduleId?: string;
  } {
    const shells = this.readonlyShells.get(uri.toString());
    const shell = shells === undefined ? undefined : [...shells][0];
    if (shell === undefined) return { active: false };
    return {
      active: true,
      reason: shell.state.reason,
      message: shell.state.message,
      ...(shell.state.moduleId === undefined ? {} : { moduleId: shell.state.moduleId }),
    };
  }

  /**
   * 模块状态变化后重算：
   * - 领域会话失去模块时关闭，避免继续跑领域代码；
   * - 已可用的只读 Shell 重新按正常路径打开，其余只更新提示文案。
   * 模块装载完成（例如授予 Trust）后无需重载窗口。
   */
  public refreshModuleAvailability(): void {
    this.closeUnavailableSessions();
    if (this.refreshingShells || this.readonlyShells.size === 0) return;
    this.refreshingShells = true;
    const reopen: vscode.Uri[] = [];
    try {
      for (const [uriKey, shells] of [...this.readonlyShells]) {
        for (const shell of [...shells]) {
          if (this.readonlyShells.get(uriKey) !== shells) continue;
          const availability = this.modules.editorAvailability(shell.match.project, shell.match.documentType.editor);
          if (availability.kind === "available") {
            shell.panel.dispose();
            reopen.push(shell.documentUri);
            continue;
          }
          this.updateReadonlyShell(shell, availability);
        }
      }
    } finally {
      this.refreshingShells = false;
    }
    for (const uri of reopen) this.scheduleEditorReopen(uri);
  }

  public getGraphEditorTestState(uri: vscode.Uri): {
    readonly sessionCount: number;
    readonly readySessionCount: number;
    readonly activeSessionCount: number;
    readonly visibleSessionCount: number;
    readonly maxReadyGeneration: number;
    readonly diagnosticOwnerCount: number;
    readonly publishedDiagnosticCount: number;
    readonly sessionIds: readonly number[];
    readonly readyTokens: readonly string[];
    readonly lastRevealResults: readonly {
      readonly target: unknown;
      readonly found: boolean;
    }[];
  } {
    const uriKey = uri.toString();
    const sessions = [...this.textSessions.get(uriKey) ?? []];
    const states = sessions.map((session) => session.testState);
    return {
      sessionCount: states.length,
      readySessionCount: states.filter((state) => state.ready).length,
      activeSessionCount: states.filter((state) => state.active).length,
      visibleSessionCount: states.filter((state) => state.visible).length,
      sessionIds: sessions.map((session) => session.testSessionId),
      readyTokens: states.flatMap((state) => state.readyToken === undefined ? [] : [state.readyToken]),
      lastRevealResults: states.flatMap((state) => (
        state.lastRevealResult === undefined ? [] : [state.lastRevealResult]
      )),
      maxReadyGeneration: states.reduce(
        (maximum, state) => Math.max(maximum, state.readyGeneration),
        0,
      ),
      diagnosticOwnerCount: this.sessionDiagnostics.get(uriKey)?.size ?? 0,
      publishedDiagnosticCount: this.diagnostics.get(uri)?.length ?? 0,
    };
  }

  /** 向首个 Graph 会话注入一条宿主消息（带 token，与真实 Webview 同路径；G1d 的 resync 用例用）。 */
  public async sendGraphEditorDebugMessage(uri: vscode.Uri, message: unknown): Promise<void> {
    const session = [...this.textSessions.get(uri.toString()) ?? []][0];
    if (session === undefined) throw new Error("No active graph editor session was found.");
    await session.sendDebugMessageForTest(message);
  }

  /** 装配调试 facet 的 Webview 转发桥（G1a；必须在 `DebugFacetHost.rebuild` 之前调用）。 */
  public attachDebugFacetWindowBridge(bridge: DebugFacetWindowBridge): void {
    this.debugFacetWindow = bridge;
    this.resyncDebugFacetSessions(bridge);
  }

  /**
   * 挂上回看会话的 facet 桥（G1d）。
   *
   * 顺序不能反：先清掉 Webview 里的**在线**时间轴（回看不与在线混着看），再按回看桥水化。
   * 回看桥此刻还没有历史（`rebuild` 紧随其后），随后到达的增量按文档作用域推送。
   */
  public attachReplayDebugFacetWindowBridge(bridge: DebugFacetWindowBridge): void {
    this.replayDebugFacetWindow = bridge;
    this.clearDebugFacetSessions([this.debugFacetWindow, bridge]);
    this.resyncDebugFacetSessions(bridge);
  }

  /**
   * 解绑回看桥并清空回看时间轴（G1d）。
   *
   * 只在解绑的确实是当前回看桥时才生效（避免旧会话的收尾清掉新会话的状态）。
   * 清空之后按在线桥重新水化：回看期间在线桥仍在记录历史（只是不投递），
   * 所以"退出回看"回到的是回看期间的实时状态，而不是丢失这段时间的数据。
   *
   * **顺序是硬约束（G1d 评审 P1）**：必须在置空 `replayDebugFacetWindow` **之前**用
   * 仍带该桥的列表清窗口。否则回看桥独有的分类（在线桥从未见过它）拿不到 reset，
   * 而 `resync(online)` 又没有该分类历史 ⇒ 回看时间轴原样残留。可达路径：全新窗口
   * （无在线调试会话）→ 打开 Graph 文档 → 打开录制回看 → 关闭回看。
   */
  public detachReplayDebugFacetWindowBridge(bridge: DebugFacetWindowBridge): void {
    if (this.replayDebugFacetWindow !== bridge) {
      return;
    }

    this.clearDebugFacetSessions([this.debugFacetWindow, bridge]);
    this.replayDebugFacetWindow = undefined;
    this.resyncDebugFacetSessions(this.debugFacetWindow);
  }

  /**
   * 桥 → Webview（G1d）：只有**活动桥**可以投递，且按 `target.documentId` 过滤。
   *
   * 在线/回看各有一条历史，若两条桥同时投递，同一条执行会在时间轴上出现两次或互相清空；
   * 所以非活动桥的广播在这里被明确丢弃（而不是依赖桥自己判断）。
   */
  public broadcastDebugFacet(
    bridge: DebugFacetWindowBridge | undefined,
    target: DebugFacetWindowTarget,
    message: DebugFacetWindowMessage,
  ): number {
    if (bridge === undefined || bridge !== this.activeDebugFacetWindow()) return 0;
    return this.postDebugFacetMessage(target, message);
  }

  /**
   * 按目标重新水化所有模块 Webview（桥的 `onSnapshotNeeded`；只对活动桥生效）。
   *
   * 快照必须逐会话生成：同 editor 的两个文档该收到不同的历史（G1d），所以桥只提供
   * `snapshotMessages(target)`，会话表与投递在这里。
   */
  public resyncDebugFacetSessions(bridge: DebugFacetWindowBridge | undefined): void {
    if (bridge === undefined || bridge !== this.activeDebugFacetWindow()) return;
    for (const sessions of this.textSessions.values()) {
      for (const session of sessions) {
        this.hydrateDebugFacetSession(session);
      }
    }
  }

  private activeDebugFacetWindow(): DebugFacetWindowBridge | undefined {
    return this.replayDebugFacetWindow ?? this.debugFacetWindow;
  }

  /**
   * 清空 Webview 的本地 facet 累积（切换在线/回看时用）。
   *
   * 分类是 editor 面的生命周期单位（模块重建/会话作废），不是某个文档的数据，所以按 editor 面
   * 广播重置；随后由 `resyncDebugFacetSessions` 按文档水化。历史本身不动——清的是 Webview 视图。
   *
   * `bridges` 由调用方**显式**给出：退出回看时必须在置空 `replayDebugFacetWindow` 之前调用，
   * 否则回看桥独有的分类拿不到（G1d 评审 P1）。不要在这里回退读字段。
   */
  private clearDebugFacetSessions(
    bridges: readonly (DebugFacetWindowBridge | undefined)[],
  ): void {
    const seen = new Set<string>();
    for (const bridge of bridges) {
      for (const { category, editor, projectKey } of bridge?.knownCategories() ?? []) {
        const key = `${projectKey}\u0000${editor}\u0000${category}`;
        if (seen.has(key)) continue;
        seen.add(key);
        this.postDebugFacetMessage({ editor, ...(projectKey && { projectKey }) }, { type: DEBUG_FACET_RESET_MESSAGE, category });
      }
    }
  }

  private postDebugFacetMessage(target: DebugFacetWindowTarget, message: DebugFacetWindowMessage): number {
    let posted = 0;
    for (const sessions of this.textSessions.values()) {
      for (const session of sessions) {
        if (target.projectKey !== session.projectKey || !session.matchesEditor(target.editor)) continue;
        if (!matchesDebugFacetDocument(session.documentId, target.documentId)) continue;
        void session.postHostMessage(message);
        posted += 1;
      }
    }

    return posted;
  }

  /** Graph 执行调试窗口的 facet 状态（G1a 宿主测试）。 */
  public getGraphEditorFacetDebugState(uri: vscode.Uri): {
    readonly sessions: readonly unknown[];
    readonly lastAck?: unknown;
  } {
    const sessions = [...this.textSessions.get(uri.toString()) ?? []];
    const lastAck = sessions
      .map((session) => session.debugFacetTestState.lastAck)
      .find((ack) => ack !== undefined);
    return {
      sessions: sessions.map((session) => session.debugFacetTestState),
      ...(lastAck === undefined ? {} : { lastAck }),
    };
  }

  private hydrateDebugFacetSession(session: ModuleTextEditorSession): void {
    const bridge = this.activeDebugFacetWindow();
    if (bridge === undefined || !session.isReady) return;
    const target: DebugFacetWindowTarget = {
      projectKey: session.projectKey,
      editor: session.editorName,
      ...(session.documentId === undefined ? {} : { documentId: session.documentId }),
    };
    for (const message of bridge.snapshotMessages(target)) {
      void session.postHostMessage(message);
    }
  }

  public getEntityEditorTestState(uri: vscode.Uri): {
    readonly sessionCount: number;
    readonly readySessionCount: number;
    readonly lastRevealResults: readonly {
      readonly target: unknown;
      readonly found: boolean;
    }[];
  } {
    const states = [...this.textSessions.get(uri.toString()) ?? []].map((session) => session.testState);
    return {
      sessionCount: states.length,
      readySessionCount: states.filter((state) => state.ready).length,
      lastRevealResults: states.flatMap((state) => (
        state.lastRevealResult === undefined ? [] : [state.lastRevealResult]
      )),
    };
  }

  public assertIdentityOperationsAllowedForTest(
    uri: vscode.Uri,
    editor: string,
    operations: unknown,
  ): void {
    const sessions = [...this.textSessions.get(uri.toString()) ?? []].filter((item) => item.matchesEditor(editor));
    const session = sessions.find((item) => item.isReady) ?? sessions[0];
    if (session === undefined) throw new Error(`No active ${editor} editor session was found.`);
    session.assertOperationsAllowedForTest(operations);
  }

  public async applyOperationsForTest(
    uri: vscode.Uri,
    editor: string,
    operations: unknown,
    revisionOverride?: number,
  ): Promise<void> {
    const sessions = [...this.textSessions.get(uri.toString()) ?? []].filter((item) => item.matchesEditor(editor));
    const session = sessions.find((item) => item.isReady) ?? sessions[0];
    if (session === undefined) throw new Error(`No active ${editor} editor session was found.`);
    await session.applyOperationsForTest(operations, revisionOverride);
  }

  /** 最近一次拒绝文案（宿主测试断言"可读提示"用）。 */
  public getLastRejection(uri: vscode.Uri): string | undefined {
    return [...this.textSessions.get(uri.toString()) ?? []][0]?.lastRejection;
  }

  /** 最近一次 `operationCompleted`（宿主测试断言宿主盖章的修订号用）。 */
  public getLastOperationCompleted(uri: vscode.Uri): Readonly<Record<string, unknown>> | undefined {
    return [...this.textSessions.get(uri.toString()) ?? []][0]?.lastOperationCompleted;
  }

  public async applyOperationsAfterExternalWriteForTest(
    uri: vscode.Uri,
    externalText: string,
    operations: unknown,
  ): Promise<void> {
    const session = [...this.textSessions.get(uri.toString()) ?? []][0];
    if (session === undefined) throw new Error("No active structured editor session was found.");
    await session.applyOperationsAfterExternalWriteForTest(externalText, operations);
  }

  public async revealTarget(uri: vscode.Uri, target: unknown, generation: number): Promise<void> {
    const uriKey = uri.toString();
    const sessions = [...this.textSessions.get(uriKey) ?? []].filter((session) => session.generation === generation);
    const session = sessions.find((candidate) => candidate.isReady) ?? sessions[0];
    if (session !== undefined) {
      await session.reveal(target);
      return;
    }
    const pending = { target, generation };
    this.pendingReveals.set(uriKey, pending);
    try {
      await vscode.commands.executeCommand("vscode.openWith", uri, OPTIONAL_EDITOR_VIEW_TYPE);
    } catch (error) {
      if (this.pendingReveals.get(uriKey) === pending) {
        this.pendingReveals.delete(uriKey);
      }
      throw error;
    }
  }

  private loadFacets(match: DocumentMatch, moduleId: string): ModuleEditorFacets | undefined {
    try {
      const bundle = this.modules.bundleFor(match.project, moduleId);
      return loadModuleEditorFacets(
        match.project,
        moduleId,
        match.documentType.editor,
        bundle,
        { references: this.references, log: (line) => this.output.appendLine(line) },
      );
    } catch (errorValue) {
      this.output.appendLine(`[modules] Editor facets for '${moduleId}' failed to load: ${String(errorValue)}`);
      return undefined;
    }
  }

  private closeUnavailableSessions(): void {
    for (const [panel, owner] of [...this.sessionPanels]) {
      if (owner.facets.isCurrent()) continue;
      const match = this.projects.resolveDocument(owner.document.uri);
      owner.dispose();
      if (match === undefined) {
        // 工程关闭不能连同最后一个视图一起销毁脏 TextDocument。
        if (owner.document.isDirty) {
          panel.webview.options = { enableScripts: false, localResourceRoots: [] };
          panel.webview.html = "";
          void vscode.window.showTextDocument(owner.document, { preview: false }).then(() => panel.dispose());
        } else {
          panel.dispose();
        }
        continue;
      }
      // 原位重建，每个 split 保留自己的面板和同一个 TextDocument 的原生编辑历史。
      panel.webview.html = "";
      void this.mountSession(owner.document, panel, match).catch((error) => {
        this.output.appendLine(`[modules] Session reload failed for '${match.relativePath}': ${String(error)}`);
      });
    }
  }

  /**
   * 面板 dispose 与重新打开不能在同一拍：VS Code 会聚焦正在关闭的标签页，
   * 最终没有编辑器被真正打开（Restricted Mode 授予 Trust 后的自动装载路径）。
   */
  private scheduleEditorReopen(uri: vscode.Uri): void {
    const key = uri.toString();
    if (this.pendingReopens.has(key)) return;
    this.pendingReopens.add(key);
    setTimeout(() => {
      this.pendingReopens.delete(key);
      void vscode.commands.executeCommand("visualbridge.openDocument", uri).then(
        undefined,
        (errorValue: unknown) => {
          this.output.appendLine(`[modules] Reopening '${key}' failed: ${String(errorValue)}`);
        },
      );
    }, 50);
  }

  private showReadonlyShell(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    match: DocumentMatch,
    availability: Extract<ModuleEditorAvailability, { readonly kind: "unavailable" }>,
  ): void {
    const uriKey = document.uri.toString();
    webviewPanel.webview.options = { enableScripts: false, localResourceRoots: [] };
    webviewPanel.title = readonlyShellTitle(match, document.uri);
    const text = shellText(document);
    webviewPanel.webview.html = createReadonlyShellHtml(webviewPanel.webview, match, text, availability.message);

    const shell: ReadonlyShell = {
      documentUri: document.uri,
      panel: webviewPanel,
      match,
      state: {
        reason: availability.reason,
        message: availability.message,
        ...(availability.moduleId === undefined ? {} : { moduleId: availability.moduleId }),
      },
      text,
    };
    let shells = this.readonlyShells.get(uriKey);
    if (shells === undefined) {
      shells = new Set();
      this.readonlyShells.set(uriKey, shells);
    }
    shells.add(shell);

    const documentSubscription = vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.uri.toString() !== uriKey) return;
      shell.text = shellText(event.document);
      webviewPanel.webview.html = createReadonlyShellHtml(webviewPanel.webview, match, shell.text, shell.state.message);
    });
    const projectSubscription = this.projects.onDidChange(() => {
      if (this.projects.resolveDocument(document.uri) === undefined) {
        webviewPanel.dispose();
        void vscode.commands.executeCommand("vscode.openWith", document.uri, "default");
        return;
      }
      this.refreshModuleAvailability();
    });
    webviewPanel.onDidDispose(() => {
      documentSubscription.dispose();
      projectSubscription.dispose();
      shell.text = "";
      shells?.delete(shell);
      if (shells !== undefined && shells.size === 0) this.readonlyShells.delete(uriKey);
      this.removeInitializedPanel(uriKey, webviewPanel);
    });
    this.addInitializedPanel(uriKey, webviewPanel);
    this.output.appendLine(
      `[modules] '${match.relativePath}' uses the read-only shell (${availability.reason}).`,
    );
  }

  private updateReadonlyShell(
    shell: ReadonlyShell,
    availability: Extract<ModuleEditorAvailability, { readonly kind: "unavailable" }>,
  ): void {
    if (shell.state.reason === availability.reason && shell.state.message === availability.message) return;
    shell.state = {
      reason: availability.reason,
      message: availability.message,
      ...(availability.moduleId === undefined ? {} : { moduleId: availability.moduleId }),
    };
    shell.panel.webview.html = createReadonlyShellHtml(shell.panel.webview, shell.match, shell.text, availability.message);
  }

  private removeSession(uriKey: string, session: ModuleTextEditorSession): void {
    const sessions = this.textSessions.get(uriKey);
    sessions?.delete(session);
    if (sessions?.size === 0) {
      this.textSessions.delete(uriKey);
    }
  }

  private createDiagnosticsOwner(uri: vscode.Uri): {
    readonly publish: (diagnostics: readonly vscode.Diagnostic[]) => void;
    readonly dispose: () => void;
  } {
    const uriKey = uri.toString();
    const owner = Symbol(uriKey);
    let disposed = false;
    return {
      publish: (diagnostics) => {
        if (disposed) {
          return;
        }
        let snapshots = this.sessionDiagnostics.get(uriKey);
        if (snapshots === undefined) {
          snapshots = new Map();
          this.sessionDiagnostics.set(uriKey, snapshots);
        }
        snapshots.set(owner, diagnostics);
        this.publishDiagnostics(uri, snapshots);
      },
      dispose: () => {
        if (disposed) {
          return;
        }
        disposed = true;
        const snapshots = this.sessionDiagnostics.get(uriKey);
        snapshots?.delete(owner);
        if (snapshots === undefined || snapshots.size === 0) {
          this.sessionDiagnostics.delete(uriKey);
          this.diagnostics.delete(uri);
          return;
        }
        this.publishDiagnostics(uri, snapshots);
      },
    };
  }

  private publishDiagnostics(
    uri: vscode.Uri,
    snapshots: ReadonlyMap<symbol, readonly vscode.Diagnostic[]>,
  ): void {
    const published = new Map<string, vscode.Diagnostic>();
    for (const diagnostics of snapshots.values()) {
      for (const diagnostic of diagnostics) {
        published.set(diagnosticIdentity(diagnostic), diagnostic);
      }
    }
    this.diagnostics.set(uri, [...published.values()]);
  }

  private addInitializedPanel(uriKey: string, panel: vscode.WebviewPanel): void {
    let panels = this.initializedPanels.get(uriKey);
    if (panels === undefined) {
      panels = new Set();
      this.initializedPanels.set(uriKey, panels);
    }
    panels.add(panel);
  }

  private removeInitializedPanel(uriKey: string, panel: vscode.WebviewPanel): void {
    const panels = this.initializedPanels.get(uriKey);
    panels?.delete(panel);
    if (panels?.size === 0) {
      this.initializedPanels.delete(uriKey);
    }
  }
}

function moduleOptions(match: DocumentMatch, moduleId: string): Record<string, import("@visualbridge/core").JsonValue> | undefined {
  return match.project.definition.modules.find((module) => module.id === moduleId)?.options;
}

function diagnosticIdentity(diagnostic: vscode.Diagnostic): string {
  const code = typeof diagnostic.code === "object"
    ? `${diagnostic.code.value}:${diagnostic.code.target.toString()}`
    : String(diagnostic.code ?? "");
  const { start, end } = diagnostic.range;
  return [
    start.line,
    start.character,
    end.line,
    end.character,
    diagnostic.severity,
    diagnostic.source ?? "",
    code,
    diagnostic.message,
  ].join("\u0000");
}

function shellText(document: vscode.TextDocument): string | undefined {
  const text = document.getText();
  return text.includes("\uFFFD") || !isTextPreview(Buffer.from(text)) ? undefined : text;
}
