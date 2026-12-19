export type OutputIntent = 'mp3' | 'video';
export type JobStatus = 'probing' | 'queued' | 'converting' | 'paused' | 'done' | 'error' | 'cancelled';
export type PresetId = 'tiny' | 'speech' | 'standard' | 'high' | 'custom';
export type ChannelMode = 'auto' | 'mono' | 'stereo';

export interface Settings {
  intent: OutputIntent;
  preset: PresetId;
  audioBitrateKbps: number;
  sampleRateHz: number; // 0 = auto
  channels: ChannelMode;
  videoBitrateKbps: number;
  videoMaxHeight: number; // 0 = original
  videoFps: number; // 0 = original
  concurrency: number; // 0 = auto
  transcribe: boolean;
  transcribeEndpoint: string;
}

export interface ProbeInfo {
  durationSec: number;
  hasAudio: boolean;
  hasVideo: boolean;
  audioCodec: string;
  sampleRateHz: number;
  channelCount: number;
  width: number;
  height: number;
}

export interface Job {
  id: string;
  file: File | null; // null for restored outputs
  name: string;
  sizeBytes: number;
  status: JobStatus;
  progress: number; // 0..1
  etaSec: number | null;
  speedX: number | null; // x realtime
  probe: ProbeInfo | null;
  outputBlob: Blob | null;
  outputUrl: string | null;
  outputName: string;
  outputBytes: number;
  error: string | null;
  engine: string | null;
  settingsLabel: string | null;
  transcript: string | null;
  transcribing: boolean;
  transcriptError: string | null;
  startedAtMs: number | null;
  finishedAtMs: number | null;
}

export const PRESETS: Record<Exclude<PresetId, 'custom'>, { label: string; hint: string; bitrateKbps: number; sampleRateHz: number; channels: ChannelMode }> = {
  tiny: { label: 'Tiny', hint: 'voice notes', bitrateKbps: 16, sampleRateHz: 22050, channels: 'mono' },
  speech: { label: 'Speech', hint: 'podcasts', bitrateKbps: 32, sampleRateHz: 22050, channels: 'mono' },
  standard: { label: 'Standard', hint: 'balanced', bitrateKbps: 64, sampleRateHz: 0, channels: 'auto' },
  high: { label: 'High', hint: 'music', bitrateKbps: 128, sampleRateHz: 44100, channels: 'stereo' },
};

export const DEFAULT_SETTINGS: Settings = {
  intent: 'mp3', preset: 'standard', audioBitrateKbps: 64, sampleRateHz: 0, channels: 'auto',
  videoBitrateKbps: 800, videoMaxHeight: 720, videoFps: 0, concurrency: 0,
  transcribe: false, transcribeEndpoint: 'https://integrate.api.nvidia.com/v1/audio/transcriptions',
};

export function estimateOutputBytes(settings: Settings, durationSec: number): number {
  const kbps = settings.intent === 'video'
    ? settings.videoBitrateKbps + settings.audioBitrateKbps
    : settings.audioBitrateKbps;
  return Math.round((kbps * 1000 * durationSec) / 8);
}

export function outputNameFor(inputName: string, settings: Settings): string {
  const base = inputName.replace(/\.[^.]+$/, '') || inputName;
  return settings.intent === 'video'
    ? `${base}_small_${settings.videoBitrateKbps}kbps.mp4`
    : `${base}_${settings.audioBitrateKbps}kbps.mp3`;
}

export function settingsLabel(settings: Settings): string {
  return settings.intent === 'video'
    ? `MP4 · ${settings.videoBitrateKbps}kbps${settings.videoMaxHeight ? ` · ≤${settings.videoMaxHeight}p` : ''}`
    : `MP3 · ${settings.audioBitrateKbps}kbps${settings.channels !== 'auto' ? ` · ${settings.channels}` : ''}${settings.sampleRateHz ? ` · ${settings.sampleRateHz / 1000}kHz` : ''}`;
}

/** Auto concurrency: leave a core for UI/OS, cap by RAM. Audio encode is the CPU hog. */
export function autoConcurrency(cores: number, deviceMemoryGb: number | undefined): number {
  const byCores = Math.max(1, cores - 1);
  const byMemory = deviceMemoryGb === undefined ? 4 : deviceMemoryGb <= 2 ? 2 : deviceMemoryGb <= 4 ? 3 : 4;
  return Math.max(1, Math.min(byCores, byMemory, 4));
}

export function effectiveConcurrency(settings: Settings): number {
  if (settings.concurrency > 0) return settings.concurrency;
  const nav = navigator as Navigator & { deviceMemory?: number };
  return autoConcurrency(navigator.hardwareConcurrency || 4, nav.deviceMemory);
}
