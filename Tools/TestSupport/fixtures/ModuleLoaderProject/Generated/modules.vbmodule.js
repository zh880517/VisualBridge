var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// Tools/ModulePackaging/entries/modules.ts
var modules_exports = {};
__export(modules_exports, {
  manifest: () => manifest,
  moduleRegistry: () => moduleRegistry,
  modules: () => modules
});
module.exports = __toCommonJS(modules_exports);

// Source/Modules/Entity/src/authoring.ts
var import_form_module = require("./shared.js");
function entityAuthoring(id, catalogs) {
  const entities = (0, import_form_module.aliasIndex)(catalogs.flatMap((catalog) => catalog.entityTypes));
  const components = (0, import_form_module.aliasIndex)(catalogs.flatMap((catalog) => catalog.componentTypes));
  const groups = (0, import_form_module.aliasIndex)(catalogs.flatMap((catalog) => catalog.componentGroups));
  return (0, import_form_module.authoringType)(id, "entity", {
    create(input) {
      const { documentId, entityTypeId, title } = (0, import_form_module.strictParameters)(
        input,
        { documentId: "id", entityTypeId: "id", title: "title" }
      );
      const type = (0, import_form_module.requireDefinition)(entities, entityTypeId);
      return { formatVersion: 1, documentId, entityTypeId: type.id, title: title ?? "New Entity", properties: (0, import_form_module.defaults)(type.properties), components: [] };
    },
    validate(document) {
      const type = entities.get(document.entityTypeId);
      if (!type) return [{ path: "entityTypeId", code: "entity.unknownType", message: "\u672A\u77E5\u5B9E\u4F53\u7C7B\u578B " + document.entityTypeId }];
      const issues = (0, import_form_module.validateProperties)(type.properties, document.properties, "properties");
      const seen = /* @__PURE__ */ new Set();
      const allowed = new Set(type.allowedComponentGroupIds.map((group) => groups.get(group)?.id));
      for (const item of document.components) {
        const path = "components." + item.id;
        if (seen.has(item.id)) issues.push({ path, code: "entity.duplicateId", message: "\u91CD\u590D\u7EC4\u4EF6\u6807\u8BC6 " + item.id });
        seen.add(item.id);
        const definition = components.get(item.componentTypeId);
        if (!definition) {
          issues.push({ path, code: "entity.unknownComponent", message: "\u672A\u77E5\u7EC4\u4EF6\u7C7B\u578B " + item.componentTypeId });
          continue;
        }
        const group = groups.get(definition.groupId);
        if (!group || !allowed.has(group.id)) issues.push({ path, code: "entity.groupNotAllowed", message: "\u5B9E\u4F53\u4E0D\u5141\u8BB8\u7EC4\u4EF6\u7EC4 " + definition.groupId });
        issues.push(...(0, import_form_module.validateProperties)(definition.properties, item.properties, path + ".properties"));
      }
      return issues;
    },
    mutate(document, command) {
      if (command.type === "entity.setTitle") return { ...document, title: command.title };
      if (command.type === "entity.setProperty") {
        const fields = (0, import_form_module.requireDefinition)(entities, document.entityTypeId).properties;
        return { ...document, properties: (0, import_form_module.setField)(fields, document.properties, command.propertyId, command.value) };
      }
      const items = [...document.components];
      if (command.type === "entity.addComponent") {
        const type = (0, import_form_module.requireDefinition)(components, command.componentTypeId);
        const index = (0, import_form_module.checkedIndex)(command.index ?? items.length, items.length);
        items.splice(index, 0, { id: command.componentId, componentTypeId: type.id, enabled: true, properties: (0, import_form_module.defaults)(type.properties) });
      } else {
        const current = (0, import_form_module.requireItem)(items, command.componentId);
        const index = items.indexOf(current);
        switch (command.type) {
          case "entity.renameComponent":
            items[index] = { ...current, id: command.newComponentId };
            break;
          case "entity.removeComponent":
            items.splice(index, 1);
            break;
          case "entity.duplicateComponent":
            items.splice((0, import_form_module.checkedIndex)(command.index ?? index + 1, items.length), 0, { ...current, id: command.newComponentId });
            break;
          case "entity.moveComponent":
            items.splice(index, 1);
            items.splice((0, import_form_module.checkedIndex)(command.index, items.length), 0, current);
            break;
          case "entity.setComponentEnabled":
            items[index] = { ...current, enabled: command.enabled };
            break;
          case "entity.setComponentProperty": {
            const definition = (0, import_form_module.requireDefinition)(components, current.componentTypeId);
            items[index] = { ...current, properties: (0, import_form_module.setField)(definition.properties, current.properties, command.propertyId, command.value) };
            break;
          }
        }
      }
      if (new Set(items.map((item) => item.id)).size !== items.length) throw new import_form_module.AuthoringError("entity.duplicateId", "\u7EC4\u4EF6\u6807\u8BC6\u51B2\u7A81");
      return { ...document, components: items };
    }
  });
}

