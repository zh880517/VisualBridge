import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";
import type { JsonObject } from "@visualbridge/contracts";
import type { McpToolDescriptor } from "@visualbridge/mcp-sdk";
import {
  mcpToolNames,
  type McpApplicationPorts,
  type McpToolName,
  type McpToolResponse,
} from "./index.js";

type JsonSchema = Record<string, unknown>;
type SchemaBundle = { readonly mcp: JsonSchema; readonly definitions: Readonly<Record<string, JsonSchema>> };

const schemaFileNames = [
  "visualbridge-authoring-contracts.schema.json",
  "visualbridge-catalog-source.schema.json",
  "visualbridge-editor-bridge.schema.json",
  "visualbridge-entity-catalog.schema.json",
  "visualbridge-entity.schema.json",
  "visualbridge-graph-catalog.schema.json",
  "visualbridge-graph.schema.json",
  "visualbridge-mcp-tools.schema.json",
  "visualbridge-primitives.schema.json",
  "visualbridge-project-provider.schema.json",
  "visualbridge-project.schema.json",
  "visualbridge-runtime-bridge.schema.json",
  "visualbridge-structured-catalog.schema.json",
  "visualbridge-structured.schema.json",
  "visualbridge-table-catalog.schema.json",
  "visualbridge-type-metadata.schema.json",
  "visualbridge-unity-integration-profile.schema.json",
] as const;

const schemaBundle = loadSchemaBundle();

export interface McpStdioOptions {
  readonly name?: string;
  readonly version?: string;
}

export interface DynamicMcpTools {
  readonly list: () => readonly McpToolDescriptor[];
  readonly execute: (name: string, input: JsonObject) => Promise<McpToolResponse>;
}

export function createMcpServer(ports: McpApplicationPorts, options: McpStdioOptions = {}, dynamic?: DynamicMcpTools): McpServer {
  const server = new McpServer(
    { name: options.name ?? "visualbridge", version: options.version ?? "2.0.0" },
    {
      instructions:
        "VisualBridge Current MCP tools route through the Application ports. Use exact selectors, baseHash values, and transaction preview values returned by the corresponding read operation.",
    },
  );
  const dynamicTools = dynamic;
  for (const name of mcpToolNames) {
    const readOnly = ["visualbridge_project", "visualbridge_catalog", "visualbridge_document", "visualbridge_references", "visualbridge_runtime"].includes(name);
    const inputValidation = schemaFor(name, "input");
    const inputJson = normalizeToolSchema(schemaJsonFor(name, "input"));
    const outputJson = normalizeToolSchema(schemaJsonFor(name, "output"));
    (server as any).registerTool(
      name,
      {
        title: `VisualBridge ${name}`,
        description: `VisualBridge Current ${name} application operation.`,
        inputSchema: withJsonSchema(inputValidation, inputJson, (value) => applyInputDefaults(name, value)) as never,
        outputSchema: withJsonSchema(z.any(), outputJson) as never,
        annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly, idempotentHint: readOnly },
      },
      async (input: unknown) => toCallToolResult(await ports[name].execute(input as JsonObject)),
    );
  }
  for (const descriptor of dynamicTools?.list() ?? []) {
    if (mcpToolNames.includes(descriptor.name as typeof mcpToolNames[number])) throw new Error(`MCP tool '${descriptor.name}' conflicts with a host tool.`);
    const inputJson = normalizeToolSchema(descriptor.inputSchema as JsonSchema);
    const outputJson = normalizeToolSchema(descriptor.outputSchema as JsonSchema);
    (server as any).registerTool(
      descriptor.name,
      {
        title: `VisualBridge ${descriptor.name}`,
        description: `VisualBridge module tool ${descriptor.name}.`,
        inputSchema: withJsonSchema(z.any(), inputJson) as never,
        outputSchema: withJsonSchema(z.any(), outputJson) as never,
        annotations: { readOnlyHint: descriptor.readOnly, destructiveHint: descriptor.destructive, idempotentHint: descriptor.idempotent },
      },
      async (input: unknown) => toCallToolResult(await dynamicTools!.execute(descriptor.name, input as JsonObject)),
    );
  }
  return server;
}

