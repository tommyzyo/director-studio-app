import { useState } from 'react';
import {
  CheckSquare,
  Clapperboard,
  Cloud,
  Film,
  MessageSquarePlus,
  Play,
  Send,
  Sparkles,
  Square,
  Video,
} from 'lucide-react';
import type { HostCapabilities, TimelineData } from '../types';
import { useI18n } from '../lib/i18n';

interface TimelineReviewViewProps {
  data: TimelineData | null;
  capabilities: HostCapabilities;
  onAction: (action: string, payload?: Record<string, unknown>) => Promise<void>;
  onOpenResource: (target: { id?: string; url?: string; localPath?: string; label?: string }) => Promise<void>;
  onSendAgentMessage: (text: string) => Promise<void>;
}

function shotTone(status: string): 'ok' | 'warn' | 'err' | 'info' | 'lime' | undefined {
  if (status === 'approved') return 'ok';
  if (status === 'upscaled' || status === 'generated') return 'lime';
  if (status === 'generating') return 'info';
  if (status === 'needs_revision') return 'warn';
  return undefined;
}

export function TimelineReviewView({
  data,
  capabilities,
  onAction,
  onOpenResource,
  onSendAgentMessage,
}: TimelineReviewViewProps) {
  const { t } = useI18n();
  const [noteText, setNoteText] = useState('');
  const [noteShotId, setNoteShotId] = useState<string>('');
  const [noteSeverity, setNoteSeverity] = useState<'note' | 'warn' | 'blocker'>('warn');

  const projects = data?.projects ?? [];
  const activeProjectId = data?.activeProjectId ?? '';
  const shots = data?.shots ?? [];
  const supervision = data?.supervision ?? [];
  const vlog = data?.vlog;

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteText.trim()) return;
    await onAction('film_supervision_mutate', {
      op: 'add',
      projectId: activeProjectId,
      shotId: noteShotId || undefined,
      severity: noteSeverity,
      text: noteText.trim(),
    });
    setNoteText('');
  };

  const buildRevisionPrompt = () => {
    const openNotes = supervision.filter((n) => !n.resolved);
    const revShots = shots.filter((s) => s.status === 'needs_revision');
    const summaryParts = [
      `[Timeline Revision Request] Project=${activeProjectId}`,
      revShots.length
        ? `Shots needing revision: ${revShots.map((s) => `Shot #${s.index} (${s.title})`).join(', ')}`
        : '',
      openNotes.length
        ? `Open Co-Director notes:\n${openNotes.map((n) => `- [${n.severity}] ${n.shotId ? `${n.shotId}: ` : ''}${n.text}`).join('\n')}`
        : 'Please review the current storyboard shots and propose targeted patch fixes.',
    ].filter(Boolean);
    return summaryParts.join('\n');
  };

  return (
    <div className="ds-stack">
      {/* Header & Project Switcher */}
      <section className="ds-card ds-between">
        <div className="ds-row">
          <Film size={16} aria-hidden="true" />
          <label htmlFor="timeline-project" className="ds-label">{t('当前项目', 'Project')}:</label>
          <select
            id="timeline-project"
            className="ds-select"
            style={{ width: 'auto', minWidth: 210 }}
            value={activeProjectId}
            onChange={(e) => onAction('list', { projectId: e.target.value })}
          >
            {projects.map((proj) => (
              <option key={proj.id} value={proj.id}>
                {proj.title} ({proj.mode.toUpperCase()})
              </option>
            ))}
          </select>
          {vlog && (
            <span className="ds-badge" data-tone="info">
              Vlog {vlog.segmentsCount} segs · {vlog.audioLufs ?? -16} LUFS
            </span>
          )}
        </div>

        <div className="ds-row">
          <button
            type="button"
            className="ds-btn ds-btn-lime"
            style={{ minBlockSize: 32 }}
            onClick={() => onAction('film_render', { projectId: activeProjectId })}
          >
            <Clapperboard size={13} aria-hidden="true" />
            <span>{t('合成最终成片 Render', 'Render Final Cut')}</span>
          </button>

          {capabilities.message && (
            <button
              type="button"
              className="ds-btn"
              onClick={() => onSendAgentMessage(buildRevisionPrompt())}
            >
              <Send size={13} aria-hidden="true" />
              <span>{t('发送返修指令给 Agent', 'Send Revision to Agent')}</span>
            </button>
          )}
        </div>
      </section>

      {/* Storyboard Shots Strip */}
      <section className="ds-card ds-stack">
        <div className="ds-card-header">
          <div className="ds-stack" style={{ gap: 2 }}>
            <h2 className="ds-card-title">{t('OBVPM / Film / Vlog 分镜时间线与成片质检', 'OBVPM / Film / Vlog Storyboard & QC')}</h2>
            <span className="ds-muted" style={{ fontSize: 11.5 }}>
              {t('MiniMax-H3 OBVPM 时间轴（Hybrid B25-49 .mctx/.cond 非线性续写 + 3D Latent 联合超分）', 'MiniMax-H3 OBVPM Timeline (Hybrid B25-49 .mctx/.cond + 3D Latent Upscale)')}
            </span>
          </div>
          <span className="ds-badge">{shots.length} {t('镜头', 'Shots')}</span>
        </div>

        <div className="ds-grid-cards">
          {shots.map((shot) => {
            const isDrive =
              shot.storageLocation === 'google_drive' || Boolean(shot.openUrl?.includes('drive.google.com'));
            const canPlay = Boolean(shot.openUrl || (shot.clipUrl && !shot.clipUrl.startsWith('data:')) || shot.clipPath);
            const openShot = () => {
              if (!canPlay) return;
              void onOpenResource({
                id: shot.id,
                url: shot.openUrl || (!shot.clipUrl?.startsWith('data:') ? shot.clipUrl : undefined),
                localPath: shot.clipPath,
                label: `#${shot.index} ${shot.title}`,
              });
            };
            return (
              <article key={shot.id} className="ds-subcard ds-stack" style={{ gap: 8 }}>
                <div
                  className="ds-thumb"
                  role={canPlay ? 'button' : undefined}
                  tabIndex={canPlay ? 0 : undefined}
                  title={
                    isDrive
                      ? t('点击在 Google Drive 在线播放云端镜头', 'Click to play shot in Google Drive')
                      : canPlay
                        ? t('点击播放本地镜头原片', 'Click to play local shot')
                        : undefined
                  }
                  style={{ cursor: canPlay ? 'pointer' : undefined, position: 'relative' }}
                  onClick={openShot}
                  onKeyDown={(e) => {
                    if ((e.key === 'Enter' || e.key === ' ') && canPlay) {
                      e.preventDefault();
                      openShot();
                    }
                  }}
                >
                  {shot.previewUrl ? (
                    <img src={shot.previewUrl} alt={`Shot ${shot.index} ${shot.title}`} />
                  ) : (
                    <Video size={22} aria-hidden="true" />
                  )}
                </div>

                <div className="ds-between">
                  <span className="ds-mono" style={{ fontWeight: 700 }}>
                    #{shot.index} {shot.title}
                  </span>
                  <div className="ds-row" style={{ gap: 4 }}>
                    {isDrive && (
                      <span className="ds-badge" data-tone="info" title={shot.drivePath || 'Google Drive'}>
                        <Cloud size={11} aria-hidden="true" style={{ marginRight: 2 }} />
                        Drive
                      </span>
                    )}
                    <span className="ds-badge" data-tone={shotTone(shot.status)}>
                      {shot.status.toUpperCase()}
                    </span>
                  </div>
                </div>

                <div className="ds-row">
                  <span className="ds-badge">{shot.durationSec}s</span>
                  <span className="ds-badge">{shot.mode.toUpperCase()}</span>
                  {typeof shot.score === 'number' && (
                    <span className="ds-badge" data-tone={shot.score >= 88 ? 'ok' : 'warn'}>
                      QC {shot.score}
                    </span>
                  )}
                </div>

                {shot.camera && <div className="ds-muted ds-mono" style={{ fontSize: 11 }}>{shot.camera}</div>}
                {shot.prompt && <div style={{ fontSize: 12, color: 'var(--text-2)' }}>{shot.prompt}</div>}
                {shot.dialogue && (
                  <div className="ds-pre" style={{ maxHeight: 54 }}>
                    "{shot.dialogue}"
                  </div>
                )}

                <div className="ds-row">
                  {canPlay && (
                    <button
                      type="button"
                      className="ds-btn ds-btn-lime"
                      style={{ minBlockSize: 30 }}
                      onClick={openShot}
                    >
                      <Play size={13} aria-hidden="true" />
                      <span>{isDrive ? t('Drive 播放', 'Play Drive') : t('播放原片', 'Play Clip')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="ds-btn"
                    onClick={() => onAction('film_generate_clip', { projectId: activeProjectId, shotId: shot.id })}
                  >
                    <Sparkles size={13} aria-hidden="true" />
                    <span>{t('生成片段', 'Generate Clip')}</span>
                  </button>
                  <button
                    type="button"
                    className="ds-btn"
                    onClick={() => onAction('film_upscale', { projectId: activeProjectId, shotId: shot.id })}
                  >
                    <span>{t('2K 精修', 'Upscale 2K')}</span>
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Co-Director Supervision */}
      <section className="ds-card ds-stack">
        <div className="ds-card-header">
          <h2 className="ds-card-title">{t('联合导演审片意见 (Co-Director Supervision)', 'Co-Director Supervision Notes')}</h2>
          <span className="ds-badge">
            {supervision.filter((n) => !n.resolved).length} {t('待处理', 'Open')}
          </span>
        </div>

        <form onSubmit={handleAddNote} className="ds-row">
          <select
            aria-label={t('关联镜头', 'Target shot')}
            className="ds-select"
            style={{ width: 'auto' }}
            value={noteShotId}
            onChange={(e) => setNoteShotId(e.target.value)}
          >
            <option value="">{t('全片意见', 'Global')}</option>
            {shots.map((s) => (
              <option key={s.id} value={s.id}>
                #{s.index} {s.title}
              </option>
            ))}
          </select>

          <select
            aria-label={t('严重程度', 'Severity')}
            className="ds-select"
            style={{ width: 'auto' }}
            value={noteSeverity}
            onChange={(e) => setNoteSeverity(e.target.value as 'note' | 'warn' | 'blocker')}
          >
            <option value="note">Note</option>
            <option value="warn">Warn</option>
            <option value="blocker">Blocker</option>
          </select>

          <label htmlFor="sup-note-input" className="visually-hidden">{t('审片意见内容', 'Supervision note text')}</label>
          <input
            id="sup-note-input"
            className="ds-input"
            style={{ flex: 1, minWidth: 180 }}
            value={noteText}
            onChange={(e) => setNoteText(e.target.value)}
            placeholder={t('输入服装连续性、轴线或音画返修意见...', 'Add wardrobe continuity, framing, or audio note...')}
          />

          <button type="submit" className="ds-btn ds-btn-lime" style={{ minBlockSize: 34 }} disabled={!noteText.trim()}>
            <MessageSquarePlus size={13} aria-hidden="true" />
            <span>{t('添加意见', 'Add Note')}</span>
          </button>
        </form>

        <div className="ds-stack">
          {supervision.map((note) => (
            <div key={note.id} className="ds-subcard ds-between">
              <div className="ds-stack" style={{ gap: 4 }}>
                <div className="ds-row">
                  <span
                    className="ds-badge"
                    data-tone={note.severity === 'blocker' ? 'err' : note.severity === 'warn' ? 'warn' : 'info'}
                  >
                    {note.severity.toUpperCase()}
                  </span>
                  {note.shotId && <span className="ds-badge">{note.shotId}</span>}
                  <span className="ds-muted ds-mono" style={{ fontSize: 11 }}>{note.author}</span>
                </div>
                <span style={{ textDecoration: note.resolved ? 'line-through' : 'none', opacity: note.resolved ? 0.65 : 1 }}>
                  {note.text}
                </span>
              </div>

              <button
                type="button"
                className="ds-btn"
                onClick={() => onAction('film_supervision_mutate', { op: 'toggle_resolve', noteId: note.id })}
              >
                {note.resolved ? <CheckSquare size={13} /> : <Square size={13} />}
                <span>{note.resolved ? t('已解决', 'Resolved') : t('标记解决', 'Resolve')}</span>
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
