# Lumina PWA — UI/UX Audit

Source: `MP4_to_MP3_Compressor__2__9_91sa.txt` (1,361 lines, single React component).
Lens: mobile-first, Jo's Android phone, no-nonsense quick tool. No decorative clutter.
Date: 2026-12-19.

## Verdict

Powerful engine, buried task. On a phone the user must scroll past mode tabs,
a drop zone, 5 presets, 3 sliders/selects, a transcription API-key panel, a
queue bar, an empty-state card, a system-log terminal and an FAQ before the
primary action is obvious. The one job — *file in → smaller file out* — needs
3 taps, not a control panel. Cut ~70% of visible UI; keep power behind one
"Advanced" disclosure.

## Top problems (ranked)

1. **No primary action above the fold.** "Convert All" lives in a queue bar
   below the settings panel; the bottom bar duplicates it ("Start
   Processing") with a different label. Two names, two places, neither
   visible until files exist. → One sticky action bar (below), one label.
2. **Settings before files.** Presets/sliders/selects render even with an
   empty queue, pushing the queue and results off-screen. User picks files
   first, quality second. → Reorder: drop → preset → convert; collapse
   settings until ≥1 file queued (preset chips stay visible, they're 1 row).
3. **Transcription panel is clutter + a trust problem.** NVIDIA Nemotron
   toggle defaults ON, shows API-key + endpoint fields, and silently posts
   audio to a cloud endpoint — contradicting the "Privacy & Speed / zero
   server upload" FAQ below it. Fake fallback transcripts on failure make it
   worse. → Default OFF, move to Advanced, label plainly "Sends audio to
   NVIDIA cloud", never fabricate a transcript; show real error or nothing.
4. **Touch targets too small.** Icon buttons `p-1.5` + 16px icon ≈ 28px;
   queue buttons `py-1.5` ≈ 28px; preset cells and mode tabs ≈ 36–40px;
   toggle 32×16px. All under the 48dp Android minimum. One-handed use will
   mis-tap Play/Download/Delete sitting 6px apart — Delete next to Download
   is the dangerous one.
5. **Type too small / low contrast.** Body copy is 10–11px (`text-[10px]`,
   `text-[11px]`) in slate-400/500 on slate-950 — below comfortable reading
   and likely <4.5:1. Gradient-clipped headings/bitrate numbers reduce
   legibility further. → 14px minimum body, 12px only for metadata,
   slate-300+ on dark, solid colors for numbers.
6. **Mode tabs create wrong-file dead ends.** Mode is chosen before files;
   picking the "wrong" type silently skips files with only a log line
   (invisible in the terminal). → Accept any audio/video file always;
   infer mode per file from its type; output choice (MP3 / smaller video)
   is a per-batch toggle shown after files land. Rejected files get an
   inline toast/card, never just a log entry.
7. **Decorative chrome eats the screen.** Gradient logo tile, "Sandbox
   Native" pill, "High Efficiency / Client Sandbox" tagline, animated ping
   dot, system-log terminal (always visible, 112px tall), FAQ grid,
   duplicate empty-state card under an already-empty drop zone. None helps
   convert a file. → Delete FAQ + tagline + pill; log behind Advanced/
   "Details"; empty state = the drop zone itself.
8. **Progress is vague.** "Analyzing waveform frames" for every stage;
   fake staged percentages (5/15/35/45/50) then real encoding mapped into
   50–100. No ETA, no per-file cancel, no pause, queue is strictly serial
   with no "3 of 8" overall bar. Video mode gives no warning it runs in
   real time (a 10-min video takes 10 min, screen must stay on).
9. **No share/save flow fit for Android.** Download-all fires N downloads
   300ms apart (browsers block/throttle multiples; no ZIP). No Web Share
   target, no `navigator.share({files})` — the natural phone exit is
   "Share to WhatsApp/Drive", not Downloads folder archaeology.
10. **State isn't survivable.** Refresh/background-kill loses queue, settings
    and results; no wake-lock during long encodes; no warning before
    leaving mid-batch. For a PWA this is the difference between a tool and
    a toy.

## Proposed information architecture

Single screen, three zones, top→bottom. No nav, no tabs, no second page
(Settings/About = one sheet from a header icon).

```
┌ Header (48px): Lumina · [Install] [⋯]      ┐  ⋯ = Advanced, logs, about
│ 1. DROP   big tap target (whole zone)      │  "Add video or audio"
│           "Files never leave this phone"   │  (only true w/ transcription off)
│ 2. PRESET 4 chips, 1 row, pre-selected     │  Speech 32k · Standard 64k ✓
│           + "Custom ▸" disclosure          │  High 128k · Tiny 8k
│ 3. QUEUE  file cards (below)               │
└ Sticky action bar (bottom, safe-area)      ┘  Convert N · est. size
```

- **Drop:** accept `video/*,audio/*` always; multiple; also paste + Android
  share-target (PWA `share_target`) so "Share → Lumina" from Gallery works.
  After first file, zone shrinks to a slim "+ Add more" row (56px).
- **Preset:** 4 chips with outcome labels, not specs first:
  `Tiny 8k` / `Speech 32k` / `Standard 64k` (default) / `High 128k`.
  Show predicted output per file on its card once duration is known
  ("≈ 3.1 MB"). Custom (bitrate slider, sample rate, channels, video
  bitrate/resolution/fps, transcription) behind one disclosure, closed by
  default, state remembered.
- **Convert:** sticky bar only. Changing preset after some files are done
  marks done cards "64k" and offers "Re-convert" per card — never silently
  re-runs or invalidates downloads.
- **Output mode:** if any queued file is video, one segmented control above
  queue: `MP3 audio | Smaller video`. Default MP3. Audio files ignore it.

## Touch targets & layout rules

- Every tappable ≥ **48×48dp**, ≥8px gap between adjacent targets;
  destructive (remove) separated from primary (download/share) by ≥16px or
  placed top-right of card, away from the action row.
- Primary buttons full-width or ≥56px tall in sticky bar; preset chips
  ≥48px tall, equal width, label + bitrate on two lines if needed.
- Sliders: 48px hit area, visible value bubble, step buttons (−/+) flanking
  for precise bitrate without fat-finger drag.
- Bottom padding = sticky bar height + `env(safe-area-inset-bottom)`;
  content never hides behind bar. One column max-width 640px even on
  tablet/desktop; drop zone grows, layout doesn't reflow into columns.
- Dark theme keep (fits tool), but surfaces one step lighter than bg so
  cards read as cards outdoors; no gradient text, no backdrop-blur (GPU
  cost on Mali, no benefit).

## Sticky action bar (single source of truth)

States, left = summary, right = one primary button:

| State | Summary | Button |
|---|---|---|
| Empty | — (bar hidden; drop zone is the CTA) | — |
| Queued | `3 files · 214 MB → ≈9 MB` | **Convert 3** |
| Converting | `2/3 · 41% · ~18s left` + thin progress line on bar top | **Cancel** (secondary) |
| Done | `Saved 205 MB (96%)` | **Share all** / **Download ZIP** |
| Mixed done+queued | `1 done · 2 queued` | **Convert 2** |

- Delete the duplicate queue-bar buttons; Clear-all moves to queue header
  as text button with confirm only if results exist.
- Download-all = one ZIP (fflate) or Web Share with files; never N
  staggered downloads. Per-card download stays for singles.
- Haptic-ish feedback: button label + progress change is enough; add
  `navigator.vibrate(10)` on batch done (cheap, Android-only, guarded).

## Per-file card contents

One card, fixed structure, no layout shift between states:

```
[thumb/icon]  name.mp4                    [✕ 48px]
              84 MB · 12:34 · → ≈5.9 MB MP3 64k
[status line: Queued | Decoding… 41% | Done in 9s · 5.8 MB (−93%) | Error]
[progress bar — only while active, 6px, determinate]
[actions row — only when done: ▶ Play  |  Share  |  Save]  (each ≥48px, labeled)
[transcript — only if enabled+present, collapsed to 3 lines, Copy button]
```

- Thumbnail from video frame if cheap, else type icon; name 2-line clamp
  (middle-truncate so extension survives), full name on long-press/title.
- Metadata one line, tabular numbers; predicted size before conversion is
  the key trust signal — always show when duration known.
- Status uses words + color + icon (never color alone). Error card shows
  plain cause + **Retry** button in-card (today: error text, no retry —
  must delete and re-add). Cancel per active file.
- Play preview: labeled button + scrubber + time, not a bare 28px icon;
  only one plays at a time (already true — keep).
- Concurrency UI: cards show `Waiting` vs active distinctly; overall bar
  counts files, not just %. If parallel workers run, cap visible spinners
  and say "Converting 2 at once" in summary — no fake serial theater.

## States

- **Empty:** drop zone = empty state (icon, "Add video or audio",
  "MP4, MOV, MP3, WAV… · converted on this phone, nothing uploaded").
  No second empty card, no FAQ. If transcription on, that privacy line
  must change/disappear.
- **Wrong type / too big:** inline dismissible banner naming the file and
  why ("notes.pdf — not audio/video"), plus per-file error card if decode
  fails. Never log-only.
- **Error (batch):** failed cards stay, others continue; bar summary
  "2 done · 1 failed", button becomes "Retry failed". Copyable error
  detail behind "Details" for bug reports (with settings snapshot).
- **Offline:** app shell + encoder cached → banner chip "Offline — still
  works" (a feature, say so). Transcription (cloud) disabled offline with
  reason on the toggle, not a silent fake transcript.
- **Install:** capture `beforeinstallprompt`; header "Install" button +
  one dismissible card after first successful conversion ("Install Lumina
  for Share-from-Gallery + offline"), never on first load, never modal.
  iOS: short "Share → Add to Home Screen" hint only on iOS Safari.
- **Update available:** toast "New version — Reload" (don't auto-reload
  mid-batch; queue in memory would die).
- **Long job:** wake-lock while converting + "Keep screen on" note for
  real-time video mode with duration-based time warning before start
  ("≈12 min, plays in real time"). Confirm before navigating away
  mid-batch (`beforeunload` only while active).

## Accessibility

- Semantic: real `<button>`s with text labels (icon-only only with
  `aria-label`); file input labelled; preset chips as `radiogroup`;
  progress as `role=progressbar` with `aria-valuenow`; status changes via
  polite `aria-live` (batch done/failed), not per-% announcements.
- Focus visible (2px outline, offset) — current `focus:outline-none` on
  selects/inputs must go. Logical tab order = visual order; sticky bar
  last. Esc closes sheets/disclosures.
- Contrast ≥4.5:1 text, ≥3:1 large/UI; check slate-400-on-950 pairings —
  most fail, bump to slate-300. Respect `prefers-reduced-motion` (kill
  ping/pulse/spin beyond progress) and 200% text zoom without overlap
  (no fixed-height text containers).
- Language: plain words over jargon — "Smaller file, speech still clear"
  beats "11.025 kHz Lo-Fi Vocal"; keep specs as secondary line for Jo.
  `lang` set; layout survives RTL if Hebrew UI is added later (logical
  properties, no hard left/right).

## Keep (already right)

Local-only processing as the headline promise; presets concept; per-file
progress + saved-% + preview-before-download; single-playback rule;
revoking object URLs on remove; bottom bar idea (just make it the *only*
action bar); dark, dense, tool-like feel — minus the decoration.
