import type { VisualBridgeAuthoringContracts as Wire, VisualBridgeGraph as Graph, VisualBridgeGraphCatalog as Catalog } from "@visualbridge/contracts-v2/generated";
import { authoringType, AuthoringError, defaults, requireDefinition, requireItem, strictParameters } from "@visualbridge/form-module-v2";
import { GraphCatalog } from "./validation.js";

type Node = Graph.AtomicNode | Graph.SubgraphNode;
type Command = Wire.GraphOperation;
type Edit = { -readonly [K in keyof Graph.Graph]: Graph.Graph[K] };
const endpoints = (edge: Graph.Edge) => [edge.source, edge.target];

function reordered<T extends { readonly id: string }>(items: readonly T[], ids: readonly string[]): T[] {
  if (ids.length !== items.length || new Set(ids).size !== ids.length) throw new AuthoringError("graph.invalidOrder", "必须恰好列出所有端口");
  return ids.map((id) => requireItem(items, id));
}

function mutateNode(node: Node, command: Extract<Command, { nodeId: string }>, catalog: GraphCatalog): Node {
  const ports = node.dynamicPorts ?? [];
  switch (command.type) {
    case "graph.moveNode": return { ...node, position: command.position };
    case "graph.updateNode": return { ...node, title: command.title, properties: command.properties };
    case "graph.replaceNodeType": {
      const type = requireDefinition(catalog.nodes, command.nodeTypeId);
      return { ...node, nodeTypeId: type.id, properties: { ...defaults(type.properties), ...node.properties } };
    }
    case "graph.addDynamicPort": return { ...node, dynamicPorts: [...ports, command.port] };
    case "graph.removeDynamicPort":
      requireItem(ports, command.portId);
      return { ...node, dynamicPorts: ports.filter((port) => port.id !== command.portId) };
    case "graph.updateDynamicPort":
      requireItem(ports, command.portId);
      return { ...node, dynamicPorts: ports.map((port) => port.id === command.portId ? { ...port, title: command.title, value: command.value } : port) };
    case "graph.reorderDynamicPorts": return { ...node, dynamicPorts: reordered(ports, command.portIds) };
    case "graph.removeNode": throw new AuthoringError("graph.removeNode", "节点删除需要同时处理子图与边");
  }
}

function rewritePorts(graphs: readonly Graph.Graph[], graphId: string, oldPort: string, newPort?: string, ownerId?: string): Graph.Graph[] {
  return graphs.map((graph) => {
    const match = (endpoint: Graph.Endpoint) => {
      if (endpoint.portId !== oldPort) return false;
      if (ownerId) return graph.id === graphId && endpoint.kind === "node" && endpoint.nodeId === ownerId;
      if (endpoint.kind === "interface") return graph.id === graphId;
      return graph.nodes.some((node) => node.kind === "subgraph" && node.subgraphId === graphId && node.id === endpoint.nodeId);
    };
    const remap = (endpoint: Graph.Endpoint) => newPort && match(endpoint) ? { ...endpoint, portId: newPort } : endpoint;
    const edges = newPort
      ? graph.edges.map((edge) => ({ ...edge, source: remap(edge.source), target: remap(edge.target) }))
      : graph.edges.filter((edge) => !endpoints(edge).some(match));
    return { ...graph, edges };
  });
}

function rename(document: Graph.Root, command: Wire.GraphRenameElement): Graph.Root {
  const { graphId, elementId: from, newElementId: to, nodeId } = command;
  const graph = requireItem(document.graphs, graphId);
  const updated = (value: Graph.Graph): Graph.Root => ({ ...document, graphs: document.graphs.map((item) => item === graph ? value : item) });
  switch (command.elementKind) {
    case "graph":
      if (graphId !== from) throw new AuthoringError("graph.invalidOwner", "目标图与所属图不一致");
      return {
        ...document, rootGraphId: document.rootGraphId === from ? to : document.rootGraphId,
        graphs: document.graphs.map((entry) => ({
          ...entry, id: entry.id === from ? to : entry.id,
          nodes: entry.nodes.map((node) => node.kind === "subgraph" && node.subgraphId === from ? { ...node, subgraphId: to } : node),
        })),
      };
    case "node": {
      requireItem(graph.nodes, from);
      const patch = (endpoint: Graph.Endpoint) => endpoint.kind === "node" && endpoint.nodeId === from ? { ...endpoint, nodeId: to } : endpoint;
      return updated({ ...graph, nodes: graph.nodes.map((node) => node.id === from ? { ...node, id: to } : node),
        edges: graph.edges.map((edge) => ({ ...edge, source: patch(edge.source), target: patch(edge.target) })) });
    }
    case "interfacePort": {
      requireItem(graph.interfacePorts, from);
      const result = updated({ ...graph, interfacePorts: graph.interfacePorts.map((port) => port.id === from ? { ...port, id: to } : port) });
      return { ...result, graphs: rewritePorts(result.graphs, graphId, from, to) };
    }
    case "dynamicPort": {
      if (!nodeId) throw new AuthoringError("graph.invalidOwner", "动态端口缺少所属节点");
      const node = requireItem(graph.nodes, nodeId);
      const ports = node.dynamicPorts ?? [];
      requireItem(ports, from);
      const patched = { ...node, dynamicPorts: ports.map((port) => port.id === from ? { ...port, id: to } : port) };
      const result = updated({ ...graph, nodes: graph.nodes.map((item) => item === node ? patched : item) });
      return { ...result, graphs: rewritePorts(result.graphs, graphId, from, to, nodeId) };
    }
  }
}