// Source/Modules/Entity/src/index.ts
var import_kernel = require("./shared.js");
var import_form_module2 = require("./shared.js");

// Source/Modules/Entity/src/mcp.ts
var import_module_runtime = require("./shared.js");

// Source/Modules/Entity/src/index.ts
var import_domain = require("./shared.js");
var baseEntityModule = {
  manifest: { id: "visualbridge.entity", editor: "entity", apiVersion: 2 },
  createDocumentType: (documentTypeId, catalogs = []) => entityAuthoring(documentTypeId, catalogs)
};
function createEntityModule(extensions = []) {
  return (0, import_domain.composeDomainModule)(baseEntityModule, extensions);
}
var entityModule = createEntityModule();

// Source/Modules/Graph/src/authoring.ts
var import_form_module4 = require("./shared.js");

// Source/Modules/Graph/src/validation.ts
var import_form_module3 = require("./shared.js");
function matches(type, selector) {
  return (!selector.nodeTypeIds || selector.nodeTypeIds.some((id) => id === type.id || type.aliases?.includes(id))) && (!selector.tags || selector.tags.some((tag) => type.tags?.includes(tag))) && (!selector.traits || selector.traits.every((trait) => type.traits?.includes(trait)));
}
var GraphCatalog = class {
  nodes;
  graphs;
  data;
  constructor(catalogs) {
    this.graphs = (0, import_form_module3.aliasIndex)(catalogs.flatMap((catalog) => catalog.graphTypes));
    this.nodes = (0, import_form_module3.aliasIndex)(catalogs.flatMap((catalog) => catalog.nodeTypes.map((type) => ({ ...type, catalogId: catalog.catalogId }))));
    this.data = (0, import_form_module3.aliasIndex)(catalogs.flatMap((catalog) => catalog.dataTypes));
  }
  validate(document) {
    const issues = [];
    const issue = (path, code, message) => issues.push({ path, code: "graph." + code, message });
    const byId = new Map(document.graphs.map((item) => [item.id, item]));
    if (byId.size !== document.graphs.length) issue("graphs", "duplicateGraph", "\u91CD\u590D\u56FE\u6807\u8BC6");
    if (!byId.has(document.rootGraphId)) issue("rootGraphId", "missingRoot", "\u6839\u56FE\u4E0D\u5B58\u5728");
    const reachable = /* @__PURE__ */ new Set([document.rootGraphId]);
    for (const id of reachable) for (const node of byId.get(id)?.nodes ?? []) if (node.kind === "subgraph") {
      if (reachable.has(node.subgraphId)) issue(id, "invalidOwner", "\u5B50\u56FE\u591A\u91CD\u5F52\u5C5E\u6216\u6210\u73AF " + node.subgraphId);
      reachable.add(node.subgraphId);
    }
    const locks = /* @__PURE__ */ new Map();
    for (const graph of document.graphs) {
      const id = graph.id;
      if (!reachable.has(id)) issue(id, "unreachable", "\u5B50\u56FE\u6CA1\u6709\u4ECE\u6839\u56FE\u53EF\u8FBE\u7684\u6240\u6709\u8005");
      const type = graph.graphTypeId ? this.graphs.get(graph.graphTypeId) : void 0;
      if (graph.graphTypeId && !type) issue(id, "unknownGraph", "\u672A\u58F0\u660E\u56FE\u7C7B\u578B " + graph.graphTypeId);
      if (type) {
        if (type.usage === (id === document.rootGraphId ? "subgraph" : "root")) issue(id, "usage", "\u56FE\u7C7B\u578B\u7528\u9014\u4E0D\u5339\u914D");
        issues.push(...(0, import_form_module3.validateProperties)(type.properties, graph.properties, id + ".properties", false));
        for (const constraint of type.nodeConstraints ?? []) {
          const count = graph.nodes.filter((node) => {
            const item = node.nodeTypeId && this.nodes.get(node.nodeTypeId);
            return item && matches(item, constraint.selector);
          }).length;
          if (count < (constraint.minInstances ?? 0) || count > (constraint.maxInstances ?? Infinity)) issue(id, "nodeCount", "\u8FDD\u53CD\u8282\u70B9\u6570\u91CF\u9650\u5236 " + constraint.id);
        }
      }
      const portMap = /* @__PURE__ */ new Map();
      const key = (endpoint) => (endpoint.kind === "interface" ? "@" : endpoint.nodeId) + ":" + endpoint.portId;
      const register = (name, port) => {
        if (portMap.has(name)) issue(id, "duplicatePort", "\u7AEF\u53E3\u6807\u8BC6\u51B2\u7A81 " + name);
        portMap.set(name, port);
      };
      const interfacePort = (owner, port) => port.dynamic ? { ...port, lock: owner + ":" + port.id } : port;
      for (const port of graph.interfacePorts) {
        if (port.dynamic && (id === document.rootGraphId || port.dataTypeId !== "any")) issue(id, "dynamicInterface", "\u52A8\u6001\u63A5\u53E3\u53EA\u5141\u8BB8\u5B50\u56FE any \u6570\u636E\u7AEF\u53E3");
        register("@:" + port.id, { ...interfacePort(id, port), direction: port.direction === "input" ? "output" : "input" });
      }
      const nodeIds = /* @__PURE__ */ new Set();
      for (const node of graph.nodes) {
        const path = id + "." + node.id;
        if (nodeIds.has(node.id)) issue(path, "duplicateNode", "\u8282\u70B9\u6807\u8BC6\u51B2\u7A81");
        nodeIds.add(node.id);
        const definition = node.nodeTypeId ? this.nodes.get(node.nodeTypeId) : void 0;
        if (node.kind === "subgraph") {
          const child = byId.get(node.subgraphId);
          if (!child) issue(path, "unknownSubgraph", "\u5B50\u56FE\u4E0D\u5B58\u5728");
          if (type?.allowSubgraphs === false) issue(path, "subgraphNotAllowed", "\u8BE5\u56FE\u4E0D\u5141\u8BB8\u5D4C\u5957");
          if (child) {
            for (const allow of [type?.allowedSubgraphTypeIds, definition?.subgraph?.graphTypeIds]) {
              const childId = child.graphTypeId;
              if (allow && (!childId || !allow.some((entry) => this.graphs.get(entry)?.id === this.graphs.get(childId)?.id))) issue(path, "invalidSubgraphType", "\u4E0D\u652F\u6301\u8BE5\u5B50\u56FE\u7C7B\u578B");
            }
            for (const port of child.interfacePorts) register(node.id + ":" + port.id, interfacePort(child.id, port));
          }
        }
        if (!definition) {
          if (node.nodeTypeId) issue(path, "unknownNode", "\u672A\u58F0\u660E\u8282\u70B9\u7C7B\u578B " + node.nodeTypeId);
          continue;
        }
        if (node.kind === "subgraph" !== !!definition.subgraph) issue(path, "nodeKind", "\u8282\u70B9\u79CD\u7C7B\u4E0E Catalog \u4E0D\u7B26");
        if (type && (!type.supportedCatalogIds.includes(definition.catalogId) || type.allowedNodeSelectors && !type.allowedNodeSelectors.some((rule) => matches(definition, rule)))) {
          issue(path, "disallowed", "\u8BE5\u56FE\u4E0D\u652F\u6301\u8282\u70B9\u7C7B\u578B " + definition.id);
        }
        issues.push(...(0, import_form_module3.validateProperties)(definition.properties, node.properties, path + ".properties", false));
        for (const port of definition.ports) for (const name of [port.id, ...port.aliases ?? []]) register(node.id + ":" + name, port);
        const groups = (0, import_form_module3.aliasIndex)(definition.dynamicPortGroups ?? []);
        const dynamic = /* @__PURE__ */ new Set();
        for (const group of definition.dynamicPortGroups ?? []) if (group.listPortMode === "list") register(node.id + ":" + group.id, group.port);
        for (const port of node.dynamicPorts ?? []) {
          if (dynamic.has(port.id)) issue(path, "duplicatePort", "\u91CD\u590D\u52A8\u6001\u7AEF\u53E3 " + port.id);
          dynamic.add(port.id);
          const group = groups.get(port.groupId);
          if (!group) issue(path, "unknownGroup", "\u52A8\u6001\u7AEF\u53E3\u7EC4\u4E0D\u5B58\u5728 " + port.groupId);
          else {
            if (group.maxItems !== void 0 && node.dynamicPorts.filter((item) => groups.get(item.groupId) === group).length > group.maxItems) issue(path, "groupFull", "\u52A8\u6001\u7AEF\u53E3\u8D85\u51FA\u4E0A\u9650");
            if (group.listPortMode !== "list") register(node.id + ":" + port.id, group.port);
            issues.push(...(0, import_form_module3.validateValue)(group.item, port.value, path + "." + port.id));
          }
        }
      }
      const counts = /* @__PURE__ */ new Map();
      const edgeIds = /* @__PURE__ */ new Set();
      const connections = /* @__PURE__ */ new Set();
      for (const edge of graph.edges) {
        const path = id + "." + edge.id;
        const pair = key(edge.source) + ">" + key(edge.target);
        if (edgeIds.has(edge.id) || connections.has(pair)) issue(path, "duplicateEdge", "\u8FB9\u6807\u8BC6\u6216\u8FDE\u63A5\u91CD\u590D");
        edgeIds.add(edge.id);
        connections.add(pair);
        const check = (endpoint, direction) => {
          const name = key(endpoint);
          const port = portMap.get(name);
          if (!port || port.direction !== direction || port.kind !== edge.kind) {
            issue(path, "endpoint", "\u7AEF\u70B9\u4E0D\u5B58\u5728\u3001\u65B9\u5411\u9519\u8BEF\u6216\u7C7B\u578B\u9519\u8BEF " + name);
            return;
          }
          const count = (counts.get(name) ?? 0) + 1;
          counts.set(name, count);
          if (count > (port.maxConnections ?? Infinity) || type?.portConnectionRules[direction] === "single" && count > 1) issue(path, "capacity", "\u8FDE\u63A5\u6570\u8D85\u51FA\u7AEF\u53E3\u9650\u5236 " + name);
          return port;
        };
        const from = check(edge.source, "output");
        const to = check(edge.target, "input");
        if (from?.kind !== "data" || to?.kind !== "data") continue;
        for (const [port, other] of [[from, to], [to, from]]) if (port.lock && other.dataTypeId !== "any") {
          if (locks.has(port.lock) && locks.get(port.lock) !== other.dataTypeId) issue(path, "portLock", "\u5B50\u56FE\u63A5\u53E3\u5DF2\u7ED1\u5B9A\u5176\u4ED6\u6570\u636E\u7C7B\u578B");
          locks.set(port.lock, other.dataTypeId);
        }
        const target = this.data.get(to.dataTypeId);
        if (from.dataTypeId !== to.dataTypeId && from.dataTypeId !== "any" && to.dataTypeId !== "any" && !target?.acceptsAnySource && !target?.accepts?.includes(from.dataTypeId)) {
          issue(path, "incompatible", "\u8FDE\u63A5\u4E24\u7AEF\u6570\u636E\u7C7B\u578B\u4E0D\u517C\u5BB9");
        }
      }
    }
    return issues;
  }
};

