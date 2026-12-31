import {
  type ArtifactHash,
  type DocumentTypeDefinition,
  type ModuleDefinition,
  type ProjectArtifacts,
  type ProjectDefinition,
  type ProjectFileIssue,
  type ProjectFileParseResult,
  type ProviderDefinition,
  type TypeMetadataReference,
} from "@visualbridge/domain";
import {
  parseDocumentTypeId,
  parseProjectId,
  parseSourcePath,
  type ContentHash,
  type DocumentTypeId,
  type ProjectId,
  type SourcePath,
} from "@visualbridge/kernel";

type RecordValue = Record<string, unknown>;

const isRecord = (value: unknown): value is RecordValue => typeof value === "object" && value !== null && !Array.isArray(value);

const issue = (path: string, message: string, code?: string): ProjectFileIssue => code === undefined ? { path, message } : { code, path, message };
const rejectUnknownKeys = (value: RecordValue, allowed: readonly string[], path: string, issues: ProjectFileIssue[]): void => {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) if (!allowedSet.has(key)) issues.push(issue(`${path}.${key}`, "Unknown property"));
};
const SAFE_GLOB = /^(?!\/)(?![A-Za-z]:\/)(?!.*(?:^|\/)\.{1,2}(?:\/|$))(?!.*\\)(?!.*\/\/)(?!.*[?\[\]{}()!])(?!.*(?:^|\/)(?!\*\*(?:\/|$))[^/]*\*[^/]*\*)(?:[^/]+\/)*[^/]+$/u;

const readIdentifier = (value: unknown, path: string, issues: ProjectFileIssue[]): string | undefined => {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) {
    issues.push(issue(path, "Expected an identifier matching ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"));
    return undefined;
  }
  return value;
};

const readMetadataNamespace = (value: unknown, path: string, issues: ProjectFileIssue[]): string | undefined => {
  if (typeof value !== "string" || !/^(?:[A-Za-z_][A-Za-z0-9_.]{0,127})?$/u.test(value)) {
    issues.push(issue(path, "Expected a C# namespace, or an empty string for the global namespace"));
    return undefined;
  }
  return value;
};

const readProjectPath = (value: unknown, path: string, issues: ProjectFileIssue[]): SourcePath | undefined => {
  if (typeof value !== "string") {
    issues.push(issue(path, "Expected a project-relative path"));
    return undefined;
  }
  const parsed = parseSourcePath(value);
  if (!parsed.ok || value.includes("\\") || value.includes("//") || value.split("/").some((segment) => segment === ".." || segment === "." && value !== ".")) {
    issues.push(issue(path, "Expected a normalized project-relative path"));
    return undefined;
  }
  return parsed.value;
};

const readExternRoot = (value: unknown, path: string, issues: ProjectFileIssue[]): SourcePath | undefined => {
  if (typeof value !== "string" || value.length === 0 || value.startsWith("/") || /^[A-Za-z]:[\\/]/.test(value) || value.includes("\\") || value.includes("//") || /[\u0000-\u001f\u007f-\u009f]/u.test(value) || value.split("/").some((segment) => segment.length === 0 || segment === "." && value !== ".")) {
    issues.push(issue(path, "Expected a normalized relative externRoot"));
    return undefined;
  }
  return value as SourcePath;
};

const readStringArray = (value: unknown, path: string, issues: ProjectFileIssue[], minItems = 0): readonly string[] | undefined => {
  if (!Array.isArray(value) || value.length < minItems || value.some((item) => typeof item !== "string")) {
    issues.push(issue(path, `Expected an array of strings with at least ${minItems} item(s)`));
    return undefined;
  }
  const unique = new Set(value);
  if (unique.size !== value.length) issues.push(issue(path, "Array entries must be unique"));
  return value as string[];
};

