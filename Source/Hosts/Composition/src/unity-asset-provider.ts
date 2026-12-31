import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { sha256, projectFilePath } from "@visualbridge/adapters";
import type { Identity, Scalar } from "@visualbridge/domain";
import type { FileProjectRuntime } from "./file-project-runtime.js";

export type UnityAssetPathFormat = "fileName" | "relativePath";

export interface UnityAssetTarget {
  readonly [key: string]: string;
  readonly resourceType: string;
  readonly rootDirectory: string;
  readonly pathFormat: UnityAssetPathFormat;
}

export interface UnityAssetIndex {
  readonly identities: readonly Identity[];
  readonly files: Readonly<Record<string, string>>;
  readonly metadataFiles: Readonly<Record<string, string>>;
  readonly provider: UnityAssetReferenceProvider;
}

export interface UnityAssetReferenceProvider {
  readonly kind: "unity.asset";
  readonly search: (input: { readonly target: Readonly<Record<string, unknown>>; readonly query?: string; readonly value?: Scalar }) => readonly Identity[];
  readonly resolve: (input: { readonly target: Readonly<Record<string, unknown>>; readonly value: Scalar }) => Identity | undefined;
  readonly validateTarget: (input: { readonly target: Readonly<Record<string, unknown>>; readonly value: Scalar }) => "valid" | "missing" | "ambiguous";
}

interface MetadataReference {
  readonly namespace: string;
  readonly absolute: string;
  readonly displayPath: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function requireString(value: unknown, pathName: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`Invalid type metadata ${pathName}`);
  return value;
}

function requireTarget(value: unknown, pathName: string): UnityAssetTarget | undefined {
  if (!isRecord(value) || value.kind !== "unity.asset" || !isRecord(value.target)) return undefined;
  const resourceType = requireString(value.target.resourceType, pathName + ".target.resourceType");
  const rawRootDirectory = requireString(value.target.rootDirectory, pathName + ".target.rootDirectory");
  const rootDirectory = rawRootDirectory.replaceAll("\\", "/");
  const pathFormat = value.target.pathFormat;
  if (pathFormat !== "fileName" && pathFormat !== "relativePath") throw new Error(`Invalid type metadata ${pathName}.target.pathFormat`);
  if (rawRootDirectory.includes("\\") || rootDirectory.startsWith("/") || rootDirectory.includes(":") || rootDirectory.includes("//")
    || rootDirectory.split("/").some((segment) => segment === ".." || segment === "." && rootDirectory !== ".")) {
    throw new Error(`Invalid type metadata ${pathName}.target.rootDirectory`);
  }
  return { resourceType, rootDirectory, pathFormat };
}

function targetsFromMetadata(value: unknown, expectedNamespace: string, sourcePath: string): readonly UnityAssetTarget[] {
  if (!isRecord(value) || value.formatVersion !== 1 || value.namespace !== expectedNamespace || !Array.isArray(value.types)) {
    throw new Error(`Invalid type metadata document '${sourcePath}'`);
  }
  if (typeof value.sourceHash !== "string" || !/^sha256:[0-9a-f]{64}$/u.test(value.sourceHash)) {
    throw new Error(`Invalid type metadata sourceHash '${sourcePath}'`);
  }
  const targets: UnityAssetTarget[] = [];
  for (const [typeIndex, type] of value.types.entries()) {
    if (!isRecord(type) || !Array.isArray(type.fields)) throw new Error(`Invalid type metadata ${sourcePath}.types[${typeIndex}]`);
    for (const [fieldIndex, field] of type.fields.entries()) {
      if (!isRecord(field)) throw new Error(`Invalid type metadata ${sourcePath}.types[${typeIndex}].fields[${fieldIndex}]`);
      const target = requireTarget(field.reference, `${sourcePath}.types[${typeIndex}].fields[${fieldIndex}].reference`);
      if (target !== undefined) targets.push(target);
    }
  }
  return targets;
}

function resolveContained(root: string, relative: string): string {
  const absoluteRoot = path.resolve(root);
  const absolute = path.resolve(absoluteRoot, relative);
  const remainder = path.relative(absoluteRoot, absolute);
  if (remainder === ".." || remainder.startsWith(".." + path.sep) || path.isAbsolute(remainder)) {
    throw new Error(`Path escapes metadata root: ${relative}`);
  }
  return absolute;
}

async function metadataReferences(runtime: FileProjectRuntime): Promise<{ readonly references: readonly MetadataReference[]; readonly files: Readonly<Record<string, string>> }> {
  const references: MetadataReference[] = [];
  const files: Record<string, string> = {};
  const seen = new Map<string, string>();
  const add = async (namespace: string, relative: string, baseDirectory: string) => {
    const absolute = resolveContained(baseDirectory, relative);
    const identity = path.resolve(absolute);
    const previousNamespace = seen.get(identity);
    if (previousNamespace !== undefined) {
      if (previousNamespace !== namespace) {
        throw new Error(`Metadata sidecar is referenced with conflicting namespaces: ${relative}`);
      }
      return;
    }
    seen.set(identity, namespace);
    const bytes = await readFile(absolute);
    const display = `metadata/${namespace}/${path.basename(absolute)}`;
    files[display] = sha256(bytes);
    references.push({ namespace, absolute, displayPath: display });
  };
  for (const entry of runtime.project.typeMetadata) await add(entry.namespace, entry.path, runtime.projectRoot);
  const externRoot = path.resolve(path.dirname(runtime.projectFilePath), runtime.project.externRoot);
  for (const module of runtime.project.modules) {
    for (const entry of module.typeMetadata) await add(entry.namespace, entry.path, externRoot);
  }
  return { references, files };
}

