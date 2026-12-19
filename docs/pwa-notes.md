# PWA notes — Vite + React + TS media converter (offline, WASM/worker encoder)

Researched 2026-12-19. Target: installable, fully offline after first load, Android Chrome first.

## 1. Android Chrome install criteria (2026)

Chrome *promotes* install (install icon/message, `beforeinstallprompt`) when:

- Secure context: HTTPS (or `localhost` in dev); not incognito, not already installed.
- Linked, parseable manifest with `name` or `short_name`, same-origin `start_url` inside `scope`, `display` ∈ `standalone|fullscreen|minimal-ui` (or first supported `display_override`), `prefer_related_applications` absent/`false`.
- At least one downloadable `purpose:"any"` icon ≥144px with declared `sizes` — in practice ship **192×192 + 512×512 PNG** (web.dev-documented pair; 512 also feeds splash/high-DPI).
- Engagement heuristic may delay the automatic prompt even when DevTools says installable (historically ≥1 tap + ~30s viewing); menu install (*Add to home screen → Install*) works regardless.
- **Service worker no longer required for install**: Chrome dropped the fetch-handler requirement in Chrome 108 (Android) / 112 (desktop). Still mandatory in practice here: offline, precache, and `share_target` POST interception all need one — ship a real fetch handler.
- On Android with Google Play services, install produces a **WebAPK** (Play-signed); manifest identity/icon changes propagate via WebAPK update, not instantly.
- Capture `beforeinstallprompt`, `preventDefault()`, show own Install button; a saved event's `prompt()` is single-use. Chromium-only — feature-detect, never load-bearing.
- Verify in DevTools → Application → Manifest (installability errors) / `Page.getInstallabilityErrors` in CI. Lighthouse removed its PWA category in v12 — don't gate CI on it.

## 2. Manifest fields that matter

```jsonc
{
  "id": "/",                       // pin identity so start_url can change later
  "name": "Lumina — MP4 to MP3", "short_name": "Lumina",
  "description": "…", "lang": "en", "dir": "ltr",
  "start_url": "/", "scope": "/",
  "display": "standalone",
  "theme_color": "#…", "background_color": "#…",  // background = pre-CSS splash paint; match app bg
  "orientation": "any", "categories": ["multimedia", "utilities"],
  "icons": [
    { "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },
    { "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },
    { "src": "/icons/icon-maskable-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }
  ],
  "screenshots": [ /* narrow first on Android; enables richer install sheet; ≤8 considered */ ],
  "shortcuts": [ /* ≤4 used on Android; each name+url, icons optional */ ],
  "share_target": { /* §3 */ },
  "file_handlers": [ /* §3 */ ]
}
```

- **Maskable**: separate file, logo inside central ~80% circle (40% radius safe zone), full-bleed background — otherwise Android launchers shrink the icon onto a white disc. Don't rely on `"any maskable"` on one file; ship distinct `any` and `maskable`.
- Serve as `application/manifest+json`; icons must resolve 200 with correct MIME; `scope` narrower than `start_url` silently invalidates.
- Base-path deploys (e.g. GitHub Pages project site): `id`/`start_url`/`scope`/icon `src`s and SW scope must all be base-relative — the classic silent install failure.

## 3. OS integration: `share_target` + `file_handlers`

Both Chromium-only, processed at install/manifest-update, ignored safely elsewhere — progressive enhancement over in-app file picker/drag-drop.

- **`share_target` (works on Android post-install — the main mobile intake path):** files require `POST` + `multipart/form-data`:
  ```jsonc
  "share_target": {
    "action": "/share-target", "method": "POST", "enctype": "multipart/form-data",
    "params": { "title": "title", "text": "text", "url": "url",
      "files": [{ "name": "media", "accept": ["video/*", "audio/*", ".mp4", ".m4a", ".mov", ".webm"] }] }
  }
  ```
  One invalid MIME in `accept` drops the whole member in Chromium. The `action` URL need not exist server-side: the **service worker intercepts the POST** in its `fetch` handler, reads `request.formData()`, stashes files in OPFS/IndexedDB, then `Response.redirect("/?share-target", 303)` (303 avoids resubmit-on-refresh). App boots, drains the stash into the queue. Validate inbound types/sizes — share payloads are untrusted.