function mutate(document: Graph.Root, command: Command, catalog: GraphCatalog): Graph.Root {
  if (command.type === "graph.renameElement") return rename(document, command);
  const current = requireItem(document.graphs, command.graphId);
  const graph: Edit = { ...current };
  let graphs = document.graphs.map((item) => item === current ? graph : item);
  switch (command.type) {
    case "graph.assignType":
      if (graph.graphTypeId) throw new AuthoringError("graph.alreadyTyped", "图类型已经绑定");
      graph.graphTypeId = command.graphTypeId;
      graph.properties = { ...defaults(requireDefinition(catalog.graphs, command.graphTypeId).properties), ...graph.properties };
      break;
    case "graph.updateGraph": graph.title = command.title; graph.properties = command.properties; break;
    case "graph.addSubgraph":
      if (command.node.subgraphId !== command.subgraph.id) throw new AuthoringError("graph.invalidOwner", "子图目标不一致");
      graphs.push(command.subgraph);
      graph.nodes = [...graph.nodes, command.node];
      break;
    case "graph.addNode": graph.nodes = [...graph.nodes, command.node]; break;
    case "graph.removeNode": {
      const removed = requireItem(graph.nodes, command.nodeId);
      graph.nodes = graph.nodes.filter((node) => node !== removed);
      graph.edges = graph.edges.filter((edge) => !endpoints(edge).some((endpoint) => endpoint.kind === "node" && endpoint.nodeId === removed.id));
      if (removed.kind === "subgraph") {
        const owned = new Set([removed.subgraphId]);
        for (const graphId of owned) for (const node of requireItem(graphs, graphId).nodes) if (node.kind === "subgraph") owned.add(node.subgraphId);
        graphs = graphs.filter((item) => !owned.has(item.id));
      }
      break;
    }
    case "graph.addEdge": graph.edges = [...graph.edges, command.edge]; break;
    case "graph.removeEdge":
      requireItem(graph.edges, command.edgeId);
      graph.edges = graph.edges.filter((edge) => edge.id !== command.edgeId);
      break;
    case "graph.addInterfacePort": graph.interfacePorts = [...graph.interfacePorts, command.port]; break;
    case "graph.reorderInterfacePorts": graph.interfacePorts = reordered(graph.interfacePorts, command.portIds); break;
    case "graph.updateInterfacePort":
      requireItem(graph.interfacePorts, command.portId);
      graph.interfacePorts = graph.interfacePorts.map((port) => port.id === command.portId ? { ...port, title: command.title } : port);
      break;
    case "graph.removeInterfacePort":
      requireItem(graph.interfacePorts, command.portId);
      graph.interfacePorts = graph.interfacePorts.filter((port) => port.id !== command.portId);
      graphs = rewritePorts(graphs, graph.id, command.portId);
      break;
    default: {
      const node = requireItem(graph.nodes, command.nodeId);
      graph.nodes = graph.nodes.map((entry) => entry === node ? mutateNode(node, command, catalog) : entry);
      if (command.type === "graph.removeDynamicPort") graphs = rewritePorts(graphs, graph.id, command.portId, undefined, command.nodeId);
    }
  }
  return { ...document, graphs };
}

interface Creation { documentId: string; rootGraphId: string; graphTypeId?: string; initialNodeIds?: string[] }
export function graphAuthoring(id: string, catalogs: readonly Catalog.Root[]) {
  const catalog = new GraphCatalog(catalogs);
  return authoringType<Graph.Root, Command>(id, "graph", {
    validate: (document) => catalog.validate(document),
    mutate: (document, operation) => mutate(document, operation, catalog),
    create(input) {
      const { documentId, rootGraphId, graphTypeId, initialNodeIds = [] } = strictParameters<Creation>(input, {
        documentId: "id", rootGraphId: "id", graphTypeId: "id?", initialNodeIds: "ids",
      });
      const type = graphTypeId ? requireDefinition(catalog.graphs, graphTypeId) : undefined;
      const templates = type?.initialNodes ?? [];
      if (initialNodeIds.length !== templates.length) throw new AuthoringError("graph.initialNodes", "初始节点 ID 数量不匹配");
      const nodes = templates.map((template, index): Graph.AtomicNode => {
        const nodeType = requireDefinition(catalog.nodes, template.nodeTypeId);
        return { kind: "node", id: initialNodeIds[index]!, nodeTypeId: nodeType.id, position: { x: index * 240, y: 0 },
          title: template.title ?? nodeType.title, properties: defaults(nodeType.properties), dynamicPorts: [] };
      });
      return { formatVersion: 3, documentId, rootGraphId, graphs: [{
        id: rootGraphId, ...(type ? { graphTypeId: type.id } : {}), title: type?.title ?? "New Graph",
        properties: defaults(type?.properties ?? []), nodes, edges: [], interfacePorts: [],
      }] };
    },
  });
}