const readMetadata = (value: unknown, path: string, issues: ProjectFileIssue[], required: boolean): readonly TypeMetadataReference[] => {
  if (value === undefined) {
    if (required) issues.push(issue(path, "Expected an array of metadata references"));
    return [];
  }
  const entries = Array.isArray(value) ? value : [];
  if (!Array.isArray(value)) issues.push(issue(path, "Expected an array of metadata references"));
  return entries.flatMap((entry, index) => {
    const itemPath = `${path}[${index}]`;
    if (!isRecord(entry)) {
      issues.push(issue(itemPath, "Expected an object"));
      return [];
    }
    rejectUnknownKeys(entry, ["namespace", "path"], itemPath, issues);
    const namespace = readMetadataNamespace(entry.namespace, `${itemPath}.namespace`, issues);
    const metadataPath = readProjectPath(entry.path, `${itemPath}.path`, issues);
    return namespace !== undefined && metadataPath !== undefined ? [{ namespace, path: metadataPath }] : [];
  });
};

const readArtifact = (value: unknown, path: string, issues: ProjectFileIssue[]): { readonly entry: SourcePath; readonly hash: ArtifactHash } | undefined => {
  if (!isRecord(value)) {
    issues.push(issue(path, "Expected an artifact object"));
    return undefined;
  }
  rejectUnknownKeys(value, ["entry", "hash"], path, issues);
  const entry = readProjectPath(value.entry, `${path}.entry`, issues);
  if (entry !== undefined && !entry.endsWith(".js")) issues.push(issue(`${path}.entry`, "Expected a JavaScript artifact entry"));
  const hash = typeof value.hash === "string" && /^sha256:[0-9a-f]{64}$/u.test(value.hash)
    ? value.hash as ArtifactHash
    : undefined;
  if (hash === undefined) issues.push(issue(`${path}.hash`, "Expected sha256:<64 lowercase hexadecimal characters>"));
  return entry === undefined || hash === undefined ? undefined : { entry, hash };
};

const readArtifacts = (value: unknown, path: string, issues: ProjectFileIssue[]): ProjectArtifacts | undefined => {
  if (!isRecord(value)) {
    issues.push(issue(path, "Expected shared, modules and mcp artifacts"));
    return undefined;
  }
  rejectUnknownKeys(value, ["shared", "modules", "mcp"], path, issues);
  const shared = readArtifact(value.shared, `${path}.shared`, issues);
  const modules = readArtifact(value.modules, `${path}.modules`, issues);
  const mcp = readArtifact(value.mcp, `${path}.mcp`, issues);
  return shared === undefined || modules === undefined || mcp === undefined ? undefined : { shared, modules, mcp };
};

const readModule = (value: unknown, index: number, issues: ProjectFileIssue[]): ModuleDefinition | undefined => {
  const path = `modules[${index}]`;
  if (!isRecord(value)) {
    issues.push(issue(path, "Expected an object"));
    return undefined;
  }
  rejectUnknownKeys(value, ["id", "typeMetadata", "export", "options"], path, issues);
  const id = readIdentifier(value.id, `${path}.id`, issues);
  const exportValue = isRecord(value.export) ? value.export : undefined;
  if (exportValue === undefined) issues.push(issue(`${path}.export`, "Expected a module export object"));
  else rejectUnknownKeys(exportValue, ["formatId", "outputRoot", "extension"], `${path}.export`, issues);
  const formatId = exportValue === undefined ? undefined : readIdentifier(exportValue.formatId, `${path}.export.formatId`, issues);
  const outputRoot = exportValue === undefined ? undefined : readProjectPath(exportValue.outputRoot, `${path}.export.outputRoot`, issues);
  const extension = exportValue === undefined || typeof exportValue.extension !== "string" || !/^\.[A-Za-z0-9][A-Za-z0-9._-]*$/.test(exportValue.extension)
    ? undefined
    : exportValue.extension;
  if (extension === undefined) issues.push(issue(`${path}.export.extension`, "Expected a file extension"));
  if (value.options !== undefined && !isRecord(value.options)) issues.push(issue(`${path}.options`, "Expected an object"));
  if (id === undefined || formatId === undefined || outputRoot === undefined || extension === undefined) return undefined;
  return {
    id,
    typeMetadata: readMetadata(value.typeMetadata, `${path}.typeMetadata`, issues, true),
    export: { formatId, outputRoot, extension },
    ...(isRecord(value.options) ? { options: value.options } : {}),
  };
};