- **`file_handlers` (desktop Chrome/Edge 102+ only — NOT Android):** `[{ "action": "/", "accept": { "video/mp4": [".mp4"], "audio/*": [".mp3", ".m4a"] }, "launch_type": "single-client" }]`. Files arrive as `FileSystemFileHandle`s via `window.launchQueue.setConsumer(...)`; `action` must be inside `scope`; first use shows a consent prompt. Include it for desktop, but Android intake = share target + picker.
- Optional `launch_handler: { "client_mode": "focus-existing" }` so shares/file opens reuse the running window instead of spawning/navigating away from an in-progress encode (`navigate-existing` loses unsaved state — avoid).

## 4. Service worker strategy (vite-plugin-pwa + Workbox)

- **Use `strategies: 'injectManifest'`** with a hand-written SW: `generateSW` cannot express the `share_target` POST handler (or COI header injection, §5). Plugin injects precache list as `self.__WB_MANIFEST`; import `workbox-precaching`/`routing`/`strategies` yourself. Note: in `injectManifest` mode, `workbox.runtimeCaching/skipWaiting/clientsClaim` in vite.config are ignored — all behavior lives in the SW file.
- **Precache the app shell + encoder**: `index.html`, hashed JS/CSS (incl. worker chunks), fonts, icons, manifest, **and the `.wasm` encoder**. Default glob is only `**/*.{js,wasm,css,html}` (some docs say js/css/html) — set `globPatterns` explicitly to include every offline-needed type (`png,svg,ico,woff2,webmanifest,wasm`) and assert the built manifest in CI; a missing type only fails offline.
- **`maximumFileSizeToCacheInBytes` defaults to 2 MiB** and since vite-plugin-pwa 0.20.2 exceeding it **fails the build** rather than silently dropping. A multi-MB WASM encoder therefore forces an explicit choice:
  - *Precache it* (raise the limit deliberately): guaranteed offline-after-install, at the cost of a large first install download. Right default if the encoder is ≲ a few MB (e.g. a focused MP3 encoder).
  - *Runtime-cache on demand* (`CacheFirst`, versioned cache name) + explicit "Download for offline" UI with progress and an "offline ready" state: right if the core is tens of MB (ffmpeg.wasm ~30MB). Never leave it implicit — user must be able to tell whether offline conversion will work before going offline.
- **Runtime caching**: hashed assets are immutable — precache or `CacheFirst`; navigations → `navigateFallback: '/index.html'` (base-aware) with `navigateFallbackDenylist: [/^\/share-target/, /^\/api\//]` so the SPA fallback never swallows the share POST. Bound every runtime cache with `expiration: { maxEntries, maxAgeSeconds }`. `cleanupOutdatedCaches: true`.
- **Never cache user media/outputs in Cache Storage** — inputs/outputs belong in OPFS/IndexedDB (or streamed to disk); Cache Storage is for HTTP responses/app assets, and opaque responses are padded ~7MiB each in Chromium.
- **Update flow: `registerType: 'prompt'`, no auto `skipWaiting`/`clientsClaim`.** New SW installs to *waiting*; surface "Update available — reload" via `onNeedRefresh` (`virtual:pwa-register` / React `useRegisterSW`) and **defer activation while encodes are running** — an auto-reload mid-job destroys work. Also handle `onOfflineReady` to confirm precache completion in UI.
- **Headers**: `sw.js`, `index.html`, manifest → `Cache-Control: no-cache` (else updates stall for days); fingerprinted `/assets/*` → `public, max-age=31536000, immutable`; `.wasm` → `Content-Type: application/wasm` (required for streaming compilation).
- SW only registers on HTTPS/localhost and (by default) not in `vite dev` — test offline against `vite preview`/production build with network cut, incl. cold start from installed icon.

