import type { SourcePath } from "./identity.js";

export type DiagnosticSeverity = "error" | "warning" | "info";

export interface Diagnostic {
  readonly code: string;
  readonly message: string;
  readonly severity: DiagnosticSeverity;
  readonly sourcePath: SourcePath;
  readonly location?: {
    readonly start: number;
    readonly end: number;
  };
}

export const diagnostic = (input: Diagnostic): Diagnostic => Object.freeze(input);
