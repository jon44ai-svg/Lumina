/**
 * Weighted concurrency lane with backfill.
 * A normal audio job weighs 1, a video job 2 (plus a video sub-limit: hardware
 * encoders contend), a whole-file-PCM fallback job weighs the full limit
 * (exclusive) so it can never OOM alongside others.
 */
interface Waiter {
  weight: number;
  isVideo: boolean;
  grant: () => void;
  settled: boolean;
}

export class WeightedLane {
  private runningWeight = 0;
  private runningVideo = 0;
  private waiters: Waiter[] = [];
  paused = false;

  constructor(
    private readonly getLimit: () => number,
    private readonly getVideoLimit: () => number,
  ) {}

  get running(): number { return this.runningWeight; }
  get waiting(): number { return this.waiters.length; }

  acquire(weight: number, isVideo: boolean, signal: AbortSignal): Promise<() => void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return; }
      const waiter: Waiter = {
        weight, isVideo, settled: false,
        grant: () => {
          waiter.settled = true;
          this.runningWeight += weight;
          if (isVideo) this.runningVideo += 1;
          let released = false;
          resolve(() => {
            if (released) return;
            released = true;
            this.runningWeight -= weight;
            if (isVideo) this.runningVideo -= 1;
            this.pump();
          });
        },
      };
      signal.addEventListener('abort', () => {
        if (waiter.settled) return;
        waiter.settled = true;
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new DOMException('Cancelled', 'AbortError'));
        this.pump();
      }, { once: true });
      this.waiters.push(waiter);
      this.pump();
    });
  }

  /** Re-evaluate after limit/paused changes. */
  pump(): void {
    if (this.paused) return;
    const limit = Math.max(1, this.getLimit());
    const videoLimit = Math.max(1, this.getVideoLimit());
    let i = 0;
    while (i < this.waiters.length) {
      const w = this.waiters[i];
      if (!w) break;
      const fitsWeight = this.runningWeight + Math.min(w.weight, limit) <= limit || this.runningWeight === 0;
      const fitsVideo = !w.isVideo || this.runningVideo < videoLimit;
      if (fitsWeight && fitsVideo) {
        this.waiters.splice(i, 1);
        w.grant();
        // don't advance i: next waiter shifted into place; loop re-checks capacity
      } else {
        // Backfill: a later small job may pass a blocked head, unless the head
        // is exclusive (weight >= limit) and something is already running —
        // then preserve FIFO so the big job is not starved forever.
        if (w.weight >= limit && this.runningWeight > 0) return;
        i += 1;
      }
    }
  }
}

/** Simple counting semaphore for probe/transcribe lanes. */
export class Semaphore {
  private running = 0;
  private waiters: Array<() => void> = [];
  constructor(private readonly limit: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.running >= this.limit) await new Promise<void>((r) => this.waiters.push(r));
    this.running += 1;
    try { return await fn(); }
    finally {
      this.running -= 1;
      this.waiters.shift()?.();
    }
  }
}
