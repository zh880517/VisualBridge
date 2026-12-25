import { createHash } from "node:crypto";
import { lstat, readFile } from "node:fs/promises";
import path from "node:path";
import type { TypeMetadataDocument, TypeMetadataRegistry } from "@visualbridge/core/dist/Metadata/typeMetadata";
import type { ProjectTypeMetadataReference } from "@visualbridge/core";
import { loadTypeMetadataRegistry, parseTypeMetadata } from "@visualbridge/core/dist/Metadata/typeMetadata";

export interface ModuleMetadataExpectation {
  readonly formatVersion: number;
  readonly namespace: string;
}

export interface ModuleMetadataLoadOptions {
  readonly externRoot: string;
  readonly shared: readonly ProjectTypeMetadataReference[];
  readonly module: readonly ProjectTypeMetadataReference[];
  readonly expected?: ModuleMetadataExpectation;
}

export interface ModuleMetadataLoadResult {
  readonly sharedRegistry: TypeMetadataRegistry;
  readonly moduleRegistry: TypeMetadataRegistry;
  readonly moduleDocuments: readonly TypeMetadataDocument[];
  readonly metadataHash: string;
}

export class ModuleMetadataError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = "ModuleMetadataError";
  }
}

export async function loadModuleMetadata(options: ModuleMetadataLoadOptions): Promise<ModuleMetadataLoadResult> {
  const sharedDocuments = await readDocuments(options.externRoot, options.shared, "shared");
  const sharedResult = loadTypeMetadataRegistry(sharedDocuments);
  if (!sharedResult.success || sharedResult.registry === undefined) {
    throw new ModuleMetadataError(`Shared type metadata is invalid: ${sharedResult.issues.map((issue) => issue.message).join(" ")}`);
  }
  const moduleDocuments = await readDocuments(options.externRoot, options.module, "module");
  for (const document of moduleDocuments) {
    if (options.expected !== undefined) {
      if (document.formatVersion !== options.expected.formatVersion) {
        throw new ModuleMetadataError(`Module metadata formatVersion ${document.formatVersion} does not match expected ${options.expected.formatVersion}.`);
      }
      if (document.namespace !== options.expected.namespace) {
        throw new ModuleMetadataError(`Module metadata namespace '${document.namespace}' does not match manifest namespace '${options.expected.namespace}'.`);
      }
    }
  }
  const moduleResult = loadTypeMetadataRegistry([...sharedDocuments, ...moduleDocuments]);
  if (!moduleResult.success || moduleResult.registry === undefined) {
    throw new ModuleMetadataError(`Module type metadata is invalid: ${moduleResult.issues.map((issue) => issue.message).join(" ")}`);
  }
  const hash = createHash("sha256");
  for (const reference of [...options.shared, ...options.module]) {
    const absolute = resolveMetadataPath(options.externRoot, reference.path);
    hash.update(reference.namespace).update("\0").update(await readFile(absolute)).update("\0");
  }
  return {
    sharedRegistry: sharedResult.registry,
    moduleRegistry: moduleResult.registry,
    moduleDocuments,
    metadataHash: `sha256:${hash.digest("hex")}`,
  };
}

async function readDocuments(
  externRoot: string,
  references: readonly ProjectTypeMetadataReference[],
  category: string,
): Promise<readonly TypeMetadataDocument[]> {
  const documents: TypeMetadataDocument[] = [];
  for (const [index, reference] of references.entries()) {
    const absolute = resolveMetadataPath(externRoot, reference.path);
    let stat;
    try { stat = await lstat(absolute); } catch (errorValue) {
      throw new ModuleMetadataError(`${category} metadata '${reference.path}' is unavailable: ${describe(errorValue)}.`);
    }
    if (!stat.isFile() || stat.isSymbolicLink()) {
      throw new ModuleMetadataError(`${category} metadata '${reference.path}' must be a regular file.`);
    }
    let text: string;
    try { text = await readFile(absolute, "utf8"); } catch (errorValue) {
      throw new ModuleMetadataError(`${category} metadata '${reference.path}' cannot be read: ${describe(errorValue)}.`);
    }
    const parsed = parseTypeMetadata(text);
    if (!parsed.success) {
      throw new ModuleMetadataError(`${category} metadata '${reference.path}' is invalid at ${parsed.issues[0]?.path ?? index}.`);
    }
    if (parsed.value.namespace !== reference.namespace) {
      throw new ModuleMetadataError(`${category} metadata namespace '${parsed.value.namespace}' does not match Project declaration '${reference.namespace}'.`);
    }
    documents.push(parsed.value);
  }
  return documents;
}

function resolveMetadataPath(externRoot: string, relative: string): string {
  if (relative.length === 0 || relative.includes("\\") || path.isAbsolute(relative)) {
    throw new ModuleMetadataError(`Metadata path '${relative}' is invalid.`);
  }
  const absolute = path.resolve(externRoot, ...relative.split("/"));
  const fromRoot = path.relative(externRoot, absolute);
  if (fromRoot === ".." || fromRoot.startsWith(`..${path.sep}`) || path.isAbsolute(fromRoot)) {
    throw new ModuleMetadataError(`Metadata path '${relative}' escapes externRoot.`);
  }
  return absolute;
}

function describe(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}