export async function serveMcpStdio(ports: McpApplicationPorts, options?: McpStdioOptions, dynamic?: DynamicMcpTools): Promise<void> {
  await serveStdio(() => createMcpServer(ports, options, dynamic));
}

function toCallToolResult(response: McpToolResponse) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(response, undefined, 2) }],
    structuredContent: response,
    ...(response.status === "error" ? { isError: true } : {}),
  };
}

function schemaFor(name: McpToolName, suffix: "input" | "output") {
  if (name === "visualbridge_refactor_reference" && suffix === "input") return refactorInputSchema();
  if (name === "visualbridge_runtime" && suffix === "input") return runtimeInputSchema();
  const key = `visualbridge_${name.slice("visualbridge_".length)}.${suffix}`;
  const defs = schemaBundle.mcp.$defs;
  if (!isRecord(defs) || !isRecord(defs[key])) throw new Error(`MCP schema definition '${key}' is missing.`);
  const normalized = normalizeToolSchema(schemaJsonFor(name, suffix));
  return z.fromJSONSchema({
    ...normalized,
    $defs: schemaBundle.definitions,
  } as never);
}

function runtimeInputSchema() {
  return z.object({
    action: z.enum(["listInstances", "getSnapshot", "getDocumentSources"]),
    instanceId: z.string().regex(/^(editor|player)-[0-9]+$/).optional(),
    documentTypeIds: z.array(z.string().min(1)).min(1).optional(),
  }).strict().superRefine((value, context) => {
    if (value.action !== "listInstances" && value.instanceId === undefined) context.addIssue({ code: "custom", path: ["instanceId"], message: `${value.action} requires instanceId.` });
    if (value.action !== "getSnapshot" && value.documentTypeIds !== undefined) context.addIssue({ code: "custom", path: ["documentTypeIds"], message: "Only getSnapshot accepts documentTypeIds." });
    if (value.documentTypeIds !== undefined && new Set(value.documentTypeIds).size !== value.documentTypeIds.length) context.addIssue({ code: "custom", path: ["documentTypeIds"], message: "documentTypeIds must be unique." });
  });
}

function refactorInputSchema() {
  const value = z.union([z.string(), z.number().finite()]);
  const base = {
    projectFile: z.string().min(1),
    kind: z.string().min(1),
    target: z.record(z.string(), z.json()),
  };
  const preview = z.union([
    z.object({ ...base, action: z.literal("preview"), oldValue: z.string(), newValue: z.string() }).strict(),
    z.object({ ...base, action: z.literal("preview"), oldValue: z.number().finite(), newValue: z.number().finite() }).strict(),
  ]);
  const applyBase = {
    ...base,
    action: z.literal("apply"),
    previewHash: z.string().regex(/^[a-f0-9]{64}$/),
    baseHashes: z.record(z.string().min(1), z.string().regex(/^[a-f0-9]{64}$/)),
  };
  return z.union([
    preview,
    z.object({ ...applyBase, oldValue: value, newValue: value }).strict(),
  ]);
}

function normalizeToolSchema(value: JsonSchema): JsonSchema {
  const result: JsonSchema = { ...value };
  if (Array.isArray(result.allOf)) {
    const mergedProperties: Record<string, unknown> = isRecord(result.properties) ? { ...result.properties } : {};
    const mergedRequired = Array.isArray(result.required) ? [...result.required] : [];
    for (const branch of result.allOf) {
      if (!isRecord(branch)) continue;
      const normalizedBranch = normalizeToolSchema(branch);
      if (isRecord(normalizedBranch.properties)) Object.assign(mergedProperties, normalizedBranch.properties);
      if (Array.isArray(normalizedBranch.required)) for (const required of normalizedBranch.required) if (!mergedRequired.includes(required)) mergedRequired.push(required);
      if (normalizedBranch.additionalProperties === false) result.additionalProperties = false;
    }
    result.properties = mergedProperties;
    result.required = mergedRequired;
    result.type ??= "object";
    delete result.allOf;
  }
  for (const keyword of ["oneOf", "anyOf"] as const) {
    const branches = result[keyword];
    if (!Array.isArray(branches)) continue;
    result[keyword] = branches.map((branch) => {
      if (!isRecord(branch)) return branch;
      const normalized = normalizeToolSchema(branch);
      if (normalized.type === undefined && (normalized.properties !== undefined || normalized.required !== undefined || normalized.allOf !== undefined)) normalized.type = "object";
      if (normalized.type === "object" && (normalized.additionalProperties === undefined || (isRecord(normalized.additionalProperties) && Object.keys(normalized.additionalProperties).length === 0))) normalized.additionalProperties = false;
      return normalized;
    });
  }
  return result;
}

