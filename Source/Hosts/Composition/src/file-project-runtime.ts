import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import type { DocumentRuntime, ProjectCatalog } from "@visualbridge/application";
import { DocumentTypeRegistry, PROJECT_FILE_NAME, type ProjectDefinition } from "@visualbridge/domain";
import type { DomainModule, DocumentType } from "@visualbridge/domain";
import { isWorkbook, openTableSources, createTableBytes, tableSettings, partitionMember, resolveRows, type SemanticTable } from "@visualbridge/table-module/workspace";
import { parseCatalog, type SemanticIssue } from "@visualbridge/form-module";
import { FileDocumentStore, loadCombinedModuleBundle, loadSharedBundle, parseProjectFile, projectFilePath, projectEntry, sourcePath } from "@visualbridge/adapters";

export interface FileProjectRuntimeOptions {
  readonly projectRoot: string;
  readonly projectFileName?: string;
}

interface AuthoringPolicy {
  readonly validate: (document: unknown) => readonly SemanticIssue[];
  readonly create: (parameters: unknown) => string;
}
type TableSettings = ReturnType<typeof import("@visualbridge/table-module/workspace")["tableSettings"]>;

/** 将工程声明的 Catalog 和模块配置绑定到同一组编辑、验证、创建策略。 */
export class FileProjectRuntime implements DocumentRuntime {
  public readonly projects: ProjectCatalog;
  public readonly types = new DocumentTypeRegistry();
  public readonly reader: FileDocumentStore;
  public readonly writer: FileDocumentStore;
  private readonly policies = new Map<string, AuthoringPolicy>();
  private readonly tables = new Map<string, TableSettings>();

  private constructor(
    public readonly project: ProjectDefinition,
    public readonly projectRoot: string,
    public readonly projectFilePath: string,
    public readonly projectFileName: string,
    private readonly modules: ReadonlyMap<string, DomainModule>,
  ) {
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
    const modules = await loadProjectModules(path.dirname(projectPath), parsed.value);
    const runtime = new FileProjectRuntime(
      parsed.value,
      root,
      projectPath,
      path.relative(root, projectPath).split(path.sep).join("/"),
      modules,
    );
    await runtime.bindCatalogs();
    runtime.types.freeze();
    return runtime;
  }

  private async bindCatalogs() {
    const layout = this.project.modules.find((entry) => entry.id === "visualbridge.table")?.options?.tableLayout;
    for (const { id, editor, catalogs } of this.project.documentTypes) {
      if (!["graph", "entity", "structured", "table"].includes(editor)) continue;
      const texts = await Promise.all(catalogs.map(async (file) => readFile(await projectFilePath(this.projectRoot, file), "utf8")));
      const module = this.modules.get(editor);
      if (module === undefined) throw new Error(`工程未提供 editor '${editor}' 的最终模块 Bundle`);
      const parsedCatalogs = texts.map((text) => parseCatalog(editor as "graph" | "entity" | "structured" | "table", text));
      if (editor === "table") {
        this.tables.set(id, tableSettings(parsedCatalogs as Parameters<typeof tableSettings>[0], id, layout));
        this.types.register(module.createDocumentType(id, parsedCatalogs) as DocumentType<unknown, unknown>);
        continue;
      }
      const policy = module.createDocumentType(id, parsedCatalogs) as unknown as AuthoringPolicy & DocumentType<unknown, unknown>;
      if (typeof policy.validate !== "function" || typeof policy.create !== "function") throw new Error(`模块 '${module.manifest.id}' 未提供 editor '${editor}' 的 Authoring policy`);
      this.policies.set(id, policy);
      this.types.register(policy);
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

async function loadProjectModules(projectFileRoot: string, project: ProjectDefinition): Promise<ReadonlyMap<string, DomainModule>> {
  const externRoot = path.resolve(projectFileRoot, project.externRoot);
  const sharedPath = await artifactPath(externRoot, project.artifacts.shared.entry);
  const modulesPath = await artifactPath(externRoot, project.artifacts.modules.entry);
  const shared = await loadSharedBundle(sharedPath, project.artifacts.shared.hash);
  const loaded = await loadCombinedModuleBundle(modulesPath, shared.sha256, project.artifacts.modules.hash);
  const declared = new Set(project.modules.map((entry) => entry.id));
  const bundled = new Set(loaded.modules.map((module) => module.manifest.id));
  if (declared.size !== bundled.size || [...declared].some((id) => !bundled.has(id))) {
    throw new Error("工程 modules 清单与 modules.vbmodule.js 不一致");
  }
  const modules = new Map<string, DomainModule>();
  for (const module of loaded.modules) {
    if (modules.has(module.manifest.editor)) throw new Error(`模块 editor 冲突: ${module.manifest.editor}`);
    modules.set(module.manifest.editor, module);
  }
  return modules;
}

async function artifactPath(externRoot: string, entry: string): Promise<string> {
  const target = await projectFilePath(externRoot, entry);
  const relative = path.relative(externRoot, target);
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error(`Artifact 入口越出 externRoot: ${entry}`);
  return target;
}
