import {
  canonicalJsonStringify,
  type ArtifactSink,
  type ExportContext,
  type ExportPlan,
  type ExportPlanRequest,
  type ExportResult,
  type ModuleExportFacet,
} from "@visualbridge/module-sdk";

const FORMAT_ID = "visualbridge.structured.runtime.bytes";

export const structuredExportFacet: ModuleExportFacet = {
  formats: [{ formatId: FORMAT_ID, extension: ".bytes" }],
  async plan(request: ExportPlanRequest): Promise<ExportPlan> {
    return { formatId: request.formatId ?? FORMAT_ID, files: [...request.files ?? []].sort() };
  },
  async export(plan: ExportPlan, context: ExportContext, sink: ArtifactSink): Promise<ExportResult> {
    const sources = context.sources.map((source) => ({
      path: source.path,
      hash: source.hash,
      value: parseSource(source.bytes, source.path),
    }));
    for (const source of sources) validateTypeReferences(source.value, context, source.path);
    const artifacts = [];
    const entries = sources.length === 0
      ? [{ path: "structured.bytes", value: null, hash: "" }]
      : sources.map((source) => ({ path: replaceExtension(source.path), value: source.value, hash: source.hash }));
    for (const entry of entries) {
      const bytes = canonicalJsonStringify({ domain: "structured", formatId: plan.formatId, source: entry.path, hash: entry.hash, value: entry.value });
      artifacts.push(await sink.write(entry.path, bytes));
    }
    return { artifacts };
  },
};

function parseSource(bytes: Uint8Array, sourcePath: string): unknown {
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch (errorValue) { throw new Error(`Structured source '${sourcePath}' is invalid JSON: ${errorValue instanceof Error ? errorValue.message : String(errorValue)}`); }
}

function validateTypeReferences(value: unknown, context: ExportContext, sourcePath: string): void {
  if (Array.isArray(value)) { value.forEach((entry) => validateTypeReferences(entry, context, sourcePath)); return; }
  if (value === null || typeof value !== "object") return;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string" && key.endsWith("TypeId") && !isKnownType(entry, context)) {
      throw new Error(`Structured source '${sourcePath}' references unknown type '${entry}'.`);
    }
    validateTypeReferences(entry, context, sourcePath);
  }
}

function isKnownType(typeId: string, context: ExportContext): boolean {
  return context.moduleTypeRegistry.hasType(typeId) || context.sharedTypeRegistry.hasType(typeId);
}

function replaceExtension(value: string): string {
  const normalized = value.replaceAll("\\", "/");
  const index = normalized.lastIndexOf(".");
  return `${index <= normalized.lastIndexOf("/") ? normalized : normalized.slice(0, index)}.bytes`;
}
