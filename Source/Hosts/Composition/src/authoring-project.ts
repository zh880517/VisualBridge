import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import { declaredDocuments, projectEntry, projectFilePath, sha256, sourcePath, type Change } from "@visualbridge/adapters";
import { inspectModel, PROJECT_FILE_NAME, resolveCandidates, type Identity, type Model, type Occurrence, type Selector, type TableModel } from "@visualbridge/domain";
import { parseCatalog, requireSchema, type Catalogs } from "@visualbridge/form-module";
import { openFileProjectRuntime, type FileProjectRuntime } from "./file-project-runtime.js";
import { indexUnityAssets, type UnityAssetIndex } from "./unity-asset-provider.js";

export type Diagnostic = { path: string; message: string; code?: string };
export type Source = Awaited<ReturnType<typeof declaredDocuments>>[number];
export type Catalog = Catalogs[keyof Catalogs];
export class InvalidEdit extends Error {
  constructor(public readonly diagnostics: readonly Diagnostic[]) { super(diagnostics.map(issue => issue.message).join("\n")); }
}
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item)
    ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
}

export function select(runtime: FileProjectRuntime, selector: Selector): Source {
  const relative = sourcePath(selector.path);
  const type = projectEntry(runtime.project, relative);
  if (!type || type === "metadata" || type.id !== selector.documentTypeId || type.editor !== selector.editor || selector.projectId !== runtime.project.projectId) {
    throw new Error("Selector does not match a unique project document: " + relative);
  }
  return { ...selector, path: relative, documentTypeId: type.id, projectId: runtime.project.projectId };
}

export async function readCatalogs(runtime: FileProjectRuntime, documentTypeId: string, editor: string) {
  const definition = runtime.project.documentTypes.find(type => type.id === documentTypeId && type.editor === editor);
  if (!definition) throw new Error("Unregistered document type or editor");
  return Promise.all(definition.catalogs.map(async file => {
    const bytes = await readFile(await projectFilePath(runtime.projectRoot, file));
    return { path: file, contentHash: sha256(bytes), value: parseCatalog(editor as keyof Catalogs, bytes.toString("utf8")) };
  }));
}

export function textModel(runtime: FileProjectRuntime, source: Source, text: string, operations: readonly unknown[] = []) {
  const type = runtime.types.get(source.documentTypeId);
  const decoded = type.codec.decode({ sourcePath: source.path, text });
  if (!decoded.ok) throw new InvalidEdit(decoded.error);
  let value = decoded.value;
  for (const operation of operations) {
    const issues = requireOperation(source.editor, operation);
    if (issues) throw new InvalidEdit([issues]);
    const result = type.operations.apply({ document: value, operation });
    if (!result.ok) throw new InvalidEdit([{ path: source.path, ...result.error }]);
    value = result.value;
  }
  const encoded = type.codec.encode(value);
  const model: Model = JSON.parse(encoded);
  return { text: encoded, model, diagnostics: runtime.validate(source.documentTypeId, model) };
}

function requireOperation(editor: string, operation: unknown) {
  try {
    const command = requireSchema<{ type: string }>("authoring-contracts#/$defs/" + editor + "Operation", operation);
    if (command.type === "entity.renameComponent" || command.type === "graph.renameElement") throw new Error("refactor.required");
  } catch (error) {
    return { path: "operations", code: "operation.invalid", message: String(error) };
  }
}

export async function readModel(runtime: FileProjectRuntime, source: Source) {
  const absolute = await projectFilePath(runtime.projectRoot, source.path);
  if (source.editor === "table") {
    const session = await runtime.openTable(source.documentTypeId, source.path);
    return { model: session.document as TableModel, baseHashes: session.baseHashes, baseHash: session.baseHash, diagnostics: session.diagnostics };
  }
  const bytes = await readFile(absolute);
  const { model, diagnostics } = textModel(runtime, source, bytes.toString("utf8"));
  const baseHash = sha256(bytes);
  return { model, diagnostics, baseHash, baseHashes: { [source.path]: baseHash } };
}

export async function editModel(runtime: FileProjectRuntime, source: Source, operations: readonly unknown[]) {
  if (!operations.length) throw new Error("Empty operation batch");
  if (source.editor === "table") {
    const session = await runtime.openTable(source.documentTypeId, source.path);
    for (const operation of operations) {
      const issue = requireOperation("table", operation);
      if (issue) throw new InvalidEdit([issue]);
    }
    const result = session.apply(operations);
    if (!result.ok) throw new InvalidEdit([{ path: source.path, ...result.error }]);
    const changes: Change[] = [];
    for (const [file, bytes] of await session.encode()) changes.push({ path: file, before: session.baseHashes[file]!, bytes });
    return { model: result.value as TableModel, changes, baseHash: session.baseHash };
  }
  const bytes = await readFile(await projectFilePath(runtime.projectRoot, source.path));
  const before = textModel(runtime, source, bytes.toString("utf8"));
  const next = textModel(runtime, source, bytes.toString("utf8"), operations);
  const added = next.diagnostics.filter(issue => !before.diagnostics.some(old => canonical(old) === canonical(issue)));
  if (added.length) throw new InvalidEdit(added);
  const baseHash = sha256(bytes);
  const changes: Change[] = canonical(before.model) === canonical(next.model) ? [] : [{ path: source.path, before: baseHash, bytes: Buffer.from(next.text) }];
  return { model: next.model, changes, baseHash };
}