const readDocumentType = (value: unknown, index: number, issues: ProjectFileIssue[]): DocumentTypeDefinition | undefined => {
  const path = `documentTypes[${index}]`;
  if (!isRecord(value)) {
    issues.push(issue(path, "Expected an object"));
    return undefined;
  }
  rejectUnknownKeys(value, ["id", "editor", "include", "exclude", "catalogs"], path, issues);
  const id = typeof value.id === "string" ? parseDocumentTypeId(value.id) : undefined;
  if (!id || !id.ok) issues.push(issue(`${path}.id`, "Expected an identifier"));
  const editor = readIdentifier(value.editor, `${path}.editor`, issues);
  const include = readStringArray(value.include, `${path}.include`, issues, 1);
  const exclude = value.exclude === undefined ? [] : readStringArray(value.exclude, `${path}.exclude`, issues);
  const catalogs = value.catalogs === undefined ? [] : readStringArray(value.catalogs, `${path}.catalogs`, issues);
  for (const [name, patterns] of [["include", include], ["exclude", exclude]] as const) {
    if (patterns !== undefined) for (const [patternIndex, pattern] of patterns.entries()) if (!SAFE_GLOB.test(pattern)) issues.push(issue(`${path}.${name}[${patternIndex}]`, "Expected a safe project-relative glob"));
  }
  if (!id?.ok || editor === undefined || include === undefined || exclude === undefined || catalogs === undefined) return undefined;
  return {
    id: id.value,
    editor,
    include,
    exclude,
    catalogs: catalogs.flatMap((entry, catalogIndex) => {
      const parsed = readProjectPath(entry, `${path}.catalogs[${catalogIndex}]`, issues);
      return parsed === undefined ? [] : [parsed];
    }),
  };
};

const readProvider = (value: unknown, index: number, issues: ProjectFileIssue[]): ProviderDefinition | undefined => {
  const path = `providers[${index}]`;
  if (!isRecord(value)) {
    issues.push(issue(path, "Expected an object"));
    return undefined;
  }
  rejectUnknownKeys(value, ["id", "entry", "args", "capabilities"], path, issues);
  const id = readIdentifier(value.id, `${path}.id`, issues);
  const entry = readProjectPath(value.entry, `${path}.entry`, issues);
  if (entry !== undefined && !entry.endsWith(".mjs")) issues.push(issue(`${path}.entry`, "Expected an ESM .mjs entry"));
  const args = readStringArray(value.args, `${path}.args`, issues);
  if (!isRecord(value.capabilities)) issues.push(issue(`${path}.capabilities`, "Expected provider capabilities"));
  else rejectUnknownKeys(value.capabilities, ["reference", "validator"], `${path}.capabilities`, issues);
  if (id === undefined || entry === undefined || args === undefined || !isRecord(value.capabilities)) return undefined;
  const reference = isRecord(value.capabilities.reference) && Array.isArray(value.capabilities.reference.kinds)
    ? (rejectUnknownKeys(value.capabilities.reference, ["kinds"], `${path}.capabilities.reference`, issues), { kinds: value.capabilities.reference.kinds.filter((item): item is string => typeof item === "string") })
    : undefined;
  const validator = isRecord(value.capabilities.validator) && Array.isArray(value.capabilities.validator.documentTypes)
    ? (rejectUnknownKeys(value.capabilities.validator, ["documentTypes"], `${path}.capabilities.validator`, issues), { documentTypes: value.capabilities.validator.documentTypes.flatMap((item) => {
      const parsed = typeof item === "string" ? parseDocumentTypeId(item) : undefined;
      return parsed?.ok ? [parsed.value] : [];
    }) })
    : undefined;
  if (reference === undefined && validator === undefined) issues.push(issue(`${path}.capabilities`, "Provider must declare reference or validator capability"));
  return { id, entry, args, capabilities: { ...(reference ? { reference } : {}), ...(validator ? { validator } : {}) } };
};