function schemaJsonFor(name: McpToolName, suffix: "input" | "output"): JsonSchema {
  const key = `visualbridge_${name.slice("visualbridge_".length)}.${suffix}`;
  const definition = schemaBundle.definitions[schemaKey("visualbridge-mcp-tools.schema.json", key)];
  if (!isRecord(definition)) throw new Error(`MCP Schema definition '${key}' is missing.`);
  let result: JsonSchema = { ...definition, type: definition.type ?? "object", $defs: schemaBundle.definitions };
  const allDefinitions = result.$defs as JsonSchema;
  if (typeof result.$ref === "string" && result.$ref.startsWith("#/$defs/")) {
    const root = allDefinitions[result.$ref.slice("#/$defs/".length)];
    if (isRecord(root)) result = { ...root, ...result, $defs: schemaBundle.definitions };
  }
  for (const key of ["oneOf", "anyOf"] as const) {
    const branches = result[key];
    if (Array.isArray(branches)) result[key] = branches.map((branch) => {
      if (!isRecord(branch)) return branch;
      const reference = typeof branch.$ref === "string" && branch.$ref.startsWith("#/$defs/")
        ? allDefinitions[branch.$ref.slice("#/$defs/".length)]
        : undefined;
      return {
        ...branch,
        ...(branch.type === undefined ? { type: "object" } : {}),
        ...(isRecord(reference) && reference.additionalProperties !== undefined && branch.additionalProperties === undefined
          ? { additionalProperties: reference.additionalProperties }
          : { additionalProperties: false }),
      };
    });
  }
  const deleteTarget = allDefinitions[schemaKey("visualbridge-mcp-tools.schema.json", "mcpLifecycleDeleteTarget")];
  const stableId = allDefinitions[schemaKey("visualbridge-primitives.schema.json", "stableId")];
  if (isRecord(deleteTarget) && isRecord(deleteTarget.properties) && isRecord(stableId)) {
    deleteTarget.properties.kind = stableId;
  }
  if (!isRecord(result.properties) && typeof result.$ref === "string" && result.$ref.startsWith("#/$defs/")) {
    const referenced = allDefinitions[result.$ref.slice("#/$defs/".length)];
    if (isRecord(referenced) && isRecord(referenced.properties)) result.properties = referenced.properties;
  }
  if (name === "visualbridge_apply_operations" && suffix === "input") {
    const properties = result.properties;
    if (isRecord(properties) && isRecord(properties.operations)) {
      const operation = properties.operations.items;
      if (isRecord(operation)) {
        properties.operations = {
          ...properties.operations,
          items: {
            type: "object",
            required: ["type"],
            properties: { type: schemaBundle.definitions[schemaKey("visualbridge-primitives.schema.json", "stableId")] },
            additionalProperties: {},
          },
        };
      }
    }
  }
  return result;
}

function resolveSchemaReferences(value: unknown, seen: Set<string>): JsonSchema {
  if (!isRecord(value)) throw new Error("MCP schema node must be an object.");
  if (typeof value.$ref === "string" && value.$ref.startsWith("#/$defs/")) {
    const reference = value.$ref.slice("#/$defs/".length);
    if (seen.has(reference)) return value;
    const target = schemaBundle.definitions[reference];
    if (!isRecord(target)) throw new Error(`MCP Schema reference '${value.$ref}' is missing.`);
    const siblings = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "$ref"));
    return resolveSchemaReferences({ ...target, ...siblings }, new Set([...seen, reference]));
  }
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
    key,
    Array.isArray(entry)
      ? entry.map((child) => isRecord(child) ? resolveSchemaReferences(child, new Set(seen)) : child)
      : isRecord(entry) ? resolveSchemaReferences(entry, new Set(seen)) : entry,
  ])) as JsonSchema;
}

