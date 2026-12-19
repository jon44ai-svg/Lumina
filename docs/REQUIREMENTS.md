# Requirements (2026-12-19 02:38 IST)
Jo: "Create a pwa from this and optimize for concurrency and better uiux" (source: MP4_to_MP3_Compressor__2__9_91sa.txt, 1361 lines, single-file React component "Lumina MP3 Compressor").

Defaults chosen without blocking grill (reversible):
- Keep all 3 modes: MP4->MP3, Compress Audio, Video->Video. Keep presets/bitrate/sample-rate/channels/video options.
- Installable, offline-first PWA; files processed on-device; transcription opt-in BYOK only, honest errors (original fabricated fallback transcripts - removed).
- Concurrency: parallel conversions (auto by cores/memory), separate probe/transcribe lanes, video sub-limit, pause/resume/cancel/retry, progress throttling.
- Engine: Mediabunny (streaming demux + WebCodecs) + WASM LAME MP3 encoder; legacy decodeAudioData+lamejs worker-pool fallback when WebCodecs path is invalid.
- Stack per Jo prefs: strict TypeScript, bun, oxlint, Vitest. Prediction: median 45m, p10 25m, p90 90m (parallel-agent build class, model-adjusted).
