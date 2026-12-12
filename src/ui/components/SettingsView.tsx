import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  ExternalLink,
  Globe,
  KeyRound,
  PlugZap,
  Plus,
  Power,
  Save,
  Server,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  BackendViewItem,
  BackendsRegistryResponse,
  GlobalRoutingPolicy,
  SettingsData,
  StudioConnectionInfo,
  TabId,
} from '../types';
import { useI18n } from '../lib/i18n';
import type { LiveHttpConfig, StandaloneMode } from '../lib/transport';

interface SettingsViewProps {
  isMcpApp: boolean;
  connection: StudioConnectionInfo;
  settings: SettingsData | null;
  standaloneConfig: LiveHttpConfig;
  onSaveSettings: (next: Partial<SettingsData>) => Promise<void>;
  onBackendAction?: (action: string, payload?: Record<string, unknown>) => Promise<BackendsRegistryResponse | void>;
  onComputeAction?: (action: string, payload?: Record<string, unknown>) => Promise<Record<string, unknown> | void>;
  onSaveStandaloneConfig: (next: Partial<LiveHttpConfig>) => void;
  onTestLiveConnection: (baseUrl: string, apiKey: string) => Promise<{ ok: boolean; message: string }>;
  onOpenExternalUrl: (url: string) => void;
}

