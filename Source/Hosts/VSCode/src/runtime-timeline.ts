import { readFile } from "node:fs/promises";
import { decodeRuntimeMessage, type RuntimeFrame, type RuntimeMessage } from "@visualbridge/adapters-v2";

interface Argument { readonly tag: number; readonly value: unknown; readonly type: string; readonly name?: string }
interface Parameter { tag: number; name: string; declaredType: string; wireType: string; optional: boolean }
interface Method {
  category: string; interfaceId: string; interfaceFullName: string; name: string; methodId: number; kind: string;
  parameters: Parameter[];
}
export interface DebugContracts {
  contractHash: string; schemaVersion: number; hasPrimary: boolean; methods: Method[];
  conflicts: { kind: "method" | "interface"; key: string }[];
}

interface ContractFile {
  contractHash: string; manifest: { schemaVersion: number };
  categories: { name: string; interfaces: { name: string; fullName: string; kind: string;
    methods: { name: string; id: number; parameters: { name: string; role: string; tag: number; type: string; optional: boolean }[] }[];
  }[] }[];
}

export async function loadDebugContracts(files: readonly string[], primary: ReadonlySet<string>) {
  const merged: DebugContracts = { contractHash: "", schemaVersion: 2, hasPrimary: false, methods: [], conflicts: [] };
  const owners = new Map<string, string>();
  for (const file of files) {
    try {
      const source: ContractFile = JSON.parse(await readFile(file, "utf8"));
      if (source.manifest.schemaVersion !== 2 || !/^[a-f0-9]{16}$/.test(source.contractHash)) continue;
      const methods: Method[] = [];
      for (const category of source.categories) for (const iface of category.interfaces) {
        const signature = JSON.stringify(iface);
        const existing = owners.get(iface.fullName);
        if (existing) {
          if (existing !== signature) merged.conflicts.push({ kind: "interface", key: iface.fullName });
          continue;
        }
        owners.set(iface.fullName, signature);
        for (const method of iface.methods) {
          methods.push({
            category: category.name, interfaceId: iface.name, interfaceFullName: iface.fullName, kind: iface.kind,
            name: method.name, methodId: method.id,
            parameters: method.parameters.filter(p => p.role === "payload").map(p => ({
              tag: p.tag, name: p.name, declaredType: p.type, wireType: p.type, optional: p.optional,
            })),
          });
        }
      }
      merged.contractHash ||= source.contractHash;
      merged.hasPrimary ||= primary.has(file);
      merged.methods.push(...methods);
    } catch {
      // 缺失或无法解析的调试契约只影响命名展示，仍可用通用视图查看原始参数。
    }
  }
  return merged.methods.length ? merged : null;
}

export interface RuntimeDebugTimelineRecord {
  id: number;
  recordKind: "event" | "queryResult";
  category: string;
  instanceId: string;
  interfaceId: string;
  method: string;
  frame: number;
  args: readonly Argument[];
  named: Record<string, unknown>;
  contractState: "matched" | "unknown-interface" | "contract-conflict";
  wireBytes: number;
  receivedAt: number;
}

type Instance = {
  key: string; category: string; instanceId: string; resName: string; debugInfo: string;
  slot?: number; active: boolean; records: RuntimeDebugTimelineRecord[]; wireBytes: number;
};

export interface DebugQuery {
  key: string;
  interfaceId: string;
  method: string;
  methodId?: number;
  args?: readonly Argument[];
}

function defaultValue(parameter: Parameter) {
  switch (parameter.wireType) {
    case "bool": return false;
    case "string": return "";
    default: return 0;
  }
}

function isArgument(value: unknown): value is Argument {
  return typeof value === "object" && value !== null && "tag" in value && Number.isInteger(value.tag)
    && "type" in value && typeof value.type === "string" && "value" in value;
}

export class RuntimeTimeline {
  private readonly rows = new Map<string, Instance>();
  private readonly slots = new Map<number, string>();
  private nextId = 1;
  private wireBytes = 0;
  public frame = -1;
  public frames = 0;
  public control = 0;
  public data = 0;
  public rejected = 0;
  public stored = 0;
  public selected: string | undefined;

  public constructor(public readonly contracts: DebugContracts | null = null, private readonly replay = false) {}

  public get instances() {
    return [...this.rows.values()].map(({ records, slot, ...row }) => ({
      ...row, recordCount: records.length, descriptorMissing: slot === undefined,
      interfaces: [...new Set(records.map(record => record.interfaceId))],
    }));
  }

  public records(key: string): readonly RuntimeDebugTimelineRecord[] { return this.rows.get(key)?.records ?? []; }
  public owns(key: string): boolean {
    const row = this.rows.get(key);
    return !!row?.active && row.slot !== undefined && this.slots.get(row.slot) === key;
  }

