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
}

export interface GraphConnection {
  readonly id: StableId;
  readonly fromNodeId: StableId;
  readonly fromPortId: StableId;
  readonly toNodeId: StableId;
  readonly toPortId: StableId;
}

export interface GraphDocument {
  readonly id: StableId;
  readonly graphTypeId: StableId;
  readonly title: string;
  readonly properties: JsonObject;
  readonly nodes: readonly GraphNode[];
  readonly connections: readonly GraphConnection[];
}
