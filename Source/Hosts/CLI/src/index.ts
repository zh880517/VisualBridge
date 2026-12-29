import type { DocumentRuntime } from "@visualbridge/application-v2";

export interface CliRuntime {
  readonly document: DocumentRuntime;
}

export const createCliRuntime = (document: DocumentRuntime): CliRuntime => Object.freeze({ document });
