# Concurrency / performance / memory audit — original Lumina file

Scope: `MP4_to_MP3_Compressor__2__9_91sa.txt` (1,361 lines) only. Line refs are to that file.

## Bugs

### 1. No real concurrency; queue is serial and racy — L186–190, L463–472, L627–635, L1143–1144
Batch runs exactly one file end-to-end (decode → resample → encode → next), so cores idle during decode/network and the encoder idles during decode. Worse, `triggerNextInQueue` performs side effects (`setTimeout(processFile)`, `setIsProcessingAll`) inside a `setFiles` updater (updaters must be pure; StrictMode may double-invoke) and reads stale closures (`isProcessingAll`, `files`, settings) — batch can stall or double-start. Conversely, single-file buttons are only disabled during batch, so users can start many files manually: **unbounded** concurrent decodes/workers. Settings (`globalBitrate`, sample rate, channels) are read live per file, so editing sliders mid-batch silently changes later files.
**Fix:** central scheduler (outside React state) with a job state machine, idempotent `start(jobId)`, per-batch settings snapshot, and stage semaphores (below). React only renders scheduler snapshots.

### 2. Whole file held in RAM several times over — L200, L207, L228–242, L253–261, L122–164
Peak copies per audio job: `File` → full `ArrayBuffer` (L200) → decoded Float32 PCM (L207) → second full resampled buffer while the first is still referenced (L228–240) → structured-clone copy of both channels into the worker (L253, no transfer list) → full Int16 copy in worker (L122–123) → MP3 chunk array + `Blob` (L126–164). Math: 1 h stereo 44.1 kHz Float32 = ~1.27 GB; with clone + Int16 + resample buffer, peak is multiple GB. Long files OOM/kill the tab on phones. No size/duration admission check on add (L515–556).
**Fix:** stream in chunks (demux + WebCodecs `AudioDecoder`, `decodeAudioData` only as gated fallback for short files); never materialize full PCM. Per-job peak target ≤64 MB. Memory-credit admission (below) before decode starts.

### 3. No transferables, no chunking, no backpressure — L242–261, L122–157
`getChannelData()` views are posted without a transfer list, so the main thread pays a full structured-clone serialization of all PCM (jank + copy). All input is pushed at once; the worker pre-converts the entire file to Int16 before encoding a single frame, and accumulates every MP3 chunk in an array. Nothing bounds in-flight data.
**Fix:** copy ~0.5–1 s slices into pooled `Float32Array` chunk buffers, `postMessage(msg, [buf.buffer])` (zero-copy); worker returns MP3 chunks as transferable `ArrayBuffer`s, appended to an OPFS/`FileSystemWritableFileStream` sink (Blob-parts fallback). Credit protocol: max 4–8 chunks in flight per job; worker acks each chunk, producer waits for credit. Convert Float32→Int16 per chunk inside the encode loop, not as a full pre-pass. (Optional: `SharedArrayBuffer` ring if COOP/COEP headers are set — not required.)

### 4. Worker created, CDN-loaded, and destroyed per file — L110, L249–251, L293–309
Every file spawns a fresh worker from a Blob URL and `importScripts` lamejs from cdnjs: network fetch + parse per file, breaks offline/PWA use, and a hung CDN load hangs the job forever (no timeout). No reuse, no prewarm.
**Fix:** persistent worker pool; encoder bundled locally (lamejs or WASM) and precached by the service worker; workers prewarmed on first queue add, reused across jobs, respawned on crash, with a heartbeat/watchdog (e.g. no progress message for 15 s ⇒ terminate + respawn + fail/retry job).

### 5. AudioContext leak + decode/resample not lane-limited — L203–212, L228–240, L371–429
A new `AudioContext` per file; `close()` only on the success path (L212), never awaited, skipped on decode error — browsers cap live contexts (~6 in Chrome), so repeated failures break later jobs. Same pattern in video path (L429). Resampling renders the whole buffer even when only mono downmix is needed; if rates match, stereo→mono sends the left channel only (no downmix, wasted transfer when stereo is kept unnecessarily).
**Fix:** one shared decode lane (1, max 2 on desktop) owning a reused `AudioContext`/`OfflineAudioContext` pattern with `finally` cleanup; downmix/resample in the chunk pipeline so mono jobs move half the bytes.

### 6. No cancellation, pause, or timeout anywhere — L186–317, L320–461, L559–606
No `AbortController`, no cancel message to the worker, remove is disabled while processing, video cannot be stopped, transcription `fetch` has no timeout. One hung decode/worker/recorder stalls the serial queue permanently; the only escape is reload (losing all results).
**Fix:** per-job `AbortController` + generation token; cancel = abort fetch/decode, send `{type:'cancel'}` (worker checks per chunk; terminate+respawn if unresponsive), stop recorder/tracks/video, release memory credits, all in `finally`. Batch pause/resume; per-stage timeouts.