// Source/Modules/Graph/src/authoring.ts
var endpoints = (edge) => [edge.source, edge.target];
function reordered(items, ids) {
  if (ids.length !== items.length || new Set(ids).size !== ids.length) throw new import_form_module4.AuthoringError("graph.invalidOrder", "\u5FC5\u987B\u6070\u597D\u5217\u51FA\u6240\u6709\u7AEF\u53E3");
  return ids.map((id) => (0, import_form_module4.requireItem)(items, id));
}
function mutateNode(node, command, catalog) {
  const ports = node.dynamicPorts ?? [];
  switch (command.type) {
    case "graph.moveNode":
      return { ...node, position: command.position };
    case "graph.updateNode":
      return { ...node, title: command.title, properties: command.properties };
    case "graph.replaceNodeType": {
      const type = (0, import_form_module4.requireDefinition)(catalog.nodes, command.nodeTypeId);
      return { ...node, nodeTypeId: type.id, properties: { ...(0, import_form_module4.defaults)(type.properties), ...node.properties } };
    }
    case "graph.addDynamicPort":
      return { ...node, dynamicPorts: [...ports, command.port] };
    case "graph.removeDynamicPort":
      (0, import_form_module4.requireItem)(ports, command.portId);
      return { ...node, dynamicPorts: ports.filter((port) => port.id !== command.portId) };
    case "graph.updateDynamicPort":
      (0, import_form_module4.requireItem)(ports, command.portId);
      return { ...node, dynamicPorts: ports.map((port) => port.id === command.portId ? { ...port, title: command.title, value: command.value } : port) };
    case "graph.reorderDynamicPorts":
      return { ...node, dynamicPorts: reordered(ports, command.portIds) };
    case "graph.removeNode":
      throw new import_form_module4.AuthoringError("graph.removeNode", "\u8282\u70B9\u5220\u9664\u9700\u8981\u540C\u65F6\u5904\u7406\u5B50\u56FE\u4E0E\u8FB9");
  }
}
function rewritePorts(graphs, graphId, oldPort, newPort, ownerId) {
  return graphs.map((graph) => {
    const match = (endpoint) => {
      if (endpoint.portId !== oldPort) return false;
      if (ownerId) return graph.id === graphId && endpoint.kind === "node" && endpoint.nodeId === ownerId;
      if (endpoint.kind === "interface") return graph.id === graphId;
      return graph.nodes.some((node) => node.kind === "subgraph" && node.subgraphId === graphId && node.id === endpoint.nodeId);
    };
    const remap = (endpoint) => newPort && match(endpoint) ? { ...endpoint, portId: newPort } : endpoint;
    const edges = newPort ? graph.edges.map((edge) => ({ ...edge, source: remap(edge.source), target: remap(edge.target) })) : graph.edges.filter((edge) => !endpoints(edge).some(match));
    return { ...graph, edges };
  });
}
function rename(document, command) {
  const { graphId, elementId: from, newElementId: to, nodeId } = command;
  const graph = (0, import_form_module4.requireItem)(document.graphs, graphId);
  const updated = (value) => ({ ...document, graphs: document.graphs.map((item) => item === graph ? value : item) });
  switch (command.elementKind) {
    case "graph":
      if (graphId !== from) throw new import_form_module4.AuthoringError("graph.invalidOwner", "\u76EE\u6807\u56FE\u4E0E\u6240\u5C5E\u56FE\u4E0D\u4E00\u81F4");
      return {
        ...document,
        rootGraphId: document.rootGraphId === from ? to : document.rootGraphId,
        graphs: document.graphs.map((entry) => ({
          ...entry,
          id: entry.id === from ? to : entry.id,
          nodes: entry.nodes.map((node) => node.kind === "subgraph" && node.subgraphId === from ? { ...node, subgraphId: to } : node)
        }))
      };
    case "node": {
      (0, import_form_module4.requireItem)(graph.nodes, from);
      const patch = (endpoint) => endpoint.kind === "node" && endpoint.nodeId === from ? { ...endpoint, nodeId: to } : endpoint;
      return updated({
        ...graph,
        nodes: graph.nodes.map((node) => node.id === from ? { ...node, id: to } : node),
        edges: graph.edges.map((edge) => ({ ...edge, source: patch(edge.source), target: patch(edge.target) }))
      });
    }
    case "interfacePort": {
      (0, import_form_module4.requireItem)(graph.interfacePorts, from);
      const result = updated({ ...graph, interfacePorts: graph.interfacePorts.map((port) => port.id === from ? { ...port, id: to } : port) });
      return { ...result, graphs: rewritePorts(result.graphs, graphId, from, to) };
    }
    case "dynamicPort": {
      if (!nodeId) throw new import_form_module4.AuthoringError("graph.invalidOwner", "\u52A8\u6001\u7AEF\u53E3\u7F3A\u5C11\u6240\u5C5E\u8282\u70B9");
      const node = (0, import_form_module4.requireItem)(graph.nodes, nodeId);
      const ports = node.dynamicPorts ?? [];
      (0, import_form_module4.requireItem)(ports, from);
      const patched = { ...node, dynamicPorts: ports.map((port) => port.id === from ? { ...port, id: to } : port) };
      const result = updated({ ...graph, nodes: graph.nodes.map((item) => item === node ? patched : item) });
      return { ...result, graphs: rewritePorts(result.graphs, graphId, from, to, nodeId) };
    }
  }
}
function mutate(document, command, catalog) {
  if (command.type === "graph.renameElement") return rename(document, command);
  const current = (0, import_form_module4.requireItem)(document.graphs, command.graphId);
  const graph = { ...current };
  let graphs = document.graphs.map((item) => item === current ? graph : item);
  switch (command.type) {
    case "graph.assignType":
      if (graph.graphTypeId) throw new import_form_module4.AuthoringError("graph.alreadyTyped", "\u56FE\u7C7B\u578B\u5DF2\u7ECF\u7ED1\u5B9A");
      graph.graphTypeId = command.graphTypeId;
      graph.properties = { ...(0, import_form_module4.defaults)((0, import_form_module4.requireDefinition)(catalog.graphs, command.graphTypeId).properties), ...graph.properties };
      break;
    case "graph.updateGraph":
      graph.title = command.title;
      graph.properties = command.properties;
      break;
    case "graph.addSubgraph":
      if (command.node.subgraphId !== command.subgraph.id) throw new import_form_module4.AuthoringError("graph.invalidOwner", "\u5B50\u56FE\u76EE\u6807\u4E0D\u4E00\u81F4");
      graphs.push(command.subgraph);
      graph.nodes = [...graph.nodes, command.node];
      break;
    case "graph.addNode":
      graph.nodes = [...graph.nodes, command.node];
      break;
    case "graph.removeNode": {
      const removed = (0, import_form_module4.requireItem)(graph.nodes, command.nodeId);
      graph.nodes = graph.nodes.filter((node) => node !== removed);
      graph.edges = graph.edges.filter((edge) => !endpoints(edge).some((endpoint) => endpoint.kind === "node" && endpoint.nodeId === removed.id));
      if (removed.kind === "subgraph") {
        const owned = /* @__PURE__ */ new Set([removed.subgraphId]);
        for (const graphId of owned) for (const node of (0, import_form_module4.requireItem)(graphs, graphId).nodes) if (node.kind === "subgraph") owned.add(node.subgraphId);
        graphs = graphs.filter((item) => !owned.has(item.id));
      }
      break;
    }
    case "graph.addEdge":
      graph.edges = [...graph.edges, command.edge];
      break;
    case "graph.removeEdge":
      (0, import_form_module4.requireItem)(graph.edges, command.edgeId);
      graph.edges = graph.edges.filter((edge) => edge.id !== command.edgeId);
      break;
    case "graph.addInterfacePort":
      graph.interfacePorts = [...graph.interfacePorts, command.port];
      break;
    case "graph.reorderInterfacePorts":
      graph.interfacePorts = reordered(graph.interfacePorts, command.portIds);
      break;
    case "graph.updateInterfacePort":
      (0, import_form_module4.requireItem)(graph.interfacePorts, command.portId);
      graph.interfacePorts = graph.interfacePorts.map((port) => port.id === command.portId ? { ...port, title: command.title } : port);
      break;
    case "graph.removeInterfacePort":
      (0, import_form_module4.requireItem)(graph.interfacePorts, command.portId);
      graph.interfacePorts = graph.interfacePorts.filter((port) => port.id !== command.portId);
      graphs = rewritePorts(graphs, graph.id, command.portId);
      break;
    default: {
      const node = (0, import_form_module4.requireItem)(graph.nodes, command.nodeId);
      graph.nodes = graph.nodes.map((entry) => entry === node ? mutateNode(node, command, catalog) : entry);
      if (command.type === "graph.removeDynamicPort") graphs = rewritePorts(graphs, graph.id, command.portId, void 0, command.nodeId);
    }
  }
  return { ...document, graphs };
}
function graphAuthoring(id, catalogs) {
  const catalog = new GraphCatalog(catalogs);
  return (0, import_form_module4.authoringType)(id, "graph", {
    validate: (document) => catalog.validate(document),
    mutate: (document, operation) => mutate(document, operation, catalog),
    create(input) {
      const { documentId, rootGraphId, graphTypeId, initialNodeIds = [] } = (0, import_form_module4.strictParameters)(input, {
        documentId: "id",
        rootGraphId: "id",
        graphTypeId: "id?",
        initialNodeIds: "ids"
      });
      const type = graphTypeId ? (0, import_form_module4.requireDefinition)(catalog.graphs, graphTypeId) : void 0;
      const templates = type?.initialNodes ?? [];
      if (initialNodeIds.length !== templates.length) throw new import_form_module4.AuthoringError("graph.initialNodes", "\u521D\u59CB\u8282\u70B9 ID \u6570\u91CF\u4E0D\u5339\u914D");
      const nodes = templates.map((template, index) => {
        const nodeType = (0, import_form_module4.requireDefinition)(catalog.nodes, template.nodeTypeId);
        return {
          kind: "node",
          id: initialNodeIds[index],
          nodeTypeId: nodeType.id,
          position: { x: index * 240, y: 0 },
          title: template.title ?? nodeType.title,
          properties: (0, import_form_module4.defaults)(nodeType.properties),
          dynamicPorts: []
        };
      });
      return { formatVersion: 3, documentId, rootGraphId, graphs: [{
        id: rootGraphId,
        ...type ? { graphTypeId: type.id } : {},
        title: type?.title ?? "New Graph",
        properties: (0, import_form_module4.defaults)(type?.properties ?? []),
        nodes,
        edges: [],
        interfacePorts: []
      }] };
    }
  });
}

