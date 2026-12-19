import {
  ALL_FORMATS, BlobSource, BufferTarget, Conversion, Input, Mp3OutputFormat,
  Mp4OutputFormat, Output, Quality, StreamTarget, canEncodeAudio,
} from 'mediabunny';
import { registerMp3Encoder } from '@mediabunny/mp3-encoder';
import type { ProbeInfo, Settings } from '../domain';
import type { JobControl } from './control';
import { openOutputWritable, deleteStoredOutput } from './storage';

let mp3EncoderReady: Promise<void> | null = null;
function ensureMp3Encoder(): Promise<void> {
  mp3EncoderReady ??= (async () => {
    if (!(await canEncodeAudio('mp3').catch(() => false))) registerMp3Encoder();
  })();
  return mp3EncoderReady;
}

export async function probeFile(file: File): Promise<ProbeInfo> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const [audio, video, metaDuration] = await Promise.all([
      input.getPrimaryAudioTrack().catch(() => null),
      input.getPrimaryVideoTrack().catch(() => null),
      input.getDurationFromMetadata().catch(() => null),
    ]);
    const durationSec = metaDuration ?? (await input.computeDuration().catch(() => 0));
    return {
      durationSec,
      hasAudio: audio !== null,
      hasVideo: video !== null,
      audioCodec: audio ? String((await audio.getCodec().catch(() => null)) ?? '') : '',
      sampleRateHz: audio ? await audio.getSampleRate().catch(() => 0) : 0,
      channelCount: audio ? await audio.getNumberOfChannels().catch(() => 0) : 0,
      width: video ? await video.getCodedWidth().catch(() => 0) : 0,
      height: video ? await video.getCodedHeight().catch(() => 0) : 0,
    };
  } finally {
    input.dispose();
  }
}

export interface ConvertResult { blob: Blob; engine: string; streamedToDisk: boolean }
export class UnsupportedError extends Error {}

export async function convertWithMediabunny(
  jobId: string,
  file: File,
  settings: Settings,
  control: JobControl,
  onProgress: (fraction: number, processedSec: number) => void,
): Promise<ConvertResult> {
  if (settings.intent === 'mp3') await ensureMp3Encoder();
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const opened = await openOutputWritable(jobId);
  const bufferTarget = opened ? null : new BufferTarget();
  const outputFormat = settings.intent === 'mp3' ? new Mp3OutputFormat() : new Mp4OutputFormat();
  const output = new Output({
    format: outputFormat,
    target: opened ? new StreamTarget(opened.writable, { chunked: true }) : bufferTarget!,
  });

  const audioOptions = {
    codec: settings.intent === 'mp3' ? ('mp3' as const) : ('aac' as const),
    quality: new Quality({ bitrate: settings.audioBitrateKbps * 1000 }),
    forceTranscode: true,
    ...(settings.sampleRateHz > 0 ? { sampleRate: settings.sampleRateHz } : {}),
    ...(settings.channels !== 'auto' ? { numberOfChannels: settings.channels === 'mono' ? 1 : 2 } : {}),
  };
  const conversion = await Conversion.init({
    input,
    output,
    tracks: 'primary',
    showWarnings: false,
    copy: false,
    video: settings.intent === 'mp3'
      ? { discard: true }
      : {
          codec: 'avc' as const,
          quality: new Quality({ bitrate: settings.videoBitrateKbps * 1000 }),
          forceTranscode: true,
          ...(settings.videoMaxHeight > 0 ? { height: settings.videoMaxHeight } : {}),
          ...(settings.videoFps > 0 ? { frameRate: settings.videoFps } : {}),
        },
    audio: audioOptions,
  }).catch((err: unknown) => {
    throw new UnsupportedError(err instanceof Error ? err.message : 'Could not read this file');
  });

  if (!conversion.isValid) {
    const reasons = conversion.discardedTracks.map((d) => d.reason).join(', ');
    input.dispose();
    if (opened) { await opened.writable.abort().catch(() => undefined); await deleteStoredOutput(jobId); }
    throw new UnsupportedError(
      settings.intent === 'video'
        ? `This browser cannot transcode that video track (${reasons || 'unsupported codec'}). Try MP3 mode, or Chrome/Edge.`
        : `No decodable audio track found (${reasons || 'unsupported codec'}).`,
    );
  }

  conversion.onProgress = (fraction, processedSec) => onProgress(fraction, processedSec);
  control.onCancel(() => { void conversion.cancel().catch(() => undefined); });

  try {
    // execute() suspends when pauseSignal fires; loop until done/cancelled.
    const stateOf = (): string => conversion.state;
    while (stateOf() !== 'done') {
      if (control.cancelled) throw new DOMException('Cancelled', 'AbortError');
      await control.waitWhilePaused();
      await conversion.execute({ pauseSignal: control.newPauseSignal() });
      if (stateOf() !== 'done' && !control.paused && !control.cancelled) break;
    }
    if (control.cancelled) throw new DOMException('Cancelled', 'AbortError');
  } catch (err) {
    if (opened) await deleteStoredOutput(jobId);
    throw err;
  } finally {
    input.dispose();
  }

  if (opened) {
    const blob = await opened.finish();
    return { blob, engine: settings.intent === 'mp3' ? 'WebCodecs + WASM LAME' : 'WebCodecs H.264/AAC', streamedToDisk: true };
  }
  const buffer = bufferTarget?.buffer;
  if (!buffer) throw new Error('Conversion produced no output');
  return {
    blob: new Blob([buffer], { type: settings.intent === 'mp3' ? 'audio/mpeg' : 'video/mp4' }),
    engine: settings.intent === 'mp3' ? 'WebCodecs + WASM LAME' : 'WebCodecs H.264/AAC',
    streamedToDisk: false,
  };
}
