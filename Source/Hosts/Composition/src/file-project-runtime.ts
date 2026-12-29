import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  type DocumentRuntime,
  type ProjectCatalog,
} from "@visualbridge/application-v2";
import type { DocumentType, ProjectDefinition } from "@visualbridge/domain-v2";
import { DocumentTypeRegistry as DomainDocumentTypeRegistry } from "@visualbridge/domain-v2";
import { createGraphDocumentType } from "@visualbridge/graph-module-v2";
import { createEntityDocumentType } from "@visualbridge/entity-module-v2";
import { createStructuredDocumentType } from "@visualbridge/structured-module-v2";
import { createTableDocumentType } from "@visualbridge/table-module-v2";
import { parseProjectId, type ProjectId } from "@visualbridge/kernel-v2";
import { FileDocumentStore, parseProjectFile } from "@visualbridge/adapters-v2";

export interface FileProjectRuntimeOptions {
  readonly projectRoot: string;
  readonly projectFileName?: string;
}

/**
 * 文件系统组合根。
 *
 * 这里是唯一把 Project File、模块 DocumentType 和文件存储组合起来的入口。
 * Application 只接收已经组合完成的端口，不读取 Node 文件系统。
 */
export class FileProjectRuntime implements DocumentRuntime {
  public readonly projects: ProjectCatalog;
  public readonly types: DomainDocumentTypeRegistry;
  public readonly reader: FileDocumentStore;
  public readonly writer: FileDocumentStore;

  private constructor(project: ProjectDefinition, projectRoot: string) {
    this.types = new DomainDocumentTypeRegistry();
    for (const definition of project.documentTypes) {
      const type = definition.editor === "graph"
        ? createGraphDocumentType(definition.id)
        : definition.editor === "entity"
          ? createEntityDocumentType(definition.id)
          : definition.editor === "structured"
            ? createStructuredDocumentType(definition.id)
            : definition.editor === "table"
              ? createTableDocumentType(definition.id)
              : undefined;
      if (type === undefined) throw new Error(`Unsupported document editor '${definition.editor}' for '${definition.id}'`);
      this.types.register(type as DocumentType<unknown, unknown>);
    }
    this.types.freeze();
    const roots = new Map<ProjectId, string>([[project.projectId, projectRoot]]);
    this.reader = new FileDocumentStore(roots);
    this.writer = this.reader;
    this.projects = { get: (projectId) => {
      if (projectId !== project.projectId) throw new Error(`Project '${projectId}' is not registered`);
      return project;
    } };
  }

  public static async open(options: FileProjectRuntimeOptions): Promise<FileProjectRuntime> {
    const projectRoot = path.resolve(options.projectRoot);
    const projectFileName = options.projectFileName ?? "VisualBridge.vbproject";
    const projectPath = path.join(projectRoot, projectFileName);
    const text = await readFile(projectPath, "utf8");
    const parsed = parseProjectFile(text);
    if (!parsed.success) throw new Error(parsed.issues.map((issue) => `${issue.path}: ${issue.message}`).join("; "));
    return new FileProjectRuntime(parsed.value, projectRoot);
  }
}

export const openFileProjectRuntime = FileProjectRuntime.open;