async function readTargets(runtime: FileProjectRuntime): Promise<{ readonly targets: readonly UnityAssetTarget[]; readonly files: Readonly<Record<string, string>> }> {
  const metadata = await metadataReferences(runtime);
  const targets: UnityAssetTarget[] = [];
  const seen = new Set<string>();
  for (const reference of metadata.references) {
    const value = JSON.parse(await readFile(reference.absolute, "utf8")) as unknown;
    for (const target of targetsFromMetadata(value, reference.namespace, reference.displayPath)) {
      const key = JSON.stringify(target);
      if (seen.has(key)) continue;
      seen.add(key);
      targets.push(target);
    }
  }
  return { targets, files: metadata.files };
}

async function filesUnder(root: string, relative = ""): Promise<readonly string[]> {
  const directory = path.join(root, relative);
  const entries = (await readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
    if (isRecord(error) && error.code === "ENOENT") return [];
    throw error;
  })).sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name === ".meta" || entry.name.endsWith(".meta")) continue;
    const child = relative === "" ? entry.name : path.posix.join(relative.replaceAll(path.sep, "/"), entry.name);
    if (entry.isDirectory()) files.push(...await filesUnder(root, child));
    else if (entry.isFile()) files.push(child);
    else if (entry.isSymbolicLink()) throw new Error(`Aliased Unity asset path: ${child}`);
  }
  return files;
}

function targetKey(target: UnityAssetTarget): string {
  return JSON.stringify([target.resourceType, target.rootDirectory, target.pathFormat]);
}

function matchesTarget(identity: Identity, target: Readonly<Record<string, unknown>>): boolean {
  return Object.entries(target).every(([key, value]) => identity.target[key] === value);
}

function createUnityAssetReferenceProvider(identities: readonly Identity[]): UnityAssetReferenceProvider {
  const search = (input: { readonly target: Readonly<Record<string, unknown>>; readonly query?: string; readonly value?: Scalar }) => {
    const query = input.query?.toLocaleLowerCase();
    return identities.filter((identity) => identity.kind === "unity.asset"
      && matchesTarget(identity, input.target)
      && (input.value === undefined || identity.value === input.value)
      && (query === undefined || identity.title.toLocaleLowerCase().includes(query) || String(identity.value).toLocaleLowerCase().includes(query)));
  };
  return {
    kind: "unity.asset",
    search,
    resolve: (input) => {
      const candidates = search(input);
      return candidates.length === 1 ? candidates[0] : undefined;
    },
    validateTarget: (input) => {
      const count = search(input).length;
      return count === 1 ? "valid" : count === 0 ? "missing" : "ambiguous";
    },
  };
}

const UNITY_ASSET_MANIFEST = "Library/VisualBridge/Compiled/unity-asset-index.json";

function manifestPathValue(value: unknown, pathName: string, allowRoot = false): string {
  const result = requireString(value, pathName).replaceAll("\\", "/");
  if (result.startsWith("/") || result.includes(":") || result.includes("//")
    || result.split("/").some((segment) => segment === ".." || segment === "." && !(allowRoot && result === "."))) {
    throw new Error(`Invalid Unity asset manifest ${pathName}`);
  }
  return result;
}

