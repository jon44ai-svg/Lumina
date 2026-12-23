import { Settings2 } from 'lucide-react';
import type { ChannelMode, Settings } from '../domain';
import { autoConcurrency } from '../domain';
import { Picker } from './Picker';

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
              <Picker label="Max height" value={settings.videoMaxHeight}
                onChange={(videoMaxHeight) => onChange({ videoMaxHeight })}
                options={[
                  { value: 0, label: 'Original' }, { value: 1080, label: '1080p' },
                  { value: 720, label: '720p' }, { value: 480, label: '480p' },
                  { value: 360, label: '360p' },
                ]} />
            </div>
            <div className="field">
              <label>Frame rate</label>
              <Picker label="Frame rate" value={settings.videoFps}
                onChange={(videoFps) => onChange({ videoFps })}
                options={[
                  { value: 0, label: 'Original' }, { value: 30, label: '30 fps' },
                  { value: 24, label: '24 fps' }, { value: 15, label: '15 fps' },
                ]} />
            </div>
          </div>
        </>
      )}

      <div className="grid2">
        <div className="field">
          <label>Sample rate</label>
          <Picker label="Sample rate" value={settings.sampleRateHz}
            onChange={(sampleRateHz) => custom({ sampleRateHz })}
            options={[
              { value: 0, label: 'Auto (original)' }, { value: 44100, label: '44.1 kHz' },
              { value: 32000, label: '32 kHz' }, { value: 22050, label: '22.05 kHz' },
              { value: 16000, label: '16 kHz (speech)' }, { value: 11025, label: '11.025 kHz' },
            ]} />
        </div>
        <div className="field">
          <label>Channels</label>
          <Picker<ChannelMode> label="Channels" value={settings.channels}
            onChange={(channels) => custom({ channels })}
            options={[
              { value: 'auto', label: 'Auto' }, { value: 'mono', label: 'Mono' },
              { value: 'stereo', label: 'Stereo' },
            ]} />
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
