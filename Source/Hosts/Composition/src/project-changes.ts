import path from "node:path";
import { readFile, stat } from "node:fs/promises";
import type { VisualBridgeAuthoringContracts as Wire } from "@visualbridge/contracts/generated";
import { inspectModel, matchesReference, resolveCandidates, rewriteModel, type Identity, type Occurrence, type Scalar, type Selector, type Model } from "@visualbridge/domain";
import { missing, projectFilePath, sha256, withProjectLock, ProjectConflict, type Change } from "@visualbridge/adapters";
import { requireSchema } from "@visualbridge/form-module";
import { canonical, dependencies, editModel, indexProject, InvalidEdit, openAuthoringProject, readCatalogs, select,
  type ProjectIndex, type IndexedSource, type Diagnostic } from "./authoring-project.js";

type Authorization = Pick<Extract<Wire.LifecycleRequest, { action: "apply" }>, "previewHash" | "planPayload" | "baseHashes" | "dependencies">;
type Remaps = ReadonlyMap<Identity | Occurrence, Scalar>;
type Operation = Wire.LifecycleOperation;

function deletion(doc: IndexedSource, target: Wire.LifecycleOperation["target"]) {
  if (!("kind" in target)) throw new Error("Missing target kind");
  const keys = (required: string[]) => {
    if (Object.keys(target).length !== required.length + 1 || required.some(key => typeof target[key] !== "string" || !target[key])) {
      throw new Error("Incomplete or unexpected element selector");
    }
  };
  switch (target.kind) {
    case "document": keys([]); return;
    case "entity.component":
      keys(["componentId"]);
      if ("components" in doc.model) return { type: "entity.removeComponent", componentId: target.componentId };
      break;
    case "table.row":
      keys(["sheetId", "rowId"]);
      if ("sheets" in doc.model) return { type: "table.removeRow", sheetId: target.sheetId, rowId: target.rowId };
      break;
    case "graph.element": {
      if (!("graphs" in doc.model)) break;
      const { graphId, elementId, elementKind } = target;
      keys(elementKind === "dynamicPort" ? ["graphId", "elementKind", "elementId", "nodeId"] : ["graphId", "elementKind", "elementId"]);
      if (elementKind === "graph" && graphId === elementId && graphId !== doc.model.rootGraphId) {
        for (const parent of doc.model.graphs) {
          const owner = parent.nodes.find(node => node.kind === "subgraph" && node.subgraphId === graphId);
          if (owner) return { type: "graph.removeNode", graphId: parent.id, nodeId: owner.id };
        }
      }
      if (elementKind === "node") return { type: "graph.removeNode", graphId, nodeId: elementId };
      if (elementKind === "interfacePort") return { type: "graph.removeInterfacePort", graphId, portId: elementId };
      if (elementKind === "dynamicPort") return { type: "graph.removeDynamicPort", graphId, nodeId: target.nodeId, portId: elementId };
      break;
    }
  }
  throw new Error("Invalid lifecycle target for " + doc.source.editor);
}

export function parseElementRequest(value: unknown): { projectId: string; documentTypeId: string; path: string; target: Wire.LifecycleOperation["target"] } {
  const object = requireSchema<Record<string,unknown>>("primitives#/$defs/jsonObject", value);
  const { projectId, documentTypeId, path, target } = object;
  requireSchema("primitives#/$defs/stableId", projectId);
  requireSchema("primitives#/$defs/stableId", documentTypeId);
  requireSchema("primitives#/$defs/normalizedPath", path);
  const element = requireSchema<Record<string,unknown>>("primitives#/$defs/jsonObject", target);
  if (!["entity.component","graph.element","table.row"].includes(String(element.kind))) throw new Error("Explicit element target required");
  return object as ReturnType<typeof parseElementRequest>;
}