  public accept(frame: RuntimeFrame): void {
    this.frames++;
    try {
      const message = decodeRuntimeMessage(frame);
      if (message.type === "debug") {
        this.append(message, this.frame, frame.bytes.length - 6);
        this.data++;
        this.stored++;
        return;
      }
      switch (message.type) {
        case "debugFrame":
          if (typeof message.frame !== "number" || !Number.isSafeInteger(message.frame)) throw new Error("debugFrame");
          this.frame = message.frame;
          break;
        case "debugCreate": {
          const slot = message.instanceSlot;
          if (typeof slot !== "number" || !Number.isInteger(slot) || slot < 0 || slot > 65535) throw new Error("instanceSlot");
          const row = this.instance(message);
          if (row.active) break;
          const old = this.rows.get(this.slots.get(slot) ?? "");
          if (old) old.active = false;
          this.slots.set(slot, row.key);
          row.slot = slot;
          row.resName = String(message.resName || row.instanceId);
          row.debugInfo = String(message.debugInfo ?? "");
          row.active = true;
          break;
        }
        case "debugFinish": {
          const row = this.instance(message);
          if (row.slot !== undefined && this.slots.get(row.slot) === row.key) this.slots.delete(row.slot);
          row.active = false;
          break;
        }
        case "debugResult":
          // 在线结果由请求表补全身份和发起帧。回放只有入站帧。
          if (this.replay && message.category && message.instance) this.append(message, this.frame, frame.bytes.length - 6);
          break;
        case "response":
        case "dropped": break;
        default: throw new Error("未知调试消息");
      }
      this.control++;
    } catch {
      this.rejected++;
    }
  }

  public result(query: DebugQuery, message: RuntimeMessage, frame: number) {
    const instance = this.rows.get(query.key);
    if (!instance || !this.owns(query.key)) throw new Error("local.instanceFinished");
    if ((message.category && message.category !== instance.category) || (message.instance && message.instance !== instance.instanceId))
      throw new Error("local.queryMismatch");
    return this.append({
      ...message, category: instance.category, instance: instance.instanceId,
      iface: message.iface ?? query.interfaceId, method: message.method ?? query.method,
    }, frame, Buffer.byteLength(JSON.stringify(message)));
  }

  private instance(message: RuntimeMessage): Instance {
    const { category, instance } = message;
    if (typeof category !== "string" || typeof instance !== "string" || !category || !instance
      || category.includes("\0") || instance.includes("\0")) throw new Error("无效的实例身份");
    const key = category + "\u0000" + instance;
    const row: Instance = this.rows.get(key) ?? {
      key, category, instanceId: instance, resName: instance, debugInfo: "", active: false, records: [], wireBytes: 0,
    };
    this.rows.delete(key);
    this.rows.set(key, row);
    if (!this.replay && this.rows.size > 32) this.evict();
    return row;
  }

  private evict() {
    const oldest = [...this.rows.values()].find(row => row.key !== this.selected)!;
    this.wireBytes -= oldest.wireBytes;
    if (oldest.slot !== undefined && this.slots.get(oldest.slot) === oldest.key) this.slots.delete(oldest.slot);
    this.rows.delete(oldest.key);
  }

  private append(message: RuntimeMessage, frame: number, wireBytes: number): RuntimeDebugTimelineRecord {
    const { iface, method, args = [] } = message;
    if (!Array.isArray(args) || !args.every(isArgument) || (message.type === "debug" && (typeof iface !== "string" || typeof method !== "string")))
      throw new Error("无效的调试事件");
    const row = this.instance(message);
    const def = this.contracts?.methods.find(m => m.category === row.category && m.interfaceId === iface && m.name === method);
    const conflict = def && this.contracts?.conflicts.some(c => c.key === def.interfaceFullName);
    const named = Object.fromEntries((def?.parameters ?? []).map(p => [p.name, args.find(a => a.tag === p.tag)?.value ?? defaultValue(p)]));
    const record: RuntimeDebugTimelineRecord = {
      id: this.nextId++, recordKind: message.type === "debug" ? "event" : "queryResult",
      category: row.category, instanceId: row.instanceId, interfaceId: String(iface ?? ""), method: String(method ?? ""),
      frame, args, named, receivedAt: Date.now(), wireBytes,
      contractState: conflict ? "contract-conflict" : def ? "matched" : "unknown-interface",
    };
    row.records.push(record);
    this.wireBytes += wireBytes;
    row.wireBytes += wireBytes;
    if (!this.replay) {
      while (row.records.length > 20_000 || row.wireBytes > 32 * 1024 * 1024) {
        const bytes = row.records.shift()!.wireBytes;
        row.wireBytes -= bytes;
        this.wireBytes -= bytes;
      }
      while (this.wireBytes > 128 * 1024 * 1024) this.evict();
    }
    return record;
  }

  public clear() {
    for (const row of this.rows.values()) {
      row.records = [];
      row.wireBytes = 0;
    }
    this.wireBytes = 0;
    this.stored = 0;
  }

  public finish() {
    this.slots.clear();
    for (const row of this.rows.values()) row.active = false;
  }
}
