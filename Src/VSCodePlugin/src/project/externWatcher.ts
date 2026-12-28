export interface ExternSnapshot {
  readonly files: readonly { readonly path: string; readonly size: number; readonly hash: string }[];
}

export interface ExternWatcherOptions<TSnapshot extends ExternSnapshot> {
  readonly quietWindowMs?: number;
  readonly readSnapshot: () => Promise<TSnapshot>;
  readonly reload: (snapshot: TSnapshot) => Promise<void>;
  readonly invalid?: (error: unknown) => void;
  readonly timer?: ExternWatcherTimer;
}

export interface ExternWatcherTimer {
  set(callback: () => void, delayMs: number): unknown;
  clear(handle: unknown): void;
}

const defaultTimer: ExternWatcherTimer = {
  set: (callback, delayMs) => setTimeout(callback, delayMs),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

/** VBExtern 变更的静默窗口协调器。事件持续到来时只重置计时，不设置最大等待时间。 */
export class ExternWatcher<TSnapshot extends ExternSnapshot = ExternSnapshot> {
  private readonly quietWindowMs: number;
  private readonly timer: ExternWatcherTimer;
  private pending: unknown;
  private stopped = false;
  private running = false;

  public constructor(private readonly options: ExternWatcherOptions<TSnapshot>) {
    this.quietWindowMs = options.quietWindowMs ?? 10_000;
    if (this.quietWindowMs !== 10_000 && this.quietWindowMs !== 30_000) {
      throw new Error("VBExtern quiet window must be 10000 or 30000 milliseconds.");
    }
    this.timer = options.timer ?? defaultTimer;
  }

  public notify(path: string): void {
    if (this.stopped || shouldIgnoreExternPath(path)) return;
    this.schedule();
  }

  public stop(): void {
    this.stopped = true;
    if (this.pending !== undefined) this.timer.clear(this.pending);
    this.pending = undefined;
  }

  private schedule(): void {
    if (this.pending !== undefined) this.timer.clear(this.pending);
    this.pending = this.timer.set(() => {
      this.pending = undefined;
      void this.reloadStableSnapshot();
    }, this.quietWindowMs);
  }

  private async reloadStableSnapshot(): Promise<void> {
    if (this.stopped || this.running) return;
    this.running = true;
    try {
      const first = await this.options.readSnapshot();
      const second = await this.options.readSnapshot();
      if (JSON.stringify(first) !== JSON.stringify(second)) {
        this.schedule();
        return;
      }
      await this.options.reload(second);
    } catch (errorValue) {
      this.options.invalid?.(errorValue);
    } finally {
      this.running = false;
    }
  }
}

export function shouldIgnoreExternPath(value: string): boolean {
  return /(?:\.tmp|\.rollback|\.partial)$/u.test(value);
}
