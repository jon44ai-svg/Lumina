import type { Settings } from '../domain';
import type { JobControl } from './control';

/**
 * Legacy path for browsers without usable WebCodecs audio decode.
 * Persistent worker pool (bundled lamejs, no CDN), channel buffers are
 * transferred (zero-copy) instead of structured-cloned. Whole-file PCM is
 * unavoidable here, so the scheduler runs these jobs exclusively.
 */
interface PooledWorker { worker: Worker; busy: boolean }
const pool: PooledWorker[] = [];

function checkoutWorker(): PooledWorker {
  const idle = pool.find((p) => !p.busy);
  if (idle) { idle.busy = true; return idle; }
  const created: PooledWorker = {
    worker: new Worker(new URL('./encode.worker.ts', import.meta.url), { type: 'module' }),
    busy: true,
  };
  pool.push(created);
  return created;
}

export async function convertWithFallback(
  file: File,
  settings: Settings,
  control: JobControl,
  onProgress: (fraction: number) => void,
): Promise<Blob> {
  const targetRate = settings.sampleRateHz > 0 ? settings.sampleRateHz : 44100;
  const targetChannels = settings.channels === 'mono' ? 1 : 2;
  onProgress(0.02);
  const arrayBuffer = await file.arrayBuffer();
  if (control.cancelled) throw new DOMException('Cancelled', 'AbortError');
  // OfflineAudioContext.decodeAudioData resamples to the context rate.
  const ctx = new OfflineAudioContext(targetChannels, 1, targetRate);
  let decoded: AudioBuffer;
  try {
    decoded = await ctx.decodeAudioData(arrayBuffer);
  } catch {
    throw new Error('This browser could not decode the audio track. Try Chrome/Edge, or a file with AAC/MP3 audio.');
  }
  onProgress(0.25);
  const left = decoded.getChannelData(0).slice();
  const right = targetChannels === 2 && decoded.numberOfChannels > 1 ? decoded.getChannelData(1).slice() : null;

  const pooled = checkoutWorker();
  const id = crypto.randomUUID();
  try {
    return await new Promise<Blob>((resolve, reject) => {
      const watchdog = setTimeout(() => reject(new Error('Encoder timed out')), 30 * 60 * 1000);
      control.onCancel(() => pooled.worker.postMessage({ type: 'cancel', id }));
      pooled.worker.onmessage = (event: MessageEvent<{ type: string; fraction?: number; blob?: Blob; message?: string }>) => {
        const msg = event.data;
        if (msg.type === 'progress') onProgress(0.25 + 0.75 * (msg.fraction ?? 0));
        else if (msg.type === 'done' && msg.blob) { clearTimeout(watchdog); resolve(msg.blob); }
        else if (msg.type === 'cancelled') { clearTimeout(watchdog); reject(new DOMException('Cancelled', 'AbortError')); }
        else if (msg.type === 'error') { clearTimeout(watchdog); reject(new Error(msg.message ?? 'Encoder failed')); }
      };
      pooled.worker.onerror = () => { clearTimeout(watchdog); reject(new Error('Encoder worker crashed')); };
      const transfer: Transferable[] = [left.buffer];
      if (right) transfer.push(right.buffer);
      pooled.worker.postMessage(
        { type: 'encode', id, left, right, sampleRateHz: decoded.sampleRate, bitrateKbps: settings.audioBitrateKbps },
        transfer,
      );
    });
  } finally {
    pooled.busy = false;
    pooled.worker.onmessage = null;
    pooled.worker.onerror = null;
  }
}