export interface IndexedSource {
  source: Source;
  model: Model;
  baseHashes: Readonly<Record<string,string>>;
  catalogs: Catalog[];
  diagnostics: readonly Diagnostic[];
  identities: Identity[];
  references: Occurrence[];
}

export async function indexProject(runtime: FileProjectRuntime) {
  const files = await declaredDocuments(runtime.projectRoot, runtime.project);
  const docs: IndexedSource[] = [];
  const known = new Set<string>();
  const registries = new Map<string, Catalog[]>();
  for (const source of files) {
    if (known.has(source.path)) continue;
    const catalogs = registries.get(source.documentTypeId) ?? (await readCatalogs(runtime, source.documentTypeId, source.editor)).map(item => item.value);
    registries.set(source.documentTypeId, catalogs);
    const { model, diagnostics, baseHashes } = await readModel(runtime, source);
    Object.keys(baseHashes).forEach(file => known.add(file));
    docs.push({ source, model, catalogs, diagnostics, baseHashes, ...inspectModel(source, model, catalogs) });
  }
  const identities = docs.flatMap(doc => doc.identities);
  const references = docs.flatMap(doc => doc.references);
  const assets: UnityAssetIndex = await indexUnityAssets(runtime);
  return {
    runtime,
    docs,
    identities: identities.concat(assets.identities),
    references,
    assetFiles: assets.files,
    metadataFiles: assets.metadataFiles,
    providers: { unityAsset: assets.provider },
  };
}
export type ProjectIndex = Awaited<ReturnType<typeof indexProject>>;

export function referenceIssues(items: readonly Identity[], references: readonly Occurrence[]): Diagnostic[] {
  return references.flatMap(ref => {
    const candidates = resolveCandidates(items, ref);
    if (candidates.length === 1 || !candidates.length && ref.allowMissing) return [];
    return [{ path: ref.path + "/" + ref.pointer.join("/"), code: candidates.length ? "reference.ambiguous" : "reference.missing", message: ref.kind + " " + ref.value }];
  });
}

export async function dependencies(index: ProjectIndex) {
  const { projectRoot, project } = index.runtime;
  const key = project.projectId;
  const dependency = (kind: string, hashes: Record<string,string>) => ({ kind, key, paths: Object.keys(hashes).sort(), hash: sha256(canonical(hashes)) });
  const projectFiles: Record<string,string> = { [index.runtime.projectFileName]: sha256(await readFile(index.runtime.projectFilePath)) };
  const externRoot = path.resolve(path.dirname(index.runtime.projectFilePath), project.externRoot);
  for (const [name, artifact] of Object.entries(project.artifacts)) {
    const hash = sha256(await readFile(await projectFilePath(externRoot, artifact.entry)));
    if (artifact.hash !== `sha256:${hash}`) throw new Error("Artifact hash mismatch: " + name);
    projectFiles[artifact.entry] = hash;
  }
  const catalogs: Record<string,string> = {};
  for (const file of new Set(project.documentTypes.flatMap(item => item.catalogs))) {
    catalogs[file] = sha256(await readFile(await projectFilePath(projectRoot, file)));
  }
  const hashes = Object.fromEntries(index.docs.flatMap(doc => Object.entries(doc.baseHashes)));
  const references = Object.fromEntries(index.docs.map(doc => [doc.source.path, sha256(canonical({
    targets: doc.identities.map(({ title, ...identity }) => identity), references: doc.references,
  }))]));
  const assetSources = Object.fromEntries(Object.entries({ ...index.metadataFiles, ...index.assetFiles }).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0));
  for (const [file, hash] of Object.entries(assetSources)) references[`__unity.asset/${file}`] = hash;
  return [dependency("project", projectFiles), dependency("catalog", catalogs), dependency("documentSet", hashes), dependency("referenceIndex", references)];
}

export async function openAuthoringProject(root: string) {
  const directPath = await projectFilePath(root, PROJECT_FILE_NAME);
  const direct = await stat(directPath).then(() => directPath, () => undefined);
  const file = direct ?? await projectFilePath(root, "Config/" + PROJECT_FILE_NAME);
  return openFileProjectRuntime({ projectRoot: root, projectFileName: path.relative(root, file).split(path.sep).join("/") });
}
export function transitionIssues(index: ProjectIndex, doc: IndexedSource, after: Model): Diagnostic[] {
  const next = inspectModel(doc.source, after, doc.catalogs);
  const current = referenceIssues(index.identities, doc.references);
  const targets = index.identities.filter(item => !doc.identities.includes(item)).concat(next.identities);
  return referenceIssues(targets, next.references).filter(issue => !current.some(old => canonical(old) === canonical(issue)));
}
