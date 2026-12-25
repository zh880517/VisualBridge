import * as nodePath from "node:path";
import * as vscode from "vscode";
import { runConfigExport } from "@visualbridge/node-host";
import type { ProjectContext, ProjectRegistry } from "../project/projectRegistry";

export async function exportConfigModule(projects: ProjectRegistry): Promise<void> {
  const project = await pickProject(projects);
  if (project === undefined) return;
  const moduleId = await pickModule(project);
  if (moduleId === undefined) return;
  await runConfigExportFromVsCode(project, moduleId, undefined);
}

export async function exportConfigFiles(projects: ProjectRegistry): Promise<void> {
  const project = await pickProject(projects);
  if (project === undefined) return;
  const moduleId = await pickModule(project);
  if (moduleId === undefined) return;
  const files = await vscode.window.showOpenDialog({
    title: "选择要导出的 VisualBridge 配置文件",
    defaultUri: project.rootUri,
    canSelectMany: true,
    canSelectFolders: false,
    canSelectFiles: true,
    filters: { JSON: ["json"] },
  });
  if (files === undefined || files.length === 0) return;
  const configPaths = files.map((file) => nodePath.relative(project.rootUri.fsPath, file.fsPath).replaceAll("\\", "/"));
  await runConfigExportFromVsCode(project, moduleId, configPaths);
}

async function runConfigExportFromVsCode(
  project: ProjectContext,
  moduleId: string,
  configPaths: readonly string[] | undefined,
): Promise<void> {
  const output = await vscode.window.showOpenDialog({
    title: "选择配置导出目录",
    defaultUri: project.rootUri,
    canSelectMany: false,
    canSelectFolders: true,
    canSelectFiles: false,
  });
  if (output === undefined || output.length === 0) return;
  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `导出模块 ${moduleId}` },
    async (progress) => {
      progress.report({ message: "正在调用 Unity CLI" });
      try {
        const result = await runConfigExport({
          projectPath: project.rootUri.fsPath,
          moduleId,
          ...(configPaths === undefined ? {} : { configPaths }),
          outputDirectory: output[0]!.fsPath,
        });
        const skipped = result.events.filter((event) => event.type === "configSkipped").length;
        const suffix = skipped === 0 ? "" : `，跳过 ${skipped} 个配置`;
        void vscode.window.showInformationMessage(`已导出 ${result.exportEnd.exportedCount} 个配置${suffix}。`);
      } catch (errorValue) {
        const message = errorValue instanceof Error ? errorValue.message : String(errorValue);
        void vscode.window.showErrorMessage(`配置导出失败：${message}`);
      }
    },
  );
}

async function pickProject(projects: ProjectRegistry): Promise<ProjectContext | undefined> {
  if (projects.projects.length === 0) {
    void vscode.window.showWarningMessage("当前工作区没有有效的 VisualBridge Project。");
    return undefined;
  }
  if (projects.projects.length === 1) return projects.projects[0];
  const selected = await vscode.window.showQuickPick(
    projects.projects.map((project) => ({
      label: project.definition.projectId,
      description: project.rootUri.fsPath,
      project,
    })),
    { title: "选择 VisualBridge Project" },
  );
  return selected?.project;
}

async function pickModule(project: ProjectContext): Promise<string | undefined> {
  if (project.definition.modules.length === 0) {
    void vscode.window.showWarningMessage(`Project '${project.definition.projectId}' 没有模块。`);
    return undefined;
  }
  if (project.definition.modules.length === 1) return project.definition.modules[0]!.id;
  const selected = await vscode.window.showQuickPick(
    project.definition.modules.map((module) => ({ label: module.id, description: module.entry, module })),
    { title: "选择要导出的模块" },
  );
  return selected?.module.id;
}
