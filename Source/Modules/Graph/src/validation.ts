import type { VisualBridgeGraph as Model, VisualBridgeGraphCatalog as Catalog } from "@visualbridge/contracts-v2/generated";
import { aliasIndex, validateProperties, validateValue, type SemanticIssue } from "@visualbridge/form-module-v2";

type Port = (Catalog.DynamicPortTemplate | Model.InterfacePort) & { readonly lock?: string };

function matches(type: Catalog.NodeType, selector: Catalog.NodeSelector): boolean {
  return (!selector.nodeTypeIds || selector.nodeTypeIds.some((id) => id === type.id || type.aliases?.includes(id)))
    && (!selector.tags || selector.tags.some((tag) => type.tags?.includes(tag)))
    && (!selector.traits || selector.traits.every((trait) => type.traits?.includes(trait)));
}

export class GraphCatalog {
  public readonly nodes;
  public readonly graphs;
  private readonly data;
  public constructor(catalogs: readonly Catalog.Root[]) {
    this.graphs = aliasIndex(catalogs.flatMap((catalog) => catalog.graphTypes));
    this.nodes = aliasIndex(catalogs.flatMap((catalog) => catalog.nodeTypes.map((type) => ({ ...type, catalogId: catalog.catalogId }))));
    this.data = aliasIndex(catalogs.flatMap((catalog) => catalog.dataTypes));
  }

