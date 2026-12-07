import { useState } from 'react';
import {
  Activity,
  Cpu,
  ExternalLink,
  Flame,
  HardDrive,
  HeartPulse,
  MoonStar,
  Power,
  RefreshCw,
  Rocket,
  Server,
  Square,
  Trash2,
  Zap,
} from 'lucide-react';
import type { ComputeData, OverviewData } from '../types';
import { useI18n } from '../lib/i18n';
import { ColdStartCapsuleCard } from './ColdStartCapsuleCard';

const GPU_CHOICES = ['G4 96G', 'H100 80G', 'A100 80G', 'A100 40G', 'L4 24G', 'T4 16G'] as const;

interface ComputeViewProps {
  overview: OverviewData | null;
  compute: ComputeData | null;
  busyAction: string | null;
  onAction: (action: string, payload?: Record<string, unknown>) => Promise<void>;
  onOpenUrl: (url: string) => void;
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
      <div className="ds-meter-track" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
        <div className="ds-meter-fill" data-tone={tone} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export function ComputeView({
  overview,
  compute,
  busyAction,
  onAction,
  onOpenUrl,
}: ComputeViewProps) {
  const { t } = useI18n();
  const [selectedGpus, setSelectedGpus] = useState<string[]>(['G4 96G', 'H100 80G']);
  const [targetCount, setTargetCount] = useState<number>(1);
  const [selectedAccount, setSelectedAccount] = useState<string>('auto');
  const [autoMountComfy, setAutoMountComfy] = useState<boolean>(true);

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

  return (
    <div className="ds-stack">
      {/* Overview KPI Strip */}
      <section aria-label={t('集群概览指标', 'Cluster Overview Metrics')} className="ds-kpi-grid">
        <div className="ds-kpi">
          <span className="ds-kpi-label">{t('本地 GPU 显存', 'Local VRAM')}</span>
          <span className="ds-kpi-value">
            {overview ? `${overview.localVramUsedGb.toFixed(1)}/${overview.localVramTotalGb}G` : '--'}
          </span>
          <span className="ds-kpi-sub">{overview?.localGpuOnline ? t('在线', 'Online') : t('离线', 'Offline')}</span>
        </div>
        <div className="ds-kpi">
          <span className="ds-kpi-label">{t('Colab 活跃卡', 'Colab Runtimes')}</span>
          <span className="ds-kpi-value">{overview?.activeColabCount ?? 0}</span>
          <span className="ds-kpi-sub">{t('并发运行中', 'Active GPUs')}</span>
        </div>
        <div className="ds-kpi">
          <span className="ds-kpi-label">{t('抢卡竞赛中', 'Live Races')}</span>
          <span className="ds-kpi-value">{overview?.activeRacesCount ?? 0}</span>
          <span className="ds-kpi-sub">{t('多池竞速', 'Racing')}</span>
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
          <span className="ds-kpi-sub">{t('模型', 'Models')}: {overview?.modelsCount ?? 0}</span>
        </div>
      </section>

      <div className="ds-grid-2">
        {/* Local RX 7900 XTX Card */}
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">
              <Server size={15} aria-hidden="true" />
              <span>{localGpu?.name || 'Radeon RX 7900 XTX'}</span>
            </h2>
            <span className="ds-badge" data-tone={localGpu?.online ? 'ok' : 'err'}>
              {localGpu?.online ? t('在线', 'ONLINE') : t('离线', 'OFFLINE')}
            </span>
          </div>

          {localGpu ? (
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
                {localGpu.comfyStatus && <span className="ds-badge">ComfyUI: {localGpu.comfyStatus}</span>}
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
            <p className="ds-muted">{t('正在读取本地 GPU 遥测...', 'Loading local GPU telemetry...')}</p>
          )}
        </section>

        {/* Colab GPU Racer Arena */}
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">
              <Zap size={15} aria-hidden="true" />
              <span>{t('Colab-GPU 并发抢卡竞技场', 'Colab-GPU Concurrent Racer Arena')}</span>
            </h2>
            <span className="ds-badge" data-tone="lime">
              {selectedGpus.length} {t('型号池', 'Targets')} × {targetCount}
            </span>
          </div>

          {/* Presets */}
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

          {/* GPU multi-select chips */}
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

          {/* Count + Account + AutoMount */}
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
                {(colab?.accounts ?? []).map((acc) => (
                  <option key={acc.name} value={acc.name}>
                    {acc.label ? `${acc.label} (${acc.name})` : acc.name}
                    {typeof acc.ccuRemaining === 'number' ? ` · ${acc.ccuRemaining} CCU` : ''}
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
                {t('抢到后自动挂载 ComfyUI 隧道', 'Auto-mount ComfyUI bridge on win')}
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
      </div>

      {/* Live Races */}
      <section className="ds-card ds-stack">
        <div className="ds-card-header">
          <h2 className="ds-card-title">{t('实时抢卡任务', 'Live & Recent Races')}</h2>
          <span className="ds-badge">{colab?.races.length ?? 0}</span>
        </div>

        {!colab?.races.length ? (
          <p className="ds-muted">{t('暂无抢卡任务，点击上方「启动并发抢卡」开始。', 'No active races yet.')}</p>
        ) : (
          <div className="ds-stack">
            {colab.races.map((race) => {
              const tone =
                race.status === 'won'
                  ? 'ok'
                  : race.status === 'racing'
                    ? 'lime'
                    : race.status === 'failed'
                      ? 'err'
                      : 'warn';
              return (
                <div key={race.id} className="ds-subcard ds-between">
                  <div className="ds-stack" style={{ gap: 4 }}>
                    <div className="ds-row">
                      <span className="ds-mono" style={{ fontWeight: 700 }}>{race.id}</span>
                      <span className="ds-badge" data-tone={tone}>{race.status.toUpperCase()}</span>
                      <span className="ds-badge">{race.gpus.join(' / ')} ×{race.targetCount}</span>
                      {race.account && <span className="ds-badge">{race.account}</span>}
                    </div>
                    <div className="ds-muted" style={{ fontSize: 12 }}>
                      {race.message || t('竞速轮询中...', 'Polling Colab allocator...')} · {t('尝试', 'Attempts')}: {race.attempts} · {race.elapsedSec}s
                    </div>
                  </div>
                  {race.status === 'racing' && (
                    <button
                      type="button"
                      className="ds-btn ds-btn-danger"
                      disabled={busyAction === `race_stop:${race.id}`}
                      onClick={() => onAction('race_stop', { raceId: race.id })}
                    >
                      <Square size={12} aria-hidden="true" />
                      <span>{t('停止抢卡', 'Stop Race')}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Active Colab Runtimes */}
      <section className="ds-card ds-stack">
        <div className="ds-card-header">
          <h2 className="ds-card-title">
            <HardDrive size={15} aria-hidden="true" />
            <span>{t('活跃 Colab 运行时实例', 'Active Colab Runtimes')}</span>
          </h2>
          <span className="ds-badge" data-tone="ok">{colab?.runtimes.length ?? 0} {t('台', 'Active')}</span>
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
                  </div>
                  <span className="ds-mono ds-muted" style={{ fontSize: 11 }}>
                    {rt.id} · {rt.account}
                  </span>
                </div>

                <MeterBar label="VRAM" used={rt.vramUsedGb} total={rt.vramTotalGb} />
                <MeterBar label="RAM" used={rt.ramUsedGb} total={rt.ramTotalGb} />
                <MeterBar label="Disk" used={rt.diskUsedGb} total={rt.diskTotalGb} />

                <div className="ds-row">
                  <button
                    type="button"
                    className="ds-btn"
                    onClick={() => onAction('keep_alive', { runtimeId: rt.id })}
                  >
                    <HeartPulse size={13} aria-hidden="true" />
                    <span>{rt.keepAliveEnabled ? t('保活已开', 'KeepAlive ON') : t('开启保活', 'KeepAlive')}</span>
                  </button>
                  <button
                    type="button"
                    className="ds-btn"
                    onClick={() => onAction('refresh_token', { runtimeId: rt.id })}
                  >
                    <RefreshCw size={13} aria-hidden="true" />
                    <span>{t('刷新 Token', 'Token')}</span>
                  </button>
                  <button
                    type="button"
                    className="ds-btn"
                    onClick={() => onAction('snooze', { runtimeId: rt.id })}
                  >
                    <MoonStar size={13} aria-hidden="true" />
                    <span>{rt.status === 'snoozed' ? t('唤醒', 'Wake') : t('休眠', 'Snooze')}</span>
                  </button>
                  {rt.comfyUrl && (
                    <button
                      type="button"
                      className="ds-btn"
                      onClick={() => onOpenUrl(rt.comfyUrl!)}
                    >
                      <ExternalLink size={13} aria-hidden="true" />
                      <span>ComfyUI</span>
                    </button>
                  )}
                  <button
                    type="button"
                    className="ds-btn ds-btn-danger"
                    onClick={() => onAction('stop_runtime', { runtimeId: rt.id })}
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
        onActivate={(templateId) => onAction('activate_capsule', { templateId })}
      />
    </div>
  );
}
