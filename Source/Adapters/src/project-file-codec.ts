import {
  PROJECT_FORMAT_VERSION,
  PROJECT_MODULE_ENTRY_SUFFIX,
  type DocumentTypeDefinition,
  type ModuleDefinition,
  type ProjectDefinition,
  type ProjectFileIssue,
  type ProjectFileParseResult,
  type ProviderDefinition,
  type TypeMetadataReference,
} from "@visualbridge/domain-v2";
import {
  parseContentHash,
  parseDocumentTypeId,
  parseProjectId,
  parseSourcePath,
  type ContentHash,
  type DocumentTypeId,
  type ProjectId,
  type SourcePath,
} from "@visualbridge/kernel-v2";

type RecordValue = Record<string, unknown>;

const isRecord = (value: unknown): value is RecordValue => typeof value === "object" && value !== null && !Array.isArray(value);

const issue = (path: string, message: string, code?: string): ProjectFileIssue => code === undefined ? { path, message } : { code, path, message };

const readIdentifier = (value: unknown, path: string, issues: ProjectFileIssue[]): string | undefined => {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(value)) {
    issues.push(issue(path, "Expected an identifier matching ^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$"));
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

const readStringArray = (value: unknown, path: string, issues: ProjectFileIssue[], minItems = 0): readonly string[] | undefined => {
  if (!Array.isArray(value) || value.length < minItems || value.some((item) => typeof item !== "string")) {
    issues.push(issue(path, `Expected an array of strings with at least ${minItems} item(s)`));
    return undefined;
  }
  const unique = new Set(value);
  if (unique.size !== value.length) issues.push(issue(path, "Array entries must be unique"));
  return value as string[];
};

const readMetadata = (value: unknown, path: string, issues: ProjectFileIssue[]): readonly TypeMetadataReference[] => {
  const entries = Array.isArray(value) ? value : [];
  if (!Array.isArray(value) && value !== undefined) issues.push(issue(path, "Expected an array of metadata references"));
  return entries.flatMap((entry, index) => {
    const itemPath = `${path}[${index}]`;
    if (!isRecord(entry)) {
      issues.push(issue(itemPath, "Expected an object"));
      return [];
    }
    const namespace = readIdentifier(entry.namespace, `${itemPath}.namespace`, issues);
    const metadataPath = readProjectPath(entry.path, `${itemPath}.path`, issues);
    return namespace !== undefined && metadataPath !== undefined ? [{ namespace, path: metadataPath }] : [];
  });
};

const readModule = (value: unknown, index: number, issues: ProjectFileIssue[]): ModuleDefinition | undefined => {
  const path = `modules[${index}]`;
  if (!isRecord(value)) {
    issues.push(issue(path, "Expected an object"));
    return undefined;
  }
  const id = readIdentifier(value.id, `${path}.id`, issues);
  const entry = readProjectPath(value.entry, `${path}.entry`, issues);
  if (entry !== undefined && !entry.endsWith(PROJECT_MODULE_ENTRY_SUFFIX)) issues.push(issue(`${path}.entry`, `Expected an entry ending in ${PROJECT_MODULE_ENTRY_SUFFIX}`));
  const exportValue = isRecord(value.export) ? value.export : undefined;
  if (exportValue === undefined) issues.push(issue(`${path}.export`, "Expected a module export object"));
  const formatId = exportValue === undefined ? undefined : readIdentifier(exportValue.formatId, `${path}.export.formatId`, issues);
  const outputRoot = exportValue === undefined ? undefined : readProjectPath(exportValue.outputRoot, `${path}.export.outputRoot`, issues);
  const extension = exportValue === undefined || typeof exportValue.extension !== "string" || !/^\.[A-Za-z0-9][A-Za-z0-9._-]*$/.test(exportValue.extension)
    ? undefined
    : exportValue.extension;
  if (extension === undefined) issues.push(issue(`${path}.export.extension`, "Expected a file extension"));
  const hashResult = value.hash === undefined ? undefined : typeof value.hash === "string" ? parseContentHash(value.hash.replace(/^sha256:/, "")) : undefined;
  if (value.hash !== undefined && (!hashResult || !hashResult.ok)) issues.push(issue(`${path}.hash`, "Expected sha256:<64 lowercase hexadecimal characters>"));
  if (id === undefined || entry === undefined || formatId === undefined || outputRoot === undefined || extension === undefined) return undefined;
  return {
    id,
    entry,
    typeMetadata: readMetadata(value.typeMetadata, `${path}.typeMetadata`, issues),
    export: { formatId, outputRoot, extension },
    ...(isRecord(value.options) ? { options: value.options } : {}),
    ...(hashResult?.ok ? { hash: hashResult.value } : {}),
  };
};

const readDocumentType = (value: unknown, index: number, issues: ProjectFileIssue[]): DocumentTypeDefinition | undefined => {
  const path = `documentTypes[${index}]`;
  if (!isRecord(value)) {
    issues.push(issue(path, "Expected an object"));
    return undefined;
  }
  const id = typeof value.id === "string" ? parseDocumentTypeId(value.id) : undefined;
  if (!id || !id.ok) issues.push(issue(`${path}.id`, "Expected an identifier"));
  const editor = readIdentifier(value.editor, `${path}.editor`, issues);
  const include = readStringArray(value.include, `${path}.include`, issues, 1);
  const exclude = value.exclude === undefined ? [] : readStringArray(value.exclude, `${path}.exclude`, issues);
  const catalogs = value.catalogs === undefined ? [] : readStringArray(value.catalogs, `${path}.catalogs`, issues);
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
  const id = readIdentifier(value.id, `${path}.id`, issues);
  const entry = readProjectPath(value.entry, `${path}.entry`, issues);
  if (entry !== undefined && !entry.endsWith(".mjs")) issues.push(issue(`${path}.entry`, "Expected an ESM .mjs entry"));
  const args = readStringArray(value.args, `${path}.args`, issues);
  if (!isRecord(value.capabilities)) issues.push(issue(`${path}.capabilities`, "Expected provider capabilities"));
  if (id === undefined || entry === undefined || args === undefined || !isRecord(value.capabilities)) return undefined;
  const reference = isRecord(value.capabilities.reference) && Array.isArray(value.capabilities.reference.kinds)
    ? { kinds: value.capabilities.reference.kinds.filter((item): item is string => typeof item === "string") }
    : undefined;
  const validator = isRecord(value.capabilities.validator) && Array.isArray(value.capabilities.validator.documentTypes)
    ? { documentTypes: value.capabilities.validator.documentTypes.flatMap((item) => {
      const parsed = typeof item === "string" ? parseDocumentTypeId(item) : undefined;
      return parsed?.ok ? [parsed.value] : [];
    }) }
    : undefined;
  if (reference === undefined && validator === undefined) issues.push(issue(`${path}.capabilities`, "Provider must declare reference or validator capability"));
  return { id, entry, args, capabilities: { ...(reference ? { reference } : {}), ...(validator ? { validator } : {}) } };
};

const allowedKeys = new Set(["formatVersion", "projectId", "externRoot", "typeMetadata", "documentRoots", "modules", "documentTypes", "providers"]);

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
  if (value.formatVersion !== PROJECT_FORMAT_VERSION) issues.push(issue("formatVersion", `Expected ${PROJECT_FORMAT_VERSION}`, "project.formatVersionUnsupported"));
  const projectId = typeof value.projectId === "string" ? parseProjectId(value.projectId) : undefined;
  if (!projectId?.ok) issues.push(issue("projectId", "Expected a project identifier"));
  const externRoot = readProjectPath(value.externRoot, "externRoot", issues);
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
  const typeMetadata = readMetadata(value.typeMetadata, "typeMetadata", issues);
  if (issues.length > 0 || !projectId?.ok || externRoot === undefined || documentRoots === undefined) return { success: false, issues };
  const definition: ProjectDefinition = {
    formatVersion: PROJECT_FORMAT_VERSION,
    projectId: projectId.value,
    externRoot,
    typeMetadata,
    documentRoots,
    modules,
    documentTypes,
    providers,
  };
  return { success: true, value: definition };
}

export const serializeProjectFile = (project: ProjectDefinition): string => `${JSON.stringify(project, undefined, 2)}\n`;
