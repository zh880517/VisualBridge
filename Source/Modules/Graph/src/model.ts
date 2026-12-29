import type { JsonObject } from "@visualbridge/contracts-v2";
import type { StableId } from "@visualbridge/kernel-v2";

export interface GraphPosition {
  readonly x: number;
  readonly y: number;
}

export interface GraphNode {
  readonly id: StableId;
  readonly typeId: StableId;
  readonly title: string;
  readonly position: GraphPosition;
  readonly properties: JsonObject;
  readonly kind?: "node" | "subgraph";
  readonly subgraphId?: StableId;
  readonly dynamicPorts?: readonly Record<string, unknown>[];
}

export interface GraphConnection {
  readonly id: StableId;
  readonly fromNodeId: StableId;
  readonly fromPortId: StableId;
  readonly toNodeId: StableId;
  readonly toPortId: StableId;
  readonly kind?: "flow" | "data";
}

export interface GraphDocument {
  readonly id: StableId;
  readonly graphTypeId: StableId;
  readonly title: string;
  readonly properties: JsonObject;
  readonly nodes: readonly GraphNode[];
  readonly connections: readonly GraphConnection[];
  /** V3 文档身份与根图信息，旧的扁平内存模型仍可继续执行局部操作。 */
  readonly documentId?: StableId;
  readonly rootGraphId?: StableId;
  readonly rawGraphs?: readonly Record<string, unknown>[];
}