// Source/Modules/Graph/src/codec.ts
var import_kernel2 = require("./shared.js");
var import_form_module5 = require("./shared.js");

// Source/Modules/Graph/src/operations.ts
var import_kernel3 = require("./shared.js");

// Source/Modules/Graph/src/mcp.ts
var import_module_runtime2 = require("./shared.js");

// Source/Modules/Graph/src/index.ts
var import_domain2 = require("./shared.js");
var import_kernel4 = require("./shared.js");
var baseGraphModule = {
  manifest: { id: "visualbridge.graph", editor: "graph", apiVersion: 2 },
  createDocumentType: (documentTypeId, catalogs = []) => graphAuthoring(documentTypeId, catalogs)
};
function createGraphModule(extensions = []) {
  return (0, import_domain2.composeDomainModule)(baseGraphModule, extensions);
}
var graphModule = createGraphModule();

// Source/Modules/Structured/src/authoring.ts
var import_form_module6 = require("./shared.js");
function structuredAuthoring(id, catalogs) {
  const types = (0, import_form_module6.aliasIndex)(catalogs.flatMap((catalog) => catalog.configTypes));
  const fields = () => (0, import_form_module6.requireDefinition)(types, id).properties;
  return (0, import_form_module6.authoringType)(id, "structured", {
    create(input) {
      const { documentId } = (0, import_form_module6.strictParameters)(input, { documentId: "id" });
      return { formatVersion: 1, documentId, properties: (0, import_form_module6.defaults)(fields()) };
    },
    validate: (document) => (0, import_form_module6.validateProperties)(fields(), document.properties, "properties"),
    mutate: (document, { fieldId, value }) => ({
      ...document,
      properties: (0, import_form_module6.setField)(fields(), document.properties, fieldId, value)
    })
  });
}

