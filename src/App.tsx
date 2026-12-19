import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AudioLines, Clapperboard, Download, FileArchive, Pause, Play, UploadCloud, WifiOff, Zap,
} from 'lucide-react';
import type { Job, PresetId, Settings } from './domain';
import {
  DEFAULT_SETTINGS, PRESETS, effectiveConcurrency, estimateOutputBytes,
  outputNameFor, settingsLabel,
} from './domain';
import { formatBytes } from './format';
import { WeightedLane, Semaphore } from './engine/lane';
import { JobControl } from './engine/control';
import { JobCard } from './ui/JobCard';
import { SettingsPanel } from './ui/SettingsPanel';
import { registerServiceWorker, takeSharedFiles, onLaunchFiles, type BeforeInstallPromptEvent } from './pwa';
import { deleteStoredOutput, listStoredOutputs, saveOutputBlob, saveOutputMeta } from './engine/storage';

const SETTINGS_KEY = 'lumina-settings-v1';

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Settings>) : {};
    const intentParam = new URLSearchParams(location.search).get('intent');
    return {
      ...DEFAULT_SETTINGS, ...parsed,
      ...(intentParam === 'video' || intentParam === 'mp3' ? { intent: intentParam } : {}),
    };
  } catch { return DEFAULT_SETTINGS; }
}

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [apiKey, setApiKey] = useState('');
  const [notify, setNotify] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [dragging, setDragging] = useState(false);
  const [pausedAll, setPausedAll] = useState(false);
  const [installEvent, setInstallEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [updateApply, setUpdateApply] = useState<(() => void) | null>(null);
  const [logs, setLogs] = useState<string[]>([]);
  const [announcement, setAnnouncement] = useState('');

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const jobsRef = useRef(jobs);
  jobsRef.current = jobs;
  const controlsRef = useRef(new Map<string, JobControl>());
  const progressFlushRef = useRef(new Map<string, number>());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const laneRef = useRef<WeightedLane | null>(null);
  laneRef.current ??= new WeightedLane(
    () => effectiveConcurrency(settingsRef.current),
    () => Math.min(2, effectiveConcurrency(settingsRef.current)),
  );
  const probeLaneRef = useRef(new Semaphore(4));
  const transcribeLaneRef = useRef(new Semaphore(2));
  const wasActiveRef = useRef(false);

  const log = useCallback((message: string) => {
    setLogs((prev) => [`${new Date().toLocaleTimeString()} ${message}`, ...prev].slice(0, 50));
  }, []);

  const patchJob = useCallback((id: string, patch: Partial<Job>) => {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  }, []);

  useEffect(() => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    laneRef.current?.pump();
  }, [settings]);

  useEffect(() => {
    registerServiceWorker((apply) => setUpdateApply(() => apply));
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    const onInstall = (e: Event) => { e.preventDefault(); setInstallEvent(e as BeforeInstallPromptEvent); };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('beforeinstallprompt', onInstall);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('beforeinstallprompt', onInstall);
    };
  }, []);

  const addFiles = useCallback((files: File[]) => {
    const media = files.filter((f) => f.size > 0);
    if (media.length === 0) return;
    const newJobs: Job[] = media.map((file) => ({
      id: crypto.randomUUID(), file, name: file.name, sizeBytes: file.size,
      status: 'probing', progress: 0, etaSec: null, speedX: null, probe: null,
      outputBlob: null, outputUrl: null, outputName: '', outputBytes: 0,
      error: null, engine: null, settingsLabel: null, transcript: null,
      transcribing: false, transcriptError: null, startedAtMs: null, finishedAtMs: null,
    }));
    setJobs((prev) => [...prev, ...newJobs]);
    log(`Added ${newJobs.length} file${newJobs.length > 1 ? 's' : ''}`);
    for (const job of newJobs) {
      void probeLaneRef.current.run(async () => {
        try {
          const { probeFile } = await import('./engine/convert');
          const probe = await probeFile(job.file!);
          const intent = settingsRef.current.intent;
          if (intent === 'mp3' && !probe.hasAudio) {
            patchJob(job.id, { probe, status: 'error', error: 'No audio track in this file — nothing to extract.' });
          } else if (intent === 'video' && !probe.hasVideo) {
            patchJob(job.id, { probe, status: 'error', error: 'No video track — switch to “To MP3” for audio files.' });
          } else {
            patchJob(job.id, { probe, status: 'queued' });
          }
        } catch {
          patchJob(job.id, { status: 'queued' }); // probe is advisory; conversion decides
        }
      });
    }
  }, [log, patchJob]);

  useEffect(() => {
    void takeSharedFiles().then((files) => { if (files.length) addFiles(files); });
    onLaunchFiles(addFiles);
    void listStoredOutputs().then((stored) => {
      if (stored.length === 0) return;
      setJobs((prev) => {
        const known = new Set(prev.map((j) => j.id));
        const restored: Job[] = stored.filter(({ meta }) => !known.has(meta.id)).map(({ meta, blob }) => ({
          id: meta.id, file: null, name: meta.inputName, sizeBytes: meta.inputBytes,
          status: 'done', progress: 1, etaSec: null, speedX: null,
          probe: { durationSec: meta.durationSec, hasAudio: true, hasVideo: meta.outputName.endsWith('.mp4'), audioCodec: '', sampleRateHz: 0, channelCount: 0, width: 0, height: 0 },
          outputBlob: blob, outputUrl: URL.createObjectURL(blob), outputName: meta.outputName,
          outputBytes: blob.size, error: null, engine: 'restored from device storage',
          settingsLabel: meta.settingsLabel, transcript: null, transcribing: false,
          transcriptError: null, startedAtMs: null, finishedAtMs: meta.finishedAtMs,
        }));
        return [...restored, ...prev];
      });
      log(`Restored ${stored.length} finished conversion${stored.length > 1 ? 's' : ''} from device storage`);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runTranscription = useCallback((jobId: string, blob: Blob, snapshot: Settings) => {
    patchJob(jobId, { transcribing: true, transcriptError: null });
    void transcribeLaneRef.current.run(async () => {
      try {
        const { transcribe } = await import('./engine/transcribe');
        const text = await transcribe(blob, snapshot.transcribeEndpoint, apiKey, new AbortController().signal);
        patchJob(jobId, { transcript: text, transcribing: false });
      } catch (err) {
        patchJob(jobId, {
          transcribing: false,
          transcriptError: err instanceof Error ? err.message : 'Transcription failed',
        });
      }
    });
  }, [apiKey, patchJob]);

  const runJob = useCallback(async (jobId: string) => {
    const job = jobsRef.current.find((j) => j.id === jobId);
    if (!job?.file || job.status === 'converting' || controlsRef.current.has(jobId)) return;
    const snapshot = settingsRef.current;
    const control = new JobControl();
    if (pausedAll) control.pause();
    controlsRef.current.set(jobId, control);
    const isVideo = snapshot.intent === 'video';
    patchJob(jobId, {
      status: 'queued', progress: 0, error: null,
      settingsLabel: settingsLabel(snapshot), outputName: outputNameFor(job.name, snapshot),
      startedAtMs: Date.now(), etaSec: null, speedX: null,
    });
    const startedMs = performance.now();
    const onProgress = (fraction: number, processedSec: number) => {
      const now = performance.now();
      const last = progressFlushRef.current.get(jobId) ?? 0;
      if (now - last < 150 && fraction < 1) return; // throttle re-renders
      progressFlushRef.current.set(jobId, now);
      const elapsedSec = (now - startedMs) / 1000;
      const speedX = processedSec > 0 && elapsedSec > 0.5 ? processedSec / elapsedSec : null;
      const duration = job.probe?.durationSec ?? 0;
      const etaSec = speedX && duration > processedSec ? (duration - processedSec) / speedX : null;
      patchJob(jobId, { progress: Math.min(0.99, fraction), speedX, etaSec });
    };

    let release: (() => void) | null = null;
    try {
      release = await laneRef.current!.acquire(isVideo ? 2 : 1, isVideo, control.signal);
      patchJob(jobId, { status: control.paused ? 'paused' : 'converting', startedAtMs: Date.now() });
      const { convertWithMediabunny, UnsupportedError } = await import('./engine/convert');
      let result;
      try {
        if (localStorage.getItem('lumina-force-fallback') === '1' && snapshot.intent === 'mp3') {
          const { UnsupportedError } = await import('./engine/convert');
          throw new UnsupportedError('forced fallback');
        }
        result = await convertWithMediabunny(jobId, job.file, snapshot, control, onProgress);
      } catch (err) {
        if (err instanceof UnsupportedError && snapshot.intent === 'mp3' && !control.cancelled) {
          log(`"${job.name}": WebCodecs path unsupported, falling back to worker encoder (exclusive slot)`);
          release(); release = null;
          release = await laneRef.current!.acquire(effectiveConcurrency(snapshot), false, control.signal);
          const { convertWithFallback } = await import('./engine/fallback');
          const blob = await convertWithFallback(job.file, snapshot, control, (f) => onProgress(f, f * (job.probe?.durationSec ?? 0)));
          await saveOutputBlob(jobId, blob);
          result = { blob, engine: 'Worker LAME (fallback)', streamedToDisk: true };
        } else throw err;
      }
      const outputUrl = URL.createObjectURL(result.blob);
      patchJob(jobId, {
        status: 'done', progress: 1, etaSec: null, outputBlob: result.blob, outputUrl,
        outputBytes: result.blob.size, engine: result.engine, finishedAtMs: Date.now(),
      });
      void saveOutputMeta({
        id: jobId, inputName: job.name, inputBytes: job.sizeBytes,
        outputName: outputNameFor(job.name, snapshot), settingsLabel: settingsLabel(snapshot),
        durationSec: job.probe?.durationSec ?? 0, finishedAtMs: Date.now(),
      });
      log(`Done "${job.name}" → ${formatBytes(result.blob.size)} in ${((performance.now() - startedMs) / 1000).toFixed(1)}s (${result.engine})`);
      setAnnouncement(`${job.name} converted`);
      if (snapshot.transcribe && snapshot.intent === 'mp3') runTranscription(jobId, result.blob, snapshot);
    } catch (err) {
      if (control.cancelled || (err instanceof DOMException && err.name === 'AbortError')) {
        patchJob(jobId, { status: 'cancelled', progress: 0, etaSec: null });
        log(`Cancelled "${job.name}"`);
      } else {
        patchJob(jobId, {
          status: 'error', etaSec: null,
          error: err instanceof Error ? err.message : 'Conversion failed',
        });
        log(`Failed "${job.name}": ${err instanceof Error ? err.message : 'unknown error'}`);
      }
    } finally {
      release?.();
      controlsRef.current.delete(jobId);
      progressFlushRef.current.delete(jobId);
    }
  }, [log, patchJob, pausedAll, runTranscription]);

  const convertAll = useCallback(() => {
    const queued = jobsRef.current.filter((j) => j.status === 'queued' || j.status === 'cancelled');
    queued.forEach((j) => void runJob(j.id));
  }, [runJob]);

  const togglePauseAll = useCallback(() => {
    setPausedAll((prev) => {
      const next = !prev;
      if (laneRef.current) laneRef.current.paused = next;
      controlsRef.current.forEach((control, id) => {
        if (next) { control.pause(); patchJob(id, { status: 'paused' }); }
        else { control.resume(); patchJob(id, { status: 'converting' }); }
      });
      if (!next) laneRef.current?.pump();
      return next;
    });
  }, [patchJob]);

  const cancelJob = useCallback((id: string) => controlsRef.current.get(id)?.cancel(), []);
  const retryJob = useCallback((id: string) => {
    patchJob(id, { status: 'queued', error: null, progress: 0 });
    setTimeout(() => void runJob(id), 0);
  }, [patchJob, runJob]);

  const removeJob = useCallback((id: string) => {
    controlsRef.current.get(id)?.cancel();
    setJobs((prev) => {
      const target = prev.find((j) => j.id === id);
      if (target?.outputUrl) URL.revokeObjectURL(target.outputUrl);
      return prev.filter((j) => j.id !== id);
    });
    void deleteStoredOutput(id);
  }, []);

  const downloadJob = useCallback((job: Job) => {
    if (!job.outputUrl) return;
    const a = document.createElement('a');
    a.href = job.outputUrl;
    a.download = job.outputName || 'output.mp3';
    a.click();
  }, []);

  const shareJob = useCallback(async (job: Job) => {
    if (!job.outputBlob) return;
    const file = new File([job.outputBlob], job.outputName, { type: job.outputBlob.type });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] }).catch(() => undefined);
    } else downloadJob(job);
  }, [downloadJob]);

  const downloadZip = useCallback(async () => {
    const done = jobsRef.current.filter((j) => j.status === 'done' && j.outputBlob);
    if (done.length === 0) return;
    const { zip } = await import('fflate');
    const entries: Record<string, Uint8Array> = {};
    for (const job of done) {
      entries[job.outputName] = new Uint8Array(await job.outputBlob!.arrayBuffer());
    }
    zip(entries, { level: 0 }, (err, data) => {
      if (err) { log(`ZIP failed: ${err.message}`); return; }
      const url = URL.createObjectURL(new Blob([data as BlobPart], { type: 'application/zip' }));
      const a = document.createElement('a');
      a.href = url; a.download = 'lumina-converted.zip'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });
  }, [log]);

  const counts = useMemo(() => ({
    queued: jobs.filter((j) => j.status === 'queued').length,
    active: jobs.filter((j) => j.status === 'converting' || j.status === 'paused').length,
    done: jobs.filter((j) => j.status === 'done').length,
    savedBytes: jobs.filter((j) => j.status === 'done').reduce((s, j) => s + Math.max(0, j.sizeBytes - j.outputBytes), 0),
    queuedEstimate: jobs.filter((j) => j.status === 'queued' && j.probe)
      .reduce((s, j) => s + estimateOutputBytes(settings, j.probe!.durationSec), 0),
  }), [jobs, settings]);

  // Wake lock + completion notification
  useEffect(() => {
    const active = counts.active > 0;
    let lock: { release: () => Promise<void> } | null = null;
    if (active && 'wakeLock' in navigator) {
      void navigator.wakeLock.request('screen').then((l) => { lock = l; }).catch(() => undefined);
    }
    if (wasActiveRef.current && !active) {
      setAnnouncement('Batch finished');
      if (notify && 'Notification' in window && Notification.permission === 'granted' && document.hidden) {
        new Notification('Lumina: conversions finished', { body: `${counts.done} file(s) ready` });
      }
    }
    wasActiveRef.current = active;
    return () => { void lock?.release().catch(() => undefined); };
  }, [counts.active, counts.done, notify]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []);
      if (files.length) addFiles(files);
    };
    const onDragOver = (e: DragEvent) => { e.preventDefault(); setDragging(true); };
    const onDragLeave = (e: DragEvent) => { if (e.relatedTarget === null) setDragging(false); };
    const onDrop = (e: DragEvent) => {
      e.preventDefault(); setDragging(false);
      addFiles(Array.from(e.dataTransfer?.files ?? []));
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [addFiles]);

  const applyPreset = (preset: PresetId) => {
    if (preset === 'custom') { setSettings((s) => ({ ...s, preset })); return; }
    const p = PRESETS[preset];
    setSettings((s) => ({ ...s, preset, audioBitrateKbps: p.bitrateKbps, sampleRateHz: p.sampleRateHz, channels: p.channels }));
  };

  return (
    <>
      {dragging && <div className="drag-overlay">Drop files to add them</div>}
      <header className="top">
        <div className="top-inner">
          <div className="logo"><AudioLines size={22} /></div>
          <div>
            <h1>Lumina</h1>
            <p className="sub">On-device · parallel · private</p>
          </div>
          <div className="spacer" />
          {!online && <span className="pill off"><WifiOff size={14} /> Offline — still works</span>}
          {installEvent && (
            <button className="btn ghost" onClick={() => void installEvent.prompt().then(() => setInstallEvent(null))}>
              <Download size={16} /> Install
            </button>
          )}
        </div>
      </header>

      <main className="wrap">
        <div aria-live="polite" className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden' }}>{announcement}</div>

        {updateApply && (
          <div className="banner">
            <Zap size={18} />
            <span style={{ flex: 1 }}>A new version is ready{counts.active > 0 ? ' — apply it after conversions finish' : ''}.</span>
            <button className="btn ghost" disabled={counts.active > 0} onClick={updateApply}>Update</button>
          </div>
        )}

        <div className="segmented" role="radiogroup" aria-label="Output type">
          <button role="radio" aria-checked={settings.intent === 'mp3'}
            onClick={() => setSettings((s) => ({ ...s, intent: 'mp3' }))}>
            <AudioLines size={19} /> To MP3
          </button>
          <button role="radio" aria-checked={settings.intent === 'video'}
            onClick={() => setSettings((s) => ({ ...s, intent: 'video' }))}>
            <Clapperboard size={19} /> Smaller video
          </button>
        </div>

        <div className="drop" role="button" tabIndex={0}
          aria-label="Add media files"
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileInputRef.current?.click(); }}>
          <UploadCloud size={36} color="var(--accent2)" />
          <p className="big">Drop {settings.intent === 'mp3' ? 'video or audio' : 'video'} files here</p>
          <p className="small">or tap to pick · paste works too · nothing is uploaded</p>
          <input ref={fileInputRef} type="file" multiple hidden
            accept={settings.intent === 'mp3' ? 'video/*,audio/*,.mkv,.m4a,.flac' : 'video/*,.mkv'}
            onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        </div>

        {settings.intent === 'mp3' && (
          <div className="presets" role="radiogroup" aria-label="Quality preset">
            {(Object.keys(PRESETS) as Array<keyof typeof PRESETS>).map((id) => (
              <button key={id} className="preset" role="radio" aria-checked={settings.preset === id}
                onClick={() => applyPreset(id)}>
                <b>{PRESETS[id].label}</b>
                <span>{PRESETS[id].bitrateKbps} kbps · {PRESETS[id].hint}</span>
              </button>
            ))}
          </div>
        )}

        <SettingsPanel
          settings={settings}
          onChange={(patch) => setSettings((s) => ({ ...s, ...patch }))}
          apiKey={apiKey} onApiKey={setApiKey}
          notify={notify}
          onNotify={(on) => {
            setNotify(on);
            if (on && 'Notification' in window && Notification.permission === 'default') {
              void Notification.requestPermission();
            }
          }}
        />

        {jobs.length > 0 && (
          <div className="queue-head">
            <h2>Queue</h2>
            <span className="muted">
              {counts.done} done · {counts.active} converting · {counts.queued} queued
              {counts.savedBytes > 0 ? ` · saved ${formatBytes(counts.savedBytes)}` : ''}
            </span>
            <div className="spacer" />
            {counts.active > 0 && (
              <button className="btn ghost" onClick={() => controlsRef.current.forEach((c) => c.cancel())}>
                Cancel all
              </button>
            )}
            {counts.done > 1 && (
              <button className="btn ghost" onClick={() => void downloadZip()}>
                <FileArchive size={16} /> ZIP all
              </button>
            )}
            {counts.done > 0 && (
              <button className="btn ghost" onClick={() => jobs.filter((j) => j.status === 'done').forEach((j) => removeJob(j.id))}>
                Clear done
              </button>
            )}
          </div>
        )}

        {jobs.length === 0
          ? <p className="empty">No files yet. Add a video and it converts right here on your device — several at once, even offline once installed.</p>
          : jobs.map((job) => (
            <JobCard key={job.id} job={job} settings={settings}
              onConvert={(id) => void runJob(id)} onCancel={cancelJob} onRetry={retryJob}
              onRemove={removeJob} onDownload={downloadJob} onShare={(j) => void shareJob(j)} />
          ))}

        {logs.length > 0 && (
          <details className="panel">
            <summary>Log</summary>
            <div className="log">{logs.join('\n')}</div>
          </details>
        )}

        <footer>
          Files never leave this device{settings.transcribe ? ' — except MP3s you send for transcription' : ''}.
          Finished conversions are kept in app storage on this device until you clear them.
        </footer>
      </main>

      {(counts.queued > 0 || counts.active > 0) && (
        <div className="sticky-bar">
          <div className="sticky-inner">
            <div className="summary">
              <b>{counts.active > 0 ? `${counts.active} converting` : `${counts.queued} ready`}</b>
              {counts.queuedEstimate > 0 && counts.active === 0 ? `≈${formatBytes(counts.queuedEstimate)} total` : `${effectiveConcurrency(settings)}× parallel`}
            </div>
            {counts.active > 0 && (
              <button className="btn" onClick={togglePauseAll}>
                {pausedAll ? <><Play size={18} /> Resume</> : <><Pause size={18} /> Pause</>}
              </button>
            )}
            <button className="btn primary" disabled={counts.queued === 0} onClick={convertAll}>
              <Zap size={18} /> Convert{counts.queued > 0 ? ` ${counts.queued}` : ''}
            </button>
          </div>
        </div>
      )}
    </>
  );
}
