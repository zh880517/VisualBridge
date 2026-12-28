import type * as vscode from "vscode";
import type { ProjectContext, ProjectRegistry } from "../project/projectRegistry";
import type { ModuleSourcesEditorProvider } from "../document/moduleSourcesEditorProvider";

const SAVE_AND_RELOAD = "保存后重载";
const LATER = "稍后重载";

// WorkspaceEdit 和 Project Transaction 从开始写到 VS Code 更新 dirty 标记之间仍算在途。
const pendingWrites = new Map<string, number>();

export async function withSessionWrite<T>(project: ProjectContext, write: () => Promise<T>): Promise<T> {
  const marker = project.markerUri.toString();
  pendingWrites.set(marker, (pendingWrites.get(marker) ?? 0) + 1);
  try {
    return await write();
  } finally {
    const remaining = pendingWrites.get(marker)! - 1;
    if (remaining === 0) pendingWrites.delete(marker);
    else pendingWrites.set(marker, remaining);
  }
}

/** 同项目多个面板共享一个 TextDocument / CustomDocument，按文档统一保存。 */
export class ModuleReloadGate {
  public constructor(
    private readonly projects: ProjectRegistry,
    private readonly sources: ModuleSourcesEditorProvider,
    private readonly api: Pick<typeof vscode, "workspace" | "window"> = require("vscode"),
  ) {}

  public isDirty(project: ProjectContext): boolean {
    return pendingWrites.has(project.markerUri.toString()) || this.dirtyDocuments(project).length > 0;
  }

  public async prepare(project: ProjectContext): Promise<boolean> {
    const dirty = this.dirtyDocuments(project);
    if (dirty.length > 0) {
      const choice = await this.api.window.showWarningMessage(
        `工程“${project.definition.projectId}”中还有 ${dirty.length} 份未保存的文档。稍后可运行 VisualBridge: Reload Modules。`,
        SAVE_AND_RELOAD,
        LATER,
      );
      if (choice !== SAVE_AND_RELOAD) return false;
      try {
        for (const document of dirty) {
          if (!document.isDirty) continue;
          // 走 VS Code 保存入口清除原生脏标记，保留文本外部变更确认和多源写事务。
          const saved = "getText" in document
            ? await document.save()
            : await this.api.workspace.save(document.uri);
          if (!saved || document.isDirty) throw new Error(this.api.workspace.asRelativePath(document.uri));
        }
      } catch (error) {
        void this.api.window.showWarningMessage(`保存未完成，已保留原模块和编辑器。${String(error)}`);
        return false;
      }
    }
    if (!this.isDirty(project)) return true;
    void this.api.window.showWarningMessage("工程仍有未完成的编辑，请稍后重新加载模块。");
    return false;
  }

  private dirtyDocuments(project: ProjectContext) {
    const marker = project.markerUri.toString();
    const texts = this.api.workspace.textDocuments.filter((document) => document.isDirty
      && this.projects.resolveDocument(document.uri)?.project.markerUri.toString() === marker);
    const sources = this.sources.listDirtyDocuments().filter((document) =>
      document.match.project.markerUri.toString() === marker);
    return [...texts, ...sources];
  }
}
