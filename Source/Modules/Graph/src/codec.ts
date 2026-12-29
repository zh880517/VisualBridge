import type { DocumentCodec } from "@visualbridge/domain-v2";
import { err, ok, parseStableId, type Result, type SourcePath, type StableId } from "@visualbridge/kernel-v2";
import type { GraphConnection, GraphDocument, GraphNode } from "./model.js";

type RecordValue = Record<string, unknown>;
const isRecord = (value: unknown): value is RecordValue => typeof value === "object" && value !== null && !Array.isArray(value);
const isJsonValue = (value: unknown): value is import("@visualbridge/contracts-v2").JsonValue => {
  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") return true;
  if (Array.isArray(value)) return value.every(isJsonValue);
  return isRecord(value) && Object.values(value).every(isJsonValue);
};
const isJsonObject = (value: unknown): value is import("@visualbridge/contracts-v2").JsonObject => isRecord(value) && Object.values(value).every(isJsonValue);
const issue = (path: string, message: string) => ({ path, message });
const readId = (value: unknown, path: string, issues: { path: string; message: string }[]): StableId | undefined => {
  const parsed = typeof value === "string" ? parseStableId(value) : undefined;
  if (!parsed?.ok) issues.push(issue(path, "Expected a stable identifier"));
  return parsed?.ok ? parsed.value : undefined;
};
const readPosition = (value: unknown, path: string, issues: { path: string; message: string }[]) => {
  if (!isRecord(value) || typeof value.x !== "number" || typeof value.y !== "number") {
    issues.push(issue(path, "Expected a numeric position"));
    return undefined;
  }
  return { x: value.x, y: value.y };
};
const readNode = (value: unknown, index: number, issues: { path: string; message: string }[]): GraphNode | undefined => {
  const path = `nodes[${index}]`;
  if (!isRecord(value)) { issues.push(issue(path, "Expected an object")); return undefined; }
  const id = readId(value.id, `${path}.id`, issues);
  const typeId = readId(value.typeId, `${path}.typeId`, issues);
  const position = readPosition(value.position, `${path}.position`, issues);
  if (typeof value.title !== "string") issues.push(issue(`${path}.title`, "Expected a string"));
  if (!isJsonObject(value.properties)) issues.push(issue(`${path}.properties`, "Expected a JSON object"));
  if (!id || !typeId || !position || typeof value.title !== "string" || !isJsonObject(value.properties)) return undefined;
  return { id, typeId, position, title: value.title, properties: value.properties };
};
const readConnection = (value: unknown, index: number, issues: { path: string; message: string }[]): GraphConnection | undefined => {
  const path = `connections[${index}]`;
  if (!isRecord(value)) { issues.push(issue(path, "Expected an object")); return undefined; }
  const id = readId(value.id, `${path}.id`, issues);
  const fromNodeId = readId(value.fromNodeId, `${path}.fromNodeId`, issues);
  const fromPortId = readId(value.fromPortId, `${path}.fromPortId`, issues);
  const toNodeId = readId(value.toNodeId, `${path}.toNodeId`, issues);
  const toPortId = readId(value.toPortId, `${path}.toPortId`, issues);
  if (!id || !fromNodeId || !fromPortId || !toNodeId || !toPortId) return undefined;
  return { id, fromNodeId, fromPortId, toNodeId, toPortId };
};

export function decodeGraphDocument(input: { readonly sourcePath: SourcePath; readonly text: string }): Result<GraphDocument, readonly { readonly path: string; readonly message: string }[]> {
  const issues: { path: string; message: string }[] = [];
  let value: unknown;
  try { value = JSON.parse(input.text); } catch (error) { return err([issue("$", `Invalid JSON: ${error instanceof Error ? error.message : "unknown parse error"}`)]); }
  if (!isRecord(value)) return err([issue("$", "Graph document must be an object")]);
  const id = readId(value.id, "id", issues);
  const graphTypeId = readId(value.graphTypeId, "graphTypeId", issues);
  if (typeof value.title !== "string") issues.push(issue("title", "Expected a string"));
  if (!isJsonObject(value.properties)) issues.push(issue("properties", "Expected a JSON object"));
  const nodes = Array.isArray(value.nodes) ? value.nodes.flatMap((entry, index) => { const node = readNode(entry, index, issues); return node ? [node] : []; }) : (issues.push(issue("nodes", "Expected an array")), []);
  const connections = Array.isArray(value.connections) ? value.connections.flatMap((entry, index) => { const connection = readConnection(entry, index, issues); return connection ? [connection] : []; }) : (issues.push(issue("connections", "Expected an array")), []);
  if (issues.length > 0 || !id || !graphTypeId || typeof value.title !== "string" || !isJsonObject(value.properties)) return err(issues);
  const nodeIds = new Set<StableId>();
  for (const node of nodes) { if (nodeIds.has(node.id)) issues.push(issue("nodes", `Duplicate node '${node.id}'`)); nodeIds.add(node.id); }
  for (const connection of connections) if (!nodeIds.has(connection.fromNodeId) || !nodeIds.has(connection.toNodeId)) issues.push(issue("connections", `Connection '${connection.id}' references a missing node`));
  return issues.length > 0 ? err(issues) : ok({ id, graphTypeId, title: value.title, properties: value.properties, nodes, connections });
}

export const encodeGraphDocument = (document: GraphDocument): string => `${JSON.stringify({
  id: document.id,
  graphTypeId: document.graphTypeId,
  title: document.title,
  properties: document.properties,
  nodes: [...document.nodes].sort((left, right) => left.id.localeCompare(right.id)),
  connections: [...document.connections].sort((left, right) => left.id.localeCompare(right.id)),
}, undefined, 2)}\n`;

export const graphDocumentCodec: DocumentCodec<GraphDocument> = { decode: decodeGraphDocument, encode: encodeGraphDocument };