const allowedKeys = new Set(["projectId", "externRoot", "artifacts", "typeMetadata", "documentRoots", "modules", "documentTypes", "providers"]);

export function parseProjectFile(text: string): ProjectFileParseResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { success: false, issues: [issue("$", `Invalid JSON: ${error instanceof Error ? error.message : "unknown parse error"}`)] };
  }
  if (!isRecord(value)) return { success: false, issues: [issue("$", "Project file must contain a JSON object")] };
  const issues: ProjectFileIssue[] = [];
  for (const key of Object.keys(value)) if (!allowedKeys.has(key)) issues.push(issue(`$.${key}`, "Unknown project file property"));
  const projectId = typeof value.projectId === "string" ? parseProjectId(value.projectId) : undefined;
  if (!projectId?.ok) issues.push(issue("projectId", "Expected a project identifier"));
  const externRoot = readExternRoot(value.externRoot, "externRoot", issues);
  const artifacts = readArtifacts(value.artifacts, "artifacts", issues);
  const documentRoots = readStringArray(value.documentRoots, "documentRoots", issues, 1)?.flatMap((entry, index) => {
    const parsed = readProjectPath(entry, `documentRoots[${index}]`, issues);
    return parsed === undefined ? [] : [parsed];
  });
  const modules = Array.isArray(value.modules) ? value.modules.flatMap((entry, index) => {
    const parsed = readModule(entry, index, issues);
    return parsed === undefined ? [] : [parsed];
  }) : (issues.push(issue("modules", "Expected an array")), []);
  const documentTypes = Array.isArray(value.documentTypes) ? value.documentTypes.flatMap((entry, index) => {
    const parsed = readDocumentType(entry, index, issues);
    return parsed === undefined ? [] : [parsed];
  }) : (issues.push(issue("documentTypes", "Expected an array")), []);
  const providers = value.providers === undefined ? [] : Array.isArray(value.providers) ? value.providers.flatMap((entry, index) => {
    const parsed = readProvider(entry, index, issues);
    return parsed === undefined ? [] : [parsed];
  }) : (issues.push(issue("providers", "Expected an array")), []);
  const typeMetadata = readMetadata(value.typeMetadata, "typeMetadata", issues, false);
  if (issues.length > 0 || !projectId?.ok || externRoot === undefined || artifacts === undefined || documentRoots === undefined) return { success: false, issues };
  const definition: ProjectDefinition = {
    projectId: projectId.value,
    externRoot,
    artifacts,
    typeMetadata,
    documentRoots,
    modules,
    documentTypes,
    providers,
  };
  const ids = new Set<string>();
  for (const [index, module] of definition.modules.entries()) {
    if (ids.has(module.id)) issues.push(issue(`modules[${index}].id`, `Duplicate module '${module.id}'`));
    ids.add(module.id);
  }
  ids.clear();
  for (const [index, documentType] of definition.documentTypes.entries()) {
    if (ids.has(documentType.id)) issues.push(issue(`documentTypes[${index}].id`, `Duplicate document type '${documentType.id}'`));
    ids.add(documentType.id);
  }
  ids.clear();
  for (const [index, provider] of definition.providers.entries()) {
    if (ids.has(provider.id)) issues.push(issue(`providers[${index}].id`, `Duplicate provider '${provider.id}'`));
    ids.add(provider.id);
    for (const kind of provider.capabilities.reference?.kinds ?? []) {
      if (["document", "entity.component", "graph.element", "table.row", "unity.asset"].includes(kind)) {
        issues.push(issue(`providers[${index}].capabilities.reference.kinds`, `Reference kind '${kind}' is built in`, "project.referenceKindConflict"));
      }
    }
  }
  if (issues.length > 0) return { success: false, issues };
  return { success: true, value: definition };
}

export const serializeProjectFile = (project: ProjectDefinition): string => `${JSON.stringify(project, undefined, 2)}\n`;
