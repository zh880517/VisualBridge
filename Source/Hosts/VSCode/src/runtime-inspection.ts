import { checkRuntimeDrift, type RuntimeDocument, type CheckedSource, RuntimeFailure } from "@visualbridge/adapters-v2";
import type { V2RuntimeBridgeService } from "./runtime-bridge.js";

interface Variable {
  name: string;
  value: string;
  variablesReference: number;
  indexedVariables?: number;
}

export class RuntimeVariables {
  private readonly factories = new Map<number, () => Variable[]>();
  private next = 1;
  public readonly driftedDocumentIds: string[] = [];
  public readonly unknownDocumentIds: string[] = [];
  public readonly root: number;
  public readonly count: number;

  public constructor(documents: readonly RuntimeDocument[], sources: readonly CheckedSource[]) {
    this.count = documents.length;
    this.root = this.register(() => children);
    const children = documents.map(document => {
      const matched = sources.filter(source => source.documentTypeId === document.documentTypeId && source.documentId === document.documentId);
      const drift = matched.some(source => source.drift === true) ? "true"
        : !matched.length || matched.some(source => source.drift === "unknown") ? "unknown" : "false";
      if (drift === "true") this.driftedDocumentIds.push(document.documentId);
      if (drift === "unknown") this.unknownDocumentIds.push(document.documentId);
      return {
        name: document.documentId, value: document.kind,
        variablesReference: this.register(() => [
          { name: "__sourcePath", value: matched.map(source => source.sourcePath).join("; ") || "(unmapped)", variablesReference: 0 },
          { name: "__sourceDrifted", value: drift, variablesReference: 0 },
          ...this.fields(document.data),
        ]),
      };
    });
  }

  private fields(value: object): Variable[] {
    return Object.entries(value).slice(0, 501).map(([name, child]) => {
      if (child === null || typeof child !== "object") return { name, value: JSON.stringify(child), variablesReference: 0 };
      const variablesReference = this.register(() => this.fields(child));
      return Array.isArray(child)
        ? { name, variablesReference, value: "Array(" + child.length + ")", indexedVariables: child.length }
        : { name, variablesReference, value: "Object" };
    });
  }

  private register(factory: () => Variable[]): number {
    const id = this.next++;
    let cached: Variable[] | undefined;
    this.factories.set(id, () => cached ??= factory());
    return id;
  }

  public list(id: number) {
    const children = this.factories.get(id);
    if (!children) throw new Error("未知的变量引用 " + id);
    const values = children();
    return values.length <= 500 ? values : [...values.slice(0, 500), {
      name: "__truncated", value: "仅显示前 500 项", variablesReference: 0,
    }];
  }
}

export class RuntimeInspection {
  private variables: RuntimeVariables | undefined;
  private active = false;
  private ending: Promise<void> | undefined;

  public constructor(
    private readonly bridge: V2RuntimeBridgeService,
    private readonly roots: () => Promise<readonly string[]>,
  ) {}

  public get state() {
    const connected = this.active && this.bridge.leaseHeld && this.variables !== undefined;
    const tree = connected ? this.variables : undefined;
    return {
      connected, leaseHeld: this.active && this.bridge.leaseHeld, documents: tree?.count ?? 0,
      topLevelVariables: tree?.count ?? 0, driftedDocuments: tree?.driftedDocumentIds.length ?? 0,
      driftedDocumentIds: tree?.driftedDocumentIds ?? [], unknownDocumentIds: tree?.unknownDocumentIds ?? [],
    };
  }

  public get tree() {
    if (!this.variables || !this.active || !this.bridge.leaseHeld) throw new RuntimeFailure("local.notAttached");
    return this.variables;
  }

  public async attach(instanceId: string) {
    if (this.active || this.bridge.leaseHeld) throw new RuntimeFailure("runtime.leaseDenied");
    const matches = (await this.bridge.enumerateInstances()).filter(runtime => runtime.instanceId === instanceId);
    if (matches.length !== 1) throw new RuntimeFailure("runtime.instanceNotFound");
    await this.bridge.connect(matches[0]!);
    await this.bridge.acquireLease();
    this.active = true;
    try {
      const documents = await this.bridge.snapshot();
      const sources = await checkRuntimeDrift(await this.bridge.sources(), await this.roots());
      if (!this.bridge.leaseHeld) throw new RuntimeFailure("runtime.connectionClosed");
      this.variables = new RuntimeVariables(documents, sources);
    } catch (error) {
      await this.stop();
      throw error;
    }
  }

  public stop() {
    return this.ending ??= this.release();
  }

  private async release() {
    if (!this.active) return;
    this.active = false;
    this.variables = undefined;
    if (!this.bridge.leaseHeld) return;
    try { await this.bridge.releaseLease(); }
    finally { this.bridge.disconnect(); }
  }
}