### 7. Progress → full-app re-render churn — L148–157, L265–266, L408–415, L484–486
Worker posts progress every 17,280 samples (~2.6 msgs/s of audio; at 10–20× realtime encode that's 25–50 msgs/s), video posts from `requestAnimationFrame` (~60/s). Each calls `updateFileState`, which maps the whole `files` array and re-renders the entire app (no memoized cards). Main thread also does `drawImage` at display rate regardless of target fps (L410).
**Fix:** worker throttles progress to ≥250 ms intervals or ≥1% change; main thread coalesces via rAF into a transient per-job store; cards memoized so only the changed card re-renders; video progress at 4 Hz, frames via `requestVideoFrameCallback` at target fps only.

### 8. Video lane: realtime, main-thread, unbounded RAM, leaky — L327–461
`MediaRecorder` + `captureStream` runs in realtime (a 1 h video takes 1 h), draws every frame on the main thread, accumulates all recorder chunks in an array (L397–400) then copies into a `Blob`. Background-tab throttling stalls rAF/`video.play()` and corrupts timing. Cleanup is success-only: tracks never stopped, `video.src`/canvas/stream not released on error, `audioCtx` leaked on error. Nothing limits simultaneous video jobs (see #1).
**Fix:** video is a **single lane** (max 2 only on desktop with WebCodecs hardware encode, `deviceMemory ≥ 8`, ≤720p). Prefer WebCodecs `VideoDecoder`→`VideoEncoder` in a worker (faster than realtime, off main thread); `MediaRecorder` only as fallback. Stream chunks to OPFS, cap resolution/fps by device tier, stop all tracks and release elements in `finally`, warn/pause on `visibilitychange` for the fallback path.

### 9. Transcription: unbounded fire-and-forget — L289–291, L559–606
Spawned per finished file with no limit, timeout, or abort; overlaps the next encode by accident, competing for bandwidth/CPU/memory (holds the full MP3 blob). Failures fabricate a fake transcript instead of reporting error (perf-adjacent: retries/queues can't be reasoned about).
**Fix:** separate network lane, concurrency 1 (2 on desktop), timeout + bounded retry/backoff, abortable, never blocks encode completion; surface real errors.

### 10. Retention: results and inputs never released — L276–285, L440–451, L608–625
Every done job keeps `rawFile` + `convertedBlob` + object URL indefinitely; URLs revoked only on remove/clear; `audioPlayersRef` entries never cleaned. A big batch accumulates GBs of output blobs in RAM.
**Fix:** outputs written to OPFS, keep only a file handle + one object URL created on demand (revoked after download/preview ends); drop PCM/chunk references at job end; cap retained results or offer "download & clear". (`File` handles themselves are disk-backed and cheap to keep; `ArrayBuffer`/PCM copies are not.)

## PWA rewrite: target architecture

**Stage lanes (pipelined across files, chunked within a file):**
`ingest/probe → decode+resample lane → encode worker pool → finalize (OPFS) → transcription lane`
Decode of file N+1 overlaps encode of file N; bounded hand-off queue (max 2 prepared jobs, gated by memory credits) provides backpressure so decode can't run ahead into OOM. Parallelism is across files; one encoder worker owns a job's chunk stream sequentially (don't split a file across encoders — MP3 bit reservoir/encoder delay makes naive concatenation glitchy).

**Pool sizing:**
```ts
const hc = navigator.hardwareConcurrency ?? 4;
const memGB = navigator.deviceMemory ?? 4; // Chrome-only, quantized; default conservative
const encodeWorkers = clamp(1, Math.min(hc - 1, memGB >= 8 ? 4 : memGB >= 4 ? 3 : 2), 4);
const decodeLanes = memGB >= 8 && hc >= 8 ? 2 : 1;
const videoLanes = 1; // 2 only: desktop + WebCodecs HW encode + memGB>=8 + <=720p
const transcribeLanes = memGB >= 8 ? 2 : 1;
```
Leave ≥1 core for main thread/UI. Reduce lanes when `navigator.connection.saveData`, battery low/discharging (`navigator.getBattery()` where available), or tab hidden (video fallback pauses; audio workers may continue).

**Memory budget / backpressure:** global in-flight PCM+chunk budget = `min(512 MB, memGB * 128 MB)` desktop, `min(256 MB, …)` on mobile-tier (`memGB ≤ 4`). Each job reserves credits = in-flight chunk bytes (chunked design ⇒ small, predictable); scheduler starts a decode only if credits allow, otherwise the job waits visibly as "queued (memory)". Reject/warn up front using probed duration: estimated PCM bytes = `duration × sampleRate × channels × 4` (only relevant to the `decodeAudioData` fallback path, gated to e.g. ≤15 min / ≤256 MB PCM).

**Protocol:** `{type:'chunk', seq, left, right}` with transferables + ack/credit replies; `{type:'progress'}` throttled in-worker (250 ms / 1%); `{type:'cancel'}` checked per chunk; `{type:'done'|'error'}` with output already streamed to OPFS. Worker crash ⇒ respawn from pool, job marked failed/retryable, credits released.

**Net effect vs original:** N files encode in parallel up to core/memory limits instead of strictly serially; decode overlaps encode; peak memory per job drops from multiple GB (long files) to tens of MB; UI stays responsive (no full-PCM clone, throttled progress, memoized cards); every stage is cancellable and bounded.