function withJsonSchema(validation: z.ZodTypeAny, jsonSchema: JsonSchema, mapValue?: (value: unknown) => unknown) {
  const standard = (validation as unknown as { readonly [key: string]: unknown })["~standard"] as {
    readonly validate: (value: unknown) => unknown;
  };
  return {
    "~standard": {
      version: 1,
      vendor: "visualbridge",
      validate: (value: unknown) => {
        const result = standard.validate(value) as { readonly value?: unknown; readonly issues?: readonly unknown[] };
        if (result.issues !== undefined || mapValue === undefined || result.value === undefined) return result;
        return { ...result, value: mapValue(result.value) };
      },
      jsonSchema: { input: () => jsonSchema, output: () => jsonSchema },
    },
  };
}

function applyInputDefaults(name: McpToolName, value: unknown): unknown {
  if (!isRecord(value)) return value;
  switch (name) {
    case "visualbridge_project": return { query: "", limit: 50, ...value };
    case "visualbridge_catalog": return { query: "", limit: 50, selector: {}, ...value };
    case "visualbridge_document": return { query: "", limit: 100, selector: {}, ...value };
    case "visualbridge_references": return { target: {}, allowMissing: false, limit: 50, ...value };
    default: return value;
  }
}

function loadSchemaBundle(): SchemaBundle {
  const schemas = new Map<string, JsonSchema>();
  for (const fileName of schemaFileNames) {
    const fileUrl = new URL(`./schema/${fileName}`, import.meta.url);
    schemas.set(fileName, JSON.parse(readFileSync(fileUrl, "utf8")) as JsonSchema);
  }
  const mcp = schemas.get("visualbridge-mcp-tools.schema.json");
  if (mcp === undefined) throw new Error("MCP Schema bundle is missing visualbridge-mcp-tools.schema.json.");
  const definitions: Record<string, JsonSchema> = {};
  for (const [fileName, schema] of schemas) {
    const root = rewriteSchema(schema, fileName, schemas);
    if (!isRecord(root)) throw new Error(`Schema '${fileName}' root must be an object.`);
    definitions[schemaKey(fileName, "__root")] = root;
    const defs = schema.$defs;
    if (isRecord(defs)) for (const [name, value] of Object.entries(defs)) {
      const definition = rewriteSchema(value, fileName, schemas);
      if (!isRecord(definition)) throw new Error(`Schema definition '${fileName}#${name}' must be an object.`);
      definitions[schemaKey(fileName, name)] = definition;
    }
  }
  return { mcp, definitions };
}

function rewriteSchema(value: unknown, owner: string, schemas: ReadonlyMap<string, JsonSchema>): unknown {
  if (Array.isArray(value)) return value.map((entry) => rewriteSchema(entry, owner, schemas));
  if (!isRecord(value)) return value;
  if (typeof value.$ref === "string") {
    const reference = value.$ref;
    let fileName = owner;
    let definitionName = "__root";
    if (reference.startsWith("#/$defs/")) definitionName = reference.slice("#/$defs/".length);
    else {
      const match = /^([^#]+)(?:#\/\$defs\/(.+))?$/.exec(reference);
      const externalFile = match?.[1];
      if (externalFile === undefined || !schemas.has(externalFile)) throw new Error(`Unsupported contract reference '${reference}'.`);
      fileName = externalFile;
      definitionName = match?.[2] ?? "__root";
    }
    return { ...value, $ref: `#/$defs/${schemaKey(fileName, definitionName)}` };
  }
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, rewriteSchema(entry, owner, schemas)]));
}

function schemaKey(fileName: string, definitionName: string): string {
  return `${fileName.replace(".schema.json", "").replaceAll(/[^A-Za-z0-9_]/g, "_")}__${definitionName}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
