import type { JsonObject } from "@visualbridge/contracts-v2";
import type { DocumentTypeId, ProjectId, SourcePath } from "@visualbridge/kernel-v2";
import { err, ok, type Result } from "@visualbridge/kernel-v2";

export interface LifecycleTarget {
  readonly projectId: ProjectId;
  readonly documentTypeId: DocumentTypeId;
  readonly editor: string;
  readonly path: SourcePath;
}

export type LifecycleOperation =
  | { readonly kind: "create"; readonly target: LifecycleTarget; readonly parameters: JsonObject; readonly text: string }
  | { readonly kind: "copy"; readonly source: LifecycleTarget; readonly target: LifecycleTarget }
  | { readonly kind: "move"; readonly source: LifecycleTarget; readonly target: LifecycleTarget }
  | { readonly kind: "delete"; readonly source: LifecycleTarget };

export interface LifecycleMutation {
  readonly kind: "create" | "copy" | "move" | "delete";
  readonly source?: SourcePath;
  readonly target: SourcePath;
  readonly text?: string;
}

export interface LifecyclePlan {
  readonly operation: LifecycleOperation;
  readonly mutations: readonly LifecycleMutation[];
  readonly snapshotToken: string;
}

export interface LifecycleFailure {
  readonly kind: "lifecycleRejected";
  readonly code: "sourceNotFound" | "targetExists" | "samePath" | "projectMismatch" | "unsupportedEditor";
  readonly message: string;
}

export interface LifecycleState {
  readonly existingPaths: ReadonlySet<SourcePath>;
  readonly snapshotToken: string;
}

const sameProject = (left: LifecycleTarget, right: LifecycleTarget): boolean => left.projectId === right.projectId;

export const planLifecycle = (operation: LifecycleOperation, state: LifecycleState): Result<LifecyclePlan, LifecycleFailure> => {
  if (operation.kind === "create") {
    if (state.existingPaths.has(operation.target.path)) return err({ kind: "lifecycleRejected", code: "targetExists", message: `Target '${operation.target.path}' already exists` });
    return ok({ operation, snapshotToken: state.snapshotToken, mutations: [{ kind: "create", target: operation.target.path, text: operation.text }] });
  }
  const source = operation.source;
  if (!state.existingPaths.has(source.path)) return err({ kind: "lifecycleRejected", code: "sourceNotFound", message: `Source '${source.path}' does not exist` });
  if (operation.kind === "delete") return ok({ operation, snapshotToken: state.snapshotToken, mutations: [{ kind: "delete", target: source.path }] });
  if (!sameProject(source, operation.target)) return err({ kind: "lifecycleRejected", code: "projectMismatch", message: "Source and target must belong to the same project" });
  if (source.path === operation.target.path) return err({ kind: "lifecycleRejected", code: "samePath", message: "Source and target paths must differ" });
  if (state.existingPaths.has(operation.target.path)) return err({ kind: "lifecycleRejected", code: "targetExists", message: `Target '${operation.target.path}' already exists` });
  return ok({
    operation,
    snapshotToken: state.snapshotToken,
    mutations: [{ kind: operation.kind, source: source.path, target: operation.target.path }],
  });
};
