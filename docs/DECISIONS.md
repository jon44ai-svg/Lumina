# Decisions (append-only)
- 2026-12-19: Mediabunny+@mediabunny/mp3-encoder primary (streaming BlobSource, WASM LAME in worker, Conversion cancel/pauseSignal, WebCodecs video faster-than-realtime) over original decodeAudioData whole-file PCM + CDN lamejs per-file worker + realtime MediaRecorder. Fallback retained behind same job seam for no-WebCodecs browsers (audio modes only).
- 2026-12-19: Hand-rolled service worker generated at build with precache manifest (no vite-plugin-pwa dep; full control of share-target POST + update flow). Reversible.
- 2026-12-19: API key session-only, never persisted; settings + completed outputs (OPFS) persist.
- 2026-12-19: No fake transcription. Failure shows real error + retry.
- 2026-12-19: UI collapsed to 2 output intents (MP3 / Smaller video); input type inferred per file, wrong-type files never silently skipped (uiux-audit).
- 2026-12-19: No COOP/COEP/SharedArrayBuffer; pool of single-thread workers/conversions instead (pwa-notes) so GitHub Pages-class static hosting works.
- 2026-12-19: Verified headless Chromium (412px): 4 files parallel 5.6s, MP3 ffprobe-valid 64.5kbps, SW precache 14 assets, offline reload restores 4/4 from OPFS, video shrink, pause freezes progress, cancel, forced fallback encoder. SW registration bug found+fixed (effect after window load). Actual ~14m vs 45m median predicted.
- 2026-12-19 02:51 IST: Jo approved deploy (new GitHub repo + Pages). PAT whoami OK (jon44ai-svg) but POST /user/repos 403 — fine-grained PAT cannot create repos and only covers 18 selected repos. Deploy workflow committed (671f0c2). Blocked on Jo: create public empty repo lumina-pwa + add it to PAT repository access (Contents/Workflows/Pages RW). Then push via Git Data API, enable Pages, verify live URL.