export function SettingsView({
  isMcpApp,
  connection,
  settings,
  standaloneConfig,
  onSaveSettings,
  onBackendAction,
  onComputeAction,
  onSaveStandaloneConfig,
  onTestLiveConnection,
  onOpenExternalUrl,
}: SettingsViewProps) {
  const { t } = useI18n();
  const [webBaseUrl, setWebBaseUrl] = useState(settings?.webBaseUrl || connection.webBaseUrl || '');
  const [autoRefreshSec, setAutoRefreshSec] = useState(settings?.autoRefreshSec ?? 15);
  const [defaultTab, setDefaultTab] = useState<TabId>(settings?.defaultTab ?? 'compute');

  // Pluggable Backend Routing state
  const [routingPolicy, setRoutingPolicy] = useState<GlobalRoutingPolicy>(
    settings?.routingPolicy ?? 'colab_primary',
  );
  const [pinnedBackendId, setPinnedBackendId] = useState<string>(settings?.pinnedBackendId ?? 'colab-cloud');
  const backends: BackendViewItem[] = settings?.backends ?? [
    { id: 'colab-cloud', name: 'Google Colab Cloud GPU', kind: 'colab-cloud', enabled: true },
  ];

  // Colab Cloud Engine Paths
  const [driveRootPath, setDriveRootPath] = useState('/content/drive/MyDrive/AI_Workstation/Director_Colab_CUDA');
  const [capsuleArchiveName, setCapsuleArchiveName] = useState('comfyui_cuda_capsule_v1.tar.gz');
  const [colabProxyUrl, setColabProxyUrl] = useState('');
  const [colabProxyEnabled, setColabProxyEnabled] = useState(false);

  // Add Pluggable Backend Modal (<dialog>)
  const backendDialogRef = useRef<HTMLDialogElement | null>(null);
  const [newKind, setNewKind] = useState<'comfyui-node' | 'studio-api'>('comfyui-node');
  const [newName, setNewName] = useState('');
  const [newBaseUrl, setNewBaseUrl] = useState('http://127.0.0.1:8188');
  const [newApiKey, setNewApiKey] = useState('');
  const [newSshTunnelTarget, setNewSshTunnelTarget] = useState('');
  const [newStudioTransport, setNewStudioTransport] = useState<'ssh' | 'http'>('ssh');
  const [newStudioSshTarget, setNewStudioSshTarget] = useState('');
  const [newStudioRemoteCli, setNewStudioRemoteCli] = useState('');
  const [nameInvalid, setNameInvalid] = useState(false);

  // Standalone Web Mode (GitHub Pages)
  const [mode, setMode] = useState<StandaloneMode>(standaloneConfig.mode);
  const [liveUrl, setLiveUrl] = useState(standaloneConfig.baseUrl);
  const [apiKey, setApiKey] = useState(standaloneConfig.apiKey);
  const [rememberLocal, setRememberLocal] = useState(standaloneConfig.rememberInLocalStorage);
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);

  const syncKey = settings
    ? `${settings.webBaseUrl || connection.webBaseUrl || ''}|${settings.autoRefreshSec}|${settings.defaultTab}|${settings.routingPolicy || ''}|${settings.pinnedBackendId || ''}`
    : '';
  useEffect(() => {
    if (settings) {
      setWebBaseUrl(settings.webBaseUrl || connection.webBaseUrl || '');
      setAutoRefreshSec(settings.autoRefreshSec);
      setDefaultTab(settings.defaultTab);
      if (settings.routingPolicy) setRoutingPolicy(settings.routingPolicy);
      if (settings.pinnedBackendId) setPinnedBackendId(settings.pinnedBackendId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncKey]);

  const openAddBackendModal = () => {
    setNameInvalid(false);
    if (backendDialogRef.current && !backendDialogRef.current.open) {
      backendDialogRef.current.showModal();
    }
  };

  const closeAddBackendModal = () => {
    if (backendDialogRef.current?.open) {
      backendDialogRef.current.returnValue = '';
      backendDialogRef.current.close();
    }
  };

  const handleSaveRouting = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onBackendAction) return;
    await onBackendAction('set_routing', {
      routingPolicy,
      pinnedBackendId: routingPolicy === 'pinned_backend' ? pinnedBackendId : null,
    });
  };

  const handleAddBackend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      setNameInvalid(true);
      return;
    }
    setNameInvalid(false);
    if (!onBackendAction) return;

    if (newKind === 'comfyui-node') {
      await onBackendAction('upsert', {
        kind: 'comfyui-node',
        name: newName.trim(),
        baseUrl: newBaseUrl.trim() || 'http://127.0.0.1:8188',
        apiKey: newApiKey.trim() || undefined,
        sshTunnelTarget: newSshTunnelTarget.trim() || undefined,
        enabled: true,
      });
    } else {
      await onBackendAction('upsert', {
        kind: 'studio-api',
        name: newName.trim(),
        transport: newStudioTransport,
        sshTarget: newStudioTransport === 'ssh' ? newStudioSshTarget.trim() : undefined,
        remoteAgentCli: newStudioTransport === 'ssh' && newStudioRemoteCli.trim() ? newStudioRemoteCli.trim() : undefined,
        baseUrl: newStudioTransport === 'http' ? newBaseUrl.trim() : undefined,
        apiKey: newStudioTransport === 'http' ? newApiKey.trim() : undefined,
        enabled: true,
      });
    }

    setNewName('');
    setNewApiKey('');
    setNewSshTunnelTarget('');
    setNewStudioSshTarget('');
    closeAddBackendModal();
  };

  const handleSaveColabPaths = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onComputeAction) return;
    await onComputeAction('colab_update_config', {
      driveRootPath: driveRootPath.trim(),
      capsuleArchiveName: capsuleArchiveName.trim(),
      proxyUrl: colabProxyUrl.trim(),
      proxyEnabled: colabProxyEnabled,
    });
  };

  const handleTest = async () => {
    setTesting(true);
    try {
      const res = await onTestLiveConnection(liveUrl, apiKey);
      setTestResult(res);
    } finally {
      setTesting(false);
    }
  };

  const handleApplyStandalone = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveStandaloneConfig({
      mode,
      baseUrl: liveUrl,
      apiKey,
      rememberInLocalStorage: rememberLocal,
    });
  };

  const handleSavePrefs = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSaveSettings({
      webBaseUrl: webBaseUrl.trim(),
      autoRefreshSec,
      defaultTab,
    });
  };

  const quickBase = (webBaseUrl || connection.webBaseUrl || '').replace(/\/+$/, '');
  const quickRoutes = [
    { path: '/gpu', label: t('GPU 竞技场', 'GPU Arena') },
    { path: '/timeline', label: t('时间线工作室', 'Timeline Studio') },
    { path: '/models', label: t('模型广场', 'Model Hub') },
    { path: '/my-assets', label: t('个人资产库', 'My Assets') },
  ];

  return (
    <div className="ds-stack">
      {/* Standalone Mode Switcher vs MCP App Multi-Backend Architecture */}
      {!isMcpApp ? (
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">
              <PlugZap size={15} aria-hidden="true" />
              <span>{t('独立网页连接模式 (GitHub Pages / Browser)', 'Standalone Connection Mode')}</span>
            </h2>
            <span className="ds-badge" data-tone={mode === 'live_http' ? 'ok' : 'lime'}>
              {mode === 'live_http' ? 'HTTPS Live' : 'Demo Sandbox'}
            </span>
          </div>

          <form onSubmit={handleApplyStandalone} className="ds-stack">
            <div className="ds-chip-row">
              <button
                type="button"
                className="ds-chip"
                aria-pressed={mode === 'demo'}
                onClick={() => setMode('demo')}
              >
                {t('在线 Demo 沙盒（无需后端）', 'Online Demo Sandbox')}
              </button>
              <button
                type="button"
                className="ds-chip"
                aria-pressed={mode === 'live_http'}
                onClick={() => setMode('live_http')}
              >
                {t('连接自托管 Director Studio (HTTPS Bearer)', 'Live HTTPS Bearer')}
              </button>
            </div>

            {mode === 'live_http' && (
              <div className="ds-stack">
                <div className="ds-field">
                  <label htmlFor="live-studio-url" className="ds-label">
                    {t('Director Studio HTTPS 地址', 'Director Studio HTTPS Base URL')}
                  </label>
                  <input
                    id="live-studio-url"
                    type="url"
                    className="ds-input"
                    aria-invalid="false"
                    value={liveUrl}
                    onChange={(e) => setLiveUrl(e.target.value)}
                    placeholder="https://your-studio.example.com"
                  />
                </div>

                <div className="ds-field">
                  <label htmlFor="live-api-key" className="ds-label">
                    <KeyRound size={12} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 4 }} />
                    {t('Bearer API Key', 'Bearer API Key')}
                  </label>
                  <input
                    id="live-api-key"
                    type="password"
                    autoComplete="off"
                    className="ds-input ds-mono"
                    aria-invalid="false"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={t('粘贴 Studio Bearer API Key...', 'Paste Studio Bearer API Key...')}
                  />
                </div>

                <label className="ds-row" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={rememberLocal}
                    onChange={(e) => setRememberLocal(e.target.checked)}
                  />
                  <span className="ds-muted" style={{ fontSize: 12 }}>
                    {t('记住在此浏览器 (localStorage)，否则仅保存在当前标签页 sessionStorage', 'Remember in localStorage')}
                  </span>
                </label>

                {testResult && (
                  <div className="ds-badge" data-tone={testResult.ok ? 'ok' : 'err'} style={{ alignSelf: 'flex-start' }}>
                    {testResult.message}
                  </div>
                )}

                <div className="ds-row">
                  <button type="button" className="ds-btn" onClick={handleTest} disabled={testing}>
                    <CheckCircle2 size={13} aria-hidden="true" />
                    <span>{testing ? t('测试中...', 'Testing...') : t('测试连通性', 'Test Connection')}</span>
                  </button>
                  <button type="submit" className="ds-btn ds-btn-lime" style={{ minBlockSize: 32 }}>
                    <Save size={13} aria-hidden="true" />
                    <span>{t('保存并切换模式', 'Apply Connection')}</span>
                  </button>
                </div>
              </div>
            )}

            {mode === 'demo' && (
              <div>
                <button type="submit" className="ds-btn ds-btn-lime" style={{ minBlockSize: 32 }}>
                  <span>{t('启用 Demo 沙盒', 'Use Demo Sandbox')}</span>
                </button>
              </div>
            )}
          </form>
        </section>
      ) : (
        <>
          {/* Global Multi-Backend Routing Policy */}
          <section className="ds-card ds-stack">
            <div className="ds-card-header">
              <h2 className="ds-card-title">
                <ShieldCheck size={15} aria-hidden="true" />
                <span>{t('独立多后端算力路由策略 (Colab 主力 + 本地可插拔)', 'Pluggable Multi-Backend Routing')}</span>
              </h2>
              <span className="ds-badge" data-tone={connection.mode === 'demo' ? 'lime' : 'ok'}>
                {connection.label}
              </span>
            </div>

            <p className="ds-muted" style={{ margin: 0 }}>
              {t(
                '本插件自带独立 Google Colab 账号池、并发抢卡器、ComfyUI 冷启动驱动与本地项目库，与外部网站系统完全解耦；同时支持随时接入任意标准 ComfyUI (:8188) 本地显卡主机或 Studio 兼容节点。',
                'Self-contained Colab-primary plugin decoupled from external web systems, with pluggable local ComfyUI (:8188) and Studio API backends.',
              )}
            </p>

            <form onSubmit={handleSaveRouting} className="ds-stack">
              <div className="ds-grid-2">
                <div className="ds-field">
                  <label htmlFor="global-routing-policy" className="ds-label">
                    {t('默认算力调度策略', 'Default Compute Routing Policy')}
                  </label>
                  <select
                    id="global-routing-policy"
                    className="ds-select"
                    value={routingPolicy}
                    onChange={(e) => setRoutingPolicy(e.target.value as GlobalRoutingPolicy)}
                  >
                    <option value="colab_primary">
                      {t('云端 Colab 主力模式 (默认推荐 · 按需调用本地)', 'Colab Cloud Primary (Recommended)')}
                    </option>
                    <option value="colab_only">
                      {t('纯云端 Colab 模式 (100% 路由至 Colab GPU)', 'Colab Cloud Only')}
                    </option>
                    <option value="local_first">
                      {t('本地优先 · >24GB 超显存自动溢流 Colab', 'Local First -> Overflow Colab')}
                    </option>
                    <option value="pinned_backend">
                      {t('锁定指定后端节点', 'Pinned Specific Backend')}
                    </option>
                    <option value="dry_run">
                      {t('Dry-Run 仅校验工作流图 (0 GPU)', 'Dry-Run Graph Validation')}
                    </option>
                  </select>
                </div>

                {routingPolicy === 'pinned_backend' && (
                  <div className="ds-field">
                    <label htmlFor="pinned-backend-select" className="ds-label">
                      {t('锁定的目标后端', 'Pinned Target Backend')}
                    </label>
                    <select
                      id="pinned-backend-select"
                      className="ds-select"
                      value={pinnedBackendId}
                      onChange={(e) => setPinnedBackendId(e.target.value)}
                    >
                      {backends.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.kind})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div>
                <button type="submit" className="ds-btn ds-btn-lime" style={{ minBlockSize: 32 }}>
                  <Save size={13} aria-hidden="true" />
                  <span>{t('应用路由策略', 'Apply Routing Policy')}</span>
                </button>
              </div>
            </form>
          </section>

          {/* Pluggable Backends Registry */}
          <section className="ds-card ds-stack">
            <div className="ds-card-header">
              <h2 className="ds-card-title">
                <Server size={15} aria-hidden="true" />
                <span>{t('已注册算力后端列表 (可插拔注册表)', 'Registered Compute Backends')}</span>
              </h2>
              <button type="button" className="ds-btn ds-btn-lime" style={{ minBlockSize: 32 }} onClick={openAddBackendModal}>
                <Plus size={13} aria-hidden="true" />
                <span>{t('接入本地 ComfyUI / Studio 后端', 'Add Local Backend')}</span>
              </button>
            </div>

            <div className="ds-stack">
              {backends.map((b) => (
                <div key={b.id} className="ds-subcard ds-between">
                  <div className="ds-stack" style={{ gap: 4 }}>
                    <div className="ds-row">
                      <strong>{b.name}</strong>
                      <span className="ds-badge" data-tone={b.kind === 'colab-cloud' ? 'lime' : 'info'}>
                        {b.kind}
                      </span>
                      <span className="ds-badge" data-tone={b.enabled ? 'ok' : 'warn'}>
                        {b.enabled ? 'ENABLED' : 'DISABLED'}
                      </span>
                    </div>
                    <div className="ds-mono ds-muted" style={{ fontSize: 11.5 }}>
                      {b.kind === 'colab-cloud'
                        ? t('内置独立 Google Colab OAuth 账号池 + 亚秒级并发抢卡 + ComfyUI (:8188) 直连', 'Built-in Google Colab GPU Racer & Direct ComfyUI (:8188)')
                        : b.kind === 'comfyui-node'
                          ? `${b.baseUrl || ''}${b.sshTunnel?.target ? ` (SSH Tunnel: ${b.sshTunnel.target})` : ''}`
                          : `${(b.transport || 'http').toUpperCase()} · ${b.sshTarget || b.baseUrl || ''}`}
                    </div>
                  </div>

                  {onBackendAction && (
                    <div className="ds-row">
                      <button
                        type="button"
                        className="ds-btn"
                        onClick={() => onBackendAction('test', { id: b.id })}
                      >
                        <CheckCircle2 size={12} aria-hidden="true" />
                        <span>{t('探测连通性', 'Probe')}</span>
                      </button>
                      {b.id !== 'colab-cloud' && (
                        <>
                          <button
                            type="button"
                            className="ds-btn"
                            onClick={() => onBackendAction('toggle', { id: b.id, enabled: !b.enabled })}
                          >
                            <Power size={12} aria-hidden="true" />
                            <span>{b.enabled ? t('停用', 'Disable') : t('启用', 'Enable')}</span>
                          </button>
                          <button
                            type="button"
                            className="ds-btn ds-btn-danger"
                            onClick={() => onBackendAction('remove', { id: b.id })}
                          >
                            <Trash2 size={12} aria-hidden="true" />
                            <span>{t('移除', 'Remove')}</span>
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Colab Cloud Engine Drive & Proxy Config */}
          <section className="ds-card ds-stack">
            <div className="ds-card-header">
              <h2 className="ds-card-title">
                <Cloud size={15} aria-hidden="true" />
                <span>{t('云端 Colab 胶囊路径与代理配置', 'Colab Cloud Capsule & Proxy Settings')}</span>
              </h2>
            </div>

            <form onSubmit={handleSaveColabPaths} className="ds-stack">
              <div className="ds-grid-2">
                <div className="ds-field">
                  <label htmlFor="colab-drive-root" className="ds-label">
                    {t('Google Drive CUDA 工作站根目录', 'Google Drive CUDA Root Path')}
                  </label>
                  <input
                    id="colab-drive-root"
                    className="ds-input ds-mono"
                    aria-invalid="false"
                    value={driveRootPath}
                    onChange={(e) => setDriveRootPath(e.target.value)}
                  />
                </div>
                <div className="ds-field">
                  <label htmlFor="colab-capsule-archive" className="ds-label">
                    {t('ComfyUI 冷启动胶囊包文件名', 'Cold-Start Capsule Archive')}
                  </label>
                  <input
                    id="colab-capsule-archive"
                    className="ds-input ds-mono"
                    aria-invalid="false"
                    value={capsuleArchiveName}
                    onChange={(e) => setCapsuleArchiveName(e.target.value)}
                  />
                </div>
              </div>

              <div className="ds-grid-2">
                <div className="ds-field">
                  <label htmlFor="colab-proxy-url" className="ds-label">
                    {t('出站 HTTP/SOCKS 代理地址 (可选)', 'Outbound Proxy URL (Optional)')}
                  </label>
                  <input
                    id="colab-proxy-url"
                    className="ds-input ds-mono"
                    aria-invalid="false"
                    value={colabProxyUrl}
                    onChange={(e) => setColabProxyUrl(e.target.value)}
                    placeholder="http://127.0.0.1:7890"
                  />
                </div>
                <div className="ds-field" style={{ justifyContent: 'flex-end' }}>
                  <label className="ds-row" style={{ cursor: 'pointer', minBlockSize: 34 }}>
                    <input
                      type="checkbox"
                      checked={colabProxyEnabled}
                      onChange={(e) => setColabProxyEnabled(e.target.checked)}
                    />
                    <span className="ds-label" style={{ color: 'var(--text-1)' }}>
                      {t('启用 Colab API 出站代理', 'Enable Outbound Proxy for Colab API')}
                    </span>
                  </label>
                </div>
              </div>

              <div>
                <button type="submit" className="ds-btn" style={{ minBlockSize: 32 }}>
                  <Save size={13} aria-hidden="true" />
                  <span>{t('保存 Colab 引擎配置', 'Save Colab Engine Config')}</span>
                </button>
              </div>
            </form>
          </section>
        </>
      )}

      {/* Cockpit Preferences */}
      <section className="ds-card ds-stack">
        <div className="ds-card-header">
          <h2 className="ds-card-title">{t('面板偏好与自动刷新', 'Cockpit Preferences')}</h2>
        </div>

        <form onSubmit={handleSavePrefs} className="ds-stack">
          <div className="ds-grid-2">
            <div className="ds-field">
              <label htmlFor="pref-refresh" className="ds-label">{t('自动轮询间隔', 'Auto-Refresh Interval')}</label>
              <select
                id="pref-refresh"
                className="ds-select"
                value={autoRefreshSec}
                onChange={(e) => setAutoRefreshSec(Number(e.target.value))}
              >
                <option value={0}>{t('关闭自动刷新', 'Manual Only')}</option>
                <option value={5}>5s</option>
                <option value={15}>15s</option>
                <option value={30}>30s</option>
                <option value={60}>60s</option>
              </select>
            </div>

            <div className="ds-field">
              <label htmlFor="pref-tab" className="ds-label">{t('默认启动页签', 'Default Tab')}</label>
              <select
                id="pref-tab"
                className="ds-select"
                value={defaultTab}
                onChange={(e) => setDefaultTab(e.target.value as TabId)}
              >
                <option value="compute">{t('算力抢卡', 'Compute')}</option>
                <option value="requests">{t('队列成片', 'Requests')}</option>
                <option value="assets">{t('资产RefPacks', 'Assets')}</option>
                <option value="timeline">{t('时间线审片', 'Timeline')}</option>
                <option value="workflows">{t('模型工作流', 'Workflows')}</option>
              </select>
            </div>
          </div>

          <div className="ds-field">
            <label htmlFor="pref-web-url" className="ds-label">{t('可选外部网页工作台地址', 'Optional External Web URL')}</label>
            <input
              id="pref-web-url"
              type="url"
              className="ds-input"
              aria-invalid="false"
              value={webBaseUrl}
              onChange={(e) => setWebBaseUrl(e.target.value)}
              placeholder="https://your-optional-studio.example.com"
            />
          </div>

          <div>
            <button type="submit" className="ds-btn ds-btn-lime" style={{ minBlockSize: 34 }}>
              <Save size={13} aria-hidden="true" />
              <span>{t('保存偏好设置', 'Save Preferences')}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Optional Web Quick Links */}
      {quickBase && (
        <section className="ds-card ds-stack">
          <div className="ds-card-header">
            <h2 className="ds-card-title">
              <Globe size={15} aria-hidden="true" />
              <span>{t('外部网页直达入口', 'External Web Quick Links')}</span>
            </h2>
          </div>
          <div className="ds-chip-row">
            {quickRoutes.map((route) => (
              <button
                key={route.path}
                type="button"
                className="ds-btn"
                onClick={() => onOpenExternalUrl(`${quickBase}${route.path}`)}
              >
                <ExternalLink size={13} aria-hidden="true" />
                <span>{route.label}</span>
                <span className="ds-mono ds-muted">{route.path}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Native <dialog> Modal for Adding Pluggable Local ComfyUI or Studio Backends */}
      <dialog ref={backendDialogRef} className="ds-dialog" aria-labelledby="add-backend-dialog-title">
        <div className="ds-between">
          <h1 id="add-backend-dialog-title" className="ds-dialog-title">
            {t('接入可插拔本地算力后端', 'Add Pluggable Local Backend')}
          </h1>
          <button type="button" className="ds-btn ds-btn-ghost" onClick={closeAddBackendModal}>
            {t('关闭', 'Close')}
          </button>
        </div>

        <div className="ds-subtabs" role="tablist" aria-label={t('后端协议类型', 'Backend Protocol')}>
          <button
            type="button"
            role="tab"
            aria-selected={newKind === 'comfyui-node'}
            className="ds-subtab"
            onClick={() => setNewKind('comfyui-node')}
          >
            {t('通用 ComfyUI 节点 (:8188 推荐)', 'Standard ComfyUI (:8188)')}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={newKind === 'studio-api'}
            className="ds-subtab"
            onClick={() => setNewKind('studio-api')}
          >
            {t('Director Studio 兼容服务端', 'Studio API Adapter')}
          </button>
        </div>

        <form onSubmit={handleAddBackend} className="ds-stack">
          <div className="ds-field">
            <label htmlFor="new-backend-name" className="ds-label">
              {t('后端显示名称', 'Backend Display Name')}
            </label>
            <input
              id="new-backend-name"
              className={`ds-input${nameInvalid ? ' user-invalid-fallback' : ''}`}
              autoFocus
              required
              aria-invalid={nameInvalid ? 'true' : 'false'}
              aria-describedby={nameInvalid ? 'new-backend-name-err' : undefined}
              value={newName}
              onChange={(e) => {
                setNewName(e.target.value);
                if (nameInvalid && e.target.value.trim()) setNameInvalid(false);
              }}
              placeholder={newKind === 'comfyui-node' ? t('例如：本机 / 局域网显卡工作站', 'e.g. Local Workstation ComfyUI') : t('例如：局域网 Studio 节点', 'e.g. LAN Studio Server')}
            />
            <span id="new-backend-name-err" className="ds-error-msg">
              {t('请输入后端显示名称。', 'Please enter a backend name.')}
            </span>
          </div>

          {newKind === 'comfyui-node' ? (
            <>
              <div className="ds-field">
                <label htmlFor="new-comfy-url" className="ds-label">
                  {t('ComfyUI HTTP 地址 (直连任意本机或局域网 ComfyUI，零网站依赖)', 'ComfyUI Base URL')}
                </label>
                <input
                  id="new-comfy-url"
                  className="ds-input ds-mono"
                  aria-invalid="false"
                  value={newBaseUrl}
                  onChange={(e) => setNewBaseUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8188"
                />
              </div>

              <div className="ds-field">
                <label htmlFor="new-comfy-ssh" className="ds-label">
                  {t('可选 SSH 端口转发目标 (若远端 8188 仅监听 127.0.0.1)', 'Optional SSH Tunnel Target (user@host)')}
                </label>
                <input
                  id="new-comfy-ssh"
                  className="ds-input ds-mono"
                  aria-invalid="false"
                  value={newSshTunnelTarget}
                  onChange={(e) => setNewSshTunnelTarget(e.target.value)}
                  placeholder="user@example.com"
                />
              </div>

              <div className="ds-field">
                <label htmlFor="new-comfy-token" className="ds-label">
                  {t('可选 Bearer 鉴权密钥', 'Optional Bearer Token')}
                </label>
                <input
                  id="new-comfy-token"
                  type="password"
                  autoComplete="off"
                  className="ds-input ds-mono"
                  aria-invalid="false"
                  value={newApiKey}
                  onChange={(e) => setNewApiKey(e.target.value)}
                />
              </div>
            </>
          ) : (
            <>
              <div className="ds-field">
                <label htmlFor="new-studio-transport" className="ds-label">
                  {t('连接协议', 'Transport')}
                </label>
                <select
                  id="new-studio-transport"
                  className="ds-select"
                  value={newStudioTransport}
                  onChange={(e) => setNewStudioTransport(e.target.value as 'ssh' | 'http')}
                >
                  <option value="ssh">SSH Ed25519 Agent CLI</option>
                  <option value="http">HTTPS Bearer (/api/studio/v1)</option>
                </select>
              </div>

              {newStudioTransport === 'ssh' ? (
                <>
                  <div className="ds-field">
                    <label htmlFor="new-studio-ssh" className="ds-label">
                      {t('SSH 目标主机', 'SSH Target')}
                    </label>
                    <input
                      id="new-studio-ssh"
                      className="ds-input ds-mono"
                      aria-invalid="false"
                      value={newStudioSshTarget}
                      onChange={(e) => setNewStudioSshTarget(e.target.value)}
                      placeholder="user@example.com"
                    />
                  </div>
                  <div className="ds-field">
                    <label htmlFor="new-studio-cli" className="ds-label">
                      {t('远端 Agent CLI 脚本路径 (可选)', 'Remote Agent CLI Path (Optional)')}
                    </label>
                    <input
                      id="new-studio-cli"
                      className="ds-input ds-mono"
                      aria-invalid="false"
                      value={newStudioRemoteCli}
                      onChange={(e) => setNewStudioRemoteCli(e.target.value)}
                      placeholder="/opt/director-studio/agent-client/call-agent-api.mjs"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="ds-field">
                    <label htmlFor="new-studio-url" className="ds-label">
                      {t('Studio HTTPS 基地址', 'Studio Base URL')}
                    </label>
                    <input
                      id="new-studio-url"
                      className="ds-input ds-mono"
                      aria-invalid="false"
                      value={newBaseUrl}
                      onChange={(e) => setNewBaseUrl(e.target.value)}
                      placeholder="https://studio.example.com"
                    />
                  </div>
                  <div className="ds-field">
                    <label htmlFor="new-studio-key" className="ds-label">
                      {t('Studio Bearer API Key', 'Studio Bearer API Key')}
                    </label>
                    <input
                      id="new-studio-key"
                      type="password"
                      autoComplete="off"
                      className="ds-input ds-mono"
                      aria-invalid="false"
                      value={newApiKey}
                      onChange={(e) => setNewApiKey(e.target.value)}
                    />
                  </div>
                </>
              )}
            </>
          )}

          <div className="ds-between">
            <button type="button" className="ds-btn" onClick={closeAddBackendModal}>
              {t('取消', 'Cancel')}
            </button>
            <button type="submit" className="ds-btn ds-btn-lime" style={{ minBlockSize: 34 }}>
              <Save size={13} aria-hidden="true" />
              <span>{t('保存并注册后端', 'Register Backend')}</span>
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
