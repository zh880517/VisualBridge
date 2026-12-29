import type { DocumentCodec } from "@visualbridge/domain-v2";
import { err, ok, parseStableId, type Result, type SourcePath, type StableId } from "@visualbridge/kernel-v2";
import type { GraphConnection, GraphDocument, GraphNode } from "./model.js";
import { schemaIssues } from "@visualbridge/form-module-v2";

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
  const typeId = readId(value.typeId ?? value.nodeTypeId ?? value.subgraphId, `${path}.nodeTypeId`, issues);
  const position = readPosition(value.position, `${path}.position`, issues);
  if (typeof value.title !== "string") issues.push(issue(`${path}.title`, "Expected a string"));
  if (!isJsonObject(value.properties)) issues.push(issue(`${path}.properties`, "Expected a JSON object"));
  if (!id || !typeId || !position || typeof value.title !== "string" || !isJsonObject(value.properties)) return undefined;
  const dynamicPorts = Array.isArray(value.dynamicPorts) ? value.dynamicPorts.filter(isRecord) : [];
  const subgraphId = typeof value.subgraphId === "string" ? readId(value.subgraphId, `${path}.subgraphId`, issues) : undefined;
  return { id, typeId, position, title: value.title, properties: value.properties, kind: value.kind === "subgraph" ? "subgraph" : "node", ...(subgraphId === undefined ? {} : { subgraphId }), dynamicPorts };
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
  return { id, fromNodeId, fromPortId, toNodeId, toPortId, ...(value.kind === "flow" || value.kind === "data" ? { kind: value.kind } : {}) };
};

export function decodeGraphDocument(input: { readonly sourcePath: SourcePath; readonly text: string }): Result<GraphDocument, readonly { readonly path: string; readonly message: string }[]> {
  const issues: { path: string; message: string }[] = [];
  let value: unknown;
  try { value = JSON.parse(input.text); } catch (error) { return err([issue("$", `Invalid JSON: ${error instanceof Error ? error.message : "unknown parse error"}`)]); }
  if (!isRecord(value)) return err([issue("$", "Graph document must be an object")]);
  const graphEntries = Array.isArray(value.graphs) ? value.graphs : [];
  const v3 = graphEntries.length > 0 && typeof value.documentId === "string" && typeof value.rootGraphId === "string";
  if (v3) {
    const formalIssues = schemaIssues("graph", value);
    if (formalIssues.length > 0) return err(formalIssues.map((entry) => ({ path: entry.path, message: entry.message })));
  }
  const root = v3 ? graphEntries.find((entry: unknown) => isRecord(entry) && entry.id === value.rootGraphId) : value;
  if (!isRecord(root)) return err([issue("graphs", "Graph document must contain a root graph")]);
  const id = readId(v3 ? value.documentId : root.id, v3 ? "documentId" : "id", issues);
  const rootGraphId = readId(v3 ? value.rootGraphId : root.id, "rootGraphId", issues);
  const graphTypeId = readId(root.graphTypeId ?? root.id, "graphTypeId", issues);
  if (typeof root.title !== "string") issues.push(issue("graphs[0].title", "Expected a string"));
  if (!isJsonObject(root.properties)) issues.push(issue("graphs[0].properties", "Expected a JSON object"));
  const nodes = Array.isArray(root.nodes) ? root.nodes.flatMap((entry, index) => { const node = readNode(normalizeGraphNode(entry), index, issues); return node ? [node] : []; }) : (issues.push(issue("graphs[0].nodes", "Expected an array")), []);
  const connections = Array.isArray(root.edges)
    ? root.edges.flatMap((entry, index) => { const connection = readConnection(normalizeGraphEdge(entry), index, issues); return connection ? [connection] : []; })
    : Array.isArray(root.connections) ? root.connections.flatMap((entry, index) => { const connection = readConnection(entry, index, issues); return connection ? [connection] : []; }) : (issues.push(issue("graphs[0].edges", "Expected an array")), []);
  if (issues.length > 0 || !id || !graphTypeId || !rootGraphId || typeof root.title !== "string" || !isJsonObject(root.properties)) return err(issues);
  const nodeIds = new Set<StableId>();
  for (const node of nodes) { if (nodeIds.has(node.id)) issues.push(issue("nodes", `Duplicate node '${node.id}'`)); nodeIds.add(node.id); }
  for (const connection of connections) if (!nodeIds.has(connection.fromNodeId) || !nodeIds.has(connection.toNodeId)) issues.push(issue("connections", `Connection '${connection.id}' references a missing node`));
  return issues.length > 0 ? err(issues) : ok({ id, graphTypeId, title: root.title, properties: root.properties, nodes, connections, ...(v3 ? { documentId: id, rootGraphId, rawGraphs: graphEntries.filter(isRecord) } : {}) });
}

