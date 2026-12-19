/** Per-job control: cancel (AbortSignal + engine hook) and pause/resume. */
export class JobControl {
  readonly abort = new AbortController();
  paused = false;
  private pauseAbort: AbortController | null = null;
  private resumeWaiters: Array<() => void> = [];
  private cancelHook: (() => void) | null = null;

  get signal(): AbortSignal { return this.abort.signal; }
  get cancelled(): boolean { return this.abort.signal.aborted; }

  onCancel(hook: () => void): void {
    this.cancelHook = hook;
    if (this.cancelled) hook();
  }
  cancel(): void {
    if (this.cancelled) return;
    this.abort.abort();
    this.cancelHook?.();
    this.resume(); // unblock any pause wait so the job can observe cancellation
  }
  pause(): void {
    if (this.paused || this.cancelled) return;
    this.paused = true;
    this.pauseAbort?.abort(); // suspends mediabunny execute() via pauseSignal
  }
  resume(): void {
    this.paused = false;
    const waiters = this.resumeWaiters;
    this.resumeWaiters = [];
    waiters.forEach((w) => w());
  }
  /** Fresh signal for one execute() call; aborting it suspends the conversion. */
  newPauseSignal(): AbortSignal {
    this.pauseAbort = new AbortController();
    if (this.paused) this.pauseAbort.abort();
    return this.pauseAbort.signal;
  }
  async waitWhilePaused(): Promise<void> {
    while (this.paused && !this.cancelled) {
      await new Promise<void>((r) => this.resumeWaiters.push(r));
    }
  }
}
