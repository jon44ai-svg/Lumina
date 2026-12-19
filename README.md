# Lumina PWA — MP4→MP3 & video compressor

Installable, offline-first PWA rebuilt from a single-file React component.
Everything runs on-device; several files convert in parallel.

## Run / deploy
```bash
bun install
bun run dev        # local dev
bun run build      # -> dist/ (static; deploy anywhere, incl. GitHub Pages subpath)
bun run test       # scheduler unit tests
```
Serve `dist/` over HTTPS (or localhost) and open it on Android Chrome →
**Install**. After first load the app shell, encoder WASM and workers are
precached, so it works fully offline. Installed, it also appears in the
Android share sheet for video/audio files.

## Concurrency model
- **Weighted lane** (`src/engine/lane.ts`): audio job = 1, video job = 2
  (plus max 2 video at once — hardware encoders contend), whole-file-PCM
  fallback job = exclusive. Small jobs backfill around a blocked video job;
  an exclusive job is never starved. Limit = Auto (cores−1, capped by
  `deviceMemory`, max 4) or manual 1–8 in Advanced.
- **Separate lanes**: metadata probe ×4, transcription ×2 — neither blocks encoding.
- **Streaming engine** (Mediabunny): `BlobSource` reads the input in pieces,
  WebCodecs decodes, WASM LAME encodes MP3 in a worker, output streams to
  OPFS on disk with backpressure. A 1-hour file no longer needs ~1.3 GB of
  PCM in RAM (the original's peak was multiple GB → mobile OOM).
- **Fallback** (no usable WebCodecs): persistent bundled-lamejs worker pool,
  channel buffers transferred zero-copy, chunked encode with cancel checks.
  Force it for testing: `localStorage.setItem('lumina-force-fallback','1')`.
- Progress updates throttled to ~7/s/job; cards memoized. Pause truly
  suspends the conversion (`pauseSignal`), cancel/retry per file, wake-lock
  during a batch, finished outputs persist in OPFS across reloads.

## UX
Two output intents (To MP3 / Smaller video) instead of three input modes —
file type is inferred, nothing silently skipped. Drop/paste/share/pick →
preset chips with per-file size estimate → one sticky Convert bar.
ZIP-all or Web Share for outputs, in-card preview, honest errors.
Transcription is opt-in BYOK (key in memory only); failures show the real
error — the original fabricated fallback transcripts.

## Docs
`docs/REQUIREMENTS.md`, `docs/DECISIONS.md`, plus concurrency / UI-UX / PWA audits.