async function readAssetManifest(
  runtime: FileProjectRuntime,
  targets: readonly UnityAssetTarget[],
  metadataFiles: Readonly<Record<string, string>>,
): Promise<{ readonly identities: readonly Identity[]; readonly files: Readonly<Record<string, string>> } | undefined> {
  const absoluteManifest = path.join(runtime.projectRoot, UNITY_ASSET_MANIFEST);
  let bytes: Uint8Array;
  try {
    bytes = await readFile(absoluteManifest);
  } catch (error: unknown) {
    if (isRecord(error) && error.code === "ENOENT") return undefined;
    throw error;
  }
  const value = JSON.parse(Buffer.from(bytes).toString("utf8")) as unknown;
  if (!isRecord(value) || value.formatVersion !== 1 || value.projectId !== runtime.project.projectId || !Array.isArray(value.assets)) {
    throw new Error(`Invalid Unity asset manifest '${UNITY_ASSET_MANIFEST}'`);
  }
  if (!Array.isArray(value.metadata)) throw new Error(`Invalid Unity asset manifest '${UNITY_ASSET_MANIFEST}' metadata`);
  const manifestMetadata = new Set<string>();
  for (const [index, entry] of value.metadata.entries()) {
    if (!isRecord(entry)) throw new Error(`Invalid Unity asset manifest metadata[${index}]`);
    const namespace = requireString(entry.namespace, `metadata[${index}].namespace`);
    const metadataPath = requireString(entry.path, `metadata[${index}].path`).replaceAll("\\", "/");
    const hash = requireString(entry.sha256, `metadata[${index}].sha256`);
    if (!/^[0-9a-f]{64}$/u.test(hash)) throw new Error(`Invalid Unity asset manifest metadata[${index}].sha256`);
    const key = `metadata/${namespace}/${path.posix.basename(metadataPath)}`;
    if (metadataFiles[key] !== hash) throw new Error(`Unity asset manifest metadata is stale: ${metadataPath}`);
    manifestMetadata.add(key);
  }
  if (manifestMetadata.size !== Object.keys(metadataFiles).length) throw new Error(`Unity asset manifest metadata is incomplete: ${UNITY_ASSET_MANIFEST}`);
  const targetKeys = new Set(targets.map(targetKey));
  const identities: Identity[] = [];
  for (const [index, entry] of value.assets.entries()) {
    if (!isRecord(entry)) throw new Error(`Invalid Unity asset manifest assets[${index}]`);
    const assetPath = manifestPathValue(entry.path, `assets[${index}].path`);
    const guid = requireString(entry.guid, `assets[${index}].guid`);
    const resourceType = requireString(entry.resourceType, `assets[${index}].resourceType`);
    const valueText = requireString(entry.value, `assets[${index}].value`);
    const pathFormat = entry.pathFormat;
    if (pathFormat !== "fileName" && pathFormat !== "relativePath") throw new Error(`Invalid Unity asset manifest assets[${index}].pathFormat`);
    const rootDirectory = manifestPathValue(entry.rootDirectory, `assets[${index}].rootDirectory`, true);
    const rootPrefix = rootDirectory === "." ? "" : rootDirectory + "/";
    if (rootDirectory !== "." && !assetPath.startsWith(rootPrefix)) throw new Error(`Unity asset manifest assets[${index}].path is outside rootDirectory`);
    const relativePath = rootDirectory === "." ? assetPath : assetPath.slice(rootPrefix.length);
    const expectedValue = pathFormat === "fileName" ? path.posix.basename(relativePath) : relativePath;
    if (valueText !== expectedValue) throw new Error(`Unity asset manifest assets[${index}].value does not match pathFormat`);
    const target = { resourceType, rootDirectory, pathFormat } satisfies UnityAssetTarget;
    if (!targetKeys.has(targetKey(target))) continue;
    identities.push({
      identityKey: `unity.asset:${targetKey(target)}:${guid}`,
      kind: "unity.asset",
      value: valueText,
      title: valueText,
      target,
      location: {
        projectId: runtime.project.projectId,
        documentTypeId: "unity.asset",
        path: assetPath,
        elementKind: "asset",
        elementId: guid,
      },
      pointer: [],
    });
  }
  const manifestRelative = UNITY_ASSET_MANIFEST;
  return {
    identities,
    files: { ...metadataFiles, [manifestRelative]: sha256(bytes) },
  };
}

export async function indexUnityAssets(runtime: FileProjectRuntime): Promise<UnityAssetIndex> {
  const metadata = await readTargets(runtime);
  const manifest = await readAssetManifest(runtime, metadata.targets, metadata.files);
  if (manifest !== undefined) {
    const identities = [...manifest.identities].sort((left, right) => left.identityKey < right.identityKey ? -1 : left.identityKey > right.identityKey ? 1 : 0);
    return { identities, files: manifest.files, metadataFiles: metadata.files, provider: createUnityAssetReferenceProvider(identities) };
  }
  const identities: Identity[] = [];
  const files: Record<string, string> = { ...metadata.files };
  for (const target of metadata.targets) {
    const root = target.rootDirectory === "."
      ? runtime.projectRoot
      : await projectFilePath(runtime.projectRoot, target.rootDirectory);
    const relativeFiles = await filesUnder(root);
    for (const relative of relativeFiles) {
      const projectPath = path.posix.join(target.rootDirectory === "." ? "" : target.rootDirectory, relative.replaceAll(path.sep, "/"));
      const value = target.pathFormat === "fileName" ? path.posix.basename(relative) : relative.replaceAll(path.sep, "/");
      const absolute = path.join(root, relative);
      files[projectPath] = sha256(await readFile(absolute));
      const key = targetKey(target);
      identities.push({
        identityKey: `unity.asset:${key}:${value}`,
        kind: "unity.asset",
        value,
        title: value,
        target,
        location: {
          projectId: runtime.project.projectId,
          documentTypeId: "unity.asset",
          path: projectPath,
          elementKind: "asset",
          elementId: projectPath,
        },
        pointer: [],
      });
    }
  }
  identities.sort((left, right) => left.identityKey < right.identityKey ? -1 : left.identityKey > right.identityKey ? 1 : 0);
  return { identities, files, metadataFiles: metadata.files, provider: createUnityAssetReferenceProvider(identities) };
}