## 5. COOP/COEP — only if the encoder needs `SharedArrayBuffer`

- Single-thread WASM / WebCodecs / JS encoder in workers: **no COOP/COEP needed.** Concurrency via a **pool of single-thread workers** (one job per worker) gets parallelism without shared memory — preferred here.
- Multi-threaded cores (e.g. `@ffmpeg/core-mt`) need `SharedArrayBuffer`, gated on cross-origin isolation: document response must send both
  ```
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Embedder-Policy: require-corp   // or credentialless (Chrome 96+; no Safari)
  ```
  Check `self.crossOriginIsolated === true`, not config. Costs: COEP blocks cross-origin subresources without CORS/`Cross-Origin-Resource-Policy` opt-in; COOP severs `window.opener` (breaks popup OAuth). Self-host the WASM core either way.
- Hosts that can't set headers (GitHub Pages): `coi-serviceworker` injects them from a SW — but only one SW controls a scope, so its logic must be **merged into the Workbox SW**, not registered alongside. Avoid this path if the single-thread/pool design suffices.
- Either way, feature-detect and fall back: try MT core only if `crossOriginIsolated`, else single-thread core.

## 6. Storage durability

- Cache Storage + IndexedDB + OPFS share one per-origin quota (Chromium up to ~60% of disk; rarely the constraint — eviction is). Default **best-effort**: whole origin evicted LRU-first under storage pressure (Safari also after ~7 days unused).
- After install/meaningful engagement, call `navigator.storage.persist()` (Chromium grants silently based on install/engagement signals; Firefox prompts) and check `navigator.storage.estimate()` before large precache/OPFS writes; handle `QuotaExceededError` with a cleanup path. On boot, validate precache/encoder presence and rebuild/re-download if evicted — surface "offline assets missing" instead of failing at encode time.

## Sources

- Installability criteria 2026 (SW requirement dropped 108/112, ≥144px icon, WebAPK, engagement): https://progressivewebapps.com/fundamentals/installability/
- Install criteria checklist (192+512, display, prefer_related_applications, beforeinstallprompt): https://docs.pwa.web.id/en/guides/pwa-install-button-not-showing
- Manifest members, maskable safe zone, screenshots/shortcuts limits: https://progressivewebapps.com/reference/manifest-cheatsheet/
- Manifest fields overview (share_target POST for files, file_handlers consent): https://jsonic.io/guides/manifest-json-web-app
- OS-integration members (file_handlers desktop-only 102+, share_target SW intercept + 303, launch_handler): https://alivedise.github.io/frontend-engineering-essentials/pwa-os-integration-manifest
- Advanced manifest members (Chromium-only, launchQueue, per-entry silent drops): https://progressivewebapps.com/manifest/advanced-members/
- Share target + file handling implementation (SW formData → 303 redirect, launchQueue consumer): https://developer.chrome.google.cn/codelabs/project-fugu?hl=en
- vite-plugin-pwa (generateSW vs injectManifest, default glob, 2MiB limit fails build): https://progressivewebapps.com/tooling/vite-pwa/
- Precache vs runtime, prompt updates, navigateFallback denylist: https://codezup.com/build-fast-websites-with-vuejs-pw-app/
- Precache shell only, bound runtime caches, maximumFileSizeToCacheInBytes cap: https://chipi.github.io/orrery/docs/reference/pwa-shipping-guide
- COOP/COEP, SharedArrayBuffer, single-thread core needs neither, coi-serviceworker: https://ffmpeg-cookbook.com/en/articles/ffmpeg-sharedarraybuffer-error/
- ffmpeg.wasm MT vs ST core, self-hosting under COI: https://smaller.video/blog/ffmpeg-browser-explained/
- Storage quotas, eviction, persist(): https://progressivewebapps.com/caching/storage-quotas/
