import { describe, expect, it } from 'vitest';
import { WeightedLane } from '../src/engine/lane';
import { autoConcurrency, estimateOutputBytes, DEFAULT_SETTINGS } from '../src/domain';

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('WeightedLane', () => {
  it('runs up to limit in parallel, queues the rest', async () => {
    const lane = new WeightedLane(() => 2, () => 1);
    const c = new AbortController();
    const r1 = await lane.acquire(1, false, c.signal);
    const r2 = await lane.acquire(1, false, c.signal);
    let third = false;
    const p3 = lane.acquire(1, false, c.signal).then((r) => { third = true; return r; });
    await tick(); expect(third).toBe(false);
    r1(); const r3 = await p3; expect(third).toBe(true);
    r2(); r3();
  });
  it('video sub-limit blocks second video but backfills audio', async () => {
    const lane = new WeightedLane(() => 4, () => 1);
    const c = new AbortController();
    const v1 = await lane.acquire(2, true, c.signal);
    let v2got = false, aGot = false;
    const pv2 = lane.acquire(2, true, c.signal).then((r) => { v2got = true; return r; });
    const pa = lane.acquire(1, false, c.signal).then((r) => { aGot = true; return r; });
    await tick(); expect(v2got).toBe(false); expect(aGot).toBe(true);
    v1(); const v2 = await pv2; const a = await pa; v2(); a();
  });
  it('exclusive job waits for drain and is not starved by backfill', async () => {
    const lane = new WeightedLane(() => 2, () => 1);
    const c = new AbortController();
    const r1 = await lane.acquire(1, false, c.signal);
    let big = false, small = false;
    const pBig = lane.acquire(2, false, c.signal).then((r) => { big = true; return r; });
    const pSmall = lane.acquire(1, false, c.signal).then((r) => { small = true; return r; });
    await tick(); expect(big).toBe(false); expect(small).toBe(false);
    r1(); const rb = await pBig; expect(big).toBe(true); expect(small).toBe(false);
    rb(); const rs = await pSmall; rs();
  });
  it('abort removes a queued waiter', async () => {
    const lane = new WeightedLane(() => 1, () => 1);
    const c1 = new AbortController(); const c2 = new AbortController();
    const r1 = await lane.acquire(1, false, c1.signal);
    const p = lane.acquire(1, false, c2.signal);
    c2.abort();
    await expect(p).rejects.toThrow();
    r1();
  });
});

describe('domain', () => {
  it('autoConcurrency caps by cores and memory', () => {
    expect(autoConcurrency(8, 8)).toBe(4);
    expect(autoConcurrency(8, 2)).toBe(2);
    expect(autoConcurrency(2, 8)).toBe(1);
    expect(autoConcurrency(4, undefined)).toBe(3);
  });
  it('estimates mp3 size from bitrate*duration', () => {
    expect(estimateOutputBytes(DEFAULT_SETTINGS, 60)).toBe(480_000);
  });
});