async function rewrite(index: ProjectIndex, doc: IndexedSource, edits: Remaps) {
  const model = rewriteModel(doc.model, edits);
  const { runtime } = index;
  if ("sheets" in model && "sheets" in doc.model) {
    const before = doc.model;
    const operations = model.sheets.flatMap((sheet, i) => sheet.rows.flatMap((row, j) =>
      Object.entries(row.cells).filter(([column, value]) => canonical(before.sheets[i]!.rows[j]!.cells[column]) !== canonical(value))
        .map(([columnId, value]) => ({ type: "table.setCell", sheetId: sheet.id, rowId: row.id, columnId, value }))));
    const result = await editModel(runtime, doc.source, operations);
    return { model, changes: result.changes };
  }
  const diagnostics = runtime.validate(doc.source.documentTypeId, model);
  if (diagnostics.length) throw new InvalidEdit(diagnostics);
  const file = doc.source.path;
  return { model, changes: [{ path: file, before: doc.baseHashes[file]!, bytes: Buffer.from(JSON.stringify(model, null, 2) + "\n") }] };
}

const blocked = (code: string, message: string) => ({ code, message });
const sameScope = (left: Identity, right: Identity) => matchesReference(left, right) && left.value === right.value;

export async function lifecyclePlan(index: ProjectIndex, operation: Operation) {
  const { runtime, docs, identities, references } = index;
  const selector = select(runtime, operation.kind === "create" ? operation.target : operation.source);
  const blockers: ReturnType<typeof blocked>[] = [];
  const referenceImpacts: { kind: string; path: string; identityKey: string }[] = [];
  let owned: Identity[] = [];
  let changes: Change[] = [];
  let baseHashes: Readonly<Record<string,string>> = {};
  const stableIdRemap = operation.kind === "copy" ? [...operation.stableIdRemap].sort((a,b) => compare(a.identityKey,b.identityKey)) : [];
  const target = operation.kind === "delete" ? undefined : select(runtime, operation.target);
  if (target) {
    if (target.documentTypeId !== selector.documentTypeId) throw new Error("Target must have the same document type");
    if (await exists(runtime.projectRoot, target.path)) blockers.push(blocked("target.exists", target.path));
  }
  function checkCollisions(items: Identity[]) {
    for (const [i, item] of items.entries()) {
      if (identities.some(other => sameScope(item,other)) || items.slice(0,i).some(other => sameScope(item,other))) {
        blockers.push(blocked("identity.collision", item.identityKey));
      }
    }
  }
  if (operation.kind === "create") {
    const bytes = selector.editor === "table"
      ? await runtime.createTable(selector.documentTypeId, selector.path, operation.parameters)
      : Buffer.from(runtime.create(selector.documentTypeId, operation.parameters));
    if (selector.editor !== "table") {
      const catalogs = await readCatalogs(runtime, selector.documentTypeId, selector.editor);
      const model: Model = JSON.parse(Buffer.from(bytes).toString("utf8"));
      owned = inspectModel(selector, model, catalogs.map(item => item.value)).identities;
      checkCollisions(owned);
    }
    changes.push({ path: selector.path, before: null, bytes });
  } else {
    const doc = docs.find(entry => Object.hasOwn(entry.baseHashes, selector.path));
    if (!doc) throw new ProjectConflict("Source unavailable: " + selector.path);
    baseHashes = doc.baseHashes;
    owned = doc.identities;
    if (operation.kind === "delete") {
      const edit = deletion(doc, operation.target);
      if (edit) {
        try {
          const result = await editModel(runtime, doc.source, [edit]);
          const remaining = new Set(inspectModel(doc.source, result.model, doc.catalogs).identities.map(item => item.identityKey));
          owned = owned.filter(item => !remaining.has(item.identityKey));
          if (!owned.length) throw new Error("No matching element in source");
          changes = result.changes;
        } catch (error) {
          if (!(error instanceof InvalidEdit)) throw error;
          blockers.push(blocked("source.invalid", error.message));
          owned = [];
        }
      } else {
        changes = Object.entries(baseHashes).map(([file, before]) => ({ path: file, before, bytes: null }));
      }
      const removed = new Set(owned.map(item => item.identityKey));
      for (const ref of references) {
        if (ref.path === doc.source.path && (!edit || removed.has(ref.owner))) continue;
        const hit = resolveCandidates(owned, ref)[0];
        if (!hit) continue;
        referenceImpacts.push({ kind: "inbound", path: ref.path, identityKey: hit.identityKey });
        blockers.push(blocked("reference.inbound", ref.path + " → " + hit.identityKey));
      }
    } else {
      const files = Object.keys(baseHashes);
      if (files.length > 1 && path.posix.basename(selector.path) !== path.posix.basename(operation.target.path)) {
        blockers.push(blocked("target.familyName", operation.target.path));
      }
      const rendered = new Map<string,Uint8Array>();
      if (operation.kind === "copy") {
        const edits = new Map<Identity | Occurrence, Scalar>();
        if (stableIdRemap.length !== owned.length || new Set(stableIdRemap.map(item => item.identityKey)).size !== owned.length) {
          blockers.push(blocked("remap.incomplete", selector.path));
        }
        for (const identity of owned) {
          const row = stableIdRemap.find(entry => entry.identityKey === identity.identityKey);
          if (!row || row.from !== identity.value || row.from === row.to || typeof row.to !== typeof row.from) {
            blockers.push(blocked("remap.invalid", identity.identityKey));
          } else edits.set(identity, row.to);
        }
        for (const ref of doc.references) {
          const hits = resolveCandidates(identities, ref);
          if (hits.length !== 1 && !(ref.allowMissing && hits.length === 0)) blockers.push(blocked("reference.unresolved", ref.path));
          const next = hits[0] && edits.get(hits[0]);
          if (next !== undefined) edits.set(ref, next);
          referenceImpacts.push({ kind: next !== undefined ? "internalRetarget" : "outboundPreserved", path: ref.path, identityKey: ref.owner });
        }
        if (!blockers.length && edits.size) {
          const result = await rewrite(index, doc, edits);
          checkCollisions(inspectModel(operation.target, result.model, doc.catalogs).identities);
          for (const change of result.changes) rendered.set(change.path, change.bytes!);
        }
      } else {
        for (const item of owned) referenceImpacts.push({ kind: "targetLocationChanged", path: operation.target.path, identityKey: item.identityKey });
      }
      for (const file of files) {
        const destination = files.length === 1 ? operation.target.path : path.posix.join(path.posix.dirname(operation.target.path), path.posix.basename(file));
        select(runtime, { ...operation.target, path: destination });
        if (destination !== target!.path && await exists(runtime.projectRoot, destination)) blockers.push(blocked("target.exists", destination));
        const bytes = rendered.get(file) ?? await readFile(await projectFilePath(runtime.projectRoot,file));
        changes.push({ path: destination, bytes, before: null });
        if (operation.kind === "move") changes.push({ path: file, bytes: null, before: baseHashes[file]! });
      }
    }
  }
  changes.sort((a,b) => compare(a.path,b.path));
  const plan = {
    operation: operation.kind === "copy" ? { ...operation, stableIdRemap } : operation,
    ownedIdentities: owned.map(({ pointer, ...item }) => item).sort((a,b) => compare(a.identityKey,b.identityKey)),
    stableIdRemap, blockers, referenceImpacts, baseHashes, dependencies: await dependencies(index),
    mutations: changes.map(change => ({
      kind: change.before === null ? "create" : change.bytes === null ? "delete" : "replace", target: change.path,
      ...(change.before === null ? { targetMustBeAbsent: true } : { baseHash: change.before }),
      ...(change.bytes === null ? {} : { nextHash: sha256(change.bytes) }),
    })),
  };
  const planPayload = canonical(plan);
  return { changes, preview: { plan, planPayload, previewHash: sha256(planPayload), baseHashes, dependencies: plan.dependencies } };
}