export const encodeGraphDocument = (document: GraphDocument): string => `${JSON.stringify(document.rawGraphs !== undefined ? {
  formatVersion: 3,
  documentId: document.documentId ?? document.id,
  rootGraphId: document.rootGraphId ?? document.id,
  graphs: document.rawGraphs.map((graph) => graph.id === (document.rootGraphId ?? document.id) ? {
    ...graph,
    graphTypeId: document.graphTypeId,
    title: document.title,
    properties: document.properties,
    nodes: [...document.nodes].sort((left, right) => left.id.localeCompare(right.id)).map((node) => {
      const original = Array.isArray(graph.nodes) ? graph.nodes.find((entry: unknown) => isRecord(entry) && entry.id === node.id) : undefined;
      return { ...(isRecord(original) ? original : {}), kind: node.kind ?? (isRecord(original) && original.kind === "subgraph" ? "subgraph" : "node"), id: node.id, ...(node.subgraphId === undefined ? {} : { subgraphId: node.subgraphId }), nodeTypeId: node.typeId, title: node.title, position: node.position, properties: node.properties, dynamicPorts: node.dynamicPorts ?? (isRecord(original) && Array.isArray(original.dynamicPorts) ? original.dynamicPorts : []) };
    }),
    edges: [...document.connections].sort((left, right) => left.id.localeCompare(right.id)).map((connection) => {
      const original = Array.isArray(graph.edges) ? graph.edges.find((entry: unknown) => isRecord(entry) && entry.id === connection.id) : undefined;
      return { ...(isRecord(original) ? original : {}), id: connection.id, kind: connection.kind ?? (isRecord(original) && (original.kind === "flow" || original.kind === "data") ? original.kind : "data"), source: { kind: "node", nodeId: connection.fromNodeId, portId: connection.fromPortId }, target: { kind: "node", nodeId: connection.toNodeId, portId: connection.toPortId } };
    }),
  } : graph),
} : {
  id: document.id,
  graphTypeId: document.graphTypeId,
  title: document.title,
  properties: document.properties,
  nodes: [...document.nodes].sort((left, right) => left.id.localeCompare(right.id)),
  connections: [...document.connections].sort((left, right) => left.id.localeCompare(right.id)),
}, undefined, 2)}\n`;

function normalizeGraphNode(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return { ...value, typeId: value.typeId ?? value.nodeTypeId };
}

function normalizeGraphEdge(value: unknown): unknown {
  if (!isRecord(value)) return value;
  const source = isRecord(value.source) ? value.source : undefined;
  const target = isRecord(value.target) ? value.target : undefined;
  return {
    ...value,
    fromNodeId: value.fromNodeId ?? source?.nodeId,
    fromPortId: value.fromPortId ?? source?.portId,
    toNodeId: value.toNodeId ?? target?.nodeId,
    toPortId: value.toPortId ?? target?.portId,
  };
}

export const graphDocumentCodec: DocumentCodec<GraphDocument> = { decode: decodeGraphDocument, encode: encodeGraphDocument };