  public validate(document: Model.Root): SemanticIssue[] {
    const issues: SemanticIssue[] = [];
    const issue = (path: string, code: string, message: string) => issues.push({ path, code: "graph." + code, message });
    const byId = new Map(document.graphs.map((item) => [item.id, item]));
    if (byId.size !== document.graphs.length) issue("graphs", "duplicateGraph", "重复图标识");
    if (!byId.has(document.rootGraphId)) issue("rootGraphId", "missingRoot", "根图不存在");
    const reachable = new Set([document.rootGraphId]);
    for (const id of reachable) for (const node of byId.get(id)?.nodes ?? []) if (node.kind === "subgraph") {
      if (reachable.has(node.subgraphId)) issue(id, "invalidOwner", "子图多重归属或成环 " + node.subgraphId);
      reachable.add(node.subgraphId);
    }
    const locks = new Map<string, string>();
    for (const graph of document.graphs) {
      const id = graph.id;
      if (!reachable.has(id)) issue(id, "unreachable", "子图没有从根图可达的所有者");
      const type = graph.graphTypeId ? this.graphs.get(graph.graphTypeId) : undefined;
      if (graph.graphTypeId && !type) issue(id, "unknownGraph", "未声明图类型 " + graph.graphTypeId);
      if (type) {
        if (type.usage === (id === document.rootGraphId ? "subgraph" : "root")) issue(id, "usage", "图类型用途不匹配");
        issues.push(...validateProperties(type.properties, graph.properties, id + ".properties", false));
        for (const constraint of type.nodeConstraints ?? []) {
          const count = graph.nodes.filter((node) => {
            const item = node.nodeTypeId && this.nodes.get(node.nodeTypeId);
            return item && matches(item, constraint.selector);
          }).length;
          if (count < (constraint.minInstances ?? 0) || count > (constraint.maxInstances ?? Infinity)) issue(id, "nodeCount", "违反节点数量限制 " + constraint.id);
        }
      }
      const portMap = new Map<string, Port>();
      const key = (endpoint: Model.Endpoint) => (endpoint.kind === "interface" ? "@" : endpoint.nodeId) + ":" + endpoint.portId;
      const register = (name: string, port: Port) => {
        if (portMap.has(name)) issue(id, "duplicatePort", "端口标识冲突 " + name);
        portMap.set(name, port);
      };
      const interfacePort = (owner: string, port: Model.InterfacePort): Port =>
        port.dynamic ? { ...port, lock: owner + ":" + port.id } : port;
      for (const port of graph.interfacePorts) {
        if (port.dynamic && (id === document.rootGraphId || port.dataTypeId !== "any")) issue(id, "dynamicInterface", "动态接口只允许子图 any 数据端口");
        register("@:" + port.id, { ...interfacePort(id, port), direction: port.direction === "input" ? "output" : "input" });
      }
      const nodeIds = new Set<string>();
      for (const node of graph.nodes) {
        const path = id + "." + node.id;
        if (nodeIds.has(node.id)) issue(path, "duplicateNode", "节点标识冲突");
        nodeIds.add(node.id);
        const definition = node.nodeTypeId ? this.nodes.get(node.nodeTypeId) : undefined;
        if (node.kind === "subgraph") {
          const child = byId.get(node.subgraphId);
          if (!child) issue(path, "unknownSubgraph", "子图不存在");
          if (type?.allowSubgraphs === false) issue(path, "subgraphNotAllowed", "该图不允许嵌套");
          if (child) {
            for (const allow of [type?.allowedSubgraphTypeIds, definition?.subgraph?.graphTypeIds]) {
              const childId = child.graphTypeId;
              if (allow && (!childId || !allow.some((entry) => this.graphs.get(entry)?.id === this.graphs.get(childId)?.id))) issue(path, "invalidSubgraphType", "不支持该子图类型");
            }
            for (const port of child.interfacePorts) register(node.id + ":" + port.id, interfacePort(child.id, port));
          }
        }
        if (!definition) {
          if (node.nodeTypeId) issue(path, "unknownNode", "未声明节点类型 " + node.nodeTypeId);
          continue;
        }
        if ((node.kind === "subgraph") !== !!definition.subgraph) issue(path, "nodeKind", "节点种类与 Catalog 不符");
        if (type && (!type.supportedCatalogIds.includes(definition.catalogId) || type.allowedNodeSelectors && !type.allowedNodeSelectors.some((rule) => matches(definition, rule)))) {
          issue(path, "disallowed", "该图不支持节点类型 " + definition.id);
        }
        // Graph 中省略的顶层属性使用 Catalog 默认值，不能在无关编辑时物化。
        issues.push(...validateProperties(definition.properties, node.properties, path + ".properties", false));
        for (const port of definition.ports) for (const name of [port.id, ...port.aliases ?? []]) register(node.id + ":" + name, port);
        const groups = aliasIndex(definition.dynamicPortGroups ?? []);
        const dynamic = new Set<string>();
        for (const group of definition.dynamicPortGroups ?? []) if (group.listPortMode === "list") register(node.id + ":" + group.id, group.port);
        for (const port of node.dynamicPorts ?? []) {
          if (dynamic.has(port.id)) issue(path, "duplicatePort", "重复动态端口 " + port.id);
          dynamic.add(port.id);
          const group = groups.get(port.groupId);
          if (!group) issue(path, "unknownGroup", "动态端口组不存在 " + port.groupId);
          else {
            if (group.maxItems !== undefined && node.dynamicPorts!.filter((item) => groups.get(item.groupId) === group).length > group.maxItems) issue(path, "groupFull", "动态端口超出上限");
            if (group.listPortMode !== "list") register(node.id + ":" + port.id, group.port);
            issues.push(...validateValue(group.item, port.value, path + "." + port.id));
          }
        }
      }
      const counts = new Map<string, number>();
      const edgeIds = new Set<string>();
      const connections = new Set<string>();
      for (const edge of graph.edges) {
        const path = id + "." + edge.id;
        const pair = key(edge.source) + ">" + key(edge.target);
        if (edgeIds.has(edge.id) || connections.has(pair)) issue(path, "duplicateEdge", "边标识或连接重复");
        edgeIds.add(edge.id);
        connections.add(pair);
        const check = (endpoint: Model.Endpoint, direction: "input" | "output") => {
          const name = key(endpoint);
          const port = portMap.get(name);
          if (!port || port.direction !== direction || port.kind !== edge.kind) {
            issue(path, "endpoint", "端点不存在、方向错误或类型错误 " + name);
            return;
          }
          const count = (counts.get(name) ?? 0) + 1;
          counts.set(name, count);
          if (count > (port.maxConnections ?? Infinity) || (type?.portConnectionRules[direction] === "single" && count > 1)) issue(path, "capacity", "连接数超出端口限制 " + name);
          return port;
        };
        const from = check(edge.source, "output");
        const to = check(edge.target, "input");
        if (from?.kind !== "data" || to?.kind !== "data") continue;
        for (const [port, other] of [[from, to], [to, from]] as const) if (port.lock && other.dataTypeId !== "any") {
          if (locks.has(port.lock) && locks.get(port.lock) !== other.dataTypeId) issue(path, "portLock", "子图接口已绑定其他数据类型");
          locks.set(port.lock, other.dataTypeId);
        }
        const target = this.data.get(to.dataTypeId);
        if (from.dataTypeId !== to.dataTypeId && from.dataTypeId !== "any" && to.dataTypeId !== "any" && !target?.acceptsAnySource && !target?.accepts?.includes(from.dataTypeId)) {
          issue(path, "incompatible", "连接两端数据类型不兼容");
        }
      }
    }
    return issues;
  }
}