function compare(a: string, b: string) { return a < b ? -1 : a > b ? 1 : 0; }
async function exists(root: string, file: string) {
  return stat(await projectFilePath(root, file)).then(() => true, error => { if (missing(error)) return false; throw error; });
}

export async function runLifecycle(root: string, input: unknown, beforeCommit?: () => void) {
  const request = requireSchema<Wire.LifecycleRequest>("authoring-contracts#/$defs/lifecycleRequest", input);
  const build = async () => {
    const index = await indexProject(await openAuthoringProject(root));
    assertComplete(index);
    return lifecyclePlan(index, request.operation);
  };
  if (request.action === "preview") return { status: "preview" as const, data: (await build()).preview };
  return withProjectLock(root, async commit => {
    const { changes, preview } = await build();
    const fields: (keyof Authorization)[] = ["previewHash","planPayload","baseHashes","dependencies"];
    if (fields.some(key => canonical(request[key]) !== canonical(preview[key]))) throw new ProjectConflict("Lifecycle preview changed");
    if (preview.plan.blockers.length) return { status: "blocked" as const, data: { ...preview, blockers: preview.plan.blockers } };
    beforeCommit?.();
    await commit(changes);
    return { status: "applied" as const, data: { ...preview, operation: preview.plan.operation, mutations: preview.plan.mutations } };
  });
}

