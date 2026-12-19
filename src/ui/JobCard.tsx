import { memo } from 'react';
import {
  AlertCircle, CheckCircle2, Copy, Download, FileAudio, FileVideo, Pause,
  Play, RotateCcw, Share2, Trash2, X,
} from 'lucide-react';
import type { Job, Settings } from '../domain';
import { estimateOutputBytes } from '../domain';
import { formatBytes, formatDuration, formatEta } from '../format';

interface Props {
  job: Job;
  settings: Settings;
  onConvert: (id: string) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onRemove: (id: string) => void;
  onDownload: (job: Job) => void;
  onShare: (job: Job) => void;
}

const STATUS_LABEL: Record<Job['status'], string> = {
  probing: 'Reading…', queued: 'Queued', converting: 'Converting', paused: 'Paused',
  done: 'Done', error: 'Failed', cancelled: 'Cancelled',
};

export const JobCard = memo(function JobCard({ job, settings, onConvert, onCancel, onRetry, onRemove, onDownload, onShare }: Props) {
  const active = job.status === 'converting' || job.status === 'paused' || job.status === 'probing';
  const estimate = job.probe && job.probe.durationSec > 0
    ? estimateOutputBytes(settings, job.probe.durationSec) : null;
  const savedPct = job.status === 'done' && job.sizeBytes > 0
    ? Math.round((1 - job.outputBytes / job.sizeBytes) * 100) : null;
  const isVideoOut = job.outputName.endsWith('.mp4');

  return (
    <article className="card" aria-label={job.name}>
      <div className="row">
        <div className="thumb">{job.probe?.hasVideo && !job.probe.hasAudio ? <FileVideo size={22} /> : job.status === 'done' ? <CheckCircle2 size={22} /> : <FileAudio size={22} />}</div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="name">{job.name}</div>
          <div className="meta">
            {formatBytes(job.sizeBytes)}
            {job.probe && job.probe.durationSec > 0 ? ` · ${formatDuration(job.probe.durationSec)}` : ''}
            {job.probe?.width ? ` · ${job.probe.width}×${job.probe.height}` : ''}
            {job.status === 'done'
              ? <> → <b>{formatBytes(job.outputBytes)}</b>{savedPct !== null && savedPct > 0 ? <span className="saved"> · {savedPct}% smaller</span> : null}</>
              : estimate ? <> → ≈{formatBytes(estimate)}</> : null}
          </div>
          {job.settingsLabel && <div className="meta">{job.settingsLabel}{job.engine ? ` · ${job.engine}` : ''}</div>}
        </div>
        <span className={`status ${job.status}`}>{STATUS_LABEL[job.status]}</span>
      </div>

      {active && (
        <>
          <div className="bar" role="progressbar" aria-valuenow={Math.round(job.progress * 100)} aria-valuemin={0} aria-valuemax={100}>
            <div style={{ width: `${Math.round(job.progress * 100)}%` }} />
          </div>
          <div className="progress-line">
            <span>{Math.round(job.progress * 100)}%{job.speedX ? ` · ${job.speedX.toFixed(1)}× realtime` : ''}</span>
            <span>{job.status === 'paused' ? 'paused' : formatEta(job.etaSec)}</span>
          </div>
        </>
      )}

      {job.status === 'error' && job.error && (
        <div className="error-box"><AlertCircle size={16} style={{ verticalAlign: -3 }} /> {job.error}</div>
      )}

      {job.status === 'done' && job.outputUrl && (
        isVideoOut
          ? <video className="preview" src={job.outputUrl} controls playsInline preload="metadata" />
          : <audio src={job.outputUrl} controls preload="metadata" />
      )}

      {job.transcribing && <div className="transcript">Transcribing…</div>}
      {job.transcript && (
        <div className="transcript">
          {job.transcript}
          <div className="actions">
            <button className="btn ghost" onClick={() => void navigator.clipboard.writeText(job.transcript ?? '')}>
              <Copy size={16} /> Copy transcript
            </button>
          </div>
        </div>
      )}
      {job.transcriptError && <div className="error-box">{job.transcriptError}</div>}

      <div className="actions">
        {job.status === 'queued' && (
          <button className="btn primary" onClick={() => onConvert(job.id)}><Play size={18} /> Convert</button>
        )}
        {(job.status === 'error' || job.status === 'cancelled') && job.file && (
          <button className="btn primary" onClick={() => onRetry(job.id)}><RotateCcw size={18} /> Retry</button>
        )}
        {active && job.status !== 'probing' && (
          <button className="btn" onClick={() => onCancel(job.id)}><X size={18} /> Cancel</button>
        )}
        {job.status === 'done' && (
          <>
            <button className="btn primary" onClick={() => onDownload(job)}><Download size={18} /> Save</button>
            <button className="btn" onClick={() => onShare(job)}><Share2 size={18} /> Share</button>
          </>
        )}
        <button className="icon-btn" aria-label={`Remove ${job.name}`} onClick={() => onRemove(job.id)}>
          <Trash2 size={18} />
        </button>
      </div>
      {job.status === 'paused' && <span hidden><Pause size={1} /></span>}
    </article>
  );
});
