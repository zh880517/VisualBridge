import { err, ok, type Result, type StableId } from "@visualbridge/kernel-v2";
import type { GraphDocument, GraphNode, GraphConnection } from "./model.js";

export type GraphOperation =
  | { readonly kind: "addNode"; readonly node: GraphNode }
  | { readonly kind: "removeNode"; readonly nodeId: StableId }
  | { readonly kind: "moveNode"; readonly nodeId: StableId; readonly position: { readonly x: number; readonly y: number } }
  | { readonly kind: "connect"; readonly connection: GraphConnection }
  | { readonly kind: "disconnect"; readonly connectionId: StableId }
  | { readonly kind: "renameGraph"; readonly title: string }
  | { readonly type: string; readonly [key: string]: unknown };

export interface GraphOperationRejection {
  readonly kind: "operationRejected";
  readonly code: "nodeAlreadyExists" | "nodeMissing" | "nodeHasConnections" | "connectionAlreadyExists" | "connectionMissing" | "connectionNodeMissing";
  readonly message: string;
}

const rejection = (code: GraphOperationRejection["code"], message: string): GraphOperationRejection => ({ kind: "operationRejected", code, message });
const nodeExists = (document: GraphDocument, id: StableId): boolean => document.nodes.some((node) => node.id === id);
const connectionExists = (document: GraphDocument, id: StableId): boolean => document.connections.some((connection) => connection.id === id);

export function applyGraphOperation(document: GraphDocument, operation: GraphOperation): Result<GraphDocument, GraphOperationRejection> {
  if ("type" in operation) {
    const value = operation as Record<string, unknown>;
    switch (value.type) {
      case "graph.addNode": return applyGraphOperation(document, { kind: "addNode", node: value.node as GraphNode });
      case "graph.removeNode": return applyGraphOperation(document, { kind: "removeNode", nodeId: value.nodeId as StableId });
      case "graph.moveNode": return applyGraphOperation(document, { kind: "moveNode", nodeId: value.nodeId as StableId, position: value.position as { x: number; y: number } });
      case "graph.addEdge": {
        const edge = value.edge as Record<string, unknown>;
        const source = edge.source as Record<string, unknown>; const target = edge.target as Record<string, unknown>;
        return applyGraphOperation(document, { kind: "connect", connection: { id: edge.id as StableId, kind: edge.kind as "flow" | "data", fromNodeId: source.nodeId as StableId, fromPortId: source.portId as StableId, toNodeId: target.nodeId as StableId, toPortId: target.portId as StableId } });
      }
      case "graph.removeEdge": return applyGraphOperation(document, { kind: "disconnect", connectionId: value.edgeId as StableId });
      case "graph.updateGraph": return ok({ ...document, title: value.title as string, properties: value.properties as GraphDocument["properties"] });
      case "graph.updateNode": return ok({ ...document, nodes: document.nodes.map((node) => node.id === value.nodeId ? { ...node, title: value.title as string, properties: value.properties as GraphDocument["properties"] } : node) });
      case "graph.replaceNodeType": return ok({ ...document, nodes: document.nodes.map((node) => node.id === value.nodeId ? { ...node, typeId: value.nodeTypeId as StableId } : node) });
      default: return err(rejection("connectionNodeMissing", `Unsupported Graph operation '${String(value.type)}'`));
    }
  }
  switch (operation.kind) {
    case "addNode":
      return nodeExists(document, operation.node.id)
        ? err(rejection("nodeAlreadyExists", `Node '${operation.node.id}' already exists`))
        : ok({ ...document, nodes: [...document.nodes, operation.node] });
    case "removeNode": {
      if (!nodeExists(document, operation.nodeId)) return err(rejection("nodeMissing", `Node '${operation.nodeId}' does not exist`));
      if (document.connections.some((connection) => connection.fromNodeId === operation.nodeId || connection.toNodeId === operation.nodeId)) {
        return err(rejection("nodeHasConnections", `Node '${operation.nodeId}' has connections`));
      }
      return ok({ ...document, nodes: document.nodes.filter((node) => node.id !== operation.nodeId) });
    }
    case "moveNode":
      return nodeExists(document, operation.nodeId)
        ? ok({ ...document, nodes: document.nodes.map((node) => node.id === operation.nodeId ? { ...node, position: operation.position } : node) })
        : err(rejection("nodeMissing", `Node '${operation.nodeId}' does not exist`));
    case "connect":
      if (connectionExists(document, operation.connection.id)) return err(rejection("connectionAlreadyExists", `Connection '${operation.connection.id}' already exists`));
      if (!nodeExists(document, operation.connection.fromNodeId) || !nodeExists(document, operation.connection.toNodeId)) {
        return err(rejection("connectionNodeMissing", "Both connection endpoints must reference existing nodes"));
      }
      return ok({ ...document, connections: [...document.connections, operation.connection] });
    case "disconnect":
      return connectionExists(document, operation.connectionId)
        ? ok({ ...document, connections: document.connections.filter((connection) => connection.id !== operation.connectionId) })
        : err(rejection("connectionMissing", `Connection '${operation.connectionId}' does not exist`));
    case "renameGraph":
      return ok({ ...document, title: operation.title });
  }
}
