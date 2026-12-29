import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import type { DocumentRuntime, ProjectCatalog } from "@visualbridge/application-v2";
import { DocumentTypeRegistry, PROJECT_FILE_NAME, type ProjectDefinition } from "@visualbridge/domain-v2";
import { graphAuthoring } from "@visualbridge/graph-module-v2";
import { entityAuthoring } from "@visualbridge/entity-module-v2";
import { structuredAuthoring } from "@visualbridge/structured-module-v2";
import { createTableDocumentType } from "@visualbridge/table-module-v2";
import { isWorkbook, openTableSources, createTableBytes, tableSettings, partitionMember, resolveRows, type SemanticTable } from "@visualbridge/table-module-v2/workspace";
import { parseCatalog, type SemanticIssue } from "@visualbridge/form-module-v2";
import { FileDocumentStore, parseProjectFile, projectFilePath, projectEntry, sourcePath } from "@visualbridge/adapters-v2";

export interface FileProjectRuntimeOptions {
  readonly projectRoot: string;
  readonly projectFileName?: string;
}

interface AuthoringPolicy {
  readonly validate: (document: unknown) => readonly SemanticIssue[];
  readonly create: (parameters: unknown) => string;
}
type TableSettings = ReturnType<typeof import("@visualbridge/table-module-v2/workspace")["tableSettings"]>;

/** 将工程声明的 Catalog 和模块配置绑定到同一组编辑、验证、创建策略。 */
export class FileProjectRuntime implements DocumentRuntime {
  public readonly projects: ProjectCatalog;
  public readonly types = new DocumentTypeRegistry();
  public readonly reader: FileDocumentStore;
  public readonly writer: FileDocumentStore;
  private readonly policies = new Map<string, AuthoringPolicy>();
  private readonly tables = new Map<string, TableSettings>();

  private constructor(public readonly project: ProjectDefinition, public readonly projectRoot: string) {
    this.reader = this.writer = new FileDocumentStore(new Map([[project.projectId, projectRoot]]));
    this.projects = { get: (projectId) => {
      if (projectId !== project.projectId) throw new Error("未登记项目 " + projectId);
      return project;
    } };
  }

  public static async open(options: FileProjectRuntimeOptions): Promise<FileProjectRuntime> {
    const root = path.resolve(options.projectRoot);
    const projectPath = await projectFilePath(root, options.projectFileName ?? PROJECT_FILE_NAME);
    const parsed = parseProjectFile(await readFile(projectPath, "utf8"));
    if (!parsed.success) throw new Error(parsed.issues.map((issue) => issue.path + " " + issue.message).join("\n"));
    const runtime = new FileProjectRuntime(parsed.value, root);
    await runtime.bindCatalogs();
    runtime.types.freeze();
    return runtime;
  }

  private async bindCatalogs() {
    const layout = this.project.modules.find((entry) => entry.id === "visualbridge.table")?.options?.tableLayout;
    for (const { id, editor, catalogs } of this.project.documentTypes) {
      if (!["graph", "entity", "structured", "table"].includes(editor)) continue;
      const texts = await Promise.all(catalogs.map(async (file) => readFile(await projectFilePath(this.projectRoot, file), "utf8")));
      if (editor === "table") {
        this.tables.set(id, tableSettings(texts.map((text) => parseCatalog("table", text)), id, layout));
        this.types.register(createTableDocumentType(id));
        continue;
      }
      const policy = editor === "graph" ? graphAuthoring(id, texts.map((text) => parseCatalog("graph", text)))
        : editor === "entity" ? entityAuthoring(id, texts.map((text) => parseCatalog("entity", text)))
        : structuredAuthoring(id, texts.map((text) => parseCatalog("structured", text)));
      this.policies.set(id, policy);
      this.types.register(policy as import("@visualbridge/domain-v2").DocumentType<unknown, unknown>);
    }
  }

  private policy(id: string) {
    const policy = this.policies.get(id);
    if (!policy) throw new Error("文档类型未提供文本编辑策略 " + id);
    return policy;
  }

  public validate(documentTypeId: string, document: unknown): readonly SemanticIssue[] {
    const table = this.tables.get(documentTypeId);
    if (table) return resolveRows(table.type, document as SemanticTable).issues;
    return this.policy(documentTypeId).validate(document);
  }

  public create(documentTypeId: string, parameters: unknown): string {
    return this.policy(documentTypeId).create(parameters);
  }

  private table(id: string, file: string) {
    const route = projectEntry(this.project, sourcePath(file));
    const table = this.tables.get(id);
    if (!table || !route || route === "metadata" || route.id !== id) throw new Error("目标未匹配唯一表格类型 " + file);
    return table;
  }

  public async openTable(documentTypeId: string, file: string) {
    const { type, layout } = this.table(documentTypeId, file);
    const target = await projectFilePath(this.projectRoot, file);
    const files = [file];
    if (!isWorkbook(file)) {
      for (const entry of await readdir(path.dirname(target), { withFileTypes: true })) {
        const sibling = path.posix.join(path.posix.dirname(file), entry.name);
        if (entry.isDirectory() || sibling === file || !partitionMember(type, file, sibling)) continue;
        const route = projectEntry(this.project, sourcePath(sibling));
        if (route && route !== "metadata" && route.id === documentTypeId) files.push(sibling);
      }
    }
    const sources = await Promise.all(files.sort().map(async (relative) => ({
      sourcePath: relative, bytes: await readFile(await projectFilePath(this.projectRoot, relative)),
    })));
    return openTableSources(type, layout, sources);
  }

  public async createTable(documentTypeId: string, file: string, parameters: unknown): Promise<Uint8Array> {
    const { type, layout } = this.table(documentTypeId, file);
    return createTableBytes(type, layout, file, parameters);
  }
}

export const openFileProjectRuntime = FileProjectRuntime.open;