// Source/Modules/Structured/src/index.ts
var import_kernel5 = require("./shared.js");
var import_form_module7 = require("./shared.js");

// Source/Modules/Structured/src/mcp.ts
var import_module_runtime3 = require("./shared.js");

// Source/Modules/Structured/src/index.ts
var import_domain3 = require("./shared.js");
var baseStructuredModule = {
  manifest: { id: "visualbridge.structured", editor: "structured", apiVersion: 2 },
  createDocumentType: (documentTypeId, catalogs = []) => structuredAuthoring(documentTypeId, catalogs)
};
function createStructuredModule(extensions = []) {
  return (0, import_domain3.composeDomainModule)(baseStructuredModule, extensions);
}
var structuredModule = createStructuredModule();

// Source/Modules/Table/src/index.ts
var import_kernel6 = require("./shared.js");
var import_domain4 = require("./shared.js");

// Source/Modules/Table/src/mcp.ts
var import_module_runtime4 = require("./shared.js");

// Source/Modules/Table/src/index.ts
var row = (document, key) => document.rows.find((entry) => entry.key === key);
function applyTableOperation(document, operation) {
  if ("type" in operation) {
    const current = document.rows.findIndex((entry) => entry.key === operation.rowId);
    if (operation.type === "table.setCell") return applyTableOperation(document, { kind: "setCell", rowKey: operation.rowId, columnId: operation.columnId, value: operation.value });
    if (operation.type === "table.removeRow") return applyTableOperation(document, { kind: "removeRow", rowKey: operation.rowId });
    if (operation.type === "table.insertRow") {
      if (current >= 0) return (0, import_kernel6.err)({ kind: "operationRejected", code: "rowAlreadyExists", message: `Row '${operation.rowId}' already exists` });
      const index2 = operation.index ?? document.rows.length;
      if (!Number.isInteger(index2) || index2 < 0 || index2 > document.rows.length) return (0, import_kernel6.err)({ kind: "operationRejected", code: "rowMissing", message: `Row index '${index2}' is invalid` });
      const rowValue = { key: operation.rowId, values: operation.cells ?? {} };
      return (0, import_kernel6.ok)({ ...document, rows: [...document.rows.slice(0, index2), rowValue, ...document.rows.slice(index2)] });
    }
    if (current < 0) return (0, import_kernel6.err)({ kind: "operationRejected", code: "rowMissing", message: `Row '${operation.rowId}' does not exist` });
    if (operation.type === "table.moveRow") {
      if (!Number.isInteger(operation.index) || operation.index < 0 || operation.index >= document.rows.length) return (0, import_kernel6.err)({ kind: "operationRejected", code: "rowMissing", message: `Row index '${operation.index}' is invalid` });
      const rows = [...document.rows];
      const [value] = rows.splice(current, 1);
      rows.splice(operation.index, 0, value);
      return (0, import_kernel6.ok)({ ...document, rows });
    }
    if (row(document, operation.newRowId)) return (0, import_kernel6.err)({ kind: "operationRejected", code: "rowAlreadyExists", message: `Row '${operation.newRowId}' already exists` });
    const source = document.rows[current];
    const duplicate = { key: operation.newRowId, values: { ...source.values } };
    const index = operation.index ?? document.rows.length;
    return (0, import_kernel6.ok)({ ...document, rows: [...document.rows.slice(0, index), duplicate, ...document.rows.slice(index)] });
  }
  switch (operation.kind) {
    case "setCell":
      return row(document, operation.rowKey) ? (0, import_kernel6.ok)({ ...document, rows: document.rows.map((entry) => entry.key === operation.rowKey ? { ...entry, values: { ...entry.values, [operation.columnId]: operation.value } } : entry) }) : (0, import_kernel6.err)({ kind: "operationRejected", code: "rowMissing", message: `Row '${operation.rowKey}' does not exist` });
    case "addRow":
      return row(document, operation.row.key) ? (0, import_kernel6.err)({ kind: "operationRejected", code: "rowAlreadyExists", message: `Row '${operation.row.key}' already exists` }) : (0, import_kernel6.ok)({ ...document, rows: [...document.rows, operation.row] });
    case "removeRow":
      return row(document, operation.rowKey) ? (0, import_kernel6.ok)({ ...document, rows: document.rows.filter((entry) => entry.key !== operation.rowKey) }) : (0, import_kernel6.err)({ kind: "operationRejected", code: "rowMissing", message: `Row '${operation.rowKey}' does not exist` });
  }
}
var isRecord = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
var tableDocumentCodec = {
  decode: ({ sourcePath, text }) => {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      return decodeCsvTable(sourcePath, text);
    }
    if (!isRecord(value) || typeof value.id !== "string" || !Array.isArray(value.columns) || !Array.isArray(value.rows)) return decodeCsvTable(sourcePath, text);
    const id = (0, import_kernel6.parseStableId)(value.id);
    if (!id.ok) return (0, import_kernel6.err)([{ path: "id", message: "Table id is invalid" }]);
    const columns = value.columns.flatMap((entry) => {
      if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.title !== "string") return [];
      const columnId = (0, import_kernel6.parseStableId)(entry.id);
      return columnId.ok ? [{ id: columnId.value, title: entry.title }] : [];
    });
    const rows = value.rows.flatMap((entry) => isRecord(entry) && typeof entry.key === "string" && isRecord(entry.values) ? [{ key: entry.key, values: entry.values }] : []);
    return (0, import_kernel6.ok)({ id: id.value, columns, rows, sourceFormat: "json" });
  },
  encode: (document) => document.sourceFormat === "csv" ? encodeCsvTable(document) : `${JSON.stringify({ id: document.id, columns: document.columns, rows: document.rows }, void 0, 2)}
`
};
function decodeCsvTable(sourcePath, text) {
  const delimiter = text.includes("	") ? "	" : ",";
  const lines = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n").filter((line, index, all) => !(index === all.length - 1 && line === ""));
  if (lines.length < 2) return (0, import_kernel6.err)([{ path: "$", message: "Table CSV must contain a title and name-key row" }]);
  const rows = lines.map((line) => parseDelimitedLine(line, delimiter));
  const titleRow = rows[0] ?? [];
  const nameKeyRow = rows[1] ?? titleRow;
  const columnNames = nameKeyRow.length > 0 ? nameKeyRow : titleRow;
  const columns = columnNames.map((name, index) => ({ id: stableColumnId(name, index), title: titleRow[index] ?? name }));
  const dataRows = rows.slice(2).map((values, rowIndex) => ({ key: values[0] ?? `row-${rowIndex + 1}`, values: Object.fromEntries(columns.map((column, index) => [column.id, parseCell(values[index] ?? "")])) }));
  const stem = sourcePath.split("/").at(-1)?.replace(/\.[^.]+$/u, "") ?? "table";
  const id = (0, import_kernel6.parseStableId)(stableValue(stem, "table"));
  if (!id.ok) return (0, import_kernel6.err)([{ path: "sourcePath", message: id.error.message }]);
  return (0, import_kernel6.ok)({ id: id.value, columns, rows: dataRows, sourceFormat: "csv", delimiter, headerRows: [titleRow, nameKeyRow] });
}
function parseDelimitedLine(line, delimiter) {
  const values = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        value += '"';
        index += 1;
      } else quoted = !quoted;
    } else if (character === delimiter && !quoted) {
      values.push(value);
      value = "";
    } else value += character;
  }
  values.push(value);
  return values;
}
function parseCell(value) {
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/u.test(value)) return Number(value);
  if (value === "true") return true;
  if (value === "false") return false;
  if (value.startsWith("{") && value.endsWith("}") || value.startsWith("[") && value.endsWith("]")) {
    try {
      return JSON.parse(value);
    } catch {
    }
  }
  return value;
}
function encodeCsvTable(document) {
  const delimiter = document.delimiter ?? ",";
  const headers = document.headerRows?.[0] ?? document.columns.map((column) => column.title);
  const nameKeys = document.headerRows?.[1] ?? document.columns.map((column) => column.title);
  const values = document.rows.map((row2) => document.columns.map((column) => String(row2.values[column.id] ?? "")));
  return [...[headers, nameKeys], ...values].map((row2) => row2.map((value) => /[",\n\t]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value).join(delimiter)).join("\n") + "\n";
}
function stableColumnId(value, index) {
  return stableValue(value, `column-${index + 1}`);
}
function stableValue(value, fallback) {
  const normalized = value.trim().replace(/[^A-Za-z0-9._-]+/gu, "-").replace(/^-+|-+$/gu, "");
  return normalized.length > 0 && /^[A-Za-z0-9]/u.test(normalized) ? normalized : fallback;
}
var createTableDocumentType = (typeId) => {
  const parsed = (0, import_kernel6.parseDocumentTypeId)(typeId);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return { id: parsed.value, editor: "table", codec: tableDocumentCodec, operations: { apply: ({ document, operation }) => applyTableOperation(document, operation) } };
};
var baseTableModule = {
  manifest: { id: "visualbridge.table", editor: "table", apiVersion: 2 },
  createDocumentType: (documentTypeId) => createTableDocumentType(documentTypeId)
};
function createTableModule(extensions = []) {
  return (0, import_domain4.composeDomainModule)(baseTableModule, extensions);
}
var tableModule = createTableModule();

// Tools/ModulePackaging/entries/modules.ts
var modules = [
  createEntityModule(),
  createGraphModule(),
  createStructuredModule(),
  createTableModule()
];
var moduleRegistry = {
  list: () => modules
};
var manifest = {
  kind: "module-bundle",
  protocolVersion: 2,
  runtimeApiVersion: 1,
  buildId: "local",
  modules: modules.map((module2) => module2.manifest),
  sharedSha256: "sha256:" + "0".repeat(64)
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  manifest,
  moduleRegistry,
  modules
});

if (module.exports && module.exports.manifest && typeof module.exports.manifest === "object") Object.assign(module.exports.manifest, {"kind":"module-bundle","protocolVersion":2,"runtimeApiVersion":1,"buildId":"local","modules":[{"id":"visualbridge.entity","editor":"entity","apiVersion":2},{"id":"visualbridge.graph","editor":"graph","apiVersion":2},{"id":"visualbridge.structured","editor":"structured","apiVersion":2},{"id":"visualbridge.table","editor":"table","apiVersion":2}],"sharedSha256":"sha256:25d46d43e4f5d26fbf605aa775a0d31befc119eeea6a583a4238369c274a6708"});
