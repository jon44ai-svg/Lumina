import { Settings2 } from 'lucide-react';
import type { ChannelMode, Settings } from '../domain';
import { autoConcurrency } from '../domain';

interface Props {
  settings: Settings;
  onChange: (patch: Partial<Settings>) => void;
  apiKey: string;
  onApiKey: (key: string) => void;
  notify: boolean;
  onNotify: (on: boolean) => void;
}

export function SettingsPanel({ settings, onChange, apiKey, onApiKey, notify, onNotify }: Props) {
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = navigator.hardwareConcurrency || 4;
  const auto = autoConcurrency(cores, nav.deviceMemory);
  const custom = (patch: Partial<Settings>) => onChange({ ...patch, preset: 'custom' });

  return (
    <details className="panel">
      <summary><Settings2 size={18} /> Advanced</summary>

      <div className="field">
        <label>Audio bitrate <output>{settings.audioBitrateKbps} kbps</output></label>
        <input type="range" min={8} max={320} step={8} value={settings.audioBitrateKbps}
          onChange={(e) => custom({ audioBitrateKbps: Number(e.target.value) })} />
      </div>

      {settings.intent === 'video' && (
        <>
          <div className="field">
            <label>Video bitrate <output>{settings.videoBitrateKbps} kbps</output></label>
            <input type="range" min={200} max={8000} step={100} value={settings.videoBitrateKbps}
              onChange={(e) => onChange({ videoBitrateKbps: Number(e.target.value) })} />
          </div>
          <div className="grid2">
            <div className="field">
              <label>Max height</label>
              <select value={settings.videoMaxHeight} onChange={(e) => onChange({ videoMaxHeight: Number(e.target.value) })}>
                <option value={0}>Original</option><option value={1080}>1080p</option>
                <option value={720}>720p</option><option value={480}>480p</option><option value={360}>360p</option>
              </select>
            </div>
            <div className="field">
              <label>Frame rate</label>
              <select value={settings.videoFps} onChange={(e) => onChange({ videoFps: Number(e.target.value) })}>
                <option value={0}>Original</option><option value={30}>30 fps</option>
                <option value={24}>24 fps</option><option value={15}>15 fps</option>
              </select>
            </div>
          </div>
        </>
      )}

      <div className="grid2">
        <div className="field">
          <label>Sample rate</label>
          <select value={settings.sampleRateHz} onChange={(e) => custom({ sampleRateHz: Number(e.target.value) })}>
            <option value={0}>Auto (original)</option><option value={44100}>44.1 kHz</option>
            <option value={32000}>32 kHz</option><option value={22050}>22.05 kHz</option>
            <option value={16000}>16 kHz (speech)</option><option value={11025}>11.025 kHz</option>
          </select>
        </div>
        <div className="field">
          <label>Channels</label>
          <select value={settings.channels} onChange={(e) => custom({ channels: e.target.value as ChannelMode })}>
            <option value="auto">Auto</option><option value="mono">Mono</option><option value="stereo">Stereo</option>
          </select>
        </div>
      </div>

      <div className="field">
        <label>Parallel conversions
          <output>{settings.concurrency === 0 ? `Auto (${auto})` : settings.concurrency}</output>
        </label>
        <input type="range" min={0} max={8} step={1} value={settings.concurrency}
          onChange={(e) => onChange({ concurrency: Number(e.target.value) })} />
        <div className="hint" style={{ fontSize: 12, color: 'var(--muted)' }}>
          This device reports {cores} cores{nav.deviceMemory ? ` · ~${nav.deviceMemory} GB RAM` : ''}.
          Auto leaves a core for the UI and caps by memory. Video jobs use double weight (max 2 at once).
        </div>
      </div>

      <div className="switch-row">
        <div>
          <div>Notify when batch finishes</div>
          <div className="hint">Only while the app is open in the background</div>
        </div>
        <input type="checkbox" className="switch" checked={notify} onChange={(e) => onNotify(e.target.checked)} />
      </div>

      <div className="switch-row">
        <div>
          <div>Transcribe after converting</div>
          <div className="hint">Sends the MP3 to your endpoint with your key. Off = fully on-device.</div>
        </div>
        <input type="checkbox" className="switch" checked={settings.transcribe}
          onChange={(e) => onChange({ transcribe: e.target.checked })} />
      </div>
      {settings.transcribe && (
        <>
          <div className="field">
            <label>API key (kept in memory only, never saved)</label>
            <input type="password" value={apiKey} onChange={(e) => onApiKey(e.target.value)}
              placeholder="nvapi-…" autoComplete="off" />
          </div>
          <div className="field">
            <label>Transcription endpoint</label>
            <input type="text" value={settings.transcribeEndpoint}
              onChange={(e) => onChange({ transcribeEndpoint: e.target.value })} />
          </div>
        </>
      )}
    </details>
  );
}
