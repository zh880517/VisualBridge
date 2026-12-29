import type { VisualBridgeAuthoringContracts as Wire, VisualBridgeGraph as Graph, VisualBridgeEntity as Entity,
  VisualBridgeStructured as Settings, VisualBridgeEntityCatalog as EC, VisualBridgeStructuredCatalog as SC,
  VisualBridgeGraphCatalog as GC, VisualBridgeTableCatalog as TC } from "@visualbridge/contracts-v2/generated";

export type Scalar = string | number;
export type Selector = Wire.LifecycleSelector;
type Catalog = EC.Root | GC.Root | SC.Root | TC.Root;
export interface Sheet {
  readonly id: string;
  readonly sheetDefinitionId: string;
  readonly sourcePath: string;
  readonly keyColumnId?: string;
  readonly rows: readonly { id: string; effective: boolean; cells: Readonly<Record<string, unknown>> }[];
}
export interface TableModel { readonly sheets: readonly Sheet[] }
export type Model = Graph.Root | Entity.Root | Settings.Root | TableModel;
export interface Identity {
  readonly identityKey: string;
  readonly kind: string;
  readonly value: Scalar;
  readonly title: string;
  readonly target: Readonly<Record<string, string>>;
  readonly location: Wire.ReferenceLocation;
  readonly pointer: readonly (string | number)[];
}
export interface Occurrence {
  readonly kind: string;
  readonly target: Readonly<Record<string, unknown>>;
  readonly value: Scalar;
  readonly allowMissing: boolean;
  readonly owner: string;
  readonly pointer: readonly (string | number)[];
  readonly path: string;
}

type Rule = {
  readonly reference?: { kind: string; target: Readonly<Record<string, unknown>>; allowMissing?: boolean };
  readonly fields?: readonly Field[];
  readonly item?: Rule;
};
type Field = Rule & { readonly id: string; readonly aliases?: readonly string[] };
const match = (item: Field, name: string) => item.id === name || item.aliases?.includes(name);
function unique<T extends Field>(items: readonly T[], id: string) {
  const found = items.filter(item => match(item, id));
  if (found.length !== 1) throw new Error("无法唯一解析 Catalog 定义 " + id);
  return found[0]!;
}

export function inspectModel(selector: Selector, model: Model, catalogs: readonly Catalog[]) {
  const identities: Identity[] = [];
  const references: Occurrence[] = [];
  const { projectId, documentTypeId, path } = selector;
  const base = { projectId, documentTypeId, path, ...("documentId" in model ? { documentId: model.documentId } : {}) };
  function own(identityKey: string, kind: string, value: Scalar, pointer: Identity["pointer"],
      location: Partial<Wire.ReferenceLocation>, target: Record<string,string> = {}, title = String(value)) {
    identities.push({ identityKey, value, title, kind, pointer, target: { documentTypeId, ...target }, location: { ...base, ...location } });
  }
  function inspect(rule: Rule, value: unknown, pointer: Identity["pointer"], owner: string) {
    if (rule.reference && (typeof value === "string" || typeof value === "number")) {
      references.push({ allowMissing: false, ...rule.reference, value, pointer, path, owner });
    }
    if (rule.fields && value && typeof value === "object") fields(rule.fields, value, pointer, owner);
    if (rule.item && Array.isArray(value)) value.forEach((child, index) => inspect(rule.item!, child, [...pointer, index], owner));
  }
  function fields(definitions: readonly Field[], values: object, pointer: Identity["pointer"], owner: string) {
    for (const [key, value] of Object.entries(values)) inspect(unique(definitions, key), value, [...pointer, key], owner);
  }
  if ("documentId" in model) own("document", "document", model.documentId, ["documentId"], {}, {}, "title" in model ? model.title : model.documentId);
  if ("components" in model) {
    const sources = catalogs as EC.Root[];
    fields(unique(sources.flatMap(c => c.entityTypes), model.entityTypeId).properties, model.properties, ["properties"], "document");
    for (const [i, component] of model.components.entries()) {
      const key = "component:" + component.id;
      own(key, "entity.component", component.id, ["components", i, "id"], { elementKind: "component", elementId: component.id, componentId: component.id });
      fields(unique(sources.flatMap(c => c.componentTypes), component.componentTypeId).properties, component.properties, ["components", i, "properties"], key);
    }
  } else if ("graphs" in model) {
    const sources = catalogs as GC.Root[];
    for (const [i, graph] of model.graphs.entries()) {
      const graphId = graph.id;
      const root = ["graphs", i];
      const graphKey = "graph:" + graphId;
      own(graphKey, "graph.element", graphId, [...root, "id"], { graphId, elementId: graphId, elementKind: "graph" }, { elementKind: "graph" }, graph.title);
      const definition = graph.graphTypeId ? unique(sources.flatMap(c => c.graphTypes), graph.graphTypeId) : undefined;
      fields(definition?.properties ?? [], graph.properties, [...root, "properties"], graphKey);
      for (const [j, node] of graph.nodes.entries()) {
        const nodeKey = "node:" + graphId + ":" + node.id;
        const nodePath = [...root, "nodes", j];
        own(nodeKey, "graph.element", node.id, [...nodePath, "id"], { graphId, nodeId: node.id, elementKind: "node", elementId: node.id }, { elementKind: "node" }, node.title);
        const type = node.nodeTypeId ? unique(sources.flatMap(c => c.nodeTypes), node.nodeTypeId) : undefined;
        fields(type?.properties ?? [], node.properties, [...nodePath, "properties"], nodeKey);
        for (const [k, port] of (node.dynamicPorts ?? []).entries()) {
          const key = "dynamicPort:" + graphId + ":" + node.id + ":" + port.id;
          const route = [...nodePath, "dynamicPorts", k];
          own(key, "graph.element", port.id, [...route, "id"], { graphId, nodeId: node.id, elementId: port.id, elementKind: "dynamicPort", portId: port.id }, { elementKind: "dynamicPort" });
          inspect(unique(type?.dynamicPortGroups ?? [], port.groupId).item, port.value, [...route, "value"], key);
        }
      }
      graph.interfacePorts.forEach((port, j) => own("interfacePort:" + graphId + ":" + port.id, "graph.element", port.id, [...root, "interfacePorts", j, "id"],
        { graphId, elementId: port.id, elementKind: "interfacePort", portId: port.id }, { elementKind: "interfacePort" }));
      graph.edges.forEach((edge, j) => own("edge:" + graphId + ":" + edge.id, "graph.edge", edge.id, [...root, "edges", j, "id"], { graphId, elementId: edge.id }));
    }
  } else if ("sheets" in model) {
    const table = unique((catalogs as TC.Root[]).flatMap(c => c.tableTypes), documentTypeId);
    for (const [i, sheet] of model.sheets.entries()) {
      const rule = unique(table.sheets, sheet.sheetDefinitionId);
      const scope = { sheetId: rule.id, tableTypeId: table.id };
      for (const [j, row] of sheet.rows.entries()) {
        const pointer = ["sheets", i, "rows", j, "cells"];
        if (!row.effective) continue;
        if (!sheet.keyColumnId) {
          fields(rule.columns, row.cells, pointer, "document");
          continue;
        }
        const key = row.cells[sheet.keyColumnId];
        const identity = "table.row:" + JSON.stringify([rule.id, key]);
        for (const column of new Set([sheet.keyColumnId, rule.partition?.deduplicateByColumnId])) {
          if (!column) continue;
          const value = row.cells[column];
          if (typeof value !== "string" && typeof value !== "number") throw new Error("无效表格键 " + column);
          const kind = column === sheet.keyColumnId ? "table.row" : "table.dedup";
          own(kind + ":" + JSON.stringify([rule.id,value]), kind, value, [...pointer, column], { sheetId: sheet.id, rowId: row.id, path: sheet.sourcePath }, scope);
        }
        fields(rule.columns, row.cells, pointer, identity);
      }
    }
  } else {
    fields(unique((catalogs as SC.Root[]).flatMap(c => c.configTypes), documentTypeId).properties, model.properties, ["properties"], "document");
  }
  return { identities, references };
}