function assertComplete(index: ProjectIndex) {
  const errors: Diagnostic[] = index.docs.flatMap(doc => doc.diagnostics);
  if (errors.length) throw new InvalidEdit(errors);
  for (const ref of index.references) {
    if (!["graph.element","entity.component","table.row","document","unity.asset"].includes(ref.kind)) throw new Error("reference.providerUnavailable: " + ref.kind);
  }
}

export async function runRefactor(root: string, input: unknown, beforeCommit?: () => void) {
  const request = requireSchema<Wire.RefactorRequest>("authoring-contracts#/$defs/refactorRequest", input);
  async function build() {
    const index = await indexProject(await openAuthoringProject(root));
    assertComplete(index);
    const target = { kind: request.kind, target: request.target, value: request.oldValue };
    const hits = resolveCandidates(index.identities, target);
    if (request.kind === "unity.asset") throw new Error("reference.providerReadOnly: unity.asset targets cannot be refactored");
    if (hits.length !== 1 || !["document","graph.element","entity.component","table.row"].includes(request.kind)) throw new Error("Reference is missing or ambiguous");
    if (typeof request.oldValue !== typeof request.newValue || resolveCandidates(index.identities, { ...target, value: request.newValue }).length) throw new Error("Invalid or duplicate target identity");
    const identity = hits[0]!;
    const changes: Change[] = [];
    for (const doc of index.docs) {
      const edits = new Map<Identity | Occurrence, Scalar>();
      if (doc.identities.includes(identity)) edits.set(identity, request.newValue);
      for (const ref of doc.references) {
        const candidates = resolveCandidates(index.identities, ref);
        if (!candidates.includes(identity)) continue;
        if (candidates.length !== 1) throw new Error("Ambiguous reference in " + ref.path);
        edits.set(ref, request.newValue);
      }
      if (edits.size) changes.push(...(await rewrite(index, doc, edits)).changes);
    }
    const summaries = changes.map(change => ({ path: change.path, baseHash: change.before, nextHash: sha256(change.bytes!) }));
    const baseHashes = Object.fromEntries(changes.map(change => [change.path, change.before]));
    const previewHash = sha256(canonical({ target, newValue: request.newValue, summaries, dependencies: await dependencies(index) }));
    return { changes, data: { previewHash, baseHashes, changes: summaries } };
  }
  if (request.action === "preview") return { status: "preview" as const, data: (await build()).data };
  return withProjectLock(root, async commit => {
    const { data, changes } = await build();
    if (data.previewHash !== request.previewHash || canonical(data.baseHashes) !== canonical(request.baseHashes)) throw new ProjectConflict("Refactor preview changed");
    beforeCommit?.();
    await commit(changes);
    return { status: "applied" as const, data };
  });
}
