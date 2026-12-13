import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  Flame,
  FolderSync,
  HardDrive,
  HeartPulse,
  KeyRound,
  Play,
  Plus,
  Power,
  RefreshCw,
  Rocket,
  Server,
  Snowflake,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import type { ColabRace, ComputeData, OverviewData } from '../types';
import { useI18n } from '../lib/i18n';
import { ColdStartCapsuleCard } from './ColdStartCapsuleCard';

const GPU_CHOICES = ['G4 96G', 'H100 80G', 'A100 80G', 'A100 40G', 'L4 24G', 'T4 16G'] as const;

interface ComputeViewProps {
  overview: OverviewData | null;
  compute: ComputeData | null;
  busyAction: string | null;
  onAction: (action: string, payload?: Record<string, unknown>) => Promise<Record<string, unknown> | void>;
  onOpenUrl: (url: string) => void;
  onNavigateSettings?: () => void;
}

function MeterBar({
  label,
  used,
  total,
  unit = 'GB',
}: {
  label: string;
  used: number;
  total: number;
  unit?: string;
}) {
  const safeTotal = Math.max(total, 0.1);
  const pct = Math.min(100, Math.max(0, Math.round((used / safeTotal) * 100)));
  const tone = pct > 88 ? 'err' : pct > 70 ? 'warn' : undefined;
  return (
    <div className="ds-meter-wrap">
      <div className="ds-meter-label">
        <span>{label}</span>
        <span>
          {used.toFixed(1)} / {total.toFixed(1)} {unit} ({pct}%)
        </span>
      </div>
      <div
        className="ds-meter-track"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div className="ds-meter-fill" data-tone={tone} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function formatDurationClock(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function laneTone(state: string): 'ok' | 'warn' | 'err' | 'info' | 'lime' | undefined {
  if (state === 'won') return 'ok';
  if (state === 'allocating') return 'lime';
  if (state === 'probing') return 'info';
  if (state === 'retrying') return 'warn';
  if (state === 'blocked') return 'err';
  return undefined;
}

function laneLabel(state: string, t: (zh: string, en: string) => string): string {
  if (state === 'won') return t('已命中', 'WON');
  if (state === 'allocating') return t('申请 VM 中', 'ALLOCATING');
  if (state === 'probing') return t('握手中', 'PROBING');
  if (state === 'retrying') return t('排队重冲', 'RETRYING');
  if (state === 'blocked') return t('受限', 'BLOCKED');
  return state.toUpperCase();
}

function LiveRacesSection({
  races,
  busyAction,
  onAction,
  t,
}: {
  races: ColabRace[];
  busyAction: string | null;
  onAction: (action: string, payload?: Record<string, unknown>) => Promise<Record<string, unknown> | void>;
  t: (zh: string, en: string) => string;
}) {
  const hasLiveActivity = races.some(
    (r) =>
      r.status === 'racing' ||
      r.postBootStage === 'mounting_drive' ||
      r.postBootStage === 'booting_comfy',
  );
  const hasFinishedRaces = races.some((r) => r.status !== 'racing');
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!hasLiveActivity) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => window.clearInterval(id);
  }, [hasLiveActivity]);

  return (
    <section className="ds-card ds-stack">
      <div className="ds-card-header">
        <div className="ds-row" style={{ gap: 8 }}>
          <h2 className="ds-card-title">{t('实时抢卡任务', 'Live & Recent Races')}</h2>
          <span className="ds-badge">{races.length}</span>
          {hasLiveActivity && (
            <span className="ds-badge" data-tone="lime">
              <Activity size={11} aria-hidden="true" style={{ marginRight: 3 }} />
              {t('LIVE · 1.5s 实时遥测', 'LIVE · 1.5s Telemetry')}
            </span>
          )}
        </div>

        {hasFinishedRaces && (
          <button
            type="button"
            className="ds-btn ds-btn-ghost"
            disabled={busyAction === 'race_dismiss'}
            onClick={() => void onAction('race_dismiss')}
          >
            <Trash2 size={12} aria-hidden="true" />
            <span>{t('清除已结束记录', 'Clear Finished')}</span>
          </button>
        )}
      </div>

      {!races.length ? (
        <p className="ds-muted">{t('暂无抢卡任务，点击上方「启动并发抢卡」开始。', 'No active races yet.')}</p>
      ) : (
        <div className="ds-stack">
          {races.map((race) => {
            const isBootingPostWin =
              race.status === 'won' &&
              (race.postBootStage === 'mounting_drive' || race.postBootStage === 'booting_comfy');
            const isLive = race.status === 'racing' || isBootingPostWin;
            const tone =
              race.status === 'won'
                ? isBootingPostWin
                  ? 'info'
                  : 'ok'
                : race.status === 'racing'
                  ? 'lime'
                  : race.status === 'failed'
                    ? 'err'
                    : 'warn';

            const startMs = Date.parse(race.startedAt);
            const endMs =
              race.status !== 'racing' && race.finishedAt
                ? Date.parse(race.finishedAt)
                : nowMs;
            const liveElapsedSec = Number.isFinite(startMs) && Number.isFinite(endMs)
              ? Math.max(race.status === 'racing' ? 0 : race.elapsedSec, Math.floor((endMs - startMs) / 1000))
              : race.elapsedSec;
            const budgetSec = race.maxDurationSec || 300;
            const progressPct =
              race.status === 'won'
                ? isBootingPostWin
                  ? race.postBootStage === 'booting_comfy'
                    ? 82
                    : 60
                  : 100
                : Math.min(99, Math.max(4, Math.round((liveElapsedSec / budgetSec) * 100)));

            return (
              <div
                key={race.id}
                className="ds-subcard ds-stack"
                style={{
                  gap: 8,
                  borderColor: isLive ? 'var(--accent, #d2ff00)' : undefined,
                }}
              >
                <div className="ds-between">
                  <div className="ds-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <span className="ds-mono" style={{ fontWeight: 700 }}>{race.id}</span>
                    <span className="ds-badge" data-tone={tone}>
                      {isBootingPostWin
                        ? race.postBootStage === 'mounting_drive'
                          ? t('挂载 DRIVE 中', 'MOUNTING DRIVE')
                          : t('冷启动 COMFY 中', 'BOOTING COMFY')
                        : race.status.toUpperCase()}
                    </span>
                    <span className="ds-badge">{race.gpus.join(' / ')} ×{race.targetCount}</span>
                    {race.account && <span className="ds-badge">{race.account}</span>}
                    <span className="ds-badge ds-mono" data-tone={isLive ? 'lime' : undefined}>
                      {t('尝试', 'Attempts')}: {race.attempts}
                    </span>
                    <span className="ds-badge ds-mono" data-tone={isLive ? 'info' : undefined}>
                      {race.status === 'racing'
                        ? `${formatDurationClock(liveElapsedSec)} / ${formatDurationClock(budgetSec)}`
                        : `${liveElapsedSec}s`}
                    </span>
                  </div>

                  <div className="ds-row" style={{ gap: 6 }}>
                    {race.status === 'racing' ? (
                      <button
                        type="button"
                        className="ds-btn ds-btn-danger"
                        disabled={busyAction === `race_stop:${race.id}`}
                        onClick={() => void onAction('race_stop', { raceId: race.id })}
                      >
                        <Square size={12} aria-hidden="true" />
                        <span>{t('停止抢卡', 'Stop Race')}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="ds-btn ds-btn-ghost ds-btn-icon"
                        title={t('移除此条记录', 'Dismiss race record')}
                        onClick={() => void onAction('race_dismiss', { raceId: race.id })}
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                {isLive && (
                  <div
                    className="ds-meter-track"
                    role="progressbar"
                    aria-valuenow={progressPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={t('抢卡与启动进度', 'Race & boot progress')}
                    style={{ height: 5 }}
                  >
                    <div
                      className="ds-meter-fill"
                      data-tone={isBootingPostWin ? undefined : undefined}
                      style={{ width: `${progressPct}%`, transition: 'width 0.6s ease' }}
                    />
                  </div>
                )}

                <div className="ds-muted" style={{ fontSize: 12 }}>
                  {race.message || t('竞速轮询中...', 'Polling Colab allocator...')}
                </div>

                {race.lanes && race.lanes.length > 0 && (isLive || race.status === 'failed') && (
                  <div className="ds-stack" style={{ gap: 4 }}>
                    {race.lanes.map((lane) => (
                      <div
                        key={lane.key}
                        className="ds-between"
                        style={{
                          fontSize: 11.5,
                          padding: '4px 8px',
                          borderRadius: 6,
                          background: 'var(--surface-2, rgba(255,255,255,0.03))',
                        }}
                      >
                        <div className="ds-row" style={{ gap: 6, minWidth: 0 }}>
                          <span className="ds-badge" data-tone={laneTone(lane.state)}>
                            {laneLabel(lane.state, t)}
                          </span>
                          <span className="ds-mono" style={{ fontWeight: 600 }}>{lane.account}</span>
                          <span className="ds-muted">· {lane.gpu}</span>
                          <span className="ds-muted" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {lane.detail}
                          </span>
                        </div>
                        <span className="ds-mono ds-muted" style={{ flexShrink: 0 }}>
                          #{lane.attempts}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function ComputeView({
  overview,
  compute,
  busyAction,
  onAction,
  onOpenUrl,
  onNavigateSettings,
}: ComputeViewProps) {
  const { t } = useI18n();
  const [selectedGpus, setSelectedGpus] = useState<string[]>(['G4 96G', 'H100 80G']);
  const [targetCount, setTargetCount] = useState<number>(1);
  const [selectedAccount, setSelectedAccount] = useState<string>('auto');
  const [autoMountComfy, setAutoMountComfy] = useState<boolean>(true);

  // Built-in Google Colab OAuth / Import Native Modal Dialog
  const oauthDialogRef = useRef<HTMLDialogElement | null>(null);
  const [authTab, setAuthTab] = useState<'oauth' | 'json'>('oauth');
  const [acctLabel, setAcctLabel] = useState('');
  const [acctPreferredGpu, setAcctPreferredGpu] = useState('G4');
  const [oauthLoginId, setOauthLoginId] = useState('');
  const [oauthUrl, setOauthUrl] = useState('');
  const [oauthCode, setOauthCode] = useState('');
  const [jsonText, setJsonText] = useState('');
  const [codeError, setCodeError] = useState(false);
  const [jsonError, setJsonError] = useState(false);

  const openOAuthDialog = () => {
    setCodeError(false);
    setJsonError(false);
    if (oauthDialogRef.current && !oauthDialogRef.current.open) {
      oauthDialogRef.current.showModal();
    }
  };

  const closeOAuthDialog = () => {
    if (oauthDialogRef.current?.open) {
      oauthDialogRef.current.returnValue = '';
      oauthDialogRef.current.close();
    }
  };

  const handleGenerateOAuthUrl = async () => {
    const res = await onAction('colab_oauth_start', {
      label: acctLabel.trim() || undefined,
      preferredGpu: acctPreferredGpu,
    });
    const oauth = (res && typeof res === 'object' ? (res.oauth as Record<string, unknown> | undefined) : undefined) || {};
    if (typeof oauth.loginId === 'string' && typeof oauth.authUrl === 'string') {
      setOauthLoginId(oauth.loginId);
      setOauthUrl(oauth.authUrl);
    }
  };

  const handleCompleteOAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!oauthCode.trim() || !oauthLoginId) {
      setCodeError(true);
      return;
    }
    setCodeError(false);
    await onAction('colab_oauth_complete', {
      loginId: oauthLoginId,
      code: oauthCode.trim(),
      label: acctLabel.trim() || undefined,
      preferredGpu: acctPreferredGpu,
    });
    setOauthCode('');
    setOauthLoginId('');
    setOauthUrl('');
    setAcctLabel('');
    closeOAuthDialog();
  };

  const handleImportJson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!jsonText.trim()) {
      setJsonError(true);
      return;
    }
    setJsonError(false);
    await onAction('colab_import_json', {
      jsonText: jsonText.trim(),
      label: acctLabel.trim() || undefined,
      preferredGpu: acctPreferredGpu,
    });
    setJsonText('');
    setAcctLabel('');
    closeOAuthDialog();
  };

  const toggleGpu = (gpu: string) => {
    setSelectedGpus((prev) =>
      prev.includes(gpu) ? (prev.length > 1 ? prev.filter((item) => item !== gpu) : prev) : [...prev, gpu],
    );
  };

  const applyPreset = (gpus: string[]) => {
    if (gpus.length > 0) setSelectedGpus([...gpus]);
  };

  const localGpu = compute?.localGpu;
  const colab = compute?.colab;
  const accounts = colab?.accounts ?? [];
  const totalCcu = accounts.reduce((s, a) => s + (typeof a.ccuRemaining === 'number' ? a.ccuRemaining : 0), 0);
  const isStandaloneColab =
    compute?.connection.mode === 'colab' || compute?.connection.mode === 'comfyui' || !compute?.connection.mode;

  return (
    <div className="ds-stack">
      {/* Overview KPI Strip */}
      <section aria-label={t('集群概览指标', 'Cluster Overview Metrics')} className="ds-kpi-grid">
        <div className="ds-kpi">
          <span className="ds-kpi-label">{t('Colab 活跃卡', 'Colab Runtimes')}</span>
          <span className="ds-kpi-value">{overview?.activeColabCount ?? 0}</span>
          <span className="ds-kpi-sub">
            {accounts.length} {t('账号', 'Accts')} · {totalCcu.toFixed(0)} CCU
          </span>
        </div>
        <div className="ds-kpi">
          <span className="ds-kpi-label">{t('抢卡竞赛中', 'Live Races')}</span>
          <span className="ds-kpi-value">{overview?.activeRacesCount ?? 0}</span>
          <span className="ds-kpi-sub">{t('多池竞速', 'Concurrent Racer')}</span>
        </div>
        <div className="ds-kpi">
          <span className="ds-kpi-label">{t('本地可插拔后端', 'Local Backends')}</span>
          <span className="ds-kpi-value">
            {overview && overview.localVramTotalGb > 0
              ? `${overview.localVramUsedGb.toFixed(1)}/${overview.localVramTotalGb}G`
              : overview?.localGpuOnline
                ? 'ONLINE'
                : '0'}
          </span>
          <span className="ds-kpi-sub">
            {overview?.localGpuOnline ? t('本地已就绪', 'Local Online') : t('纯云端 Colab', 'Cloud Primary')}
          </span>
        </div>
        <div className="ds-kpi">
          <span className="ds-kpi-label">{t('排队 / 运行队列', 'Queue / Running')}</span>
          <span className="ds-kpi-value">
            {overview?.queuedRequests ?? 0} / {overview?.runningRequests ?? 0}
          </span>
          <span className="ds-kpi-sub">{t('生成与后处理', 'Render Jobs')}</span>
        </div>
        <div className="ds-kpi">
          <span className="ds-kpi-label">{t('资产 / RefPacks', 'Assets / RefPacks')}</span>
          <span className="ds-kpi-value">
            {overview?.assetsCount ?? 0} / {overview?.refpacksCount ?? 0}
          </span>
          <span className="ds-kpi-sub">
            {t('模型', 'Models')}: {overview?.modelsCount ?? 0}
          </span>
        </div>
      </section>

      {/* Built-in Standalone Google Colab Account Pool */}
      <section className="ds-card ds-stack">
        <div className="ds-card-header">
          <h2 className="ds-card-title">
            <Cloud size={15} aria-hidden="true" />
            <span>{t('内置 Google Colab 独立账号池', 'Built-in Google Colab Account Pool')}</span>
          </h2>
          <div className="ds-row">
            {isStandaloneColab && (
              <>
                <button
                  type="button"
                  className="ds-btn"
                  disabled={busyAction === 'colab_refresh_accounts'}
                  onClick={() => onAction('colab_refresh_accounts')}
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  <span>{t('刷新 CCU', 'Refresh CCU')}</span>
                </button>
                <button
                  type="button"
                  className="ds-btn"
                  disabled={busyAction === 'colab_import_local'}
                  onClick={() => onAction('colab_import_local')}
                >
                  <Download size={13} aria-hidden="true" />
                  <span>{t('一键导入本机凭据', 'Import Local Tokens')}</span>
                </button>
                <button type="button" className="ds-btn ds-btn-lime" style={{ minBlockSize: 32 }} onClick={openOAuthDialog}>
                  <Plus size={13} aria-hidden="true" />
                  <span>{t('添加 Colab 账号 (OAuth)', 'Add Colab Account')}</span>
                </button>
              </>
            )}
          </div>
        </div>

        {accounts.length === 0 ? (
          <p className="ds-muted" style={{ margin: 0 }}>
            {t(
              '尚未绑定 Google Colab 账号。点击右上角「添加 Colab 账号 (OAuth)」或「一键导入本机凭据」即可直接调度云端 G4 / H100 / A100，完全无需依赖任何外部网站服务端。',
              'No Google Colab accounts added yet. Click "Add Colab Account" or "Import Local Tokens" to start racing cloud GPUs directly.',
            )}
          </p>
        ) : (
          <div className="ds-grid-cards">
            {accounts.map((acc) => {
              const accId = acc.id || acc.name;
              const isFrozen = Boolean(acc.frozen || acc.status === 'frozen');
              const tone =
                isFrozen
                  ? 'warn'
                  : acc.status === 'auth_required' || acc.status === 'error'
                    ? 'err'
                    : 'ok';
              return (
                <div key={accId} className="ds-subcard ds-stack" style={{ gap: 6 }}>
                  <div className="ds-between">
                    <strong>{acc.label || acc.name}</strong>
                    <span className="ds-badge" data-tone={tone}>
                      {(acc.status || 'connected').toUpperCase()}
                    </span>
                  </div>
                  <div className="ds-mono ds-muted" style={{ fontSize: 11 }}>
                    {acc.name}
                  </div>
                  <div className="ds-row">
                    <span className="ds-badge" data-tone="lime">
                      {typeof acc.ccuRemaining === 'number' ? `${acc.ccuRemaining.toFixed(1)} CCU` : '-- CCU'}
                    </span>
                    <span className="ds-badge">{acc.tier || 'G4'}</span>
                    <span className="ds-badge">
                      {t('实例', 'GPUs')}: {acc.activeCount ?? 0}
                    </span>
                  </div>
                  {isStandaloneColab && (
                    <div className="ds-row">
                      <button
                        type="button"
                        className="ds-btn"
                        onClick={() =>
                          onAction('colab_account_freeze', {
                            accountId: accId,
                            frozen: !isFrozen,
                          })
                        }
                      >
                        <Snowflake size={12} aria-hidden="true" />
                        <span>{isFrozen ? t('解冻', 'Unfreeze') : t('冻结', 'Freeze')}</span>
                      </button>
                      <button
                        type="button"
                        className="ds-btn ds-btn-danger"
                        onClick={() => onAction('colab_account_delete', { accountId: accId })}
                      >
                        <Trash2 size={12} aria-hidden="true" />
                        <span>{t('移除', 'Remove')}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="ds-grid-2">
        {/* Colab GPU Racer Arena (Primary!) */}
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">
              <Zap size={15} aria-hidden="true" />
              <span>{t('Colab-GPU 并发抢卡竞技场 (主力)', 'Colab-GPU Concurrent Racer Arena')}</span>
            </h2>
            <span className="ds-badge" data-tone="lime">
              {selectedGpus.length} {t('型号池', 'Targets')} × {targetCount}
            </span>
          </div>

          {colab?.presets && colab.presets.length > 0 && (
            <div className="ds-stack" style={{ gap: 5 }}>
              <span className="ds-label">{t('预设策略', 'Quick Presets')}</span>
              <div className="ds-chip-row">
                {colab.presets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className="ds-btn"
                    title={preset.description}
                    onClick={() => applyPreset(preset.gpus)}
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="ds-stack" style={{ gap: 6 }}>
            <span className="ds-label">{t('目标算力卡多选', 'Target GPUs (Multi-Select)')}</span>
            <div className="ds-chip-row">
              {GPU_CHOICES.map((gpu) => {
                const active = selectedGpus.includes(gpu);
                return (
                  <button
                    key={gpu}
                    type="button"
                    className="ds-chip"
                    aria-pressed={active}
                    onClick={() => toggleGpu(gpu)}
                  >
                    <Cpu size={12} aria-hidden="true" />
                    <span>{gpu}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="ds-row">
            <div className="ds-field" style={{ minWidth: 96, flex: '0 0 auto' }}>
              <label htmlFor="race-count" className="ds-label">
                {t('并发张数', 'Count')}
              </label>
              <select
                id="race-count"
                className="ds-select"
                value={targetCount}
                onChange={(e) => setTargetCount(Number(e.target.value))}
              >
                {[1, 2, 3, 4].map((n) => (
                  <option key={n} value={n}>
                    {n} {t('张', 'GPU')}
                  </option>
                ))}
              </select>
            </div>

            <div className="ds-field" style={{ flex: 1, minWidth: 150 }}>
              <label htmlFor="race-account" className="ds-label">
                {t('账号池', 'Account Pool')}
              </label>
              <select
                id="race-account"
                className="ds-select"
                value={selectedAccount}
                onChange={(e) => setSelectedAccount(e.target.value)}
              >
                <option value="auto">{t('自动轮询最优账号', 'Auto Rotate Accounts')}</option>
                {accounts.map((acc) => (
                  <option key={acc.id || acc.name} value={acc.id || acc.name}>
                    {acc.label ? `${acc.label} (${acc.name})` : acc.name}
                    {typeof acc.ccuRemaining === 'number' ? ` · ${acc.ccuRemaining.toFixed(0)} CCU` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="ds-between">
            <label className="ds-row" style={{ cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={autoMountComfy}
                onChange={(e) => setAutoMountComfy(e.target.checked)}
              />
              <span className="ds-label" style={{ color: 'var(--text-1)' }}>
                {t('抢到后自动挂载 Drive 并冷启动 ComfyUI (:8188)', 'Auto-mount Drive & boot ComfyUI (:8188)')}
              </span>
            </label>

            <button
              type="button"
              className="ds-btn ds-btn-lime"
              disabled={busyAction === 'race_start'}
              onClick={() =>
                onAction('race_start', {
                  gpus: selectedGpus,
                  count: targetCount,
                  account: selectedAccount === 'auto' ? undefined : selectedAccount,
                  autoMountComfy,
                })
              }
            >
              <Rocket size={14} aria-hidden="true" />
              <span>{busyAction === 'race_start' ? t('启动抢卡中...', 'Starting Race...') : t('启动并发抢卡', 'Launch GPU Race')}</span>
            </button>
          </div>
        </section>

        {/* Pluggable Local Backends Card (Decoupled from any hardcoded machine!) */}
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">
              <Server size={15} aria-hidden="true" />
              <span>{localGpu?.online ? localGpu.name : t('可插拔本地后端 (可选辅助)', 'Pluggable Local Backend (Optional)')}</span>
            </h2>
            <span className="ds-badge" data-tone={localGpu?.online ? 'ok' : 'info'}>
              {localGpu?.online ? t('在线', 'ONLINE') : t('纯云端模式', 'CLOUD PRIMARY')}
            </span>
          </div>

          {localGpu && localGpu.vramTotalGb > 0 ? (
            <>
              <MeterBar
                label={t('本地显存占用 (VRAM)', 'Local VRAM Usage')}
                used={localGpu.vramUsedGb}
                total={localGpu.vramTotalGb}
              />

              <div className="ds-row">
                {localGpu.arch && <span className="ds-badge">{localGpu.arch}</span>}
                {typeof localGpu.utilPercent === 'number' && (
                  <span className="ds-badge" data-tone="info">
                    <Activity size={11} aria-hidden="true" />
                    {localGpu.utilPercent}% Util
                  </span>
                )}
                {typeof localGpu.tempC === 'number' && (
                  <span className="ds-badge" data-tone={localGpu.tempC > 82 ? 'warn' : undefined}>
                    <Flame size={11} aria-hidden="true" />
                    {localGpu.tempC}°C
                  </span>
                )}
                {localGpu.comfyStatus && <span className="ds-badge">{localGpu.comfyStatus}</span>}
              </div>

              {localGpu.loadedModels && localGpu.loadedModels.length > 0 && (
                <div className="ds-subcard ds-stack" style={{ gap: 6 }}>
                  <span className="ds-label">{t('已驻留模型', 'Loaded Resident Models')}</span>
                  <div className="ds-chip-row">
                    {localGpu.loadedModels.map((model) => (
                      <span key={model} className="ds-badge" data-tone="lime">
                        {model}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="ds-between">
                <span className="ds-muted ds-mono" style={{ fontSize: 11.5 }}>
                  {t('可用显存', 'Free')}: {localGpu.vramFreeGb.toFixed(1)} GB
                </span>
                <button
                  type="button"
                  className="ds-btn ds-btn-danger"
                  disabled={busyAction === 'free_local_vram'}
                  onClick={() => onAction('free_local_vram')}
                >
                  <Trash2 size={13} aria-hidden="true" />
                  <span>{busyAction === 'free_local_vram' ? t('释放中...', 'Freeing...') : t('释放显存 /free', 'Free VRAM /free')}</span>
                </button>
              </div>
            </>
          ) : (
            <div className="ds-stack">
              <p className="ds-muted" style={{ margin: 0 }}>
                {t(
                  '本插件默认以云端 Google Colab 为主力计算引擎，与任何外部网站系统完全解耦。你也可以随时在「设置 -> 可插拔本地后端」中接入任意本地 ComfyUI 节点（:8188）或 Studio 兼容节点作为本地 0-CCU 辅助算力。',
                  'Running in standalone Cloud-Colab-primary mode. You can optionally plug in any local ComfyUI (:8188) workstation or Studio adapter in Settings.',
                )}
              </p>
              {compute?.localBackends && compute.localBackends.length > 0 && (
                <div className="ds-stack" style={{ gap: 6 }}>
                  {compute.localBackends.map((lb) => (
                    <div key={lb.id} className="ds-subcard ds-between">
                      <div className="ds-row">
                        <strong>{lb.name}</strong>
                        <span className="ds-badge">{lb.kind}</span>
                      </div>
                      <span className="ds-badge" data-tone={lb.telemetry?.online ? 'ok' : 'warn'}>
                        {!lb.enabled ? 'DISABLED' : lb.telemetry?.online ? 'ONLINE' : 'OFFLINE'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {onNavigateSettings && (
                <div>
                  <button type="button" className="ds-btn" onClick={onNavigateSettings}>
                    <Server size={13} aria-hidden="true" />
                    <span>{t('管理可插拔本地后端', 'Manage Pluggable Backends')}</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Live Races */}
      <LiveRacesSection
        races={colab?.races ?? []}
        busyAction={busyAction}
        onAction={onAction}
        t={t}
      />

      {/* Active Colab Runtimes */}
      <section className="ds-card ds-stack">
        <div className="ds-card-header">
          <h2 className="ds-card-title">
            <HardDrive size={15} aria-hidden="true" />
            <span>{t('活跃 Colab 运行时实例 & ComfyUI 引擎', 'Active Colab Runtimes & ComfyUI Engines')}</span>
          </h2>
          <span className="ds-badge" data-tone="ok">
            {colab?.runtimes.length ?? 0} {t('台', 'Active')}
          </span>
        </div>

        {!colab?.runtimes.length ? (
          <p className="ds-muted">{t('当前无在线 Colab 实例。', 'No active Colab runtimes.')}</p>
        ) : (
          <div className="ds-grid-2">
            {colab.runtimes.map((rt) => (
              <div key={rt.id} className="ds-subcard ds-stack">
                <div className="ds-between">
                  <div className="ds-row">
                    <span className="ds-mono" style={{ fontWeight: 700 }}>{rt.gpu}</span>
                    <span className="ds-badge" data-tone={rt.status === 'running' ? 'ok' : 'warn'}>
                      {rt.status.toUpperCase()}
                    </span>
                    {rt.driveStatus && (
                      <span
                        className="ds-badge"
                        data-tone={rt.driveStatus === 'mounted' ? 'ok' : rt.driveStatus === 'auth_required' ? 'warn' : undefined}
                      >
                        Drive: {rt.driveStatus}
                      </span>
                    )}
                    {rt.comfyStatus && (
                      <span
                        className="ds-badge"
                        data-tone={rt.comfyStatus === 'ready' ? 'lime' : rt.comfyStatus === 'booting' ? 'info' : undefined}
                      >
                        ComfyUI: {rt.comfyStatus}
                      </span>
                    )}
                  </div>
                  <span className="ds-mono ds-muted" style={{ fontSize: 11 }}>
                    {rt.id} · {rt.account}
                  </span>
                </div>

                <MeterBar label="VRAM" used={rt.vramUsedGb} total={rt.vramTotalGb} />
                <MeterBar label="RAM" used={rt.ramUsedGb} total={rt.ramTotalGb} />
                <MeterBar label="Disk" used={rt.diskUsedGb} total={rt.diskTotalGb} />

                {rt.driveAuthUrl && (
                  <div className="ds-between" style={{ padding: '6px 8px', borderRadius: 6, background: 'var(--warn-soft)' }}>
                    <span style={{ fontSize: 11.5 }}>{t('需完成首次 Google Drive 授权', 'Drive OAuth required')}</span>
                    <button type="button" className="ds-btn" onClick={() => onOpenUrl(rt.driveAuthUrl!)}>
                      <ExternalLink size={12} aria-hidden="true" />
                      <span>{t('打开授权', 'Authorize Drive')}</span>
                    </button>
                  </div>
                )}

                <div className="ds-row">
                  {isStandaloneColab && (
                    <>
                      <button
                        type="button"
                        className="ds-btn"
                        onClick={() => onAction('runtime_mount_drive', { runtimeId: rt.id })}
                      >
                        <FolderSync size={13} aria-hidden="true" />
                        <span>{t('挂载 Drive', 'Mount Drive')}</span>
                      </button>
                      <button
                        type="button"
                        className="ds-btn"
                        onClick={() => onAction('runtime_boot_comfy', { runtimeId: rt.id })}
                      >
                        <Play size={13} aria-hidden="true" />
                        <span>{rt.comfyStatus === 'ready' ? t('校验 ComfyUI', 'Check ComfyUI') : t('冷启动 ComfyUI', 'Boot ComfyUI')}</span>
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="ds-btn"
                    onClick={() =>
                      onAction(isStandaloneColab ? 'runtime_keepalive' : 'keep_alive', {
                        runtimeId: rt.id,
                        keepAliveEnabled: !rt.keepAliveEnabled,
                      })
                    }
                  >
                    <HeartPulse size={13} aria-hidden="true" />
                    <span>{rt.keepAliveEnabled ? t('保活已开', 'KeepAlive ON') : t('开启保活', 'KeepAlive')}</span>
                  </button>
                  <button
                    type="button"
                    className="ds-btn"
                    onClick={() => onAction(isStandaloneColab ? 'runtime_refresh_token' : 'refresh_token', { runtimeId: rt.id })}
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    <span>{t('刷新 Token', 'Token')}</span>
                  </button>
                  {rt.comfyUrl && (
                    <button type="button" className="ds-btn" onClick={() => onOpenUrl(rt.comfyUrl!)}>
                      <ExternalLink size={13} aria-hidden="true" />
                      <span>ComfyUI</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="ds-btn ds-btn-danger"
                    onClick={() => onAction(isStandaloneColab ? 'runtime_release' : 'stop_runtime', { runtimeId: rt.id })}
                  >
                    <Power size={13} aria-hidden="true" />
                    <span>{t('停卡', 'Stop Card')}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Colab Workflow Cold-Start Capsules */}
      <ColdStartCapsuleCard
        coldStart={compute?.coldStart}
        busy={busyAction === 'activate_capsule'}
        onActivate={async (templateId) => {
          await onAction('activate_capsule', { templateId });
        }}
      />

      {/* Native <dialog> Modal for Built-in Google Colab OAuth & Token JSON Import */}
      <dialog ref={oauthDialogRef} className="ds-dialog" aria-labelledby="colab-oauth-dialog-title">
        <div className="ds-between">
          <h1 id="colab-oauth-dialog-title" className="ds-dialog-title">
            {t('添加独立 Google Colab 算力账号', 'Add Google Colab Account')}
          </h1>
          <button type="button" className="ds-btn ds-btn-ghost" onClick={closeOAuthDialog}>
            {t('关闭', 'Close')}
          </button>
        </div>

        <div className="ds-subtabs" role="tablist" aria-label={t('授权方式', 'Auth Method')}>
          <button
            type="button"
            role="tab"
            aria-selected={authTab === 'oauth'}
            className="ds-subtab"
            onClick={() => setAuthTab('oauth')}
          >
            {t('Google 浏览器 OAuth 授权', 'Browser OAuth2 (PKCE)')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={authTab === 'json'}
            className="ds-subtab"
            onClick={() => setAuthTab('json')}
          >
            {t('粘贴 Token JSON 导入', 'Import Token JSON')}
          </button>
        </div>

        <div className="ds-grid-2">
          <div className="ds-field">
            <label htmlFor="colab-acct-label" className="ds-label">
              {t('账号备注名称 (可选)', 'Account Label (Optional)')}
            </label>
            <input
              id="colab-acct-label"
              className="ds-input"
              aria-invalid="false"
              value={acctLabel}
              onChange={(e) => setAcctLabel(e.target.value)}
              placeholder={t('例如：主力 Ultra 01', 'e.g. Ultra Pool 01')}
            />
          </div>
          <div className="ds-field">
            <label htmlFor="colab-acct-gpu" className="ds-label">
              {t('首选卡型', 'Preferred GPU')}
            </label>
            <select
              id="colab-acct-gpu"
              className="ds-select"
              aria-invalid="false"
              value={acctPreferredGpu}
              onChange={(e) => setAcctPreferredGpu(e.target.value)}
            >
              <option value="G4">G4 96G</option>
              <option value="H100">H100 80G</option>
              <option value="A100_80">A100 80G</option>
              <option value="A100_40">A100 40G</option>
              <option value="L4">L4 24G</option>
              <option value="T4">T4 16G</option>
            </select>
          </div>
        </div>

        {authTab === 'oauth' ? (
          <form onSubmit={handleCompleteOAuth} className="ds-stack">
            <div className="ds-row">
              <button
                type="button"
                className="ds-btn"
                autoFocus
                onClick={handleGenerateOAuthUrl}
                disabled={busyAction === 'colab_oauth_start'}
              >
                <KeyRound size={13} aria-hidden="true" />
                <span>{t('1. 生成 Google 授权链接', '1. Generate Google OAuth Link')}</span>
              </button>
              {oauthUrl && (
                <button type="button" className="ds-btn ds-btn-lime" style={{ minBlockSize: 32 }} onClick={() => onOpenUrl(oauthUrl)}>
                  <ExternalLink size={13} aria-hidden="true" />
                  <span>{t('2. 在浏览器打开登录', '2. Open in Browser')}</span>
                </button>
              )}
            </div>

            {oauthUrl && (
              <div className="ds-pre" style={{ maxHeight: 68, wordBreak: 'break-all', whiteSpace: 'pre-wrap' }}>
                {oauthUrl}
              </div>
            )}

            <div className="ds-field">
              <label htmlFor="colab-oauth-code" className="ds-label">
                {t('3. 粘贴浏览器授权完成后显示的授权码 (Authorization Code)', '3. Paste Authorization Code')}
              </label>
              <input
                id="colab-oauth-code"
                className={`ds-input ds-mono${codeError ? ' user-invalid-fallback' : ''}`}
                required
                aria-invalid={codeError ? 'true' : 'false'}
                aria-describedby={codeError ? 'colab-oauth-code-err' : undefined}
                value={oauthCode}
                onChange={(e) => {
                  setOauthCode(e.target.value);
                  if (codeError && e.target.value.trim()) setCodeError(false);
                }}
                placeholder="4/0A..."
              />
              <span id="colab-oauth-code-err" className="ds-error-msg">
                {t('请先生成授权链接并填入有效授权码。', 'Please generate a link and enter the authorization code.')}
              </span>
            </div>

            <div className="ds-between">
              <button type="button" className="ds-btn" onClick={closeOAuthDialog}>
                {t('取消', 'Cancel')}
              </button>
              <button type="submit" className="ds-btn ds-btn-lime" style={{ minBlockSize: 34 }} disabled={!oauthLoginId}>
                <span>{t('确认绑定账号', 'Complete OAuth Binding')}</span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleImportJson} className="ds-stack">
            <div className="ds-field">
              <label htmlFor="colab-token-json" className="ds-label">
                {t('粘贴包含 refresh_token 的 Google OAuth JSON（凭据仅以 0600 保存在本机插件目录）', 'Paste authorized_user JSON with refresh_token')}
              </label>
              <textarea
                id="colab-token-json"
                className={`ds-textarea ds-mono${jsonError ? ' user-invalid-fallback' : ''}`}
                required
                aria-invalid={jsonError ? 'true' : 'false'}
                aria-describedby={jsonError ? 'colab-token-json-err' : undefined}
                value={jsonText}
                onChange={(e) => {
                  setJsonText(e.target.value);
                  if (jsonError && e.target.value.trim()) setJsonError(false);
                }}
                placeholder='{"client_id":"...","client_secret":"...","refresh_token":"..."}'
              />
              <span id="colab-token-json-err" className="ds-error-msg">
                {t('请粘贴包含 refresh_token 的有效 JSON。', 'Please paste valid JSON containing refresh_token.')}
              </span>
            </div>

            <div className="ds-between">
              <button type="button" className="ds-btn" onClick={closeOAuthDialog}>
                {t('取消', 'Cancel')}
              </button>
              <button type="submit" className="ds-btn ds-btn-lime" style={{ minBlockSize: 34 }}>
                <span>{t('导入并验证', 'Import & Verify')}</span>
              </button>
            </div>
          </form>
        )}
      </dialog>
    </div>
  );
}