export function matchesReference(item: Identity, reference: Pick<Occurrence,"kind" | "target">) {
  const optionalType = item.kind === "table.row" && !Object.hasOwn(reference.target, "documentTypeId");
  return item.kind === reference.kind && Object.keys(item.target).length === Object.keys(reference.target).length + Number(optionalType)
    && Object.entries(reference.target).every(([key, value]) => item.target[key] === value);
}

export function resolveCandidates(items: readonly Identity[], reference: Pick<Occurrence,"kind" | "target" | "value">) {
  return items.filter(item => item.value === reference.value && matchesReference(item, reference));
}

// 只修改已在基线模型中定位的值。图的所有权和边端点均按原身份寻址，可同时重映射多个元素。
export function rewriteModel(model: Model, edits: ReadonlyMap<Identity | Occurrence, Scalar>): Model {
  const copy = structuredClone(model);
  const remap = new Map<string, Scalar>();
  for (const [item, value] of edits) {
    const parts = item.pointer;
    let object = copy as unknown as Record<string, unknown>;
    for (const segment of parts.slice(0,-1)) object = object[segment] as Record<string,unknown>;
    const field = parts.at(-1)!;
    if (object[field] !== item.value) throw new Error("Reference source changed");
    object[field] = value;
    if ("identityKey" in item) remap.set(item.identityKey, value);
  }
  if (!("graphs" in model) || !("graphs" in copy)) return copy;
  const mapped = (key: string, fallback: string) => String(remap.get(key) ?? fallback);
  return { ...copy, rootGraphId: mapped("graph:" + model.rootGraphId, model.rootGraphId), graphs: copy.graphs.map((graph, i) => {
    const before = model.graphs[i]!;
    const endpoint = (end: Graph.Endpoint) => {
      const port = (id: string) => mapped("interfacePort:" + id + ":" + end.portId, end.portId);
      if (end.kind === "interface") return { ...end, portId: port(before.id) };
      const owner = before.nodes.find(node => node.id === end.nodeId);
      const portId = mapped("dynamicPort:" + before.id + ":" + end.nodeId + ":" + end.portId,
        owner?.kind === "subgraph" ? port(owner.subgraphId) : end.portId);
      return { ...end, nodeId: mapped("node:" + before.id + ":" + end.nodeId, end.nodeId), portId };
    };
    return { ...graph, nodes: graph.nodes.map(node => node.kind === "subgraph" ? { ...node, subgraphId: mapped("graph:" + node.subgraphId, node.subgraphId) } : node),
      edges: graph.edges.map(edge => ({ ...edge, source: endpoint(edge.source), target: endpoint(edge.target) })) };
  }) };
}
