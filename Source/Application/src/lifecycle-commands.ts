import type { ContentHash, ProjectId, SourcePath } from "@visualbridge/kernel-v2";
import { err, ok, type Result } from "@visualbridge/kernel-v2";
import { planLifecycle, type LifecycleFailure, type LifecycleMutation, type LifecycleOperation, type LifecyclePlan } from "@visualbridge/domain-v2";

export interface LifecycleFilePort {
  readonly inspect: (input: { readonly projectId: ProjectId }) => Promise<{ readonly existingPaths: ReadonlySet<SourcePath>; readonly snapshotToken: string }>;
  readonly apply: (input: { readonly projectId: ProjectId; readonly mutations: readonly LifecycleMutation[] }) => Promise<{ readonly contentHash: ContentHash }>;
}

export interface LifecyclePreviewCommand { readonly projectId: ProjectId; readonly operation: LifecycleOperation }
export interface LifecycleApplyCommand extends LifecyclePreviewCommand { readonly snapshotToken: string }
export type LifecycleCommandFailure = LifecycleFailure | { readonly kind: "lifecycleApplyRejected"; readonly code: "previewStale" | "writeFailed"; readonly message: string };

export class LifecycleCommandHandler {
  public constructor(private readonly files: LifecycleFilePort) {}

  public async preview(command: LifecyclePreviewCommand): Promise<Result<LifecyclePlan, LifecycleFailure>> {
    const state = await this.files.inspect({ projectId: command.projectId });
    return planLifecycle(command.operation, state);
  }

  public async apply(command: LifecycleApplyCommand): Promise<Result<{ readonly contentHash: ContentHash; readonly plan: LifecyclePlan }, LifecycleCommandFailure>> {
    const preview = await this.preview(command);
    if (!preview.ok) return err(preview.error);
    if (preview.value.snapshotToken !== command.snapshotToken) return err({ kind: "lifecycleApplyRejected", code: "previewStale", message: "Lifecycle preview is stale and must be rebuilt" });
    try {
      const result = await this.files.apply({ projectId: command.projectId, mutations: preview.value.mutations });
      return ok({ contentHash: result.contentHash, plan: preview.value });
    } catch (error) {
      return err({ kind: "lifecycleApplyRejected", code: "writeFailed", message: error instanceof Error ? error.message : "Lifecycle write failed" });
    }
  }
}
